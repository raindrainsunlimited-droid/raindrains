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
// `pg` is NOT currently in package.json (adding an unused/untested native
// dependency risked breaking `npm install` / the static site's postinstall
// build on this branch). Before going live, run `npm install pg` and wire
// DATABASE_URL to a real Postgres instance (Vercel Postgres or Neon both
// work without code changes here, since they speak standard Postgres).
//
// Expected schema (create these before going live):
//   employees(id, username, password_hash, display_name, email, role,
//             hire_date, pto_balance_hours, sick_balance_hours,
//             balances_as_of, active, created_at)
//   requests(id, employee_id, type, start_date, end_date, hours_per_day,
//            total_hours, status, created_at, decided_at, decided_by)
//   login_attempts(id, username, succeeded, ip, created_at)

import { isStorageConfigured, NotConfiguredError } from './config.js'

class PostgresStorage {
  constructor(pool) {
    this.pool = pool
  }

  async getEmployeeByUsername(username) {
    const { rows } = await this.pool.query('SELECT * FROM employees WHERE username = $1 AND active = true', [username])
    return rows[0] || null
  }

  async getEmployeeById(id) {
    const { rows } = await this.pool.query('SELECT * FROM employees WHERE id = $1', [id])
    return rows[0] || null
  }

  async listEmployees() {
    const { rows } = await this.pool.query('SELECT * FROM employees ORDER BY display_name')
    return rows
  }

  async createEmployee(employee) {
    const { rows } = await this.pool.query(
      `INSERT INTO employees (username, password_hash, display_name, email, role, hire_date, pto_balance_hours, sick_balance_hours, balances_as_of, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true) RETURNING *`,
      [employee.username, employee.passwordHash, employee.displayName, employee.email, employee.role, employee.hireDate, employee.ptoBalanceHours, employee.sickBalanceHours, employee.balancesAsOf]
    )
    return rows[0]
  }

  async setEmployeeActive(id, active) {
    await this.pool.query('UPDATE employees SET active = $2 WHERE id = $1', [id, active])
  }

  async setEmployeePasswordHash(id, passwordHash) {
    await this.pool.query('UPDATE employees SET password_hash = $2 WHERE id = $1', [id, passwordHash])
  }

  async setEmployeeBalances(id, { ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate }) {
    await this.pool.query(
      'UPDATE employees SET pto_balance_hours = $2, sick_balance_hours = $3, balances_as_of = $4, hire_date = $5 WHERE id = $1',
      [id, ptoBalanceHours, sickBalanceHours, balancesAsOf, hireDate]
    )
  }

  async createRequest(request) {
    const { rows } = await this.pool.query(
      `INSERT INTO requests (employee_id, type, start_date, end_date, hours_per_day, total_hours, status)
       VALUES ($1,$2,$3,$4,$5,$6,'pending') RETURNING *`,
      [request.employeeId, request.type, request.startDate, request.endDate, request.hoursPerDay, request.totalHours]
    )
    return rows[0]
  }

  async listRequestsForEmployee(employeeId) {
    const { rows } = await this.pool.query('SELECT * FROM requests WHERE employee_id = $1 ORDER BY created_at DESC', [employeeId])
    return rows
  }

  async listAllRequests() {
    const { rows } = await this.pool.query('SELECT * FROM requests ORDER BY created_at DESC')
    return rows
  }

  async decideRequest(id, { status, decidedBy }) {
    const { rows } = await this.pool.query(
      "UPDATE requests SET status = $2, decided_at = now(), decided_by = $3 WHERE id = $1 AND status = 'pending' RETURNING *",
      [id, status, decidedBy]
    )
    return rows[0] || null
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

export async function getStorage() {
  if (!isStorageConfigured()) throw new NotConfiguredError(['DATABASE_URL'])
  if (!cachedPool) {
    let pg
    try {
      pg = await import('pg')
    } catch {
      throw new Error("The 'pg' package is not installed yet. Run `npm install pg` before DATABASE_URL can be used.")
    }
    const { Pool } = pg.default ?? pg
    cachedPool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  }
  return new PostgresStorage(cachedPool)
}
