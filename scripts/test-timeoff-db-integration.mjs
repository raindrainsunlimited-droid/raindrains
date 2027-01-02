// Real database-path integration test, using PGlite (an embeddable,
// in-memory Postgres) instead of mocks, AND driving the actual HTTP
// handler functions under /api (not just the storage/rules layer
// directly) - this is what the previous version of this test did not do,
// which is how bugs #1/#4/#5 in the first review round made it through.
//
// PGlite genuinely has `gen_random_uuid()` built in (verified directly: it
// works with no extension at all) - only the `pgcrypto` EXTENSION wrapper
// is unavailable. So the schema runs completely unmodified here except for
// stripping the `CREATE EXTENSION pgcrypto` line, and there is no
// JS-side UUID-generation workaround anywhere in this file.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { __setTestStoragePool } from '../api/_lib/storage.js'
import { hashPassword } from '../api/_lib/auth.js'

process.env.SESSION_SECRET = 'test-only-session-secret-do-not-use-for-real'
// RESEND_API_KEY / ADMIN_NOTIFY_EMAIL / FROM_EMAIL are deliberately left
// unset: create.js/decide.js's email step then throws NotConfiguredError
// internally (no network call attempted) and is caught+logged exactly as
// it would be in a real "not set up yet" deployment - nothing to fake here.

const loginHandler = (await import('../api/auth/login.js')).default
const logoutHandler = (await import('../api/auth/logout.js')).default
const changePasswordHandler = (await import('../api/auth/change-password.js')).default
const meHandler = (await import('../api/me.js')).default
const createRequestHandler = (await import('../api/requests/create.js')).default
const listRequestsHandler = (await import('../api/requests/list.js')).default
const decideRequestHandler = (await import('../api/requests/decide.js')).default
const changeRequestHandler = (await import('../api/requests/change.js')).default
const decideChangeHandler = (await import('../api/requests/decide-change.js')).default
const employeesHandler = (await import('../api/admin/employees.js')).default
const balancesHandler = (await import('../api/admin/balances.js')).default

let failures = 0
function check(name, fn) {
  return (async () => {
    try {
      await fn()
      console.log(`ok - ${name}`)
    } catch (err) {
      failures++
      console.error(`FAIL - ${name}`)
      console.error(err)
    }
  })()
}

const db = new PGlite()
const rawSchema = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8')
await db.exec(rawSchema.replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/, ''))
__setTestStoragePool(db)

// ---- minimal req/res harness for the real Vercel-style handlers --------

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    json: undefined,
    status(code) {
      res.statusCode = code
      return res
    },
    setHeader(name, value) {
      res.headers[name] = value
      return res
    },
    send(body) {
      res.body = body
      try {
        res.json = JSON.parse(body)
      } catch {
        res.json = undefined
      }
      return res
    },
  }
  return res
}

function makeReq({ method, body, cookieHeader, csrfToken, ip }) {
  const headers = { cookie: cookieHeader || '' }
  if (csrfToken) headers['x-csrf-token'] = csrfToken
  if (ip) headers['x-forwarded-for'] = ip
  return { method, body: body || {}, headers, socket: { remoteAddress: ip || '127.0.0.1' } }
}

// Simulates one browser's cookie jar across requests: captures Set-Cookie
// from each response, re-sends the current jar's Cookie header on the next
// request, and tracks the csrfToken the server handed back at login.
class Browser {
  constructor() {
    this.jar = new Map()
    this.csrfToken = null
  }
  _applySetCookie(setCookieHeader) {
    if (!setCookieHeader) return
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader]
    for (const raw of list) {
      const [pair] = raw.split(';')
      const idx = pair.indexOf('=')
      if (idx === -1) continue
      this.jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim())
    }
  }
  _cookieHeader() {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }
  async call(handler, { method = 'GET', body, ip, skipCsrf = false } = {}) {
    const req = makeReq({ method, body, cookieHeader: this._cookieHeader(), csrfToken: skipCsrf ? undefined : this.csrfToken, ip })
    const res = makeRes()
    await handler(req, res)
    this._applySetCookie(res.headers['Set-Cookie'])
    if (res.json && res.json.csrfToken) this.csrfToken = res.json.csrfToken
    return res
  }
}

// Creates a fresh employee, logs them in through the real handlers, and
// clears the forced-password-change gate, returning a ready-to-use Browser
// plus the employee's id. Used by the sick-leave change/cancel tests below
// so each scenario gets an isolated employee with no leftover requests or
// balance history from earlier checks.
async function setupFreshEmployee(username, displayName, { sickBalanceHours = 40, ptoBalanceHours = 0, balancesAsOf = '2020-01-01' } = {}) {
  const { getStorage } = await import('../api/_lib/storage.js')
  const storage = await getStorage()
  const employee = await storage.createEmployee({
    username, passwordHash: await hashPassword(`${username}-temp-pw-001`), displayName, email: `${username}@example.com`,
    role: 'employee', hireDate: '2020-01-01', ptoBalanceHours, sickBalanceHours, balancesAsOf,
  })
  const browser = new Browser()
  await browser.call(loginHandler, { method: 'POST', body: { username, password: `${username}-temp-pw-001` } })
  await browser.call(changePasswordHandler, { method: 'POST', body: { newPassword: `${username}-real-password-999` } })
  return { browser, employeeId: employee.id }
}

// ---------------------------------------------------------------------

let adminId, empAId, empBId

await check('bootstrap: create admin + two employees directly via storage (setup, not the bug under test)', async () => {
  const { getStorage } = await import('../api/_lib/storage.js')
  const storage = await getStorage()
  const admin = await storage.createEmployee({
    username: 'bryson', passwordHash: await hashPassword('admin-temp-pw-001'), displayName: 'Bryson', email: 'bryson@example.com',
    role: 'admin', hireDate: '2020-01-01', ptoBalanceHours: 0, sickBalanceHours: 0, balancesAsOf: '2020-01-01',
  })
  const empA = await storage.createEmployee({
    username: 'alice', passwordHash: await hashPassword('alice-temp-pw-001'), displayName: 'Alice A', email: 'alice@example.com',
    role: 'employee', hireDate: '2026-01-01', ptoBalanceHours: 40, sickBalanceHours: 40, balancesAsOf: '2026-01-06',
  })
  const empB = await storage.createEmployee({
    username: 'bob', passwordHash: await hashPassword('bob-temp-pw-001'), displayName: 'Bob B', email: 'bob@example.com',
    role: 'employee', hireDate: '2026-01-01', ptoBalanceHours: 40, sickBalanceHours: 40, balancesAsOf: '2026-01-06',
  })
  adminId = admin.id
  empAId = empA.id
  empBId = empB.id
})

const adminBrowser = new Browser()
const aliceBrowser = new Browser()
const bobBrowser = new Browser()

await check('login: admin and both employees can sign in via the real /api/auth/login handler', async () => {
  const r1 = await adminBrowser.call(loginHandler, { method: 'POST', body: { username: 'bryson', password: 'admin-temp-pw-001' } })
  assert.equal(r1.statusCode, 200)
  assert.equal(r1.json.role, 'admin')
  const r2 = await aliceBrowser.call(loginHandler, { method: 'POST', body: { username: 'alice', password: 'alice-temp-pw-001' } })
  assert.equal(r2.statusCode, 200)
  const r3 = await bobBrowser.call(loginHandler, { method: 'POST', body: { username: 'bob', password: 'bob-temp-pw-001' } })
  assert.equal(r3.statusCode, 200)

  // Every account (admin included) is created with mustChangePassword=true
  // - the admin must clear that same gate before any other admin route
  // will accept it, same as bootstrap-timeoff-admin.mjs's own doc comment
  // says for a freshly-bootstrapped admin.
  const changed = await adminBrowser.call(changePasswordHandler, { method: 'POST', body: { newPassword: 'admin-real-password-999' } })
  assert.equal(changed.statusCode, 200)
})

await check('forced password change blocks other routes until changed (bug #9 regression, via the real handlers)', async () => {
  const blocked = await aliceBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'pto', startDate: '2027-03-01', endDate: '2027-03-01', hoursPerDay: 8 } })
  assert.equal(blocked.statusCode, 403)
  assert.equal(blocked.json.error, 'must_change_password')

  const meStillWorks = await aliceBrowser.call(meHandler, { method: 'GET' })
  assert.equal(meStillWorks.statusCode, 200, '/api/me must stay reachable even while mustChangePassword is true')
  assert.equal(meStillWorks.json.me.mustChangePassword, true)

  const changed = await aliceBrowser.call(changePasswordHandler, { method: 'POST', body: { newPassword: 'alice-real-password-999' } })
  assert.equal(changed.statusCode, 200)

  // sick, not pto: this is only proving the gate is lifted, and a leftover
  // pending PTO request here would pollute the PTO-balance math the
  // end-to-end test below depends on.
  const nowAllowed = await aliceBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-03-01', endDate: '2027-03-01', hoursPerDay: 8 } })
  assert.notEqual(nowAllowed.statusCode, 403)

  for (const uname of ['bob']) {
    const b = uname === 'bob' ? bobBrowser : null
    const c = await b.call(changePasswordHandler, { method: 'POST', body: { newPassword: 'bob-real-password-999' } })
    assert.equal(c.statusCode, 200)
  }
})

await check('an employee session is refused on an admin-only route (bug: missing role enforcement)', async () => {
  const res = await aliceBrowser.call(employeesHandler, { method: 'GET' })
  assert.equal(res.statusCode, 401, 'an employee session must not be able to list all employees, an admin-only route')
})

await check('one employee cannot see another employee\'s requests through the real /api/requests/list endpoint (cross-employee isolation)', async () => {
  await aliceBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-03-15', endDate: '2027-03-15', hoursPerDay: 4 } })
  await bobBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-03-16', endDate: '2027-03-16', hoursPerDay: 4 } })

  const aliceList = await aliceBrowser.call(listRequestsHandler, { method: 'GET' })
  assert.equal(aliceList.statusCode, 200)
  assert.ok(aliceList.json.requests.every((r) => r.employeeId === empAId), "Alice's /api/requests/list must never include Bob's requests")
  assert.ok(aliceList.json.requests.length >= 1)

  const bobList = await bobBrowser.call(listRequestsHandler, { method: 'GET' })
  assert.ok(bobList.json.requests.every((r) => r.employeeId === empBId), "Bob's /api/requests/list must never include Alice's requests")

  const adminList = await adminBrowser.call(listRequestsHandler, { method: 'GET' })
  assert.equal(adminList.statusCode, 200)
  assert.ok(adminList.json.requests.length >= 2, 'admin sees every request across employees')
})

await check('old session is refused after a password reset (bug #8 regression, via real handlers)', async () => {
  const staleBrowser = new Browser()
  const loginRes = await staleBrowser.call(loginHandler, { method: 'POST', body: { username: 'bob', password: 'bob-real-password-999' } })
  assert.equal(loginRes.statusCode, 200)
  const worksBefore = await staleBrowser.call(meHandler, { method: 'GET' })
  assert.equal(worksBefore.statusCode, 200)

  const resetRes = await adminBrowser.call(employeesHandler, { method: 'POST', body: { action: 'reset-password', employeeId: empBId } })
  assert.equal(resetRes.statusCode, 200)
  assert.ok(resetRes.json.temporaryPassword)

  const staleAfterReset = await staleBrowser.call(meHandler, { method: 'GET' })
  assert.equal(staleAfterReset.statusCode, 401, "Bob's old session cookie must be rejected immediately after his password is reset, not just after 12 hours")

  // Re-sign-in with the new temp password, then force the change again so
  // later checks that expect Bob to be past the forced-change gate still
  // hold - mirrors what the real admin/employee would actually do next.
  bobBrowser.jar.clear()
  bobBrowser.csrfToken = null
  await bobBrowser.call(loginHandler, { method: 'POST', body: { username: 'bob', password: resetRes.json.temporaryPassword } })
  await bobBrowser.call(changePasswordHandler, { method: 'POST', body: { newPassword: 'bob-real-password-again-999' } })
})

await check('old session is refused after deactivation (bug #8 regression, via real handlers)', async () => {
  const staleBrowser = new Browser()
  await staleBrowser.call(loginHandler, { method: 'POST', body: { username: 'bob', password: 'bob-real-password-again-999' } })
  const worksBefore = await staleBrowser.call(meHandler, { method: 'GET' })
  assert.equal(worksBefore.statusCode, 200)

  const deactivateRes = await adminBrowser.call(employeesHandler, { method: 'POST', body: { action: 'deactivate', employeeId: empBId } })
  assert.equal(deactivateRes.statusCode, 200)

  const staleAfterDeactivate = await staleBrowser.call(meHandler, { method: 'GET' })
  assert.equal(staleAfterDeactivate.statusCode, 401, "a deactivated employee's existing session must be rejected immediately")

  // Reactivate so Bob doesn't stay locked out for the rest of this file.
  await adminBrowser.call(employeesHandler, { method: 'POST', body: { action: 'reactivate', employeeId: empBId } })
})

// ---- the balance-cutoff rewrite (item #1) - exact scenarios Business Brain ran ----

await check('balance cutoff #1: 40h stored, Feb 8-12 PTO (40h, all workdays) approved Jan 5, balancesAsOf Jan 6 -> available is 0', async () => {
  const { computeAvailableBalance, buildApprovedDays } = await import('../src/timeoff/rules.js')
  const req = { id: 'r1', type: 'pto', status: 'approved', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8, totalHours: 40, approvedDays: buildApprovedDays('2027-02-08', '2027-02-12', 8, '2027-01-05T12:00:00.000Z') }
  const available = computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [req], type: 'pto', balancesAsOf: '2027-01-06' })
  assert.equal(available, 0)
})

await check('balance cutoff #2: pending 16h shows 24h available; approving it the same day (leave still in the future) must still show 24h, not jump back to 40h', async () => {
  const { computeAvailableBalance, buildApprovedDays } = await import('../src/timeoff/rules.js')
  const pendingReq = { id: 'r2', type: 'pto', status: 'pending', startDate: '2027-06-01', endDate: '2027-06-02', hoursPerDay: 8, totalHours: 16 }
  const beforeApproval = computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [pendingReq], type: 'pto', balancesAsOf: '2027-01-06' })
  assert.equal(beforeApproval, 24)

  // decided same day as balancesAsOf
  const approvedSameDay = { ...pendingReq, status: 'approved', approvedDays: buildApprovedDays('2027-06-01', '2027-06-02', 8, '2027-01-06T18:00:00.000Z') }
  const afterApproval = computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [approvedSameDay], type: 'pto', balancesAsOf: '2027-01-06' })
  assert.equal(afterApproval, 24, 'approving a future-dated request must not un-reserve its hours just because it was decided on/before the cutoff')
})

await check('balance cutoff #3: 8h taken Jan 4, approved Dec 15, balance updated to 32 as of Jan 6 -> stays 32', async () => {
  const { computeAvailableBalance, buildApprovedDays } = await import('../src/timeoff/rules.js')
  const req = { id: 'r3', type: 'pto', status: 'approved', startDate: '2027-01-04', endDate: '2027-01-04', hoursPerDay: 8, totalHours: 8, approvedDays: buildApprovedDays('2027-01-04', '2027-01-04', 8, '2026-12-15T12:00:00.000Z') }
  const available = computeAvailableBalance({ storedBalanceHours: 32, otherRequests: [req], type: 'pto', balancesAsOf: '2027-01-06' })
  assert.equal(available, 32, 'a day already taken AND decided before the cutoff is assumed already baked into the 32h Bryson typed in')
})

await check('balance cutoff #4: Jan 5-8 (Mon-Thu) request, balancesAsOf Jan 6, decided on/before the cutoff -> counts only Jan 7-8 (2 workdays), not all 4', async () => {
  const { computeAvailableBalance, buildApprovedDays } = await import('../src/timeoff/rules.js')
  // 2027-01-05 is a Tuesday in this test's calendar; what matters is only
  // that all 4 days are Mon-Fri (no weekend in range), per the scenario.
  const req = { id: 'r4', type: 'pto', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-08', hoursPerDay: 8, totalHours: 32, approvedDays: buildApprovedDays('2027-01-05', '2027-01-08', 8, '2027-01-05T09:00:00.000Z') }
  const available = computeAvailableBalance({ storedBalanceHours: 100, otherRequests: [req], type: 'pto', balancesAsOf: '2027-01-06' })
  assert.equal(available, 100 - 2 * 8, 'only Jan 7 and Jan 8 (strictly after the Jan 6 cutoff) should count; Jan 5-6 are assumed already reflected since this was decided before the cutoff')
})

await check('balance cutoff #5: sick leave for Jan 5, approved Jan 7, balancesAsOf Jan 6 -> still counts Jan 5 (decided AFTER the cutoff rescues an on/before leave day)', async () => {
  const { computeAvailableBalance, buildApprovedDays } = await import('../src/timeoff/rules.js')
  const req = { id: 'r5', type: 'sick', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-05', hoursPerDay: 8, totalHours: 8, approvedDays: buildApprovedDays('2027-01-05', '2027-01-05', 8, '2027-01-07T09:00:00.000Z') }
  const available = computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [req], type: 'sick', balancesAsOf: '2027-01-06' })
  assert.equal(available, 32, 'Jan 5 is on/before the cutoff, but it was decided AFTER the cutoff, so balancesAsOf=32 could not have reflected it yet')
})

await check('balance cutoff: denied requests never count, regardless of dates', async () => {
  const { computeAvailableBalance } = await import('../src/timeoff/rules.js')
  const req = { id: 'r6', type: 'pto', status: 'denied', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8, totalHours: 40 }
  const available = computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [req], type: 'pto', balancesAsOf: '2027-01-06' })
  assert.equal(available, 40)
})

await check('balance cutoff: missing balancesAsOf counts everything (no cutoff at all)', async () => {
  const { computeAvailableBalance, buildApprovedDays } = await import('../src/timeoff/rules.js')
  const req = { id: 'r7', type: 'pto', status: 'approved', startDate: '2027-02-08', endDate: '2027-02-08', hoursPerDay: 8, totalHours: 8, approvedDays: buildApprovedDays('2027-02-08', '2027-02-08', 8, '2020-01-01T00:00:00.000Z') }
  const available = computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [req], type: 'pto', balancesAsOf: null })
  assert.equal(available, 32)
})

// ---- end-to-end: a real approval through the HTTP handlers actually moves the available balance correctly ----

await check('end-to-end via real handlers: admin sets a balance-as-of cutoff, approves a pre-cutoff request, available balance reflects the new rule (not the old decided-date rule)', async () => {
  const setRes = await adminBrowser.call(balancesHandler, { method: 'POST', body: { employeeId: empAId, ptoBalanceHours: 40, sickBalanceHours: 40, balancesAsOf: '2027-01-06' } })
  assert.equal(setRes.statusCode, 200)

  const createRes = await aliceBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'pto', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8 } })
  assert.equal(createRes.statusCode, 201)
  assert.equal(createRes.json.request.totalHours, 40)

  const approveRes = await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId: createRes.json.request.id, decision: 'approved' } })
  assert.equal(approveRes.statusCode, 200)

  const { getStorage } = await import('../api/_lib/storage.js')
  const { computeAvailableBalance, filterRequestsForEmployee } = await import('../src/timeoff/rules.js')
  const storage = await getStorage()
  const employee = await storage.getEmployeeById(empAId)
  const all = await storage.listAllRequests()
  const own = filterRequestsForEmployee(all, empAId)
  const available = computeAvailableBalance({ storedBalanceHours: employee.ptoBalanceHours, otherRequests: own, type: 'pto', balancesAsOf: employee.balancesAsOf })
  assert.equal(available, 0, 'Feb 8-12 is entirely after the Jan 6 cutoff, so the full 40h must be subtracted - this is exactly the case Business Brain found broken')
})

// ---- sick-leave change/cancel workflow, via the real HTTP handlers ----
// All date ranges below are sub-ranges of 2027-02-08..2027-02-12 (confirmed
// Mon-Fri, per the balance-cutoff scenarios above) or the following week
// 2027-02-15..2027-02-19 (same weekday pattern, 7 days later), so every
// range used here is guaranteed to contain no weekend.

await check('sick change: a still-PENDING request is updated in place directly, no approval gate', async () => {
  const { browser, employeeId } = await setupFreshEmployee('carol', 'Carol C')
  const created = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-15', endDate: '2027-02-16', hoursPerDay: 8 } })
  assert.equal(created.statusCode, 201)
  assert.equal(created.json.request.status, 'pending')
  assert.equal(created.json.request.totalHours, 16)

  const changed = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId: created.json.request.id, startDate: '2027-02-15', endDate: '2027-02-17', hoursPerDay: 8 } })
  assert.equal(changed.statusCode, 200)
  assert.equal(changed.json.status, 'updated')
  assert.equal(changed.json.request.status, 'pending', 'still pending - a change to a not-yet-decided request needs no approval')
  assert.equal(changed.json.request.endDate, '2027-02-17')
  assert.equal(changed.json.request.totalHours, 24)
})

await check('sick change: extending an APPROVED request proposes a change while the original approval stays fully in effect; denying it discards the proposal untouched; approving it applies it and records per-day approvals', async () => {
  const { browser: danaBrowser, employeeId } = await setupFreshEmployee('dana', 'Dana D')
  const created = await danaBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-15', endDate: '2027-02-16', hoursPerDay: 8 } })
  const requestId = created.json.request.id
  const approved = await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId, decision: 'approved' } })
  assert.equal(approved.statusCode, 200)

  const proposed = await danaBrowser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-15', endDate: '2027-02-18', hoursPerDay: 8 } })
  assert.equal(proposed.statusCode, 200)
  assert.equal(proposed.json.status, 'change_pending')
  assert.equal(proposed.json.request.status, 'approved', 'the original approval stays in effect while the change is pending')
  assert.equal(proposed.json.request.startDate, '2027-02-15', 'current approved dates are untouched by a pending proposal')
  assert.equal(proposed.json.request.endDate, '2027-02-16')
  assert.equal(proposed.json.request.pendingChange.totalHours, 32)

  const secondProposal = await danaBrowser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-15', endDate: '2027-02-19', hoursPerDay: 8 } })
  assert.equal(secondProposal.statusCode, 409, 'only one change can be pending on a request at a time')

  // Admin sees it on the real /api/requests/list endpoint with flags attached.
  const adminList = await adminBrowser.call(listRequestsHandler, { method: 'GET' })
  const seen = adminList.json.requests.find((r) => r.id === requestId)
  assert.ok(seen.pendingChange, 'admin list must surface the pending change')
  assert.ok(Array.isArray(seen.changeWarnings), 'admin list must attach recomputed warnings for the pending change')

  const denied = await adminBrowser.call(decideChangeHandler, { method: 'POST', body: { requestId, decision: 'denied' } })
  assert.equal(denied.statusCode, 200)
  assert.equal(denied.json.request.pendingChange, null)
  assert.equal(denied.json.request.startDate, '2027-02-15', 'denying a change must leave the original approval completely untouched')
  assert.equal(denied.json.request.endDate, '2027-02-16')

  const reproposed = await danaBrowser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-15', endDate: '2027-02-18', hoursPerDay: 8 } })
  assert.equal(reproposed.statusCode, 200, 'a new proposal is allowed again now that the previous one was decided')

  const applied = await adminBrowser.call(decideChangeHandler, { method: 'POST', body: { requestId, decision: 'approved' } })
  assert.equal(applied.statusCode, 200)
  assert.equal(applied.json.request.status, 'approved')
  assert.equal(applied.json.request.startDate, '2027-02-15')
  assert.equal(applied.json.request.endDate, '2027-02-18')
  assert.equal(applied.json.request.totalHours, 32)
  assert.equal(applied.json.request.pendingChange, null)
  assert.equal(applied.json.request.approvedDays.length, 4, 'one per-day entry per Mon-Fri workday in the amended range (Feb 15-18)')
  const day15 = applied.json.request.approvedDays.find((d) => d.date === '2027-02-15')
  const day18 = applied.json.request.approvedDays.find((d) => d.date === '2027-02-18')
  assert.ok(day15 && day15.approvedAt, 'Feb 15 (part of the original approval) keeps its own approvedAt')
  assert.ok(day18 && day18.approvedAt, 'Feb 18 (newly added by this change) gets its own approvedAt, independent of Feb 15')
})

await check('sick change: a day already on/before balancesAsOf cannot be removed by shortening, but extending past it is still fine', async () => {
  const { browser, employeeId } = await setupFreshEmployee('erin', 'Erin E', { balancesAsOf: '2027-02-10' }) // locks Feb 8, 9, 10
  const created = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-08', endDate: '2027-02-10', hoursPerDay: 8 } })
  const requestId = created.json.request.id
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId, decision: 'approved' } })

  const shortened = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-08', endDate: '2027-02-09', hoursPerDay: 8 } })
  assert.equal(shortened.statusCode, 400, 'dropping Feb 10 (locked, on/before balancesAsOf) must be refused')
  assert.equal(shortened.json.error, 'change_not_allowed')

  const extended = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8 } })
  assert.equal(extended.statusCode, 200, 'extending forward (keeping every locked day) must still be allowed')
})

await check('sick change: cancelling a request with a locked day is refused; cancelling one with no locked days is allowed end to end', async () => {
  const { browser, employeeId } = await setupFreshEmployee('frank', 'Frank F', { balancesAsOf: '2027-02-09' }) // locks Feb 8, 9 only

  const lockedReq = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-08', endDate: '2027-02-09', hoursPerDay: 8 } })
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId: lockedReq.json.request.id, decision: 'approved' } })
  const blockedCancel = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId: lockedReq.json.request.id, isCancellation: true } })
  assert.equal(blockedCancel.statusCode, 400)

  const freeReq = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-11', endDate: '2027-02-12', hoursPerDay: 8 } }) // entirely after the cutoff
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId: freeReq.json.request.id, decision: 'approved' } })
  const allowedCancel = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId: freeReq.json.request.id, isCancellation: true } })
  assert.equal(allowedCancel.statusCode, 200)
  assert.equal(allowedCancel.json.status, 'change_pending')

  const applied = await adminBrowser.call(decideChangeHandler, { method: 'POST', body: { requestId: freeReq.json.request.id, decision: 'approved' } })
  assert.equal(applied.json.request.status, 'cancelled')
})

await check('sick change: authorization is enforced server-side - one employee cannot change another\'s request, and PTO requests have no change workflow at all', async () => {
  const { browser: carolBrowser, employeeId: carolId } = await setupFreshEmployee('grace', 'Grace G')
  const { browser: henryBrowser } = await setupFreshEmployee('henry', 'Henry H')

  const carolsRequest = await carolBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-15', endDate: '2027-02-15', hoursPerDay: 8 } })
  const crossAttempt = await henryBrowser.call(changeRequestHandler, { method: 'POST', body: { requestId: carolsRequest.json.request.id, isCancellation: true } })
  assert.equal(crossAttempt.statusCode, 404, 'Henry must never be able to act on Grace\'s request just by supplying its id')

  const ptoRequest = await carolBrowser.call(createRequestHandler, { method: 'POST', body: { type: 'pto', startDate: '2027-02-16', endDate: '2027-02-16', hoursPerDay: 8 } })
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId: ptoRequest.json.request.id, decision: 'approved' } })
  const ptoChangeAttempt = await carolBrowser.call(changeRequestHandler, { method: 'POST', body: { requestId: ptoRequest.json.request.id, isCancellation: true } })
  assert.equal(ptoChangeAttempt.statusCode, 400)
  assert.equal(ptoChangeAttempt.json.error, 'pto_has_no_change_workflow')
})

await check('sick change: two sequential approved changes each persist their own per-day approvedAt (bug #3), via the real handlers', async () => {
  const { browser, employeeId } = await setupFreshEmployee('ivy', 'Ivy I')
  const created = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-15', endDate: '2027-02-15', hoursPerDay: 8 } })
  const requestId = created.json.request.id
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId, decision: 'approved' } })

  await browser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-15', endDate: '2027-02-16', hoursPerDay: 8 } })
  const afterChange1 = await adminBrowser.call(decideChangeHandler, { method: 'POST', body: { requestId, decision: 'approved' } })
  assert.equal(afterChange1.json.request.approvedDays.length, 2)

  await browser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-15', endDate: '2027-02-17', hoursPerDay: 8 } })
  const afterChange2 = await adminBrowser.call(decideChangeHandler, { method: 'POST', body: { requestId, decision: 'approved' } })
  assert.equal(afterChange2.json.request.approvedDays.length, 3, 'Feb 15, 16, and 17 must all be present after two successive approved changes')

  const day15 = afterChange1.json.request.approvedDays.find((d) => d.date === '2027-02-15')
  const day15After = afterChange2.json.request.approvedDays.find((d) => d.date === '2027-02-15')
  assert.equal(day15After.approvedAt, day15.approvedAt, "Feb 15's approvedAt from the FIRST approval must survive the SECOND change completely untouched")

  const day16AfterChange1 = afterChange1.json.request.approvedDays.find((d) => d.date === '2027-02-16')
  const day16AfterChange2 = afterChange2.json.request.approvedDays.find((d) => d.date === '2027-02-16')
  assert.equal(day16AfterChange2.approvedAt, day16AfterChange1.approvedAt, "Feb 16's approvedAt from change 1 must survive change 2 untouched - this is exactly what the old single changeDecidedAt field could not do")
})

await check('sick change: altering hours-per-day on an already-locked day is refused, even when every day is still present (bug #5)', async () => {
  const { browser, employeeId } = await setupFreshEmployee('jack', 'Jack J', { balancesAsOf: '2027-02-09' }) // locks Feb 8, 9
  const created = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-08', endDate: '2027-02-09', hoursPerDay: 8 } })
  const requestId = created.json.request.id
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId, decision: 'approved' } })

  const hoursChange = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-08', endDate: '2027-02-09', hoursPerDay: 4 } })
  assert.equal(hoursChange.statusCode, 400, 'every locked day is still present, but at a different hoursPerDay - must still be refused')
  assert.equal(hoursChange.json.error, 'change_not_allowed')
})

await check('overlappingRequests via /api/requests/create: a new request overlapping a pending sibling is flagged; one overlapping only a cancelled sibling is not (bugs #4 and #6)', async () => {
  const { browser, employeeId } = await setupFreshEmployee('kate', 'Kate K')
  const first = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-03-08', endDate: '2027-03-09', hoursPerDay: 8 } })
  assert.equal(first.json.warnings.length, 0, 'the very first request has nothing to overlap yet')

  const overlapping = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'pto', startDate: '2027-03-09', endDate: '2027-03-10', hoursPerDay: 8 } })
  assert.equal(overlapping.statusCode, 201, 'an overlap is a warning, not a hard block')
  assert.ok(overlapping.json.warnings.some((w) => /overlaps/i.test(w)), 'a new request overlapping a still-pending sibling must be flagged (bug #6 - this was never checked at all before)')

  await browser.call(changeRequestHandler, { method: 'POST', body: { requestId: first.json.request.id, isCancellation: true } })
  const afterCancel = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-03-08', endDate: '2027-03-08', hoursPerDay: 8 } })
  assert.ok(
    !afterCancel.json.warnings.some((w) => /overlaps/i.test(w)),
    'a cancelled sibling must never count as an overlap (bug #4) - note the still-pending 2nd request above does still legitimately overlap Mar 9, so this checks Mar 8 specifically, which only the now-cancelled first request ever touched'
  )
})

await check('withdrawing a pending request loses a true race against Bryson deciding it first (bug #7)', async () => {
  const { browser, employeeId } = await setupFreshEmployee('liam', 'Liam L')
  const created = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-03-15', endDate: '2027-03-15', hoursPerDay: 8 } })
  const requestId = created.json.request.id

  // Bryson approves it first...
  const decided = await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId, decision: 'approved' } })
  assert.equal(decided.statusCode, 200)

  // ...so the employee's withdrawal, landing a moment later, must lose the
  // race rather than silently reporting success while the request is
  // actually still approved. Exercises the real storage guard directly -
  // the request is no longer 'pending' by the time this runs.
  const { getStorage } = await import('../api/_lib/storage.js')
  const storage = await getStorage()
  const lostRace = await storage.withdrawPendingRequest(requestId, employeeId)
  assert.equal(lostRace, null, 'withdrawPendingRequest must refuse once the request is no longer pending, not silently succeed')

  const stillApproved = await storage.getRequestById(requestId)
  assert.equal(stillApproved.status, 'approved', 'the approval must stand - the employee never actually won the race')
})

await check("re-approving a pending change is refused if Bryson's own balance update locked a day it would remove, in between (bug #8)", async () => {
  const { browser, employeeId } = await setupFreshEmployee('maya', 'Maya M', { balancesAsOf: '2020-01-01' }) // nothing locked yet
  const created = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-02-08', endDate: '2027-02-09', hoursPerDay: 8 } })
  const requestId = created.json.request.id
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId, decision: 'approved' } })

  // Employee proposes shortening to just Feb 8 (dropping Feb 9) - allowed
  // right now, since balancesAsOf is still 2020-01-01 and nothing is locked.
  const proposed = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-02-08', endDate: '2027-02-08', hoursPerDay: 8 } })
  assert.equal(proposed.statusCode, 200)

  // Bryson then runs payroll and updates balances with a cutoff that now
  // locks Feb 9 - the exact day the pending change would remove.
  await adminBrowser.call(balancesHandler, { method: 'POST', body: { employeeId, ptoBalanceHours: 0, sickBalanceHours: 40, balancesAsOf: '2027-02-09' } })

  const applyAttempt = await adminBrowser.call(decideChangeHandler, { method: 'POST', body: { requestId, decision: 'approved' } })
  assert.equal(applyAttempt.statusCode, 409, 'approving this change now must be refused - Feb 9 became locked after the change was proposed')
  assert.equal(applyAttempt.json.error, 'change_no_longer_allowed')

  const stillUnchanged = await (await import('../api/_lib/storage.js')).getStorage().then((s) => s.getRequestById(requestId))
  assert.equal(stillUnchanged.endDate, '2027-02-09', 'the unsafe change must not have been applied - the request is still its pre-change range')
  assert.ok(stillUnchanged.pendingChange, 'the proposal stays pending so Bryson can explicitly deny it (or the employee can drop it) rather than being silently discarded')

  // Denying it (rather than approving) always remains safe, regardless of
  // any balance update in between.
  const denyInstead = await adminBrowser.call(decideChangeHandler, { method: 'POST', body: { requestId, decision: 'denied' } })
  assert.equal(denyInstead.statusCode, 200)
})

await check('change on an approved request: the employee-facing warning uses NET NEW hours, not the full proposed total (followup bug #1)', async () => {
  // Exact repro: sick Jan 5-7 approved and paid, balances through Jan 7
  // with 16h stored. Extending to Jan 8 only needs 8 NEW hours (Jan 8
  // alone) - the old code compared the FULL proposed total (32h, covering
  // Jan 5-8) against the stored balance (16h) and wrongly warned, even
  // though Bryson's own recomputed view never did.
  const { browser, employeeId } = await setupFreshEmployee('nora', 'Nora N', { sickBalanceHours: 40, balancesAsOf: '2020-01-01' })
  const created = await browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-01-05', endDate: '2027-01-07', hoursPerDay: 8 } })
  const requestId = created.json.request.id
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId, decision: 'approved' } })
  // Payroll runs: Jan 5-7 (24h) is deducted, and the cutoff moves to Jan 7,
  // locking those same three days in, matching "16h stored" in the repro.
  await adminBrowser.call(balancesHandler, { method: 'POST', body: { employeeId, ptoBalanceHours: 0, sickBalanceHours: 16, balancesAsOf: '2027-01-07' } })

  const extended = await browser.call(changeRequestHandler, { method: 'POST', body: { requestId, startDate: '2027-01-05', endDate: '2027-01-08', hoursPerDay: 8 } })
  assert.equal(extended.statusCode, 200, 'extending by one day with only 8h of new hours against a 16h balance must be allowed')
  assert.equal(extended.json.status, 'change_pending')
  assert.ok(
    !extended.json.warnings.some((w) => /exceeds/i.test(w)),
    `must not warn using the full 32h total against the 16h balance - got warnings: ${JSON.stringify(extended.json.warnings)}`,
  )

  // Sanity check the other direction, on a separate employee entirely (so
  // nothing about the first employee's pending change above affects this
  // math): a change that genuinely needs more NET NEW hours than are
  // available must still be flagged.
  const other = await setupFreshEmployee('odell', 'Odell O', { sickBalanceHours: 16, balancesAsOf: '2020-01-01' })
  const created2 = await other.browser.call(createRequestHandler, { method: 'POST', body: { type: 'sick', startDate: '2027-03-01', endDate: '2027-03-01', hoursPerDay: 8 } })
  const requestId2 = created2.json.request.id
  await adminBrowser.call(decideRequestHandler, { method: 'POST', body: { requestId: requestId2, decision: 'approved' } })
  const overReach = await other.browser.call(changeRequestHandler, { method: 'POST', body: { requestId: requestId2, startDate: '2027-03-01', endDate: '2027-03-09', hoursPerDay: 8 } }) // 6 new workdays = 48h new, way over the remaining 16h
  assert.equal(overReach.statusCode, 200)
  assert.ok(overReach.json.warnings.some((w) => /exceeds/i.test(w)), 'a change that genuinely needs more than the available balance must still warn')
})

if (failures > 0) {
  console.error(`\n${failures} integration test(s) failed.`)
  process.exit(1)
}
console.log('\nAll PGlite-backed integration tests passed (including real HTTP handlers, not just storage/rules directly).')
await db.close()
