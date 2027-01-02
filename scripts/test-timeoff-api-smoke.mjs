// Smoke tests for the /api handlers that CAN run without a real Vercel
// runtime, a real Postgres database, or a real email account — i.e. they
// verify the fail-closed behavior: with no env vars set, every handler
// must refuse cleanly (401/403/503) rather than crash or silently fall
// back to something insecure. They do NOT exercise the full login ->
// create-request -> approve flow, since that needs a real DATABASE_URL —
// that part can only be verified once deployed with real credentials.
// Run with: node scripts/test-timeoff-api-smoke.mjs
import assert from 'node:assert/strict'

// Force a clean slate regardless of the shell's ambient environment.
delete process.env.DATABASE_URL
delete process.env.SESSION_SECRET
delete process.env.RESEND_API_KEY
delete process.env.ADMIN_NOTIFY_EMAIL
delete process.env.FROM_EMAIL

let pass = 0
let fail = 0
function check(name, cond) {
  if (cond) pass++
  else {
    fail++
    console.error(`FAIL: ${name}`)
  }
}

function mockReqRes({ method = 'GET', body = {}, headers = {} } = {}) {
  const res = {
    statusCode: null,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    setHeader(k, v) {
      this.headers[k] = v
      return this
    },
    send(b) {
      this.body = b
      return this
    },
  }
  const req = { method, body, headers: { cookie: '', ...headers }, socket: { remoteAddress: '127.0.0.1' } }
  return { req, res }
}

const { default: login } = await import('../api/auth/login.js')
const { default: logout } = await import('../api/auth/logout.js')
const { default: createRequest } = await import('../api/requests/create.js')
const { default: listRequests } = await import('../api/requests/list.js')
const { default: decide } = await import('../api/requests/decide.js')
const { default: change } = await import('../api/requests/change.js')
const { default: decideChange } = await import('../api/requests/decide-change.js')
const { default: employees } = await import('../api/admin/employees.js')
const { default: balances } = await import('../api/admin/balances.js')
const { default: changePassword } = await import('../api/auth/change-password.js')
const { default: me } = await import('../api/me.js')

// --- login: no DATABASE_URL -> 503 not_configured, not a 500 crash ---
{
  const { req, res } = mockReqRes({ method: 'POST', body: { username: 'jdoe', password: 'x' } })
  await login(req, res)
  check('login with no DB configured returns 503', res.statusCode === 503)
  check('login 503 body mentions not_configured', JSON.parse(res.body).error === 'not_configured')
}

// --- login: wrong method -> 405 ---
{
  const { req, res } = mockReqRes({ method: 'GET' })
  await login(req, res)
  check('login GET returns 405', res.statusCode === 405)
}

// --- logout: always works (no storage needed), clears cookie ---
{
  const { req, res } = mockReqRes({ method: 'POST' })
  await logout(req, res)
  check('logout returns 200', res.statusCode === 200)
  check('logout clears the session cookie', /tof_session=;/.test(res.headers['Set-Cookie']))
}

// --- requests/create: SESSION_SECRET itself unset -> 503, not a crash,
//     and never treated as "no session = proceed anyway" ---
{
  const { req, res } = mockReqRes({ method: 'POST', body: { type: 'pto', startDate: '2027-01-01', endDate: '2027-01-01', hoursPerDay: 8 } })
  await createRequest(req, res)
  check('create-request with SESSION_SECRET unset returns 503 (fail closed on missing config)', res.statusCode === 503)
}

// From here on, SESSION_SECRET is configured, so the remaining checks
// isolate the "no session cookie presented" -> 401 behavior specifically.
process.env.SESSION_SECRET = 'test-only-secret-do-not-use-in-prod'
const { createSessionCookie } = await import('../api/_lib/auth.js')

// --- requests/create: session configured, but no cookie presented -> 401 ---
{
  const { req, res } = mockReqRes({ method: 'POST', body: { type: 'pto', startDate: '2027-01-01', endDate: '2027-01-01', hoursPerDay: 8 } })
  await createRequest(req, res)
  check('create-request with no session cookie returns 401', res.statusCode === 401)
}

// --- requests/list: no session -> 401 ---
{
  const { req, res } = mockReqRes({ method: 'GET' })
  await listRequests(req, res)
  check('list-requests with no session returns 401', res.statusCode === 401)
}

// --- requests/decide: no session -> 401 (never a bare email-link bypass) ---
{
  const { req, res } = mockReqRes({ method: 'POST', body: { requestId: '1', decision: 'approved' } })
  await decide(req, res)
  check('decide with no session returns 401', res.statusCode === 401)
}

// --- requests/change: no session -> 401 ---
{
  const { req, res } = mockReqRes({ method: 'POST', body: { requestId: '1', isCancellation: true } })
  await change(req, res)
  check('change with no session returns 401', res.statusCode === 401)
}

// --- requests/decide-change: no session -> 401 ---
{
  const { req, res } = mockReqRes({ method: 'POST', body: { requestId: '1', decision: 'approved' } })
  await decideChange(req, res)
  check('decide-change with no session returns 401', res.statusCode === 401)
}

// --- admin/employees: no session -> 401 ---
{
  const { req, res } = mockReqRes({ method: 'GET' })
  await employees(req, res)
  check('admin employees list with no session returns 401', res.statusCode === 401)
}

// --- admin/balances: no session -> 401 ---
{
  const { req, res } = mockReqRes({ method: 'POST', body: { employeeId: '1', ptoBalanceHours: 40 } })
  await balances(req, res)
  check('admin balances with no session returns 401', res.statusCode === 401)
}

// --- CSRF: with a valid session but no/invalid CSRF header, state-changing
//     calls must still be rejected, not just unauthenticated ones. ---
const sessionCookieHeader = createSessionCookie({ subjectId: 'emp-1', role: 'employee' }).split(';')[0]
{
  const { req, res } = mockReqRes({
    method: 'POST',
    headers: { cookie: sessionCookieHeader },
    body: { type: 'pto', startDate: '2027-01-01', endDate: '2027-01-01', hoursPerDay: 8 },
  })
  await createRequest(req, res)
  check('create-request with valid session but missing CSRF token returns 403 (not 503/500)', res.statusCode === 403)
}

// --- me / change-password: no session -> 401, same as every other
//     protected endpoint (no DB configured here, so this also re-confirms
//     the cheap cookie check runs before any DB-dependent call) ---
{
  const { req, res } = mockReqRes({ method: 'GET' })
  await me(req, res)
  check('me with no session returns 401', res.statusCode === 401)
}
{
  const { req, res } = mockReqRes({ method: 'POST', body: { newPassword: 'a-new-password-1' } })
  await changePassword(req, res)
  check('change-password with no session returns 401', res.statusCode === 401)
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
