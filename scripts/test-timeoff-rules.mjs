// Standalone test harness for the employee time-off business rules.
// Run with: node scripts/test-timeoff-rules.mjs
// Pure unit tests against src/timeoff/rules.js — no DB, no server, no network.
import { validateRequest, computeAvailableBalance, filterRequestsForEmployee, daysBetweenInclusive, addDays, workdaysBetweenInclusive, todayInEastern } from '../src/timeoff/rules.js'

let pass = 0
let fail = 0
function check(name, cond) {
  if (cond) {
    pass++
  } else {
    fail++
    console.error(`FAIL: ${name}`)
  }
}

// --- date helpers ---
check('daysBetweenInclusive same day = 1', daysBetweenInclusive('2027-02-01', '2027-02-01') === 1)
check('daysBetweenInclusive 3-day span = 3', daysBetweenInclusive('2027-02-01', '2027-02-03') === 3)
check('addDays forward', addDays('2027-01-01', 90) === '2027-04-01')

// --- PTO: valid, well-formed request with plenty of notice and tenure ---
{
  const r = validateRequest({
    type: 'pto',
    startDate: '2027-03-01',
    endDate: '2027-03-02',
    hoursPerDay: 8,
    submittedOn: '2027-01-01',
    hireDate: '2026-01-01',
    availableBalanceHours: 80,
  })
  check('PTO valid request: valid=true', r.valid === true)
  check('PTO valid request: no warnings', r.warnings.length === 0)
  check('PTO valid request: totalHours = 16 (2 days x 8h)', r.totalHours === 16)
}

// --- PTO: partial-day hours rejected outright (hard error, not a warning) ---
{
  const r = validateRequest({
    type: 'pto',
    startDate: '2027-03-01',
    endDate: '2027-03-01',
    hoursPerDay: 4,
    submittedOn: '2027-01-01',
    hireDate: '2026-01-01',
    availableBalanceHours: 80,
  })
  check('PTO partial-day hours: invalid', r.valid === false)
  check('PTO partial-day hours: error mentions full day', r.errors.some((e) => /full/i.test(e)))
}

// --- PTO: short notice flagged as a warning, not blocked ---
{
  const r = validateRequest({
    type: 'pto',
    startDate: '2027-01-05', // 4 days after submittedOn
    endDate: '2027-01-05',
    hoursPerDay: 8,
    submittedOn: '2027-01-01',
    hireDate: '2026-01-01',
    availableBalanceHours: 80,
  })
  check('PTO short notice: still valid (warning, not a hard block)', r.valid === true)
  check('PTO short notice: warning present', r.warnings.some((w) => /notice/i.test(w)))
}

// --- PTO: before 90-day tenure flagged as a warning ---
{
  const r = validateRequest({
    type: 'pto',
    startDate: '2027-02-01',
    endDate: '2027-02-01',
    hoursPerDay: 8,
    submittedOn: '2027-01-01',
    hireDate: '2027-01-15', // hired after the request was submitted; nowhere near 90 days tenure by Feb 1
    availableBalanceHours: 80,
  })
  check('PTO before tenure: still valid (warning, not a hard block)', r.valid === true)
  check('PTO before tenure: warning present', r.warnings.some((w) => /tenure/i.test(w)))
}

// --- Sick: 4 or 8 hours ok, same-day allowed, flags a reminder to call/text ---
{
  const r = validateRequest({
    type: 'sick',
    startDate: '2027-01-01',
    endDate: '2027-01-01',
    hoursPerDay: 4,
    submittedOn: '2027-01-01',
    hireDate: '2026-01-01',
    availableBalanceHours: 40,
  })
  check('Sick same-day 4h: valid', r.valid === true)
  check('Sick same-day 4h: call/text warning present', r.warnings.some((w) => /call or text/i.test(w)))
  check('Sick same-day 4h: totalHours = 4', r.totalHours === 4)
}

// --- Sick: disallowed hour value (e.g. 6) rejected ---
{
  const r = validateRequest({
    type: 'sick',
    startDate: '2027-01-10',
    endDate: '2027-01-10',
    hoursPerDay: 6,
    submittedOn: '2027-01-01',
    hireDate: '2026-01-01',
    availableBalanceHours: 40,
  })
  check('Sick 6h rejected: invalid', r.valid === false)
}

// --- Over-balance flagged as a warning, accounting for other pending/approved requests ---
{
  const otherRequests = [
    { id: 'r1', type: 'pto', status: 'approved', totalHours: 24 },
    { id: 'r2', type: 'pto', status: 'pending', totalHours: 8 },
    { id: 'r3', type: 'pto', status: 'denied', totalHours: 100 }, // denied must NOT count
    { id: 'r4', type: 'sick', status: 'approved', totalHours: 16 }, // different type must NOT count
  ]
  const available = computeAvailableBalance({ storedBalanceHours: 40, otherRequests, type: 'pto' })
  check('computeAvailableBalance excludes denied and other-type requests', available === 40 - 24 - 8)

  const r = validateRequest({
    type: 'pto',
    startDate: '2027-03-01',
    endDate: '2027-03-01', // 1 day = 8h
    hoursPerDay: 8,
    submittedOn: '2027-01-01',
    hireDate: '2026-01-01',
    availableBalanceHours: available, // 8h available, requesting 8h -> exactly at the edge, should NOT warn
  })
  check('Over-balance: request exactly at available balance does not warn', !r.warnings.some((w) => /exceeds/i.test(w)))

  const r2 = validateRequest({
    type: 'pto',
    startDate: '2027-03-01',
    endDate: '2027-03-02', // 2 days = 16h, more than the 8h available
    hoursPerDay: 8,
    submittedOn: '2027-01-01',
    hireDate: '2026-01-01',
    availableBalanceHours: available,
  })
  check('Over-balance: request beyond available balance warns but stays valid', r2.valid === true && r2.warnings.some((w) => /exceeds/i.test(w)))
}

// --- Per-employee data isolation filter ---
{
  const all = [
    { id: 'a', employeeId: 'emp-1', type: 'pto' },
    { id: 'b', employeeId: 'emp-2', type: 'pto' },
    { id: 'c', employeeId: 'emp-1', type: 'sick' },
  ]
  const mine = filterRequestsForEmployee(all, 'emp-1')
  check('filterRequestsForEmployee returns only emp-1 rows', mine.length === 2 && mine.every((r) => r.employeeId === 'emp-1'))
  check('filterRequestsForEmployee excludes emp-2 rows', !mine.some((r) => r.employeeId === 'emp-2'))
}

// --- Malformed input produces hard errors, not warnings ---
{
  const r = validateRequest({ type: 'vacation', startDate: '2027-01-01', endDate: '2027-01-01', hoursPerDay: 8, submittedOn: '2027-01-01' })
  check('Invalid leave type rejected', r.valid === false)

  const r2 = validateRequest({ type: 'pto', startDate: '2027-01-05', endDate: '2027-01-01', hoursPerDay: 8, submittedOn: '2027-01-01' })
  check('End before start rejected', r2.valid === false)
}

// --- Weekends are never counted as leave (bug #3) ---
{
  // 2027-02-01 is a Monday.
  check('workdaysBetweenInclusive: Mon-Fri = 5', workdaysBetweenInclusive('2027-02-01', '2027-02-05') === 5)
  check('workdaysBetweenInclusive: Sat-Sun = 0', workdaysBetweenInclusive('2027-02-06', '2027-02-07') === 0)
  check('workdaysBetweenInclusive: Fri-Mon = 2 (weekend excluded)', workdaysBetweenInclusive('2027-02-05', '2027-02-08') === 2)

  const weekendOnly = validateRequest({
    type: 'pto', startDate: '2027-02-06', endDate: '2027-02-07', hoursPerDay: 8,
    submittedOn: '2026-12-01', hireDate: '2025-01-01', availableBalanceHours: 1000,
  })
  check('Weekend-only PTO request is a hard error', weekendOnly.valid === false)
  check('Weekend-only PTO error mentions weekends', weekendOnly.errors.some((e) => /weekend/i.test(e)))

  const spanning = validateRequest({
    type: 'pto', startDate: '2027-02-05', endDate: '2027-02-08', hoursPerDay: 8, // Fri through Mon
    submittedOn: '2026-12-01', hireDate: '2025-01-01', availableBalanceHours: 1000,
  })
  check('Fri-Mon PTO request is valid', spanning.valid === true)
  check('Fri-Mon PTO totalHours = 16 (2 workdays x 8h, not 4 calendar days)', spanning.totalHours === 16)
}

// --- computeAvailableBalance: balancesAsOf cutoff is about LEAVE DAYS, not
// decision date (bug #2, rewritten after the first fix was itself wrong -
// see the 5 scenarios below, each one taken directly from the report that
// caught the original decided-date-only version) ---
{
  const pending = { id: 'p1', type: 'pto', status: 'pending', startDate: '2027-06-01', endDate: '2027-06-02', hoursPerDay: 8, totalHours: 16 }
  check(
    'A pending request always counts in full against the balance, regardless of balancesAsOf or its own dates',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [pending], type: 'pto', balancesAsOf: '2027-01-06' }) === 24
  )

  // Scenario 1: 40h stored, Feb 8-12 PTO (40h, all 5 workdays) approved
  // Jan 5, balances saved as of Jan 6 -> must return 0, not 40.
  const scenario1 = { id: 's1', type: 'pto', status: 'approved', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8, totalHours: 40, decidedAt: '2027-01-05T12:00:00.000Z' }
  check(
    'Scenario 1: leave entirely after the cutoff is fully subtracted even though it was decided before the cutoff',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [scenario1], type: 'pto', balancesAsOf: '2027-01-06' }) === 0
  )

  // Scenario 2: approving a future-dated pending request on the same day as
  // balancesAsOf must not un-reserve its hours.
  const scenario2 = { id: 's2', type: 'pto', status: 'approved', startDate: '2027-06-01', endDate: '2027-06-02', hoursPerDay: 8, totalHours: 16, decidedAt: '2027-01-06T18:00:00.000Z' }
  check(
    'Scenario 2: approving a future-dated request on the cutoff day itself still counts it in full',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [scenario2], type: 'pto', balancesAsOf: '2027-01-06' }) === 24
  )

  // Scenario 3: 8h taken Jan 4, approved Dec 15, balance updated to 32 as
  // of Jan 6 -> stays 32 (already baked in: decided before the cutoff AND
  // the leave day itself is on/before the cutoff).
  const scenario3 = { id: 's3', type: 'pto', status: 'approved', startDate: '2027-01-04', endDate: '2027-01-04', hoursPerDay: 8, totalHours: 8, decidedAt: '2026-12-15T12:00:00.000Z' }
  check(
    'Scenario 3: a leave day on/before the cutoff, decided before the cutoff, is already reflected and must not be subtracted again',
    computeAvailableBalance({ storedBalanceHours: 32, otherRequests: [scenario3], type: 'pto', balancesAsOf: '2027-01-06' }) === 32
  )

  // Scenario 4: a 4-workday request (Jan 5-8) decided on/before the Jan 6
  // cutoff counts only the 2 days strictly after it (Jan 7-8).
  const scenario4 = { id: 's4', type: 'pto', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-08', hoursPerDay: 8, totalHours: 32, decidedAt: '2027-01-05T09:00:00.000Z' }
  check(
    'Scenario 4: a request straddling the cutoff only counts the workdays strictly after it, once decided on/before the cutoff',
    computeAvailableBalance({ storedBalanceHours: 100, otherRequests: [scenario4], type: 'pto', balancesAsOf: '2027-01-06' }) === 100 - 16
  )

  // Scenario 5: sick leave for Jan 5 (on/before the Jan 6 cutoff), but
  // approved Jan 7 (after the cutoff) -> still counts, since balancesAsOf
  // could not have reflected a decision made after it.
  const scenario5 = { id: 's5', type: 'sick', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-05', hoursPerDay: 8, totalHours: 8, decidedAt: '2027-01-07T09:00:00.000Z' }
  check(
    'Scenario 5: a leave day on/before the cutoff is still subtracted if it was decided AFTER the cutoff',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [scenario5], type: 'sick', balancesAsOf: '2027-01-06' }) === 32
  )

  const denied = { id: 'd1', type: 'pto', status: 'denied', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8, totalHours: 40, decidedAt: '2027-01-05T12:00:00.000Z' }
  check(
    'A denied request never counts, regardless of its dates or decidedAt',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [denied], type: 'pto', balancesAsOf: '2027-01-06' }) === 40
  )

  const noCutoffInfo = { id: 'p5', type: 'pto', status: 'approved', startDate: '2027-02-08', endDate: '2027-02-08', hoursPerDay: 8, totalHours: 8, decidedAt: '2020-01-01T00:00:00.000Z' }
  check(
    'With balancesAsOf omitted entirely (e.g. the demo, or legacy data), approved requests always count in full - the simpler pre-existing fallback',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [noCutoffInfo], type: 'pto', balancesAsOf: null }) === 32
  )
}

// --- todayInEastern: a sanity check that it returns a real yyyy-mm-dd, not a UTC-drifted value (bug #11) ---
{
  const today = todayInEastern()
  check('todayInEastern returns a yyyy-mm-dd string', /^\d{4}-\d{2}-\d{2}$/.test(today))
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
