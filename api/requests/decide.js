import { getStorage } from '../_lib/storage.js'
import { requireRole, assertCsrf } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  // Approving/denying ALWAYS requires a logged-in admin session — there is
  // no email-link shortcut that could bypass this check.
  const session = requireRole(req, 'admin')
  assertCsrf(req)

  const { requestId, decision } = req.body || {}
  if (!['approved', 'denied'].includes(decision)) return sendJson(res, 400, { error: 'invalid_decision' })

  const storage = await getStorage()
  const updated = await storage.decideRequest(requestId, { status: decision, decidedBy: session.subjectId })
  if (!updated) return sendJson(res, 404, { error: 'request_not_found_or_already_decided' })

  try {
    const employee = await storage.getEmployeeById(updated.employee_id)
    const { sendDecisionNotification } = await import('../_lib/email.js')
    await sendDecisionNotification({
      employeeEmail: employee.email,
      employeeName: employee.display_name,
      type: updated.type,
      startDate: updated.start_date,
      endDate: updated.end_date,
      status: decision,
    })
  } catch (err) {
    console.error('Decision notification email failed:', err.message)
  }

  sendJson(res, 200, { ok: true, request: updated })
})
