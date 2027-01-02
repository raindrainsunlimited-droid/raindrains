// Standalone test harness for the employee time-off business rules.
// Run with: node scripts/test-timeoff-rules.mjs
// Pure unit tests against src/timeoff/rules.js — no DB, no server, no network.
import {
  validateRequest,
  computeAvailableBalance,
  filterRequestsForEmployee,
  daysBetweenInclusive,
  addDays,
  workdaysBetweenInclusive,
  workdayIsoList,
  todayInEastern,
  autofillEndDate,
  validateSickChange,
  overlappingRequests,
  overlapWarning,
  recomputeChangeWarnings,
  buildApprovedDays,
  applyApprovedDaysChange,
} from '../src/timeoff/rules.js'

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
  const scenario1 = {
    id: 's1', type: 'pto', status: 'approved', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8, totalHours: 40,
    approvedDays: buildApprovedDays('2027-02-08', '2027-02-12', 8, '2027-01-05T12:00:00.000Z'),
  }
  check(
    'Scenario 1: leave entirely after the cutoff is fully subtracted even though it was decided before the cutoff',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [scenario1], type: 'pto', balancesAsOf: '2027-01-06' }) === 0
  )

  // Scenario 2: approving a future-dated pending request on the same day as
  // balancesAsOf must not un-reserve its hours.
  const scenario2 = {
    id: 's2', type: 'pto', status: 'approved', startDate: '2027-06-01', endDate: '2027-06-02', hoursPerDay: 8, totalHours: 16,
    approvedDays: buildApprovedDays('2027-06-01', '2027-06-02', 8, '2027-01-06T18:00:00.000Z'),
  }
  check(
    'Scenario 2: approving a future-dated request on the cutoff day itself still counts it in full',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [scenario2], type: 'pto', balancesAsOf: '2027-01-06' }) === 24
  )

  // Scenario 3: 8h taken Jan 4, approved Dec 15, balance updated to 32 as
  // of Jan 6 -> stays 32 (already baked in: decided before the cutoff AND
  // the leave day itself is on/before the cutoff).
  const scenario3 = {
    id: 's3', type: 'pto', status: 'approved', startDate: '2027-01-04', endDate: '2027-01-04', hoursPerDay: 8, totalHours: 8,
    approvedDays: buildApprovedDays('2027-01-04', '2027-01-04', 8, '2026-12-15T12:00:00.000Z'),
  }
  check(
    'Scenario 3: a leave day on/before the cutoff, decided before the cutoff, is already reflected and must not be subtracted again',
    computeAvailableBalance({ storedBalanceHours: 32, otherRequests: [scenario3], type: 'pto', balancesAsOf: '2027-01-06' }) === 32
  )

  // Scenario 4: a 4-workday request (Jan 5-8) decided on/before the Jan 6
  // cutoff counts only the 2 days strictly after it (Jan 7-8).
  const scenario4 = {
    id: 's4', type: 'pto', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-08', hoursPerDay: 8, totalHours: 32,
    approvedDays: buildApprovedDays('2027-01-05', '2027-01-08', 8, '2027-01-05T09:00:00.000Z'),
  }
  check(
    'Scenario 4: a request straddling the cutoff only counts the workdays strictly after it, once decided on/before the cutoff',
    computeAvailableBalance({ storedBalanceHours: 100, otherRequests: [scenario4], type: 'pto', balancesAsOf: '2027-01-06' }) === 100 - 16
  )

  // Scenario 5: sick leave for Jan 5 (on/before the Jan 6 cutoff), but
  // approved Jan 7 (after the cutoff) -> still counts, since balancesAsOf
  // could not have reflected a decision made after it.
  const scenario5 = {
    id: 's5', type: 'sick', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-05', hoursPerDay: 8, totalHours: 8,
    approvedDays: buildApprovedDays('2027-01-05', '2027-01-05', 8, '2027-01-07T09:00:00.000Z'),
  }
  check(
    'Scenario 5: a leave day on/before the cutoff is still subtracted if it was decided AFTER the cutoff',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [scenario5], type: 'sick', balancesAsOf: '2027-01-06' }) === 32
  )

  const denied = { id: 'd1', type: 'pto', status: 'denied', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8, totalHours: 40 }
  check(
    'A denied request never counts, regardless of its dates',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [denied], type: 'pto', balancesAsOf: '2027-01-06' }) === 40
  )

  const cancelled = { id: 'c1', type: 'pto', status: 'cancelled', startDate: '2027-02-08', endDate: '2027-02-12', hoursPerDay: 8, totalHours: 40 }
  check(
    'A cancelled request never counts, regardless of its dates',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [cancelled], type: 'pto', balancesAsOf: '2027-01-06' }) === 40
  )

  const noCutoffInfo = { id: 'p5', type: 'pto', status: 'approved', startDate: '2027-02-08', endDate: '2027-02-08', hoursPerDay: 8, totalHours: 8 }
  check(
    'Legacy data with no approvedDays at all always counts in full - the simpler pre-existing fallback',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [noCutoffInfo], type: 'pto', balancesAsOf: '2027-01-06' }) === 32
  )
}

// --- todayInEastern: a sanity check that it returns a real yyyy-mm-dd, not a UTC-drifted value (bug #11) ---
{
  const today = todayInEastern()
  check('todayInEastern returns a yyyy-mm-dd string', /^\d{4}-\d{2}-\d{2}$/.test(today))
}

// --- autofillEndDate: end-date auto-fill UX helper ---
{
  check('autofillEndDate: no previous end date -> matches new start', autofillEndDate('2027-03-10', '') === '2027-03-10')
  check('autofillEndDate: previous end date before new start -> snaps to new start', autofillEndDate('2027-03-10', '2027-03-05') === '2027-03-10')
  check('autofillEndDate: previous end date still on/after new start -> left alone', autofillEndDate('2027-03-10', '2027-03-15') === '2027-03-15')
  check('autofillEndDate: previous end date equal to new start -> left alone (still equal)', autofillEndDate('2027-03-10', '2027-03-10') === '2027-03-10')
}

// --- workdayIsoList ---
{
  check('workdayIsoList: Mon-Fri lists exactly 5 weekday dates', workdayIsoList('2027-02-01', '2027-02-05').length === 5)
  check('workdayIsoList: excludes the weekend', !workdayIsoList('2027-02-01', '2027-02-08').includes('2027-02-06'))
}

// --- validateSickChange: the "can't remove/re-value a locked day" rule ---
{
  // Approved Feb 8-12 (Mon-Fri) @ 8h, all decided well before the Feb 10
  // cutoff -> Feb 8,9,10 are locked (date AND approval both on/before it).
  const currentApprovedDays = buildApprovedDays('2027-02-08', '2027-02-12', 8, '2027-01-01T00:00:00.000Z')
  const base = { currentApprovedDays, balancesAsOf: '2027-02-10', proposedHoursPerDay: 8 }

  check(
    'validateSickChange: extending the end date (keeps all locked days unchanged) is allowed',
    validateSickChange({ ...base, proposedStartDate: '2027-02-08', proposedEndDate: '2027-02-15' }).allowed === true
  )
  check(
    'validateSickChange: shortening the end date but keeping all locked days is allowed',
    validateSickChange({ ...base, proposedStartDate: '2027-02-08', proposedEndDate: '2027-02-10' }).allowed === true
  )
  check(
    'validateSickChange: shortening in a way that drops a locked day is blocked',
    validateSickChange({ ...base, proposedStartDate: '2027-02-08', proposedEndDate: '2027-02-09' }).allowed === false
  )
  check(
    'validateSickChange: moving the start date later past a locked day is blocked',
    validateSickChange({ ...base, proposedStartDate: '2027-02-10', proposedEndDate: '2027-02-12' }).allowed === false
  )
  check(
    'validateSickChange: changing the hours-per-day on a locked day (bug #5) is blocked, even though every day is still present',
    validateSickChange({ ...base, proposedStartDate: '2027-02-08', proposedEndDate: '2027-02-12', proposedHoursPerDay: 4 }).allowed === false
  )
  check('validateSickChange: cancelling a request with any locked day is blocked', validateSickChange({ ...base, isCancellation: true }).allowed === false)

  // Bug #2: a day ADDED by an earlier approved change (not part of the
  // ORIGINAL approval at all) must still be protected once it becomes
  // locked - checking only the original range (as the single-field model
  // did) would miss it entirely and wrongly allow removing it.
  const originalTwoDays = buildApprovedDays('2027-02-08', '2027-02-09', 8, '2027-01-01T00:00:00.000Z') // original approval: just Feb 8-9
  const afterEarlierExtension = applyApprovedDaysChange(originalTwoDays, '2027-02-08', '2027-02-10', 8, '2027-01-02T00:00:00.000Z') // change 1 (decided Jan 2): extends to add Feb 10
  check(
    'validateSickChange: a day added by an earlier change, now locked by a balance update, cannot be removed - even though it was never part of the original range',
    validateSickChange({ currentApprovedDays: afterEarlierExtension, proposedStartDate: '2027-02-08', proposedEndDate: '2027-02-09', proposedHoursPerDay: 8, balancesAsOf: '2027-02-10' })
      .allowed === false
  )
  check(
    'validateSickChange: the same added day, while still unlocked, can be freely removed again',
    validateSickChange({ currentApprovedDays: afterEarlierExtension, proposedStartDate: '2027-02-08', proposedEndDate: '2027-02-09', proposedHoursPerDay: 8, balancesAsOf: '2027-02-09' })
      .allowed === true
  )

  const noLocked = { currentApprovedDays: buildApprovedDays('2027-03-01', '2027-03-05', 8, '2027-01-01T00:00:00.000Z'), balancesAsOf: '2027-02-10' }
  check('validateSickChange: cancelling a request with no locked days is allowed', validateSickChange({ ...noLocked, isCancellation: true }).allowed === true)
  check(
    'validateSickChange: no balancesAsOf at all means nothing is locked',
    validateSickChange({ currentApprovedDays, isCancellation: true, balancesAsOf: null }).allowed === true
  )
}

// --- overlappingRequests / overlapWarning ---
{
  const existing = [
    { id: 'a', startDate: '2027-04-01', endDate: '2027-04-05', status: 'approved' },
    { id: 'b', startDate: '2027-05-01', endDate: '2027-05-03', status: 'denied' },
    { id: 'c', startDate: '2027-06-01', endDate: '2027-06-03', status: 'cancelled' },
  ]
  check(
    'overlappingRequests: detects a range that overlaps an existing approved request',
    overlappingRequests({ startDate: '2027-04-03', endDate: '2027-04-10' }, existing).length === 1
  )
  check('overlappingRequests: a denied sibling never counts as an overlap', overlappingRequests({ startDate: '2027-05-01', endDate: '2027-05-03' }, existing).length === 0)
  check(
    'overlappingRequests: a cancelled sibling never counts as an overlap (bug #4)',
    overlappingRequests({ startDate: '2027-06-01', endDate: '2027-06-03' }, existing).length === 0
  )
  check('overlappingRequests: no overlap when ranges do not touch', overlappingRequests({ startDate: '2027-07-01', endDate: '2027-07-02' }, existing).length === 0)
  check(
    'overlappingRequests: excludeRequestId lets a request skip matching itself',
    overlappingRequests({ startDate: '2027-04-01', endDate: '2027-04-05' }, existing, 'a').length === 0
  )
  check('overlapWarning: null when nothing overlaps', overlapWarning({ startDate: '2027-07-01', endDate: '2027-07-02' }, existing) === null)
  check('overlapWarning: a message when something overlaps', typeof overlapWarning({ startDate: '2027-04-03', endDate: '2027-04-10' }, existing) === 'string')
}

// --- computeAvailableBalance: two sequential approved changes (bug #3) ---
// Approved Jan 5 only, decided well in the past. Change 1 (decided Jan 6)
// extends to add Jan 6. Balances then saved through Jan 6 with 24h stored.
// Change 2 (decided Jan 7) extends further to add Jan 7. The single
// changeDecidedAt field this replaced could only remember ONE "decided
// after cutoff" answer for the whole request, so a second amendment
// silently overwrote the first one's day-level accounting (reporting 8h
// available instead of the correct 16h) - the per-day approvedDays model
// keeps each day's own approval time independent of every other amendment.
{
  const afterFirstApproval = buildApprovedDays('2027-01-05', '2027-01-05', 8, '2026-12-01T00:00:00.000Z')
  const afterChange1 = applyApprovedDaysChange(afterFirstApproval, '2027-01-05', '2027-01-06', 8, '2027-01-06T09:00:00.000Z')
  const afterChange2 = applyApprovedDaysChange(afterChange1, '2027-01-05', '2027-01-07', 8, '2027-01-07T09:00:00.000Z')

  const request = { id: 'seq-1', type: 'sick', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-07', hoursPerDay: 8, totalHours: 24, approvedDays: afterChange2 }
  check(
    'Bug #3: two sequential approved changes each keep their own day-level decision time - available is 16h, not the buggy 8h',
    computeAvailableBalance({ storedBalanceHours: 24, otherRequests: [request], type: 'sick', balancesAsOf: '2027-01-06' }) === 16
  )
  // Jan 5 and Jan 6 were both decided on/before the Jan 6 cutoff (already
  // baked into the 24h stored balance); only Jan 7, decided after it, is
  // still owed.
  check(
    "Bug #3: each day's own approvedAt survived the second amendment unchanged",
    afterChange2.find((d) => d.date === '2027-01-05').approvedAt === '2026-12-01T00:00:00.000Z' &&
      afterChange2.find((d) => d.date === '2027-01-06').approvedAt === '2027-01-06T09:00:00.000Z' &&
      afterChange2.find((d) => d.date === '2027-01-07').approvedAt === '2027-01-07T09:00:00.000Z'
  )
}

// --- computeAvailableBalance: a pending change counts only NET NEW hours (bug #1) ---
{
  // Approved Jan 5-6 (24h... well, 16h at 8h/day - matching the bug report's
  // own numbers exactly), balances saved through Jan 6 with 24h stored.
  // Employee proposes extending through Jan 7 (one new day). Only that new
  // day's 8h should be held back - not the proposal's full 3-day/24h total,
  // which would double-count the two days that are simply carried forward
  // unchanged from the current approval.
  const approvedDays = buildApprovedDays('2027-01-05', '2027-01-06', 8, '2026-12-01T00:00:00.000Z')
  const approvedWithPendingExtension = {
    id: 'pc-1',
    type: 'sick',
    status: 'approved',
    startDate: '2027-01-05',
    endDate: '2027-01-06',
    hoursPerDay: 8,
    totalHours: 16,
    approvedDays,
    pendingChange: { startDate: '2027-01-05', endDate: '2027-01-07', hoursPerDay: 8, totalHours: 24, isCancellation: false },
  }
  check(
    'Bug #1: a pending extension counts only the net-new day (8h), not the full proposed total (24h) - available is 16h, not the buggy 0h',
    computeAvailableBalance({ storedBalanceHours: 24, otherRequests: [approvedWithPendingExtension], type: 'sick', balancesAsOf: '2027-01-06' }) === 16
  )

  // A proposed SHORTENING never gives hours back early - the full current
  // hold remains counted exactly as if no change were pending at all, until
  // Bryson actually decides it.
  const approvedWithPendingShortening = {
    id: 'pc-2',
    type: 'sick',
    status: 'approved',
    startDate: '2027-03-01',
    endDate: '2027-03-03', // currently approved: 3 days = 24h, none of it locked (no balancesAsOf)
    hoursPerDay: 8,
    totalHours: 24,
    approvedDays: buildApprovedDays('2027-03-01', '2027-03-03', 8, '2027-01-01T12:00:00.000Z'),
    pendingChange: { startDate: '2027-03-01', endDate: '2027-03-01', hoursPerDay: 8, totalHours: 8, isCancellation: false }, // proposed: 1 day = 8h
  }
  check(
    'Pending shortening: the full current hold (24h) remains counted, never reduced until Bryson approves',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [approvedWithPendingShortening], type: 'sick' }) === 40 - 24
  )

  const approvedWithPendingCancellation = {
    id: 'pc-3',
    type: 'sick',
    status: 'approved',
    startDate: '2027-03-01',
    endDate: '2027-03-01',
    hoursPerDay: 8,
    totalHours: 8,
    approvedDays: buildApprovedDays('2027-03-01', '2027-03-01', 8, '2027-01-01T12:00:00.000Z'),
    pendingChange: { isCancellation: true, totalHours: 0 },
  }
  check(
    'Pending cancellation: the current approved hours (8h) remain fully counted until Bryson decides',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [approvedWithPendingCancellation], type: 'sick' }) === 40 - 8
  )

  // Legacy data with no approvedDays at all falls back to the proposed
  // change's full total, the simpler pre-existing conservative behavior.
  const legacyPending = {
    id: 'pc-4', type: 'sick', status: 'approved', startDate: '2027-03-01', endDate: '2027-03-01', hoursPerDay: 8, totalHours: 8,
    pendingChange: { startDate: '2027-03-01', endDate: '2027-03-03', hoursPerDay: 8, totalHours: 24, isCancellation: false },
  }
  check(
    'Legacy data with no approvedDays falls back to the full proposed total',
    computeAvailableBalance({ storedBalanceHours: 40, otherRequests: [legacyPending], type: 'sick' }) === 40 - 8 - 24
  )
}

// --- recomputeChangeWarnings ---
{
  const employee = { id: 'emp-1', sickBalanceHours: 16, balancesAsOf: null }
  const request = {
    id: 'r1',
    employeeId: 'emp-1',
    type: 'sick',
    status: 'approved',
    startDate: '2027-04-01',
    endDate: '2027-04-01',
    hoursPerDay: 8,
    totalHours: 8,
    pendingChange: { startDate: '2027-04-01', endDate: '2027-04-05', hoursPerDay: 8, totalHours: 40, isCancellation: false, proposedAt: '2027-03-01T00:00:00.000Z' }, // 5 workdays = 40h, way over the 16h balance
  }
  const warnings = recomputeChangeWarnings({ request, employee, otherRequestsForEmployee: [request] })
  check('recomputeChangeWarnings: flags a proposed change that would exceed the available balance', warnings.some((w) => /exceeds/i.test(w)))

  const noChange = { ...request, pendingChange: null }
  check('recomputeChangeWarnings: returns no warnings when there is no pending change', recomputeChangeWarnings({ request: noChange, employee, otherRequestsForEmployee: [noChange] }).length === 0)

  // Bug #1's false-positive: 16h stored, currently approved Jan 5-6 (both
  // locked, already baked in), proposing to extend through Jan 7 - only 8h
  // of NEW hours, which fits easily. The old bulk-total comparison (24h
  // against 16h) would have wrongly flagged this as over-balance.
  const employee2 = { id: 'emp-2', sickBalanceHours: 16, balancesAsOf: '2027-01-06' }
  const approvedDays2 = buildApprovedDays('2027-01-05', '2027-01-06', 8, '2026-12-01T00:00:00.000Z')
  const request2 = {
    id: 'r2', employeeId: 'emp-2', type: 'sick', status: 'approved', startDate: '2027-01-05', endDate: '2027-01-06', hoursPerDay: 8, totalHours: 16,
    approvedDays: approvedDays2,
    pendingChange: { startDate: '2027-01-05', endDate: '2027-01-07', hoursPerDay: 8, totalHours: 24, isCancellation: false, proposedAt: '2027-01-06T12:00:00.000Z' },
  }
  const warnings2 = recomputeChangeWarnings({ request: request2, employee: employee2, otherRequestsForEmployee: [request2] })
  check("Bug #1: no false over-balance flag when only the net-new hours (8h) are checked against what's available (16h)", !warnings2.some((w) => /exceeds/i.test(w)))
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
