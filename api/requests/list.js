import { getStorage } from '../_lib/storage.js'
import { requireActiveSession } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'
import { filterRequestsForEmployee, recomputeRequestWarnings, recomputeChangeWarnings } from '../../src/timeoff/rules.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' })

  const { session, employee, storage } = await requireActiveSession(req, getStorage, undefined) // either role may call this; scope differs below

  if (session.role === 'admin') {
    const all = await storage.listAllRequests()
    const allEmployees = await storage.listEmployees()
    const byEmployee = new Map(allEmployees.map((e) => [e.id, e]))
    // Bryson never saw the short-notice/tenure/over-balance warnings the
    // employee saw at submission time — they aren't persisted anywhere, so
    // recompute them here for every still-pending request and attach them.
    const withWarnings = all.map((r) => {
      const forEmployee = byEmployee.get(r.employeeId)
      if (!forEmployee) return r
      const otherRequestsForEmployee = all.filter((x) => x.employeeId === r.employeeId)
      if (r.status === 'pending') {
        return { ...r, warnings: recomputeRequestWarnings({ request: r, employee: forEmployee, otherRequestsForEmployee }) }
      }
      if (r.status === 'approved' && r.pendingChange) {
        return { ...r, changeWarnings: recomputeChangeWarnings({ request: r, employee: forEmployee, otherRequestsForEmployee }) }
      }
      return r
    })
    return sendJson(res, 200, { ok: true, requests: withWarnings })
  }

  // Employee role: server-enforced isolation. Even though
  // listRequestsForEmployee already scopes the DB query to this employee,
  // filterRequestsForEmployee is applied again as a defense-in-depth check
  // using the exact same tested function the isolation guarantee rests on.
  const own = await storage.listRequestsForEmployee(employee.id)
  const scoped = filterRequestsForEmployee(own, employee.id)
  sendJson(res, 200, { ok: true, requests: scoped })
})
