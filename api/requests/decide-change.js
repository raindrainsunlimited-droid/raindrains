import { getStorage } from '../_lib/storage.js'
import { requireActiveSession } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'
import { validateSickChange } from '../../src/timeoff/rules.js'

// Bryson's decision on a pending sick-leave change/cancellation proposed by
// the employee (see api/requests/change.js). The original approval stays
// in effect the whole time this is pending; this endpoint only resolves it
// one way or the other.
export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  const { session, storage } = await requireActiveSession(req, getStorage, 'admin', { csrf: true })

  const { requestId, decision } = req.body || {}
  if (!['approved', 'denied'].includes(decision)) return sendJson(res, 400, { error: 'invalid_decision' })

  // Re-validate against the employee's CURRENT balancesAsOf before
  // applying an approval - Bryson may have updated their balance (moving
  // the payroll cutoff forward) at some point after the employee proposed
  // this change but before this decision, which can lock a day the
  // proposal would remove or re-value. Denials need no such check: nothing
  // is being applied.
  if (decision === 'approved') {
    const pending = await storage.getRequestById(requestId)
    if (!pending || pending.status !== 'approved' || !pending.pendingChange) {
      return sendJson(res, 404, { error: 'request_not_found_or_no_change_pending' })
    }
    const employee = await storage.getEmployeeById(pending.employeeId)
    const change = pending.pendingChange
    const check = validateSickChange({
      currentApprovedDays: pending.approvedDays,
      proposedStartDate: change.isCancellation ? undefined : change.startDate,
      proposedEndDate: change.isCancellation ? undefined : change.endDate,
      proposedHoursPerDay: change.isCancellation ? undefined : change.hoursPerDay,
      isCancellation: change.isCancellation,
      balancesAsOf: employee?.balancesAsOf,
    })
    if (!check.allowed) {
      return sendJson(res, 409, {
        error: 'change_no_longer_allowed',
        message: `Balances have been updated since this change was proposed, and it can no longer be applied: ${check.reason} Deny it and ask the employee to submit a new change if it still applies.`,
      })
    }
  }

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
