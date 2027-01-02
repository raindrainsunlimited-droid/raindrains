import { getStorage } from '../_lib/storage.js'
import { verifyPassword, createSessionCookie, createCsrfCookie } from '../_lib/auth.js'
import { withErrorHandling, sendJson, getClientIp } from '../_lib/http.js'

const RATE_LIMIT_WINDOW_MINUTES = 15
const RATE_LIMIT_MAX_ATTEMPTS = 8

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  const { username, password } = req.body || {}
  if (!username || !password) return sendJson(res, 400, { error: 'missing_credentials' })

  const storage = await getStorage() // throws NotConfiguredError if DATABASE_URL unset — handled centrally
  const ip = getClientIp(req)

  const recentFailures = await storage.countRecentFailedAttempts({ username, ip, windowMinutes: RATE_LIMIT_WINDOW_MINUTES })
  if (recentFailures >= RATE_LIMIT_MAX_ATTEMPTS) {
    return sendJson(res, 429, { error: 'rate_limited', message: `Too many failed attempts. Try again in ${RATE_LIMIT_WINDOW_MINUTES} minutes.` })
  }

  const employee = await storage.getEmployeeByUsername(username)
  const ok = employee && (await verifyPassword(password, employee.passwordHash))

  await storage.recordLoginAttempt({ username, succeeded: Boolean(ok), ip })

  if (!ok) return sendJson(res, 401, { error: 'invalid_credentials' })

  const sessionCookie = createSessionCookie({ subjectId: employee.id, role: employee.role, sessionVersion: employee.sessionVersion })
  const { token: csrfToken, cookie: csrfCookie } = createCsrfCookie()
  res.setHeader('Set-Cookie', [sessionCookie, csrfCookie])
  sendJson(res, 200, { ok: true, role: employee.role, displayName: employee.displayName, mustChangePassword: employee.mustChangePassword, csrfToken })
})
