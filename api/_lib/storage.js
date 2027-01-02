// Storage interface for the real (non-demo) backend. No database exists yet
// — DATABASE_URL is unset in every environment right now — so this file
// defines the contract every handler codes against, plus a Postgres-backed
// implementation that only activates once DATABASE_URL is actually set.
//
// IMPORTANT: this file intentionally has NO in-memory fallback. If
// DATABASE_URL is missing, getStorage() throws NotConfiguredError rather
// than silently using a fake store, so there is no code path that could
// accidentally ship an insecure in-memory "database" to production.
//
// `pg` IS now a real dependency (see package.json) and db/schema.sql has
// the exact schema to create before going live. Vercel Postgres and Neon
// both work unmodified, since they speak standard Postgres.
//
// Every row returned by this file is normalized to camelCase field names
// (matching what rules.js and every /api handler expect) with dates as
// plain yyyy-mm-dd strings and numeric columns as real JS numbers - never
// the raw snake_case / pg-driver-native shapes. Do the normalization HERE,
// once, rather than in every call site.

import { isStorageConfigured, NotConfiguredError } from './config.js'
import { buildApprovedDays, applyApprovedDaysChange } from '../../src/timeoff/rules.js'

let pgTypesPatched = false

function toNumber(value) {
  if (value === null || value === undefined) return value
  return typeof value === 'string' ? Number(value) : value
}

function toIsoDateString(value) {
  if (value === null || value === undefined) return value
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

// created_at/decided_at are TIMESTAMPTZ columns, which node-postgres parses
// into JS Date objects by default (unlike DATE, which we override to stay
// a plain string — see getStorage() below). Normalize those to full ISO
// timestamp strings too, so nothing downstream ever calls String(date) or
// date.slice() on an actual Date object and silently gets garbage (e.g.
// "Thu Jan 02 2027...") instead of an ISO string.
function toIsoTimestampString(value) {
  if (value === null || value === undefined) return value
  if (value instanceof Date) return value.toISOString()
  return value
}

function normalizeEmployeeRow(row) {
  if (!row) return row
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    displayName: row.display_name,
    email: row.email,
    role: row.role,
    hireDate: toIsoDateString(row.hire_date),
    ptoBalanceHours: toNumber(row.pto_balance_hours),
    sickBalanceHours: toNumber(row.sick_balance_hours),
    balancesAsOf: toIsoDateString(row.balances_as_of),
    active: row.active,
    mustChangePassword: row.must_change_password,
    sessionVersion: toNumber(row.session_version) ?? 0,
    createdAt: toIsoTimestampString(row.created_at),
  }
}

// approved_days entries store their date/approvedAt as plain strings in the
// jsonb column already (they were written as strings by this same code),
// so no Date-object normalization is needed here the way it is for the
// request's own columns - just the numeric hoursPerDay.
function normalizeApprovedDays(value) {
  if (!value) return value
  return value.map((d) => ({ ...d, hoursPerDay: toNumber(d.hoursPerDay) }))
}

function normalizeRequestRow(row) {
  if (!row) return row
  const pendingChange = row.pending_change
    ? { ...row.pending_change, totalHours: toNumber(row.pending_change.totalHours) }
    : null
  return {
    id: row.id,
    employeeId: row.employee_id,
    type: row.type,
    startDate: toIsoDateString(row.start_date),
    endDate: toIsoDateString(row.end_date),
    hoursPerDay: toNumber(row.hours_per_day),
    totalHours: toNumber(row.total_hours),
    status: row.status,
    createdAt: toIsoTimestampString(row.created_at),
    decidedAt: toIsoTimestampString(row.decided_at),
    decidedBy: row.decided_by,
    approvedDays: normalizeApprovedDays(row.approved_days),
    pendingChange,
  }
}

class PostgresStorage {
  constructor(pool) {
    this.pool = pool
  }

  async getEmployeeByUsername(username) {
    const { rows } = await this.pool.query('SELECT * FROM employees WHERE username = $1 AND active = true', [username])
    return normalizeEmployeeRow(rows[0])
  }

  async getEmployeeById(id) {
    const { rows } = await this.pool.query('SELECT * FROM employees WHERE id = $1', [id])
    return normalizeEmployeeRow(rows[0])
  }

  async listEmployees() {
    const { rows } = await this.pool.query('SELECT * FROM employees ORDER BY display_name')
    return rows.map(normalizeEmployeeRow)
  }

  async createEmployee(employee) {
    const { rows } = await this.pool.query(
      `INSERT INTO employees (username, password_hash, display_name, email, role, hire_date, pto_balance_hours, sick_balance_hours, balances_as_of, active, must_change_password, session_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,true,0) RETURNING *`,
      [employee.username, employee.passwordHash, employee.displayName, employee.email, employee.role, employee.hireDate, employee.ptoBalanceHours, employee.sickBalanceHours, employee.balancesAsOf]
    )
    return normalizeEmployeeRow(rows[0])
  }

  async setEmployeeActive(id, active) {
    await this.pool.query('UPDATE employees SET active = $2 WHERE id = $1', [id, active])
  }

  // Always bumps session_version, so ANY password hash change - an admin
  // reset or a self-service change - immediately invalidates every other
  // signed session cookie already issued for this employee, not just the
  // one making the request.
  async setEmployeePasswordHash(id, passwordHash, { mustChangePassword = true } = {}) {
    const { rows } = await this.pool.query(
      'UPDATE employees SET password_hash = $2, must_change_password = $3, session_version = session_version + 1 WHERE id = $1 RETURNING *',
      [id, passwordHash, mustChangePassword]
    )
    return normalizeEmployeeRow(rows[0])
  }

  // hireDate is COALESCEd rather than overwritten outright, so a caller
  // (e.g. the balances-save form, which doesn't always send it) can never
  // accidentally blank out an employee's hire date just by omitting it.
  async setEmployeeBalances(id, { ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate }) {
    await this.pool.query(
      'UPDATE employees SET pto_balance_hours = $2, sick_balance_hours = $3, balances_as_of = $4, hire_date = COALESCE($5, hire_date) WHERE id = $1',
      [id, ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate ?? null]
    )
  }

  async createRequest(request) {
    const { rows } = await this.pool.query(
      `INSERT INTO requests (employee_id, type, start_date, end_date, hours_per_day, total_hours, status)
       VALUES ($1,$2,$3,$4,$5,$6,'pending') RETURNING *`,
      [request.employeeId, request.type, request.startDate, request.endDate, request.hoursPerDay, request.totalHours]
    )
    return normalizeRequestRow(rows[0])
  }

  async listRequestsForEmployee(employeeId) {
    const { rows } = await this.pool.query('SELECT * FROM requests WHERE employee_id = $1 ORDER BY created_at DESC', [employeeId])
    return rows.map(normalizeRequestRow)
  }

  async listAllRequests() {
    const { rows } = await this.pool.query('SELECT * FROM requests ORDER BY created_at DESC')
    return rows.map(normalizeRequestRow)
  }

  async getRequestById(id) {
    const { rows } = await this.pool.query('SELECT * FROM requests WHERE id = $1', [id])
    return normalizeRequestRow(rows[0])
  }

  // On approval, seeds approved_days with one entry per workday, each
  // stamped with this SAME decision timestamp (decidedAt, reused exactly
  // for every entry's approvedAt rather than re-reading it back from the
  // row) - this is the per-day record every later balance calculation and
  // sick-leave change reads from (see rules.js). A denial needs no such
  // record - nothing is ever "approved" for it to track.
  async decideRequest(id, { status, decidedBy }) {
    const decidedAt = new Date()
    const { rows } = await this.pool.query(
      "UPDATE requests SET status = $2, decided_at = $4, decided_by = $3 WHERE id = $1 AND status = 'pending' RETURNING *",
      [id, status, decidedBy, decidedAt]
    )
    const updated = rows[0]
    if (!updated) return null
    if (status !== 'approved') return normalizeRequestRow(updated)

    const approvedDays = buildApprovedDays(toIsoDateString(updated.start_date), toIsoDateString(updated.end_date), toNumber(updated.hours_per_day), decidedAt.toISOString())
    const { rows: withDays } = await this.pool.query('UPDATE requests SET approved_days = $2::jsonb WHERE id = $1 RETURNING *', [id, JSON.stringify(approvedDays)])
    return normalizeRequestRow(withDays[0])
  }

  // Direct in-place edit of a still-pending request, by its own owner. No
  // approval gate applies here - it hasn't been decided on at all yet, so
  // there's nothing for a change to wait on.
  async updatePendingRequest(id, employeeId, { startDate, endDate, hoursPerDay, totalHours }) {
    const { rows } = await this.pool.query(
      `UPDATE requests SET start_date = $3, end_date = $4, hours_per_day = $5, total_hours = $6
       WHERE id = $1 AND employee_id = $2 AND status = 'pending' RETURNING *`,
      [id, employeeId, startDate, endDate, hoursPerDay, totalHours]
    )
    return normalizeRequestRow(rows[0]) || null
  }

  // Withdraws a still-pending request, by its own owner. Guards on status =
  // 'pending' the same way decideRequest does, so a race with Bryson
  // approving/denying the SAME request at the same moment is resolved by
  // whichever UPDATE's WHERE clause actually matches a row first - the
  // loser gets back null (see api/requests/change.js, which turns a null
  // here into a 409 rather than claiming success either way).
  async withdrawPendingRequest(id, employeeId) {
    const { rows } = await this.pool.query(
      "UPDATE requests SET status = 'cancelled', decided_at = now(), decided_by = $2 WHERE id = $1 AND employee_id = $2 AND status = 'pending' RETURNING *",
      [id, employeeId]
    )
    return normalizeRequestRow(rows[0]) || null
  }

  // Proposes a change (or a cancellation, which is stored the same way with
  // isCancellation: true) on an already-APPROVED request, by its own owner.
  // Refuses if a change is already pending - only one at a time.
  async proposeChangeOnApproved(id, employeeId, change) {
    const { rows } = await this.pool.query(
      `UPDATE requests SET pending_change = $3::jsonb
       WHERE id = $1 AND employee_id = $2 AND status = 'approved' AND pending_change IS NULL RETURNING *`,
      [id, employeeId, JSON.stringify(change)]
    )
    return normalizeRequestRow(rows[0]) || null
  }

  // Bryson's decision on a request's pending change. Returns
  // { updated, previous } on success, or null if there's no such request
  // with a change actually still pending (including the case where it was
  // already decided a moment ago - see api/requests/decide-change.js,
  // which is expected to re-validate the proposal against the employee's
  // CURRENT balancesAsOf before calling this, since that can have changed
  // since the employee proposed it).
  // - 'denied': discards the proposal; the original request is left
  //   completely untouched (still fully approved, as it always was).
  // - 'approved' + isCancellation: the request moves to 'cancelled'.
  // - 'approved', otherwise: applies the proposed dates/hours, and merges
  //   the new day range into approved_days via applyApprovedDaysChange -
  //   days unaffected by this change keep their own original approvedAt
  //   untouched, so a later SECOND amendment can never lose track of which
  //   days an EARLIER amendment already locked in (see rules.js).
  async decideChange(id, decision, decidedBy) {
    const { rows: existingRows } = await this.pool.query(
      "SELECT * FROM requests WHERE id = $1 AND status = 'approved' AND pending_change IS NOT NULL",
      [id]
    )
    const existing = normalizeRequestRow(existingRows[0])
    if (!existing) return null

    if (decision === 'denied') {
      const { rows } = await this.pool.query('UPDATE requests SET pending_change = NULL WHERE id = $1 RETURNING *', [id])
      return { updated: normalizeRequestRow(rows[0]), previous: existing }
    }

    const change = existing.pendingChange
    const decidedAt = new Date()
    if (change.isCancellation) {
      const { rows } = await this.pool.query(
        "UPDATE requests SET status = 'cancelled', pending_change = NULL, decided_at = now() WHERE id = $1 RETURNING *",
        [id]
      )
      return { updated: normalizeRequestRow(rows[0]), previous: existing }
    }

    const approvedDays = applyApprovedDaysChange(existing.approvedDays, change.startDate, change.endDate, change.hoursPerDay, decidedAt.toISOString())
    const { rows } = await this.pool.query(
      `UPDATE requests SET
         start_date = $2, end_date = $3, hours_per_day = $4, total_hours = $5,
         approved_days = $6::jsonb, pending_change = NULL
       WHERE id = $1 RETURNING *`,
      [id, change.startDate, change.endDate, change.hoursPerDay, change.totalHours, JSON.stringify(approvedDays)]
    )
    return { updated: normalizeRequestRow(rows[0]), previous: existing }
  }

  async recordHistory({ requestId, actorId, action, details }) {
    await this.pool.query(
      'INSERT INTO request_history (request_id, actor_id, action, details) VALUES ($1, $2, $3, $4::jsonb)',
      [requestId, actorId, action, JSON.stringify(details)]
    )
  }

  async listHistoryForRequest(requestId) {
    const { rows } = await this.pool.query('SELECT * FROM request_history WHERE request_id = $1 ORDER BY created_at ASC', [requestId])
    return rows.map((r) => ({ id: r.id, requestId: r.request_id, actorId: r.actor_id, action: r.action, details: r.details, createdAt: toIsoTimestampString(r.created_at) }))
  }

  async recordLoginAttempt({ username, succeeded, ip }) {
    await this.pool.query('INSERT INTO login_attempts (username, succeeded, ip) VALUES ($1,$2,$3)', [username, succeeded, ip])
  }

  async countRecentFailedAttempts({ username, ip, windowMinutes }) {
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS n FROM login_attempts
       WHERE (username = $1 OR ip = $2) AND succeeded = false AND created_at > now() - ($3 || ' minutes')::interval`,
      [username, ip, windowMinutes]
    )
    return rows[0]?.n ?? 0
  }
}

let cachedPool = null
let testPoolOverride = null

// Test-only seam: lets scripts/test-timeoff-db-integration.mjs point every
// *real, unmodified* /api handler's bare `getStorage()` call at a PGlite
// instance instead of a real `pg` Pool, without the handlers themselves
// knowing or caring. Nothing in production code calls this - it's not
// exported from anywhere handlers import from except directly by the test
// file - and isStorageConfigured()/DATABASE_URL are irrelevant once it's
// set, by design, so the test doesn't need a fake DATABASE_URL value sitting
// in the environment.
export function __setTestStoragePool(pool) {
  testPoolOverride = pool
}

// `poolOverride` exists ONLY so tests can inject a PGlite (in-memory
// Postgres) instance in place of a real `pg` Pool - see
// scripts/test-timeoff-db-integration.mjs. Production code never passes
// this; every real caller in /api calls getStorage() with no arguments.
export async function getStorage(poolOverride) {
  if (poolOverride) return new PostgresStorage(poolOverride)
  if (testPoolOverride) return new PostgresStorage(testPoolOverride)

  if (!isStorageConfigured()) throw new NotConfiguredError(['DATABASE_URL'])
  if (!cachedPool) {
    let pg
    try {
      pg = await import('pg')
    } catch {
      throw new Error("The 'pg' package is not installed yet. Run `npm install pg` before DATABASE_URL can be used.")
    }
    const pgModule = pg.default ?? pg
    if (!pgTypesPatched) {
      // DATE columns (OID 1082): return the raw 'yyyy-mm-dd' string instead
      // of letting node-postgres parse it into a JS Date. A Date object
      // here is what previously crashed validateRequest() with "Invalid
      // time value" once it hit a template-literal date parse downstream.
      pgModule.types.setTypeParser(1082, (val) => val)
      pgTypesPatched = true
    }
    const { Pool } = pgModule
    cachedPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      // Verify the server's certificate properly. Most managed Postgres
      // (Vercel Postgres, Neon) present certs chained to a public CA that
      // Node's default trust store already verifies; DATABASE_SSL_CA is an
      // optional escape hatch (a CA cert string) for a provider that needs
      // one. Never set rejectUnauthorized:false - that skips verifying the
      // server's identity entirely.
      ssl: process.env.DATABASE_SSL_CA ? { rejectUnauthorized: true, ca: process.env.DATABASE_SSL_CA } : { rejectUnauthorized: true },
    })
  }
  return new PostgresStorage(cachedPool)
}
