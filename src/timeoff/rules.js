// Shared, dependency-free business-rule logic for the employee time-off tool.
// Imported directly (ESM) by the Vercel serverless functions under /api, and
// loaded in the browser as a plain <script type="module"> for both the real
// app shell and the client-only demo. Keep this file free of Node-only APIs
// (no fs/path/etc) and free of any import so it runs unmodified in both places.

export const LEAVE_TYPES = ['pto', 'sick']

export const PTO_RULES = {
  hoursPerDay: 8,
  minNoticeDays: 14,
  minTenureDays: 90,
}

export const SICK_RULES = {
  allowedHoursPerDay: [4, 8],
}

// Calendar-day count between two ISO yyyy-mm-dd dates, inclusive of both
// ends. Used for notice-period and tenure checks, which are calendar
// concepts, not workday concepts.
export function daysBetweenInclusive(startIso, endIso) {
  const start = new Date(`${startIso}T00:00:00Z`)
  const end = new Date(`${endIso}T00:00:00Z`)
  const diffMs = end.getTime() - start.getTime()
  return Math.round(diffMs / 86400000) + 1
}

// Workday (Mon-Fri) count between two ISO yyyy-mm-dd dates, inclusive of
// both ends. This is what actually gets paid out as PTO/sick hours -
// weekends are never counted as leave days.
export function workdaysBetweenInclusive(startIso, endIso) {
  let count = 0
  let cursor = parseIsoDate(startIso)
  const end = parseIsoDate(endIso)
  while (cursor.getTime() <= end.getTime()) {
    const dow = cursor.getUTCDay() // 0 = Sunday, 6 = Saturday
    if (dow !== 0 && dow !== 6) count++
    cursor = new Date(cursor.getTime() + 86400000)
  }
  return count
}

function parseIsoDate(iso) {
  return new Date(`${iso}T00:00:00Z`)
}

export function addDays(iso, days) {
  const d = parseIsoDate(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// Converts any timestamp (a Date, an ISO string, or anything `new Date()`
// accepts) to its America/New_York calendar date, as a yyyy-mm-dd string.
// This is the one shared place that does this conversion - every caller
// that needs "what Eastern calendar date did this timestamp fall on"
// (createdAt, decidedAt, "now") must go through this, never
// `String(x).slice(0, 10)` on a UTC timestamp, which silently gives the
// wrong day whenever it's already evening in UTC-ahead Eastern time.
export function toEasternDate(timestamp) {
  const d = timestamp instanceof Date ? timestamp : new Date(timestamp)
  // en-CA formats as yyyy-mm-dd, which is exactly what the rest of this
  // file expects - no manual string rearranging needed.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
}

// "Today" as a yyyy-mm-dd string in America/New_York, not the server's or
// browser's local/UTC clock. Same-day sick leave and the 14-day PTO notice
// check both depend on this being correct in the evening Eastern time, when
// UTC has already rolled over to the next calendar day.
export function todayInEastern() {
  return toEasternDate(new Date())
}

/**
 * Validates a single leave request against the PTO/sick rules.
 * Returns { valid: boolean, errors: string[], warnings: string[], totalHours: number }
 * `errors` are hard problems (malformed input); `warnings` are the
 * 14-day-notice / 90-day-tenure / same-day-sick-call / over-balance flags
 * that Bryson can still see and override, per spec ("warn and flag, admin
 * makes the final decision").
 */
export function validateRequest({ type, startDate, endDate, hoursPerDay, submittedOn, hireDate, availableBalanceHours }) {
  const errors = []
  const warnings = []

  if (!LEAVE_TYPES.includes(type)) errors.push('Leave type must be "pto" or "sick".')
  if (!startDate || !endDate) errors.push('Start and end date are required.')
  if (startDate && endDate && endDate < startDate) errors.push('End date cannot be before start date.')

  if (errors.length) return { valid: false, errors, warnings, totalHours: 0 }

  const numWorkdays = workdaysBetweenInclusive(startDate, endDate)
  if (numWorkdays === 0) {
    errors.push('This date range has no workdays (Monday-Friday) in it. Weekends are never counted as leave.')
    return { valid: false, errors, warnings, totalHours: 0 }
  }

  if (type === 'pto') {
    if (hoursPerDay !== PTO_RULES.hoursPerDay) {
      errors.push(`PTO must be requested in full ${PTO_RULES.hoursPerDay}-hour days.`)
    }
    const noticeDays = daysBetweenInclusive(submittedOn, startDate) - 1
    if (noticeDays < PTO_RULES.minNoticeDays) {
      warnings.push(`This request gives only ${Math.max(noticeDays, 0)} day(s) notice; PTO policy calls for ${PTO_RULES.minNoticeDays} days.`)
    }
    if (hireDate) {
      const eligibleFrom = addDays(hireDate, PTO_RULES.minTenureDays)
      if (startDate < eligibleFrom) {
        warnings.push(`This employee reaches ${PTO_RULES.minTenureDays} days of tenure on ${eligibleFrom}; this request starts before that.`)
      }
    }
  } else if (type === 'sick') {
    if (!SICK_RULES.allowedHoursPerDay.includes(hoursPerDay)) {
      errors.push(`Sick leave must be requested as ${SICK_RULES.allowedHoursPerDay.join(' or ')} hours per day.`)
    }
    if (startDate === submittedOn) {
      warnings.push('This is a same-day sick request — remind the employee to also call or text Bryson directly, since a submitted request alone may not reach him in time.')
    }
  }

  if (errors.length) return { valid: false, errors, warnings, totalHours: 0 }

  const totalHours = numWorkdays * hoursPerDay

  if (typeof availableBalanceHours === 'number' && totalHours > availableBalanceHours) {
    warnings.push(`This request (${totalHours}h) exceeds the employee's available ${type.toUpperCase()} balance (${availableBalanceHours}h, after accounting for other pending/approved requests).`)
  }

  return { valid: true, errors, warnings, totalHours }
}

// Lists every Mon-Fri workday in [startIso, endIso] as yyyy-mm-dd strings.
export function workdayIsoList(startIso, endIso) {
  const out = []
  let cursor = parseIsoDate(startIso)
  const end = parseIsoDate(endIso)
  while (cursor.getTime() <= end.getTime()) {
    const dow = cursor.getUTCDay() // 0 = Sunday, 6 = Saturday
    if (dow !== 0 && dow !== 6) out.push(cursor.toISOString().slice(0, 10))
    cursor = new Date(cursor.getTime() + 86400000)
  }
  return out
}

// End-date auto-fill for the request form (pure, shared by the real app JS
// and the demo JS so both behave identically). When the employee picks a
// new start date: if no end date was set yet, or the previously-set end
// date is now before the new start date, default the end date to match the
// new start. Otherwise leave whatever later end date they'd already chosen
// alone - the end date can never end up before the start date, but we
// don't want to clobber a deliberately-chosen multi-day range just because
// they nudged the start date earlier within it.
export function autofillEndDate(newStartDate, previousEndDate) {
  if (!previousEndDate || previousEndDate < newStartDate) return newStartDate
  return previousEndDate
}

// Builds the per-day approval record for a request at the moment it is
// (first) approved or amended: one entry per Mon-Fri workday in its range,
// each carrying its OWN hoursPerDay and its OWN approval timestamp. This
// per-day timestamp is what lets a later amendment touch only the days
// that actually changed, instead of one shared decidedAt/changeDecidedAt
// field for the whole request (the single-field design this replaced could
// only remember ONE "decided after cutoff" answer at a time, so a second
// amendment silently overwrote the first one's day-level accounting - see
// applyApprovedDaysChange below for how an amendment updates this safely).
export function buildApprovedDays(startDate, endDate, hoursPerDay, approvedAt) {
  return workdayIsoList(startDate, endDate).map((date) => ({ date, hoursPerDay, approvedAt }))
}

// Whether a single approved day is already "locked" - i.e. already baked
// into the stored balance Bryson entered after running payroll, so an
// employee can never remove it or change its hours themselves. A day is
// locked only if BOTH the day itself AND its own approval both fall on or
// before balancesAsOf: a day that's in the past but was only approved (or
// amended) after the cutoff couldn't possibly be reflected in a balance
// Bryson entered before that approval happened.
function dayIsLocked(day, balancesAsOf) {
  if (!balancesAsOf) return false
  if (day.date > balancesAsOf) return false
  return toEasternDate(day.approvedAt) <= balancesAsOf
}

// Sum of hours across approvedDays that are NOT locked - i.e. hours not yet
// reflected in the stored balance, and so still need to be subtracted from
// it to get the true available balance. Locked days contribute 0: they're
// already accounted for in storedBalanceHours itself.
export function approvedDaysHours(approvedDays, balancesAsOf) {
  return (approvedDays || []).reduce((sum, day) => (dayIsLocked(day, balancesAsOf) ? sum : sum + day.hoursPerDay), 0)
}

// Applies an approved change (new start/end/hoursPerDay) to a request's
// current per-day approval record, producing the new one. Per day:
//   - present in both the old and new range, with the SAME hoursPerDay:
//     left completely untouched, including its original approvedAt - this
//     is what lets an unrelated earlier amendment's days keep their own
//     approval time instead of being overwritten by this one.
//   - present only in the new range (newly added), or present in both but
//     with a DIFFERENT hoursPerDay (re-valued): gets this change's own
//     approvedAt, since this decision is what newly commits that day/hours
//     combination.
//   - present only in the old range (dropped by this change): removed
//     entirely, so it can never again be mistaken for a "locked" day.
// Callers must have already run validateSickChange and confirmed it's
// allowed - that's what guarantees every currently-LOCKED day is present
// in the new range with unchanged hours, so this never silently re-stamps
// or drops a day that was already paid out.
export function applyApprovedDaysChange(currentApprovedDays, newStartDate, newEndDate, newHoursPerDay, changeApprovedAt) {
  const currentByDate = new Map((currentApprovedDays || []).map((d) => [d.date, d]))
  const newDates = new Set(workdayIsoList(newStartDate, newEndDate))
  const result = []
  for (const date of newDates) {
    const existing = currentByDate.get(date)
    if (existing && existing.hoursPerDay === newHoursPerDay) {
      result.push(existing)
    } else {
      result.push({ date, hoursPerDay: newHoursPerDay, approvedAt: changeApprovedAt })
    }
  }
  result.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return result
}

// Net NEW hours a proposed change would add beyond what's already counted
// for this request's CURRENT approved days - i.e. the hours that aren't
// reflected anywhere yet and so must be held back while the change awaits
// Bryson's decision. A day already present with the same-or-more hours
// contributes nothing extra; a brand new day counts in full; a day whose
// hours are proposed to increase counts only the increase. A proposed
// decrease, or a proposed removal of a day, never subtracts anything here -
// nothing is given back until Bryson actually approves the change (see
// computeAvailableBalance below).
export function netNewPendingHours(currentApprovedDays, proposedStartDate, proposedEndDate, proposedHoursPerDay) {
  const currentByDate = new Map((currentApprovedDays || []).map((d) => [d.date, d.hoursPerDay]))
  let net = 0
  for (const date of workdayIsoList(proposedStartDate, proposedEndDate)) {
    const curHours = currentByDate.get(date)
    net += curHours === undefined ? proposedHoursPerDay : Math.max(0, proposedHoursPerDay - curHours)
  }
  return net
}

/**
 * Whether an employee may self-service a proposed change (including a
 * cancellation, which is just the case where the request would end up with
 * zero days) to their own sick request, given its CURRENT approved days
 * (not just its original range - an earlier approved amendment can have
 * already added or removed days, and those must be judged on their own
 * merits too). A day is only off-limits if it's currently LOCKED (see
 * dayIsLocked above): already baked into the stored balance Bryson entered
 * after payroll. A locked day can never be removed, and can never have its
 * hoursPerDay changed, by the employee themselves - extending a request
 * with new days, or changing the hours on days that are NOT locked, is
 * always fine even while locked days exist elsewhere in the same request.
 */
export function validateSickChange({ currentApprovedDays, proposedStartDate, proposedEndDate, proposedHoursPerDay, isCancellation, balancesAsOf }) {
  const locked = (currentApprovedDays || []).filter((d) => dayIsLocked(d, balancesAsOf))
  if (locked.length === 0) return { allowed: true }
  if (isCancellation) {
    return { allowed: false, reason: 'This request includes day(s) already reflected in your stored balance. Contact Bryson directly to cancel it.' }
  }
  const proposedByDate = new Map(workdayIsoList(proposedStartDate, proposedEndDate).map((date) => [date, proposedHoursPerDay]))
  for (const day of locked) {
    const proposedHours = proposedByDate.get(day.date)
    if (proposedHours === undefined) {
      return { allowed: false, reason: 'This change would remove day(s) already reflected in your stored balance. Contact Bryson directly to change those days instead.' }
    }
    if (proposedHours !== day.hoursPerDay) {
      return { allowed: false, reason: 'This change would alter the hours on day(s) already reflected in your stored balance. Contact Bryson directly to change those days instead.' }
    }
  }
  return { allowed: true }
}

// Other requests for the same employee, other than denied or cancelled
// ones, whose date range overlaps the given one, so the same calendar day
// can never end up charged against a balance twice. Cancelled requests are
// excluded for the same reason denied ones are: there is no live leave on
// those days to overlap with. excludeRequestId lets a request be checked
// against its siblings without flagging itself.
export function overlappingRequests(range, otherRequests, excludeRequestId) {
  return (otherRequests || []).filter(
    (r) =>
      r.status !== 'denied' &&
      r.status !== 'cancelled' &&
      (!excludeRequestId || r.id !== excludeRequestId) &&
      range.startDate <= r.endDate &&
      r.startDate <= range.endDate
  )
}

// A human-readable overlap warning for validateRequest's warnings array, or
// null if there's no overlap. Shared by every call site that validates a
// brand-new date range against an employee's existing requests (new
// requests and sick-leave changes alike), so none of them can forget to
// check.
export function overlapWarning(range, otherRequests, excludeRequestId) {
  const overlaps = overlappingRequests(range, otherRequests, excludeRequestId)
  if (!overlaps.length) return null
  return `This request overlaps another request (${overlaps[0].startDate} to ${overlaps[0].endDate}).`
}

/**
 * Computes the available balance for a leave type: the stored balance minus
 * hours already committed to OTHER requests of the same type that are not
 * yet reflected in that stored balance.
 *
 * The cutoff is about the LEAVE DAYS, not when a request was decided -
 * QuickBooks (and any real payroll process) only reduces a balance once the
 * time off is actually taken and paid, not on whatever day Bryson happened
 * to click "approve". So for each approved request, per day (see
 * approvedDaysHours/dayIsLocked above):
 *   - Days strictly AFTER balancesAsOf always count (that time hasn't been
 *     taken yet as of the cutoff, so it can't be reflected yet).
 *   - Days ON OR BEFORE balancesAsOf only count if THAT DAY's own approval
 *     happened (in Eastern time) after balancesAsOf too - if it was
 *     approved before/on the cutoff, Bryson's manually-entered balance is
 *     assumed to already account for it; if approved after, it couldn't
 *     have been reflected yet even though the leave itself already
 *     happened. Each day tracks its own approval time independently, so a
 *     request amended more than once never loses track of which of its
 *     days were already locked in by an earlier amendment.
 *
 * - Pending requests always count in full, regardless of dates - they're
 *   never reflected in any stored balance yet, by definition.
 * - Denied and cancelled requests never count.
 * - If a given request has no approvedDays at all (e.g. legacy data from
 *   before this was tracked per-day), fall back to counting that request's
 *   full hours - the simpler pre-existing behavior, applied conservatively.
 * - An approved request can carry a `pendingChange` (the sick-leave
 *   change/cancel workflow): a proposed edit or cancellation awaiting
 *   Bryson's decision, while the original approval stays fully in effect in
 *   the meantime. While it's pending, the request's current (unaffected)
 *   hours are counted in full, PLUS only the NET NEW hours the proposed
 *   change would add beyond what's already counted (see
 *   netNewPendingHours) - never the proposed change's full total, which
 *   would double-count every day the change merely carries forward
 *   unchanged. A pending cancellation adds no net-new hours of its own; the
 *   current approved hours simply remain counted until decided either way,
 *   since nothing is given back until Bryson actually approves it.
 */
export function computeAvailableBalance({ storedBalanceHours, otherRequests, type, excludeRequestId, balancesAsOf }) {
  const committed = (otherRequests || [])
    .filter((r) => r.type === type)
    .filter((r) => !excludeRequestId || r.id !== excludeRequestId)
    .reduce((sum, r) => {
      if (r.status === 'pending') return sum + r.totalHours
      if (r.status !== 'approved') return sum // denied/cancelled (or anything else) never counts

      const approvedDays = r.approvedDays && r.approvedDays.length ? r.approvedDays : null
      const currentHours = approvedDays ? approvedDaysHours(approvedDays, balancesAsOf) : r.totalHours
      if (!r.pendingChange || r.pendingChange.isCancellation) return sum + currentHours

      const netNew = approvedDays
        ? netNewPendingHours(approvedDays, r.pendingChange.startDate, r.pendingChange.endDate, r.pendingChange.hoursPerDay)
        : r.pendingChange.totalHours
      return sum + currentHours + netNew
    }, 0)
  return storedBalanceHours - committed
}

/**
 * Recomputes the warning list for an already-submitted request, for
 * display purposes (e.g. on the admin page, where Bryson needs to see the
 * same short-notice/tenure/over-balance flags the employee saw at
 * submission time - these are never persisted, so they're recomputed from
 * the stored request + employee + sibling-request data instead).
 */
export function recomputeRequestWarnings({ request, employee, otherRequestsForEmployee }) {
  const others = otherRequestsForEmployee || []
  const availableBalanceHours = computeAvailableBalance({
    storedBalanceHours: request.type === 'pto' ? employee.ptoBalanceHours : employee.sickBalanceHours,
    otherRequests: others,
    type: request.type,
    excludeRequestId: request.id,
    balancesAsOf: employee.balancesAsOf,
  })
  const result = validateRequest({
    type: request.type,
    startDate: request.startDate,
    endDate: request.endDate,
    hoursPerDay: request.hoursPerDay,
    submittedOn: request.createdAt ? toEasternDate(request.createdAt) : request.startDate,
    hireDate: employee.hireDate,
    availableBalanceHours,
  })
  const overlap = overlapWarning({ startDate: request.startDate, endDate: request.endDate }, others, request.id)
  return overlap ? [...result.warnings, overlap] : result.warnings
}

/**
 * Recomputes the warning list for a PENDING CHANGE on an already-approved
 * sick request - the same idea as recomputeRequestWarnings above, but
 * evaluated against the proposed new dates/hours rather than the request's
 * current ones. The over-balance check here compares the change's NET NEW
 * hours (see netNewPendingHours) against the balance available once this
 * request's own current (unaffected-by-the-proposal) hold is set aside -
 * comparing the proposed range's FULL total against the balance would
 * double-count every day the change merely carries forward unchanged from
 * the current approval, which is exactly the false-positive over-balance
 * flag this replaces.
 */
export function recomputeChangeWarnings({ request, employee, otherRequestsForEmployee }) {
  if (!request.pendingChange || request.pendingChange.isCancellation) return []
  const others = (otherRequestsForEmployee || []).filter((r) => r.id !== request.id)
  const approvedDays = request.approvedDays && request.approvedDays.length ? request.approvedDays : null
  const currentHours = approvedDays ? approvedDaysHours(approvedDays, employee.balancesAsOf) : request.totalHours
  const netNew = approvedDays
    ? netNewPendingHours(approvedDays, request.pendingChange.startDate, request.pendingChange.endDate, request.pendingChange.hoursPerDay)
    : request.pendingChange.totalHours
  const availableExcludingThis = computeAvailableBalance({
    storedBalanceHours: employee.sickBalanceHours,
    otherRequests: others,
    type: 'sick',
    balancesAsOf: employee.balancesAsOf,
  })
  const availableForNetNew = availableExcludingThis - currentHours

  const result = validateRequest({
    type: 'sick',
    startDate: request.pendingChange.startDate,
    endDate: request.pendingChange.endDate,
    hoursPerDay: request.pendingChange.hoursPerDay,
    submittedOn: request.pendingChange.proposedAt ? toEasternDate(request.pendingChange.proposedAt) : todayInEastern(),
  })
  const warnings = [...result.warnings]
  if (netNew > availableForNetNew) {
    warnings.push(`This change (${netNew}h of new hours) exceeds the employee's available sick balance (${availableForNetNew}h, after accounting for other pending/approved requests).`)
  }
  const overlap = overlapWarning({ startDate: request.pendingChange.startDate, endDate: request.pendingChange.endDate }, others, request.id)
  if (overlap) warnings.push(overlap)
  return warnings
}

/**
 * Server-side data isolation helper: given the logged-in employee's id and a
 * list of all requests, returns only that employee's own requests. This is
 * the exact filter the /api/requests/list handler must apply — factored out
 * here so it has a single, directly-testable implementation rather than an
 * inline query condition that's easy to get wrong in one handler and not
 * another.
 */
export function filterRequestsForEmployee(allRequests, employeeId) {
  return (allRequests || []).filter((r) => r.employeeId === employeeId)
}
