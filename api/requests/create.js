import { getStorage } from '../_lib/storage.js'
import { requireRole, assertCsrf } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'
import { validateRequest, computeAvailableBalance } from '../../src/timeoff/rules.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })

  // Always derive "who is this" from the verified session — never from the
  // request body — so an employee cannot submit a request as someone else.
  const session = requireRole(req, 'employee')
  assertCsrf(req)

  const { type, startDate, endDate, hoursPerDay } = req.body || {}
  const storage = await getStorage()
  const employee = await storage.getEmployeeById(session.subjectId)
  if (!employee) return sendJson(res, 404, { error: 'employee_not_found' })

  const existing = await storage.listRequestsForEmployee(employee.id)
  const storedBalanceHours = type === 'pto' ? employee.pto_balance_hours : employee.sick_balance_hours
  const availableBalanceHours = computeAvailableBalance({
    storedBalanceHours,
    otherRequests: existing.map((r) => ({ id: r.id, type: r.type, status: r.status, totalHours: r.total_hours })),
    type,
  })

  const result = validateRequest({
    type,
    startDate,
    endDate,
    hoursPerDay,
    submittedOn: new Date().toISOString().slice(0, 10),
    hireDate: employee.hire_date,
    availableBalanceHours,
  })

  if (!result.valid) return sendJson(res, 400, { error: 'invalid_request', errors: result.errors })

  const created = await storage.createRequest({
    employeeId: employee.id,
    type,
    startDate,
    endDate,
    hoursPerDay,
    totalHours: result.totalHours,
  })

  // Best-effort notification: a missing/misconfigured email setup should
  // not block the request itself from being recorded.
  try {
    const { sendNewRequestNotification } = await import('../_lib/email.js')
    await sendNewRequestNotification({ employeeName: employee.display_name, type, startDate, endDate, totalHours: result.totalHours })
  } catch (err) {
    console.error('Admin notification email failed:', err.message)
  }

  sendJson(res, 201, { ok: true, request: created, warnings: result.warnings })
})
