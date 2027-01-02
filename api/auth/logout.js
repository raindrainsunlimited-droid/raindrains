import { clearSessionCookie } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })
  res.setHeader('Set-Cookie', clearSessionCookie())
  sendJson(res, 200, { ok: true })
})
