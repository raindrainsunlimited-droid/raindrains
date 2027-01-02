import { getStorage } from '../_lib/storage.js'
import { requireActiveSession } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'
import { validateRequest, computeAvailableBalance, overlapWarning, todayInEastern } from '../../src/timeoff/rules.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  // Always derive "who is this" from the verified, freshly-rechecked
  // session — never from the request body — so an employee cannot submit
  // a request as someone else, and a just-deactivated employee can't slip
  // one in before their 12-hour cookie would otherwise expire.
  const { session, employee, storage } = await requireActiveSession(req, getStorage, 'employee', { csrf: true })

  const { type, startDate, endDate, hoursPerDay } = req.body || {}

  const existing = await storage.listRequestsForEmployee(employee.id)
  const storedBalanceHours = type === 'pto' ? employee.ptoBalanceHours : employee.sickBalanceHours
  const availableBalanceHours = computeAvailableBalance({
    storedBalanceHours,
    otherRequests: existing,
    type,
    balancesAsOf: employee.balancesAsOf,
  })

  const result = validateRequest({
    type,
    startDate,
    endDate,
    hoursPerDay,
    submittedOn: todayInEastern(),
    hireDate: employee.hireDate,
    availableBalanceHours,
  })

  if (!result.valid) return sendJson(res, 400, { error: 'invalid_request', errors: result.errors })

  const overlap = overlapWarning({ startDate, endDate }, existing)
  if (overlap) result.warnings.push(overlap)

  const created = await storage.createRequest({
    employeeId: employee.id,
    type,
    startDate,
    endDate,
    hoursPerDay,
    totalHours: result.totalHours,
  })

  // Best-effort notification: a missing/misconfigured email setup should
  // not block the request itself from being recorded. Includes the same
  // warnings the employee just saw, so Bryson sees them too, not just the
  // employee (they are otherwise never persisted anywhere).
  try {
    const { sendNewRequestNotification } = await import('../_lib/email.js')
    await sendNewRequestNotification({ employeeName: employee.displayName, type, startDate, endDate, totalHours: result.totalHours, warnings: result.warnings })
  } catch (err) {
    console.error('Admin notification email failed:', err.message)
  }

  sendJson(res, 201, { ok: true, request: created, warnings: result.warnings })
})
