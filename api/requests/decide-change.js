import { getStorage } from '../_lib/storage.js'
import { requireActiveSession } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'

// Bryson's decision on a pending sick-leave change/cancellation proposed by
// the employee (see api/requests/change.js). The original approval stays
// in effect the whole time this is pending; this endpoint only resolves it
// one way or the other.
export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  const { session, storage } = await requireActiveSession(req, getStorage, 'admin', { csrf: true })

  const { requestId, decision } = req.body || {}
  if (!['approved', 'denied'].includes(decision)) return sendJson(res, 400, { error: 'invalid_decision' })

  const result = await storage.decideChange(requestId, decision, session.subjectId)
  if (!result) return sendJson(res, 404, { error: 'request_not_found_or_no_change_pending' })
  const { updated, previous } = result

  await storage.recordHistory({
    requestId,
    actorId: session.subjectId,
    action: decision === 'approved' ? 'change_applied' : 'change_denied',
    details: { previous: { startDate: previous.startDate, endDate: previous.endDate, hoursPerDay: previous.hoursPerDay, totalHours: previous.totalHours, status: previous.status }, change: previous.pendingChange },
  })

  try {
    const employee = await storage.getEmployeeById(updated.employeeId)
    const { sendDecisionNotification } = await import('../_lib/email.js')
    const wasCancellation = previous.pendingChange?.isCancellation
    await sendDecisionNotification({
      employeeEmail: employee.email,
      employeeName: employee.displayName,
      type: 'sick',
      startDate: wasCancellation ? previous.startDate : updated.startDate,
      endDate: wasCancellation ? previous.endDate : updated.endDate,
      status: decision === 'approved' ? (wasCancellation ? 'cancelled' : 'changed') : 'change denied',
    })
  } catch (err) {
    console.error('Change-decision notification email failed:', err.message)
  }

  sendJson(res, 200, { ok: true, request: updated })
})
