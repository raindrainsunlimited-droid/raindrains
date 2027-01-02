import { getStorage } from '../_lib/storage.js'
import { requireActiveSession } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' })
  const { storage } = await requireActiveSession(req, getStorage, 'admin', { csrf: true })

  const { employeeId, ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate } = req.body || {}
  if (!employeeId) return sendJson(res, 400, { error: 'missing_employee_id' })

  // hireDate may legitimately be omitted (storage.setEmployeeBalances
  // keeps the existing value via COALESCE in that case) — but when it IS
  // sent, this is also the only place Bryson can actually edit it.
  await storage.setEmployeeBalances(employeeId, { ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate })
  sendJson(res, 200, { ok: true })
})
