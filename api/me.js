import { getStorage } from './_lib/storage.js'
import { requireRole } from './_lib/auth.js'
import { withErrorHandling, sendJson } from './_lib/http.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' })
  const session = requireRole(req)
  const storage = await getStorage()
  const employee = await storage.getEmployeeById(session.subjectId)
  if (!employee) return sendJson(res, 404, { error: 'not_found' })
  const { password_hash, ...safe } = employee
  sendJson(res, 200, { ok: true, me: safe })
})
