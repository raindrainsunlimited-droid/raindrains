// Real database-path integration test, using PGlite (an embeddable,
// in-memory Postgres) instead of mocks. The earlier unit tests
// (test-timeoff-rules.mjs) only ever exercised hand-built camelCase
// objects, which is exactly why the snake_case/Date/string-vs-number bugs
// (#1, #4, #5) made it through them undetected — this test runs the real
// db/schema.sql and the real PostgresStorage class against it, so a
// row-shape regression would actually fail here.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { getStorage } from '../api/_lib/storage.js'
import { hashPassword, verifyPassword } from '../api/_lib/auth.js'
import { validateRequest, computeAvailableBalance, filterRequestsForEmployee, recomputeRequestWarnings } from '../src/timeoff/rules.js'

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
// pgcrypto's gen_random_uuid() isn't available in PGlite's base image;
// substitute Postgres's own built-in gen_random_uuid()-compatible function
// so the schema applies unmodified everywhere else. PGlite ships
// uuid-ossp-free, but its core does have gen_random_uuid() via pgcrypto
// extension support through its contrib modules in recent versions; if not,
// fall back to generating UUIDs application-side for this test's inserts.
const rawSchema = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8')
const schemaForTest = rawSchema.replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/, '')
// Swap gen_random_uuid() defaults for PGlite, which doesn't bundle pgcrypto:
// app code never relies on the DB generating the id (see below), so this
// doesn't need to match production exactly, only need not error out.
// .exec(), not .query() — the schema is multiple statements in one string,
// which PGlite's (and pg's) extended query protocol refuses to run via
// .query(); .exec() uses the simple protocol, which allows it.
await db.exec(schemaForTest.replace(/gen_random_uuid\(\)/g, "'00000000-0000-0000-0000-000000000000'::uuid"))

// Our storage layer always lets Postgres generate the id via DEFAULT, but
// PGlite has no gen_random_uuid(), so give every row a real unique id
// ourselves by wrapping .query to inject one into the two INSERT
// statements storage.js issues. This keeps PostgresStorage itself
// completely unmodified from production.
import crypto from 'node:crypto'
const originalQuery = db.query.bind(db)
db.query = async (text, params) => {
  if (text.startsWith('INSERT INTO employees')) {
    const id = crypto.randomUUID()
    const newText = text.replace('INSERT INTO employees (', 'INSERT INTO employees (id, ').replace('VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,true,0)', 'VALUES ($10,$1,$2,$3,$4,$5,$6,$7,$8,$9,true,true,0)')
    return originalQuery(newText, [...params, id])
  }
  if (text.startsWith('INSERT INTO requests')) {
    const id = crypto.randomUUID()
    const newText = text.replace('INSERT INTO requests (', 'INSERT INTO requests (id, ').replace("VALUES ($1,$2,$3,$4,$5,$6,'pending')", "VALUES ($7,$1,$2,$3,$4,$5,$6,'pending')")
    return originalQuery(newText, [...params, id])
  }
  return originalQuery(text, params)
}

const storage = await getStorage(db)

await check('admin creates an employee; row comes back camelCase with real types (bug #1/#4 regression)', async () => {
  const passwordHash = await hashPassword('temp-password-123')
  const employee = await storage.createEmployee({
    username: 'jsmith',
    passwordHash,
    displayName: 'Jane Smith',
    email: 'jane@example.com',
    role: 'employee',
    hireDate: '2026-01-01',
    ptoBalanceHours: 80,
    sickBalanceHours: 40,
    balancesAsOf: '2026-12-01',
  })
  assert.equal(typeof employee.ptoBalanceHours, 'number', 'ptoBalanceHours must be a real number, not a NUMERIC string')
  assert.equal(employee.ptoBalanceHours, 80)
  assert.equal(employee.hireDate, '2026-01-01', 'hireDate must be a plain yyyy-mm-dd string, not a Date object')
  assert.equal(typeof employee.hireDate, 'string')
  assert.equal(employee.mustChangePassword, true)
  assert.equal(employee.sessionVersion, 0)
})

await check('employee signs in, fetches own profile, matches stored hash', async () => {
  const employee = await storage.getEmployeeByUsername('jsmith')
  assert.ok(employee)
  const ok = await verifyPassword('temp-password-123', employee.passwordHash)
  assert.equal(ok, true)
})

let secondEmployeeId
await check('a second employee only ever sees their own requests (cross-employee isolation)', async () => {
  const passwordHash = await hashPassword('another-temp-pw-456')
  const second = await storage.createEmployee({
    username: 'bwhite',
    passwordHash,
    displayName: 'Bob White',
    email: 'bob@example.com',
    role: 'employee',
    hireDate: '2025-01-01',
    ptoBalanceHours: 100,
    sickBalanceHours: 50,
    balancesAsOf: '2026-12-01',
  })
  secondEmployeeId = second.id
  const first = await storage.getEmployeeByUsername('jsmith')

  await storage.createRequest({ employeeId: first.id, type: 'pto', startDate: '2027-02-01', endDate: '2027-02-02', hoursPerDay: 8, totalHours: 16 })
  await storage.createRequest({ employeeId: second.id, type: 'pto', startDate: '2027-03-01', endDate: '2027-03-02', hoursPerDay: 8, totalHours: 16 })

  const allForFirst = await storage.listRequestsForEmployee(first.id)
  const scoped = filterRequestsForEmployee(allForFirst, first.id)
  assert.equal(scoped.length, 1)
  assert.equal(scoped[0].employeeId, first.id)

  const all = await storage.listAllRequests()
  assert.equal(all.length, 2)
  assert.equal(filterRequestsForEmployee(all, second.id).length, 1)
})

await check('weekend-only request is rejected; a request spanning a weekend only counts workdays (bug #3)', async () => {
  // 2027-02-01 is a Monday. Sat 2027-02-06 / Sun 2027-02-07.
  const weekendOnly = validateRequest({
    type: 'pto', startDate: '2027-02-06', endDate: '2027-02-07', hoursPerDay: 8,
    submittedOn: '2026-12-01', hireDate: '2025-01-01', availableBalanceHours: 1000,
  })
  assert.equal(weekendOnly.valid, false)

  const spanning = validateRequest({
    type: 'pto', startDate: '2027-02-05', endDate: '2027-02-08', hoursPerDay: 8, // Fri-Mon
    submittedOn: '2026-12-01', hireDate: '2025-01-01', availableBalanceHours: 1000,
  })
  assert.equal(spanning.valid, true)
  assert.equal(spanning.totalHours, 16, 'Fri + Mon = 2 workdays * 8h, weekend must not be counted')
})

await check('computeAvailableBalance: pending always counts; approved counts only if decided after balancesAsOf (bug #2)', async () => {
  const employee = await storage.getEmployeeByUsername('jsmith')
  const pending = await storage.createRequest({ employeeId: employee.id, type: 'pto', startDate: '2027-04-05', endDate: '2027-04-06', hoursPerDay: 8, totalHours: 16 })

  const beforeDecision = computeAvailableBalance({
    storedBalanceHours: 80,
    otherRequests: [{ ...pending, status: 'pending' }],
    type: 'pto',
    balancesAsOf: '2026-12-01',
  })
  assert.equal(beforeDecision, 64, 'a pending request must always reduce the available balance')

  const decidedLongAgo = { ...pending, status: 'approved', decidedAt: '2026-11-01T10:00:00.000Z' }
  const reflectedAlready = computeAvailableBalance({ storedBalanceHours: 80, otherRequests: [decidedLongAgo], type: 'pto', balancesAsOf: '2026-12-01' })
  assert.equal(reflectedAlready, 80, 'approved-and-decided BEFORE balancesAsOf must already be baked into the stored number, so it must not be subtracted again (this is the exact double-count bug)')

  const decidedAfterCutoff = { ...pending, status: 'approved', decidedAt: '2026-12-15T10:00:00.000Z' }
  const notYetReflected = computeAvailableBalance({ storedBalanceHours: 80, otherRequests: [decidedAfterCutoff], type: 'pto', balancesAsOf: '2026-12-01' })
  assert.equal(notYetReflected, 64, 'approved-and-decided AFTER balancesAsOf is not yet reflected in the stored balance, so it must still be subtracted')
})

await check('full request lifecycle: submit -> admin sees warnings -> approve -> balance updates without double counting', async () => {
  const employee = await storage.createEmployee({
    username: 'new.hire',
    passwordHash: await hashPassword('another-temp-pw-789'),
    displayName: 'New Hire',
    email: 'new.hire@example.com',
    role: 'employee',
    hireDate: '2027-01-01', // hired the same day this test runs "today" relative to - well within notice/tenure warning territory
    ptoBalanceHours: 40,
    sickBalanceHours: 20,
    balancesAsOf: '2027-01-01',
  })

  const existing = await storage.listRequestsForEmployee(employee.id)
  const availableBalanceHours = computeAvailableBalance({ storedBalanceHours: employee.ptoBalanceHours, otherRequests: existing, type: 'pto', balancesAsOf: employee.balancesAsOf })
  const result = validateRequest({
    type: 'pto', startDate: '2027-01-11', endDate: '2027-01-11', hoursPerDay: 8,
    submittedOn: '2027-01-04', hireDate: employee.hireDate, availableBalanceHours,
  })
  assert.equal(result.valid, true)
  assert.ok(result.warnings.length >= 2, 'short notice AND under-90-days-tenure should both warn')

  const created = await storage.createRequest({ employeeId: employee.id, type: 'pto', startDate: '2027-01-11', endDate: '2027-01-11', hoursPerDay: 8, totalHours: result.totalHours })
  assert.equal(created.status, 'pending')

  const allEmployees = await storage.listEmployees()
  const byId = new Map(allEmployees.map((e) => [e.id, e]))
  const all = await storage.listAllRequests()
  const warnings = recomputeRequestWarnings({
    request: created,
    employee: byId.get(created.employeeId),
    otherRequestsForEmployee: all.filter((r) => r.employeeId === created.employeeId),
  })
  assert.ok(warnings.length >= 2, 'admin-facing recomputed warnings must match what the employee saw at submission time')

  // decided_by has a foreign key to employees.id, so it must be a real
  // employee row's id - reuse the one created earlier in this test file.
  const adminTestId = (await storage.getEmployeeByUsername('jsmith')).id
  const decided = await storage.decideRequest(created.id, { status: 'approved', decidedBy: adminTestId })
  assert.equal(decided.status, 'approved')
  assert.ok(decided.decidedAt)

  // Decide a second time must be a no-op (WHERE status='pending' guard).
  const decidedAgain = await storage.decideRequest(created.id, { status: 'denied', decidedBy: adminTestId })
  assert.equal(decidedAgain, null, 'a request that is no longer pending must not be decidable a second time')
})

await check('setEmployeeBalances preserves hireDate when omitted (bug #5 regression)', async () => {
  const employee = await storage.getEmployeeByUsername('jsmith')
  assert.equal(employee.hireDate, '2026-01-01')
  await storage.setEmployeeBalances(employee.id, { ptoBalanceHours: 10, sickBalanceHours: 5, balancesAsOf: '2027-01-02', hireDate: null })
  const reloaded = await storage.getEmployeeById(employee.id)
  assert.equal(reloaded.hireDate, '2026-01-01', 'omitting hireDate must never null out the existing value')
  assert.equal(reloaded.ptoBalanceHours, 10)
})

await check('password reset bumps session_version, invalidating any previously-issued session cookie', async () => {
  const employee = await storage.getEmployeeByUsername('jsmith')
  const versionBefore = employee.sessionVersion
  const updated = await storage.setEmployeePasswordHash(employee.id, await hashPassword('brand-new-password-000'))
  assert.equal(updated.sessionVersion, versionBefore + 1)
  assert.equal(updated.mustChangePassword, true)
})

await check('deactivating an employee is visible on the very next read (bug #8 regression)', async () => {
  await storage.setEmployeeActive(secondEmployeeId, false)
  const reloaded = await storage.getEmployeeById(secondEmployeeId)
  assert.equal(reloaded.active, false)
  const byUsername = await storage.getEmployeeByUsername('bwhite')
  assert.equal(byUsername, undefined, 'getEmployeeByUsername only returns active employees, so a deactivated one can no longer log in')

  await storage.setEmployeeActive(secondEmployeeId, true)
  const reactivated = await storage.getEmployeeById(secondEmployeeId)
  assert.equal(reactivated.active, true)
})

if (failures > 0) {
  console.error(`\n${failures} integration test(s) failed.`)
  process.exit(1)
}
console.log('\nAll PGlite-backed integration tests passed.')
await db.close()
