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
 * `Set-Cookie` response header) encoding { subjectId, role, expiresAt }.
 * role is 'employee' or 'admin'. Nothing in the cookie is sensitive on its
 * own, but it's still signed so it can't be forged or tampered with, and
 * HttpOnly/Secure/SameSite so it can't be read or replayed cross-site.
 */
export function createSessionCookie({ subjectId, role }) {
  const secret = requireSecret()
  const expiresAt = Date.now() + SESSION_TTL_MS
  const payload = Buffer.from(JSON.stringify({ subjectId, role, expiresAt })).toString('base64url')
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
 * Returns { subjectId, role } or null if missing/invalid/expired. Every
 * handler that needs to know "who is this" must go through this function —
 * never trust a client-supplied employeeId/role in the request body.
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
  return { subjectId: decoded.subjectId, role: decoded.role }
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
