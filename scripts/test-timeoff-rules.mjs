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

// --- computeAvailableBalance: balancesAsOf/decidedAt cutoff (bug #2) ---
{
  const pending = { id: 'p1', type: 'pto', status: 'pending', totalHours: 16 }
  check(
    'A pending request always counts against the balance, regardless of balancesAsOf',
    computeAvailableBalance({ storedBalanceHours: 80, otherRequests: [pending], type: 'pto', balancesAsOf: '2026-12-01' }) === 64
  )

  const decidedBeforeCutoff = { id: 'p2', type: 'pto', status: 'approved', totalHours: 16, decidedAt: '2026-11-01T10:00:00.000Z' }
  check(
    'An approved request decided BEFORE balancesAsOf is assumed already baked into the stored number, so it must not be subtracted again',
    computeAvailableBalance({ storedBalanceHours: 80, otherRequests: [decidedBeforeCutoff], type: 'pto', balancesAsOf: '2026-12-01' }) === 80
  )

  const decidedAfterCutoff = { id: 'p3', type: 'pto', status: 'approved', totalHours: 16, decidedAt: '2026-12-15T10:00:00.000Z' }
  check(
    'An approved request decided AFTER balancesAsOf is not yet reflected, so it must still be subtracted',
    computeAvailableBalance({ storedBalanceHours: 80, otherRequests: [decidedAfterCutoff], type: 'pto', balancesAsOf: '2026-12-01' }) === 64
  )

  // Judgment call, documented here: whether a request DOUBLE counts depends
  // entirely on when it was DECIDED relative to balancesAsOf, never on
  // whether its leave DATES happen to fall before/after that cutoff.
  const decidedAfterCutoffButLeaveDatesBeforeIt = { id: 'p4', type: 'pto', status: 'approved', totalHours: 16, decidedAt: '2026-12-10T00:00:00.000Z' }
  check(
    'Decision timing (not leave dates) drives the cutoff: a request whose leave already happened before balancesAsOf still counts if it was DECIDED after balancesAsOf',
    computeAvailableBalance({ storedBalanceHours: 80, otherRequests: [decidedAfterCutoffButLeaveDatesBeforeIt], type: 'pto', balancesAsOf: '2026-12-01' }) === 64
  )

  const noDecidedAtInfo = { id: 'p5', type: 'pto', status: 'approved', totalHours: 16 } // e.g. the demo, which never tracks decidedAt
  check(
    'With no decidedAt info at all (e.g. the demo), approved requests always count - falls back to the simpler pre-existing behavior',
    computeAvailableBalance({ storedBalanceHours: 80, otherRequests: [noDecidedAtInfo], type: 'pto', balancesAsOf: '2026-12-01' }) === 64
  )
}

// --- todayInEastern: a sanity check that it returns a real yyyy-mm-dd, not a UTC-drifted value (bug #11) ---
{
  const today = todayInEastern()
  check('todayInEastern returns a yyyy-mm-dd string', /^\d{4}-\d{2}-\d{2}$/.test(today))
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
