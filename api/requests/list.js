import { getStorage } from '../_lib/storage.js'
import { requireRole } from '../_lib/auth.js'
import { withErrorHandling, sendJson } from '../_lib/http.js'
import { filterRequestsForEmployee } from '../../src/timeoff/rules.js'

export default withErrorHandling(async (req, res) => {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' })

  const session = requireRole(req) // either role may call this; scope differs below
  const storage = await getStorage()

  if (session.role === 'admin') {
    const all = await storage.listAllRequests()
    return sendJson(res, 200, { ok: true, requests: all })
  }

  // Employee role: server-enforced isolation. Even though
  // listRequestsForEmployee already scopes the DB query to this employee,
  // filterRequestsForEmployee is applied again as a defense-in-depth check
  // using the exact same tested function the isolation guarantee rests on.
  const own = await storage.listRequestsForEmployee(session.subjectId)
  const scoped = filterRequestsForEmployee(own, session.subjectId)
  sendJson(res, 200, { ok: true, requests: scoped })
})
