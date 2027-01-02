import { getStorage } from '../_lib/storage.js'
import { requireRole, assertCsrf, hashPassword } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'
import crypto from 'node:crypto'

export default withErrorHandling(async (req, res) => {
  const session = requireRole(req, 'admin')
  const storage = await getStorage()

  if (req.method === 'GET') {
    const employees = await storage.listEmployees()
    // Never return password_hash to the client.
    return sendJson(res, 200, { ok: true, employees: employees.map(({ password_hash, ...rest }) => rest) })
  }

  assertCsrf(req)
  const { action } = req.body || {}

  if (req.method === 'POST' && action === 'create') {
    const { username, displayName, email, hireDate, ptoBalanceHours, sickBalanceHours, balancesAsOf } = req.body
    const tempPassword = crypto.randomBytes(9).toString('base64url')
    const passwordHash = await hashPassword(tempPassword)
    const employee = await storage.createEmployee({
      username,
      passwordHash,
      displayName,
      email,
      role: 'employee',
      hireDate,
      ptoBalanceHours: ptoBalanceHours ?? 0,
      sickBalanceHours: sickBalanceHours ?? 0,
      balancesAsOf,
    })
    // Returned once, here, so Bryson can hand it to the employee; it is
    // never logged and never emailed in plaintext.
    return sendJson(res, 201, { ok: true, employee: { id: employee.id, username: employee.username }, temporaryPassword: tempPassword })
  }

  if (req.method === 'POST' && action === 'deactivate') {
    await storage.setEmployeeActive(req.body.employeeId, false)
    return sendJson(res, 200, { ok: true })
  }

  if (req.method === 'POST' && action === 'reset-password') {
    const tempPassword = crypto.randomBytes(9).toString('base64url')
    const passwordHash = await hashPassword(tempPassword)
    await storage.setEmployeePasswordHash(req.body.employeeId, passwordHash)
    return sendJson(res, 200, { ok: true, temporaryPassword: tempPassword })
  }

  sendJson(res, 400, { error: 'unknown_action' })
})
