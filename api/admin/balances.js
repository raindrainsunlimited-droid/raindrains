import { getStorage } from '../_lib/storage.js'
import { requireRole, assertCsrf } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })
  requireRole(req, 'admin')
  assertCsrf(req)

  const { employeeId, ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate } = req.body || {}
  if (!employeeId) return sendJson(res, 400, { error: 'missing_employee_id' })

  const storage = await getStorage()
  await storage.setEmployeeBalances(employeeId, { ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate })
  sendJson(res, 200, { ok: true })
})
