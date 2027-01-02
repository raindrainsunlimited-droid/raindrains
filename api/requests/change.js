import { getStorage } from '../_lib/storage.js'
import { requireActiveSession } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'
import { validateRequest, validateSickChange, computeAvailableBalance, overlapWarning, todayInEastern, netNewPendingHours, approvedDaysHours } from '../../src/timeoff/rules.js'

// Employee self-service: change the dates/hours on, or cancel, their own
// SICK request. PTO has no change/cancel workflow at all - only the
// end-date auto-fill on the request form, which is pure client-side UX and
// needs no endpoint.
//
// - A still-PENDING request is updated in place immediately (nothing to
//   wait on - it hasn't been decided yet either way).
// - An already-APPROVED request instead gets a `pendingChange` recorded,
//   and the original approval stays fully in effect until Bryson decides
//   on it via /api/requests/decide-change.
export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  const { employee, storage } = await requireActiveSession(req, getStorage, 'employee', { csrf: true })

  const { requestId, startDate, endDate, hoursPerDay, isCancellation } = req.body || {}
  if (!requestId) return sendJson(res, 400, { error: 'invalid_request', errors: ['requestId is required.'] })

  // Always re-fetch the request from storage and verify ownership and type
  // server-side - never trust anything about it from the request body
  // beyond its id, so one employee can never change or cancel a different
  // employee's request just by guessing/supplying its id.
  const existing = await storage.getRequestById(requestId)
  if (!existing || existing.employeeId !== employee.id) return sendJson(res, 404, { error: 'request_not_found' })
  if (existing.type !== 'sick') return sendJson(res, 400, { error: 'pto_has_no_change_workflow', message: 'PTO requests cannot be changed or cancelled after submission.' })
  if (existing.status !== 'pending' && existing.status !== 'approved') {
    return sendJson(res, 400, { error: 'request_not_changeable', message: 'Only pending or approved requests can be changed.' })
  }
  if (existing.status === 'approved' && existing.pendingChange) {
    return sendJson(res, 409, { error: 'change_already_pending', message: 'A change is already awaiting a decision on this request.' })
  }

  const others = (await storage.listRequestsForEmployee(employee.id)).filter((r) => r.id !== existing.id)

  if (isCancellation) {
    if (existing.status === 'pending') {
      // A pending request can simply be withdrawn outright - there's no
      // approval to preserve and nothing for Bryson to weigh in on. Guards
      // on status = 'pending' at the database level, so if Bryson decides
      // this SAME request at the same moment, exactly one of the two
      // requests wins the race - the loser here gets back null, and must
      // be told this failed rather than claiming success regardless.
      const withdrawn = await storage.withdrawPendingRequest(requestId, employee.id)
      if (!withdrawn) {
        return sendJson(res, 409, { error: 'already_decided', message: 'Bryson just decided on this request - it can no longer be withdrawn. Refresh to see the outcome.' })
      }
      await storage.recordHistory({ requestId, actorId: employee.id, action: 'withdrawn', details: {} })

      try {
        const { sendNewRequestNotification } = await import('../_lib/email.js')
        await sendNewRequestNotification({
          employeeName: employee.displayName,
          type: existing.type,
          startDate: existing.startDate,
          endDate: existing.endDate,
          totalHours: 0,
          warnings: [`${employee.displayName} withdrew this pending request before it was decided.`],
        })
      } catch (err) {
        console.error('Withdrawal notification email failed:', err.message)
      }

      return sendJson(res, 200, { ok: true, status: 'cancelled' })
    }

    const check = validateSickChange({
      currentApprovedDays: existing.approvedDays,
      isCancellation: true,
      balancesAsOf: employee.balancesAsOf,
    })
    if (!check.allowed) return sendJson(res, 400, { error: 'change_not_allowed', message: check.reason })

    const change = { isCancellation: true, totalHours: 0, proposedAt: new Date().toISOString() }
    const updated = await storage.proposeChangeOnApproved(requestId, employee.id, change)
    if (!updated) return sendJson(res, 409, { error: 'change_already_pending' })
    await storage.recordHistory({ requestId, actorId: employee.id, action: 'change_proposed', details: change })

    try {
      const { sendNewRequestNotification } = await import('../_lib/email.js')
      await sendNewRequestNotification({
        employeeName: employee.displayName,
        type: 'sick',
        startDate: existing.startDate,
        endDate: existing.endDate,
        totalHours: 0,
        warnings: [`${employee.displayName} is requesting to CANCEL this already-approved sick request.`],
      })
    } catch (err) {
      console.error('Change notification email failed:', err.message)
    }

    return sendJson(res, 200, { ok: true, status: 'change_pending', request: updated })
  }

  // Non-cancellation change: validate the proposed new range's structure
  // the same way a brand-new request would be validated. The over-balance
  // check itself differs by status, though:
  //
  // - PENDING: this request holds nothing yet, so the proposed range's
  //   FULL total is correctly compared against the balance (with only
  //   OTHER requests excluded) - there's no "current approval" to net
  //   against.
  // - APPROVED: this request's current approved days are already
  //   reflected in/around the stored balance, so comparing the proposed
  //   range's full total against the balance double-counts every day the
  //   change merely carries forward unchanged - exactly the false
  //   "(32h) exceeds ... (16h)" warning this replaces. Skip
  //   validateRequest's built-in balance check here (omit
  //   availableBalanceHours) and instead check the change's NET NEW hours
  //   below, the same way recomputeChangeWarnings does for Bryson's view,
  //   so the employee sees the same correct warning (or lack of one) at
  //   submission time that Bryson's own recomputed flags already show.
  const storedBalanceHours = employee.sickBalanceHours
  const availableBalanceHours = existing.status === 'pending'
    ? computeAvailableBalance({ storedBalanceHours, otherRequests: others, type: 'sick', balancesAsOf: employee.balancesAsOf })
    : undefined
  const result = validateRequest({
    type: 'sick',
    startDate,
    endDate,
    hoursPerDay,
    submittedOn: todayInEastern(),
    availableBalanceHours,
  })
  if (!result.valid) return sendJson(res, 400, { error: 'invalid_request', errors: result.errors })

  const overlap = overlapWarning({ startDate, endDate }, others)
  if (overlap) result.warnings.push(overlap)

  if (existing.status === 'approved') {
    const currentApprovedDays = existing.approvedDays
    const netNew = netNewPendingHours(currentApprovedDays, startDate, endDate, hoursPerDay)
    const currentHours = currentApprovedDays && currentApprovedDays.length
      ? approvedDaysHours(currentApprovedDays, employee.balancesAsOf)
      : existing.totalHours
    const availableExcludingThis = computeAvailableBalance({ storedBalanceHours, otherRequests: others, type: 'sick', balancesAsOf: employee.balancesAsOf })
    const availableForNetNew = availableExcludingThis - currentHours
    if (netNew > availableForNetNew) {
      result.warnings.push(`This change (${netNew}h of new hours) exceeds the employee's available sick balance (${availableForNetNew}h, after accounting for other pending/approved requests).`)
    }
  }

  if (existing.status === 'pending') {
    const updated = await storage.updatePendingRequest(requestId, employee.id, { startDate, endDate, hoursPerDay, totalHours: result.totalHours })
    if (!updated) return sendJson(res, 409, { error: 'request_no_longer_pending' })
    await storage.recordHistory({ requestId, actorId: employee.id, action: 'updated_pending', details: { startDate, endDate, hoursPerDay, totalHours: result.totalHours } })

    try {
      const { sendNewRequestNotification } = await import('../_lib/email.js')
      await sendNewRequestNotification({ employeeName: employee.displayName, type: 'sick', startDate, endDate, totalHours: result.totalHours, warnings: [...result.warnings, `${employee.displayName} changed this pending request.`] })
    } catch (err) {
      console.error('Change notification email failed:', err.message)
    }

    return sendJson(res, 200, { ok: true, status: 'updated', request: updated, warnings: result.warnings })
  }

  // Approved request: a day already reflected in the stored balance can't
  // be removed, or have its hours changed, by the employee themselves -
  // check this against the request's CURRENT approved days, which already
  // account for any earlier approved change, not just its original range.
  const check = validateSickChange({
    currentApprovedDays: existing.approvedDays,
    proposedStartDate: startDate,
    proposedEndDate: endDate,
    proposedHoursPerDay: hoursPerDay,
    balancesAsOf: employee.balancesAsOf,
  })
  if (!check.allowed) return sendJson(res, 400, { error: 'change_not_allowed', message: check.reason })

  const change = { startDate, endDate, hoursPerDay, totalHours: result.totalHours, isCancellation: false, proposedAt: new Date().toISOString() }
  const updated = await storage.proposeChangeOnApproved(requestId, employee.id, change)
  if (!updated) return sendJson(res, 409, { error: 'change_already_pending' })
  await storage.recordHistory({ requestId, actorId: employee.id, action: 'change_proposed', details: change })

  try {
    const { sendNewRequestNotification } = await import('../_lib/email.js')
    await sendNewRequestNotification({ employeeName: employee.displayName, type: 'sick', startDate, endDate, totalHours: result.totalHours, warnings: [...result.warnings, `${employee.displayName} is requesting to change this already-approved sick request from ${existing.startDate}-${existing.endDate} to ${startDate}-${endDate}.`] })
  } catch (err) {
    console.error('Change notification email failed:', err.message)
  }

  sendJson(res, 200, { ok: true, status: 'change_pending', request: updated, warnings: result.warnings })
})
