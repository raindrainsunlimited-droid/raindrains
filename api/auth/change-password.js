import { getStorage } from '../_lib/storage.js'
import { requireActiveSession, verifyPassword, hashPassword, createSessionCookie, createCsrfCookie } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'

// Reachable even when the employee still has mustChangePassword=true (that
// is the whole point of this endpoint - requireActiveSession would
// otherwise 403 every other request until this one succeeds). Also used
// for a normal, voluntary password change later, which is why
// currentPassword is verified whenever this ISN'T a forced first change.
export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  const { session, employee, storage } = await requireActiveSession(req, getStorage, undefined, { allowMustChangePassword: true, csrf: true })

  const { currentPassword, newPassword } = req.body || {}
  if (!newPassword || String(newPassword).length < 10) {
    return sendJson(res, 400, { error: 'weak_password', message: 'New password must be at least 10 characters.' })
  }

  if (!employee.mustChangePassword) {
    const ok = currentPassword && (await verifyPassword(currentPassword, employee.passwordHash))
    if (!ok) return sendJson(res, 401, { error: 'invalid_credentials', message: 'Current password is incorrect.' })
  }

  const newHash = await hashPassword(newPassword)
  const updated = await storage.setEmployeePasswordHash(employee.id, newHash, { mustChangePassword: false })

  // Issue a fresh session cookie matching the new sessionVersion - the old
  // one (and any other copy of it) is now invalid, including this request's
  // own cookie, so the client must store the new one.
  const sessionCookie = createSessionCookie({ subjectId: updated.id, role: updated.role, sessionVersion: updated.sessionVersion })
  const { token: csrfToken, cookie: csrfCookie } = createCsrfCookie()
  res.setHeader('Set-Cookie', [sessionCookie, csrfCookie])
  sendJson(res, 200, { ok: true, role: updated.role, csrfToken })
})
