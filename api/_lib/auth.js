import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import { isAuthConfigured, NotConfiguredError } from './config.js'

const SESSION_COOKIE = 'tof_session'
const CSRF_COOKIE = 'tof_csrf'
const SESSION_TTL_MS = 12 * 60 * 60 * 1000 // 12 hours

function requireSecret() {
  if (!isAuthConfigured()) throw new NotConfiguredError(['SESSION_SECRET'])
  return process.env.SESSION_SECRET
}

export async function hashPassword(plain) {
  const salt = await bcrypt.genSalt(12)
  return bcrypt.hash(plain, salt)
}

export async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash)
}

function sign(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url')
}

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/**
 * Creates a signed, HttpOnly, Secure session cookie string (for the
 * `Set-Cookie` response header) encoding { subjectId, role, sessionVersion,
 * expiresAt }. role is 'employee' or 'admin'. sessionVersion is echoed back
 * against the employee's current stored session_version on every request
 * (see requireActiveSession below) - bumping it server-side is how a
 * password reset invalidates every OTHER cookie already issued, since
 * there's no server-side session store to just delete from.
 */
export function createSessionCookie({ subjectId, role, sessionVersion }) {
  const secret = requireSecret()
  const expiresAt = Date.now() + SESSION_TTL_MS
  const payload = Buffer.from(JSON.stringify({ subjectId, role, sessionVersion: sessionVersion ?? 0, expiresAt })).toString('base64url')
  const sig = sign(payload, secret)
  const value = `${payload}.${sig}`
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`
}

function parseCookies(cookieHeader) {
  const out = {}
  ;(cookieHeader || '').split(';').forEach((part) => {
    const idx = part.indexOf('=')
    if (idx === -1) return
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = decodeURIComponent(v)
  })
  return out
}

/**
 * Verifies and decodes the session cookie from an incoming request.
 * Returns { subjectId, role, sessionVersion } or null if missing/invalid/
 * expired. This only checks the cookie's own signature and expiry - it does
 * NOT hit the database, so it cannot by itself see that an employee was
 * deactivated or had their password reset since the cookie was issued. Use
 * requireActiveSession (below) in every handler instead of this directly,
 * unless you specifically only need the cookie's claims with no freshness
 * guarantee.
 */
export function readSession(req) {
  const secret = requireSecret()
  const cookies = parseCookies(req.headers.cookie)
  const raw = cookies[SESSION_COOKIE]
  if (!raw) return null
  const [payload, sig] = raw.split('.')
  if (!payload || !sig) return null
  const expectedSig = sign(payload, secret)
  if (!timingSafeEqual(sig, expectedSig)) return null
  let decoded
  try {
    decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!decoded.expiresAt || Date.now() > decoded.expiresAt) return null
  return { subjectId: decoded.subjectId, role: decoded.role, sessionVersion: decoded.sessionVersion ?? 0 }
}

/**
 * CSRF protection (double-submit-cookie pattern): a random token is set as a
 * readable (non-HttpOnly) cookie when a session starts, and the client must
 * echo it back in an `X-CSRF-Token` header on every state-changing request.
 * An attacker's cross-site form can make the browser send cookies, but it
 * cannot read the cookie's value to also set the matching header.
 */
export function createCsrfCookie() {
  const token = crypto.randomBytes(24).toString('base64url')
  const cookie = `${CSRF_COOKIE}=${token}; Secure; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  return { token, cookie }
}

export function assertCsrf(req) {
  const cookies = parseCookies(req.headers.cookie)
  const cookieToken = cookies[CSRF_COOKIE]
  const headerToken = req.headers['x-csrf-token']
  if (!cookieToken || !headerToken || !timingSafeEqual(cookieToken, headerToken)) {
    const err = new Error('CSRF token missing or invalid.')
    err.statusCode = 403
    throw err
  }
}

export function requireRole(req, role) {
  const session = readSession(req)
  if (!session || (role && session.role !== role)) {
    const err = new Error('Not authenticated.')
    err.statusCode = 401
    throw err
  }
  return session
}

/**
 * The real per-request auth check every handler should use instead of bare
 * requireRole(). On top of verifying the cookie's signature/expiry/role, it
 * re-loads the employee row FRESH from storage and rejects (401) if:
 *   - the employee was deactivated since the cookie was issued, or
 *   - the stored session_version no longer matches the cookie's (i.e. the
 *     password was changed/reset since this cookie was issued, whether by
 *     an admin reset or the employee's own change).
 * This is what makes deactivation and password resets take effect
 * immediately, rather than only once the 12-hour cookie happens to expire.
 *
 * By default it also rejects (403, error: 'must_change_password') an
 * employee who still has a forced temporary password, UNLESS
 * opts.allowMustChangePassword is true - set that only on /api/me (so the
 * frontend can discover the mustChangePassword flag at all) and on
 * /api/auth/change-password (so they can actually clear it).
 *
 * Takes `getStorageFn` (the getStorage function itself, not an
 * already-resolved storage) rather than a storage instance, and calls it
 * ONLY after the cheap, DB-free checks (requireRole, and CSRF when
 * opts.csrf is set) have already passed. This matters: a request with no
 * session cookie at all must always fail with 401 ("you're not signed
 * in"), and a state-changing request missing its CSRF header must always
 * fail with 403, even when DATABASE_URL isn't configured yet - neither
 * should surface as a confusing 503 just because the database check would
 * otherwise run first. Pass opts.csrf: true for every state-changing
 * (POST/PUT/DELETE) handler. Returns the resolved storage too, so callers
 * don't need to call getStorage() a second time.
 */
export async function requireActiveSession(req, getStorageFn, role, opts = {}) {
  const session = requireRole(req, role)
  if (opts.csrf) assertCsrf(req)
  const storage = await getStorageFn()
  const employee = await storage.getEmployeeById(session.subjectId)
  if (!employee || !employee.active || employee.sessionVersion !== session.sessionVersion) {
    const err = new Error('Session no longer valid. Please sign in again.')
    err.statusCode = 401
    throw err
  }
  if (employee.mustChangePassword && !opts.allowMustChangePassword) {
    const err = new Error('A password change is required before continuing.')
    err.statusCode = 403
    err.code = 'must_change_password'
    throw err
  }
  return { session, employee, storage }
}
