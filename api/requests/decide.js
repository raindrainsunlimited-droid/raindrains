import { getStorage } from '../_lib/storage.js'
import { requireActiveSession } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  // Approving/denying ALWAYS requires a logged-in admin session — there is
  // no email-link shortcut that could bypass this check.
  const { session, storage } = await requireActiveSession(req, getStorage, 'admin', { csrf: true })

  const { requestId, decision } = req.body || {}
  if (!['approved', 'denied'].includes(decision)) return sendJson(res, 400, { error: 'invalid_decision' })

  const updated = await storage.decideRequest(requestId, { status: decision, decidedBy: session.subjectId })
  if (!updated) return sendJson(res, 404, { error: 'request_not_found_or_already_decided' })

  try {
    const employee = await storage.getEmployeeById(updated.employeeId)
    const { sendDecisionNotification } = await import('../_lib/email.js')
    await sendDecisionNotification({
      employeeEmail: employee.email,
      employeeName: employee.displayName,
      type: updated.type,
      startDate: updated.startDate,
      endDate: updated.endDate,
      status: decision,
    })
  } catch (err) {
    console.error('Decision notification email failed:', err.message)
  }

  sendJson(res, 200, { ok: true, request: updated })
})
