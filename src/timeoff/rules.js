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

// Splits the Mon-Fri workdays in [startIso, endIso] by whether each falls
// strictly after `cutoffIso` or on/before it. Used by computeAvailableBalance
// to figure out how much of an approved request's hours QuickBooks-style
// accounting would or wouldn't have already reflected as of that cutoff.
function splitWorkdaysByCutoff(startIso, endIso, cutoffIso) {
  let after = 0
  let onOrBefore = 0
  let cursor = parseIsoDate(startIso)
  const end = parseIsoDate(endIso)
  while (cursor.getTime() <= end.getTime()) {
    const dow = cursor.getUTCDay() // 0 = Sunday, 6 = Saturday
    if (dow !== 0 && dow !== 6) {
      const iso = cursor.toISOString().slice(0, 10)
      if (iso > cutoffIso) after++
      else onOrBefore++
    }
    cursor = new Date(cursor.getTime() + 86400000)
  }
  return { after, onOrBefore }
}

/**
 * Computes the available balance for a leave type: the stored balance minus
 * hours already committed to OTHER requests of the same type that are not
 * yet reflected in that stored balance.
 *
 * The cutoff is about the LEAVE DAYS, not when a request was decided -
 * QuickBooks (and any real payroll process) only reduces a balance once the
 * time off is actually taken and paid, not on whatever day Bryson happened
 * to click "approve". So for each approved request:
 *   - Workdays strictly AFTER balancesAsOf always count (that time hasn't
 *     been taken yet as of the cutoff, so it can't be reflected yet).
 *   - Workdays ON OR BEFORE balancesAsOf only count if the request was
 *     DECIDED (in Eastern time) after balancesAsOf too - if it was decided
 *     before/on the cutoff, Bryson's manually-entered balance is assumed to
 *     already account for it; if decided after, it couldn't have been
 *     reflected yet even though the leave itself already happened.
 *
 * - Pending requests always count in full, regardless of dates - they're
 *   never reflected in any stored balance yet, by definition.
 * - Denied requests never count.
 * - If `balancesAsOf` is missing, or a given request has no `decidedAt`
 *   (e.g. legacy data), fall back to counting that request's full hours -
 *   the simpler pre-existing behavior, applied conservatively.
 */
export function computeAvailableBalance({ storedBalanceHours, otherRequests, type, excludeRequestId, balancesAsOf }) {
  const committed = (otherRequests || [])
    .filter((r) => r.type === type)
    .filter((r) => !excludeRequestId || r.id !== excludeRequestId)
    .reduce((sum, r) => {
      if (r.status === 'pending') return sum + r.totalHours
      if (r.status !== 'approved') return sum // denied (or anything else) never counts
      if (!balancesAsOf || !r.decidedAt) return sum + r.totalHours // no cutoff info - old simple behavior

      const { after, onOrBefore } = splitWorkdaysByCutoff(r.startDate, r.endDate, balancesAsOf)
      const decidedAfterCutoff = toEasternDate(r.decidedAt) > balancesAsOf
      const hours = after * r.hoursPerDay + (decidedAfterCutoff ? onOrBefore * r.hoursPerDay : 0)
      return sum + hours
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
  const availableBalanceHours = computeAvailableBalance({
    storedBalanceHours: request.type === 'pto' ? employee.ptoBalanceHours : employee.sickBalanceHours,
    otherRequests: otherRequestsForEmployee || [],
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
  return result.warnings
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
