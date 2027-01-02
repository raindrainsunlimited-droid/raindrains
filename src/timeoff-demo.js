// Fully client-side demo: no server calls at all, no real auth, entirely
// fictional data kept in localStorage in this browser only. Exists so
// Bryson can try the request/approve/deny flow before any real database
// or email account is wired up. See rules.js import below for the exact
// same validation logic the real server-backed app uses.
import { validateRequest, computeAvailableBalance, todayInEastern, recomputeRequestWarnings } from './timeoff/rules.js'
import { escapeHtml } from './timeoff-client.js'

const STORAGE_KEY = 'tof_demo_state_v1'

// A live function call, not a module-load-time constant: this demo can sit
// open in a browser tab across a midnight rollover, and "today" must
// always reflect the real current day (in America/New_York) at the moment
// a request is actually submitted, not whenever the page happened to load.
function today() {
  return todayInEastern()
}

function seedState() {
  const seededOn = today()
  return {
    employees: [
      { id: 'demo-1', displayName: 'Alex Rivera (Demo)', email: 'alex.demo@example.com', hireDate: '2025-06-01', ptoBalanceHours: 40, sickBalanceHours: 24, balancesAsOf: seededOn },
      { id: 'demo-2', displayName: 'Jordan Lee (Demo)', email: 'jordan.demo@example.com', hireDate: '2026-11-01', ptoBalanceHours: 16, sickBalanceHours: 16, balancesAsOf: seededOn }, // under 90 days tenure on purpose
      { id: 'demo-3', displayName: 'Sam Patel (Demo)', email: 'sam.demo@example.com', hireDate: '2024-03-15', ptoBalanceHours: 8, sickBalanceHours: 32, balancesAsOf: seededOn }, // low PTO balance on purpose
      { id: 'demo-4', displayName: 'Morgan Diaz (Demo)', email: 'morgan.demo@example.com', hireDate: '2023-09-10', ptoBalanceHours: 56, sickBalanceHours: 40, balancesAsOf: seededOn },
    ],
    requests: [],
    emails: [],
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw)
  } catch {
    // fall through to reseed
  }
  const fresh = seedState()
  saveState(fresh)
  return fresh
}

function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}

let state = loadState()

const actorSelect = document.getElementById('actorSelect')
const viewEl = document.getElementById('demoView')
const emailLogEl = document.getElementById('emailLog')
const resetBtn = document.getElementById('resetDemoBtn')

function populateActorOptions() {
  actorSelect.innerHTML =
    `<option value="admin">Bryson (Admin, Demo)</option>` + state.employees.map((e) => `<option value="${e.id}">${escapeHtml(e.displayName)}</option>`).join('')
}

function employeeRequests(employeeId) {
  return state.requests.filter((r) => r.employeeId === employeeId)
}

function logEmail(text) {
  state.emails.unshift({ at: new Date().toLocaleString(), text })
  state.emails = state.emails.slice(0, 20)
  saveState(state)
  renderEmailLog()
}

function renderEmailLog() {
  emailLogEl.innerHTML =
    state.emails.map((e) => `<div class="tof-email-preview"><strong>${escapeHtml(e.at)}</strong>\n${escapeHtml(e.text)}</div>`).join('') ||
    `<p class="tof-muted">No simulated emails yet — submit or decide a request to see one appear here instead of actually being sent.</p>`
}

function renderEmployeeView(employee, { pendingWarnings } = {}) {
  const reqs = employeeRequests(employee.id)
  const ptoAvailable = computeAvailableBalance({ storedBalanceHours: employee.ptoBalanceHours, otherRequests: reqs, type: 'pto', balancesAsOf: employee.balancesAsOf })
  const sickAvailable = computeAvailableBalance({ storedBalanceHours: employee.sickBalanceHours, otherRequests: reqs, type: 'sick', balancesAsOf: employee.balancesAsOf })

  viewEl.innerHTML = `
    <div class="tof-card">
      <h2>${escapeHtml(employee.displayName)} — hired ${employee.hireDate}</h2>
      <div class="tof-balances">
        <div class="tof-balance-pill"><div class="n">${ptoAvailable}h</div><div class="l">PTO available</div></div>
        <div class="tof-balance-pill"><div class="n">${sickAvailable}h</div><div class="l">Sick available</div></div>
      </div>
    </div>
    <div class="tof-card">
      <h2>Request time off</h2>
      <form id="demoRequestForm">
        <div class="tof-grid-2">
          <div class="tof-field"><label>Type</label>
            <select name="type" id="demoType"><option value="pto">PTO</option><option value="sick">Sick</option></select>
          </div>
          <div class="tof-field"><label>Hours/day</label><select name="hoursPerDay" id="demoHours"></select></div>
          <div class="tof-field"><label>Start date</label><input type="date" name="startDate" required></div>
          <div class="tof-field"><label>End date</label><input type="date" name="endDate" required></div>
        </div>
        <p class="tof-muted">Weekends are never counted as leave — only Monday through Friday in your date range uses PTO/sick hours. Sick leave never asks for a reason here, to match the real app. For a same-day sick absence, also call or text Bryson directly (in the real app) since the form alone may not reach him in time.</p>
        <button class="btn btn-primary" type="submit">Submit request</button>
        <div class="tof-error" id="demoReqError"></div>
        <div id="demoReqWarnings">${(pendingWarnings || []).map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('')}</div>
      </form>
    </div>
    <div class="tof-card">
      <h2>Your requests</h2>
      <table class="tof-table"><thead><tr><th>Type</th><th>Dates</th><th>Hours</th><th>Status</th></tr></thead>
      <tbody>${
        reqs
          .map((r) => `<tr><td data-label="Type">${escapeHtml(r.type.toUpperCase())}</td><td data-label="Dates"><span class="tof-date-range">${r.startDate} – ${r.endDate}</span></td><td data-label="Hours">${r.totalHours}h</td><td data-label="Status"><span class="tof-badge tof-badge-${r.status}">${escapeHtml(r.status)}</span></td></tr>`)
          .join('') || `<tr><td colspan="4" class="tof-muted">No requests yet.</td></tr>`
      }</tbody></table>
    </div>
  `

  const typeSel = document.getElementById('demoType')
  const hoursSel = document.getElementById('demoHours')
  function updateHours() {
    const opts = typeSel.value === 'pto' ? [8] : [4, 8]
    hoursSel.innerHTML = opts.map((h) => `<option value="${h}">${h} hours/day</option>`).join('')
  }
  typeSel.addEventListener('change', updateHours)
  updateHours()

  document.getElementById('demoRequestForm').addEventListener('submit', (e) => {
    e.preventDefault()
    const form = e.target
    const type = form.type.value
    const startDate = form.startDate.value
    const endDate = form.endDate.value
    const hoursPerDay = Number(form.hoursPerDay.value)
    const errorEl = document.getElementById('demoReqError')
    const warnEl = document.getElementById('demoReqWarnings')
    errorEl.textContent = ''
    warnEl.innerHTML = ''

    const currentReqs = employeeRequests(employee.id)
    const availableBalanceHours = computeAvailableBalance({
      storedBalanceHours: type === 'pto' ? employee.ptoBalanceHours : employee.sickBalanceHours,
      otherRequests: currentReqs,
      type,
      balancesAsOf: employee.balancesAsOf,
    })
    const result = validateRequest({ type, startDate, endDate, hoursPerDay, submittedOn: today(), hireDate: employee.hireDate, availableBalanceHours })

    if (!result.valid) {
      errorEl.textContent = result.errors.join(' ')
      return
    }
    state.requests.push({
      id: `demo-req-${Date.now()}`,
      employeeId: employee.id,
      type,
      startDate,
      endDate,
      hoursPerDay,
      totalHours: result.totalHours,
      status: 'pending',
      createdAt: new Date().toISOString(),
    })
    saveState(state)
    const warningsText = result.warnings.length ? `\n\nFlags:\n${result.warnings.map((w) => `- ${w}`).join('\n')}` : ''
    logEmail(`To: Bryson (admin)\nSubject: New ${type.toUpperCase()} request from ${employee.displayName}\n\n${employee.displayName} requested ${type.toUpperCase()} leave from ${startDate} to ${endDate} (${result.totalHours}h total).${warningsText}`)
    renderEmployeeView(employee, { pendingWarnings: result.warnings })
  })
}

function renderAdminView() {
  const rows = state.requests
    .map((r) => ({ ...r, employee: state.employees.find((e) => e.id === r.employeeId) }))
    .sort((a, b) => (a.status === 'pending' ? -1 : 1))

  viewEl.innerHTML = `
    <div class="tof-card">
      <h2>All requests</h2>
      <table class="tof-table"><thead><tr><th>Employee</th><th>Type</th><th>Dates</th><th>Hours</th><th>Status</th><th>Flags</th><th></th></tr></thead>
      <tbody>${
        rows
          .map((r) => {
            const warnings =
              r.status === 'pending' && r.employee
                ? recomputeRequestWarnings({ request: r, employee: r.employee, otherRequestsForEmployee: state.requests.filter((x) => x.employeeId === r.employeeId) })
                : []
            return `<tr>
              <td data-label="Employee">${escapeHtml(r.employee ? r.employee.displayName : r.employeeId)}</td>
              <td data-label="Type">${escapeHtml(r.type.toUpperCase())}</td>
              <td data-label="Dates"><span class="tof-date-range">${r.startDate} – ${r.endDate}</span></td>
              <td data-label="Hours">${r.totalHours}h</td>
              <td data-label="Status"><span class="tof-badge tof-badge-${r.status}">${escapeHtml(r.status)}</span></td>
              <td data-label="Flags">${warnings.map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('') || (r.status === 'pending' ? '<span class="tof-muted">None</span>' : '')}</td>
              <td class="tof-row-actions">${
                r.status === 'pending'
                  ? `<button class="btn btn-green" data-approve="${r.id}">Approve</button><button class="btn btn-ghost" data-deny="${r.id}">Deny</button>`
                  : ''
              }</td>
            </tr>`
          })
          .join('') || `<tr><td colspan="7" class="tof-muted">No requests yet.</td></tr>`
      }</tbody></table>
    </div>
    <div class="tof-card">
      <h2>Employees &amp; balances</h2>
      <p class="tof-muted">Try the after-payroll step here: update an employee's stored PTO/sick hours and the "balances as of" date, the same as the real app.</p>
      <table class="tof-table"><thead><tr><th>Name</th><th>Hired</th><th>Balances</th></tr></thead>
      <tbody>${state.employees
        .map(
          (e) => `<tr>
            <td data-label="Name">${escapeHtml(e.displayName)}</td>
            <td data-label="Hired"><span class="tof-date-range">${e.hireDate}</span></td>
            <td data-label="Balances">
              <div class="tof-muted">PTO: ${e.ptoBalanceHours}h stored / Sick: ${e.sickBalanceHours}h stored</div>
              <form data-demo-balances-for="${e.id}" class="tof-grid-2" style="margin-top:8px">
                <div class="tof-field"><label>PTO hours</label><input type="number" step="0.01" name="ptoBalanceHours" value="${e.ptoBalanceHours}" required></div>
                <div class="tof-field"><label>Sick hours</label><input type="number" step="0.01" name="sickBalanceHours" value="${e.sickBalanceHours}" required></div>
                <div class="tof-field"><label>Balances through</label><input type="date" name="balancesAsOf" value="${e.balancesAsOf}" required title="Last day of the pay period these balances include, not the day you're entering this"></div>
                <button class="btn btn-ghost" type="submit">Save balances</button>
              </form>
            </td>
          </tr>`
        )
        .join('')}</tbody></table>
    </div>
  `

  viewEl.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', () => decide(btn.dataset.approve, 'approved')))
  viewEl.querySelectorAll('[data-deny]').forEach((btn) => btn.addEventListener('click', () => decide(btn.dataset.deny, 'denied')))
  viewEl.querySelectorAll('[data-demo-balances-for]').forEach((formEl) =>
    formEl.addEventListener('submit', (e) => {
      e.preventDefault()
      const employee = state.employees.find((emp) => emp.id === formEl.dataset.demoBalancesFor)
      if (!employee) return
      employee.ptoBalanceHours = Number(formEl.ptoBalanceHours.value)
      employee.sickBalanceHours = Number(formEl.sickBalanceHours.value)
      employee.balancesAsOf = formEl.balancesAsOf.value
      saveState(state)
      renderAdminView()
    })
  )
}

function decide(requestId, status) {
  const req = state.requests.find((r) => r.id === requestId)
  if (!req) return
  req.status = status
  req.decidedAt = new Date().toISOString()
  saveState(state)
  const employee = state.employees.find((e) => e.id === req.employeeId)
  logEmail(`To: ${employee.displayName}\nSubject: Your ${req.type.toUpperCase()} request was ${status}\n\nYour ${req.type.toUpperCase()} request for ${req.startDate} to ${req.endDate} was ${status}.`)
  renderAdminView()
}

function render() {
  renderEmailLog()
  if (actorSelect.value === 'admin') renderAdminView()
  else {
    const employee = state.employees.find((e) => e.id === actorSelect.value)
    if (employee) renderEmployeeView(employee)
  }
}

actorSelect.addEventListener('change', render)
resetBtn.addEventListener('click', () => {
  state = seedState()
  saveState(state)
  actorSelect.value = 'admin'
  render()
})

populateActorOptions()
render()
