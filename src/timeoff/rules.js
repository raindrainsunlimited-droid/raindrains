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

// Calendar-day count between two ISO yyyy-mm-dd dates, inclusive of both ends.
// Judgment call: weekends/holidays are not excluded, since the spec gave no
// work-week definition; Bryson can ask for that refinement later if needed.
export function daysBetweenInclusive(startIso, endIso) {
  const start = new Date(`${startIso}T00:00:00Z`)
  const end = new Date(`${endIso}T00:00:00Z`)
  const diffMs = end.getTime() - start.getTime()
  return Math.round(diffMs / 86400000) + 1
}

function parseIsoDate(iso) {
  return new Date(`${iso}T00:00:00Z`)
}

export function addDays(iso, days) {
  const d = parseIsoDate(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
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

  const numDays = daysBetweenInclusive(startDate, endDate)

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

  const totalHours = numDays * hoursPerDay

  if (typeof availableBalanceHours === 'number' && totalHours > availableBalanceHours) {
    warnings.push(`This request (${totalHours}h) exceeds the employee's available ${type.toUpperCase()} balance (${availableBalanceHours}h, after accounting for other pending/approved requests).`)
  }

  return { valid: true, errors, warnings, totalHours }
}

/**
 * Computes the available balance for a leave type: the stored balance minus
 * hours already committed to other pending or approved requests of the same
 * type (excluding denied/cancelled ones, and excluding the request being
 * evaluated itself, if any).
 */
export function computeAvailableBalance({ storedBalanceHours, otherRequests, type, excludeRequestId }) {
  const committed = (otherRequests || [])
    .filter((r) => r.type === type)
    .filter((r) => r.status === 'pending' || r.status === 'approved')
    .filter((r) => !excludeRequestId || r.id !== excludeRequestId)
    .reduce((sum, r) => sum + r.totalHours, 0)
  return storedBalanceHours - committed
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
