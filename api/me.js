import { getStorage } from './_lib/storage.js'
import { requireActiveSession } from './_lib/auth.js'
import { withErrorHandling, sendJson } from './_lib/http.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' })
  // allowMustChangePassword: true - this is precisely the endpoint the
  // frontend uses to discover that flag in the first place, so it can't
  // itself be blocked by it.
  const { employee } = await requireActiveSession(req, getStorage, undefined, { allowMustChangePassword: true })
  const { passwordHash, sessionVersion, ...safe } = employee
  sendJson(res, 200, { ok: true, me: safe })
})
