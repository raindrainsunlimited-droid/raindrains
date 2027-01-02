// Fully client-side demo: no server calls at all, no real auth, entirely
// fictional data kept in localStorage in this browser only. Exists so
// Bryson can try the request/approve/deny flow before any real database
// or email account is wired up. See rules.js import below for the exact
// same validation logic the real server-backed app uses.
import {
  validateRequest,
  computeAvailableBalance,
  todayInEastern,
  recomputeRequestWarnings,
  recomputeChangeWarnings,
  autofillEndDate,
  validateSickChange,
  overlapWarning,
  buildApprovedDays,
  applyApprovedDaysChange,
  netNewPendingHours,
  approvedDaysHours,
} from './timeoff/rules.js'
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
          <div class="tof-field"><label>Start date</label><input type="date" name="startDate" id="demoStartDate" required></div>
          <div class="tof-field"><label>End date</label><input type="date" name="endDate" id="demoEndDate" required><div class="tof-muted" id="demoEndDateHint" style="margin-top:4px"></div></div>
        </div>
        <p class="tof-muted">Weekends are never counted as leave — only Monday through Friday in your date range uses PTO/sick hours. Sick leave never asks for a reason here, to match the real app. For a same-day sick absence, also call or text Bryson directly (in the real app) since the form alone may not reach him in time.</p>
        <button class="btn btn-primary" type="submit">Submit request</button>
        <div class="tof-error" id="demoReqError"></div>
        <div id="demoReqWarnings">${(pendingWarnings || []).map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('')}</div>
      </form>
    </div>
    <div class="tof-card" id="demoChangeCard" style="display:none">
      <h2 id="demoChangeCardTitle">Change request</h2>
      <form id="demoChangeForm">
        <input type="hidden" name="requestId">
        <div class="tof-grid-2">
          <div class="tof-field"><label>Start date</label><input type="date" name="startDate" required></div>
          <div class="tof-field"><label>End date</label><input type="date" name="endDate" required></div>
          <div class="tof-field"><label>Hours/day</label><select name="hoursPerDay"><option value="4">4 hours/day</option><option value="8">8 hours/day</option></select></div>
        </div>
        <p class="tof-muted">Sick leave never asks for a reason. If this request is already approved, the current approval stays in effect while Bryson reviews this change.</p>
        <button class="btn btn-primary" type="submit">Submit change</button>
        <button class="btn btn-ghost" type="button" id="demoChangeCancelBtn">Never mind</button>
        <div class="tof-error" id="demoChangeError"></div>
        <div id="demoChangeWarnings"></div>
      </form>
    </div>
    <div class="tof-card">
      <h2>Your requests</h2>
      <table class="tof-table"><thead><tr><th>Type</th><th>Dates</th><th>Hours</th><th>Status</th><th></th></tr></thead>
      <tbody>${
        reqs
          .map((r) => {
            let statusCell = `<span class="tof-badge tof-badge-${r.status}">${escapeHtml(r.status)}</span>`
            if (r.status === 'approved' && r.pendingChange) {
              statusCell += r.pendingChange.isCancellation
                ? '<div class="tof-change-pill">Cancellation pending</div>'
                : `<div class="tof-change-pill">Change pending: ${r.pendingChange.startDate} – ${r.pendingChange.endDate}</div>`
            }
            const canChange = r.type === 'sick' && (r.status === 'pending' || (r.status === 'approved' && !r.pendingChange))
            const actions = canChange
              ? `<button class="btn btn-ghost" data-demo-change="${r.id}">Change end date</button> <button class="btn btn-ghost" data-demo-cancel="${r.id}">Cancel request</button><div class="tof-error" data-row-error="${r.id}" style="display:none;margin-top:6px"></div>`
              : ''
            return `<tr><td data-label="Type">${escapeHtml(r.type.toUpperCase())}</td><td data-label="Dates"><span class="tof-date-range">${r.startDate} – ${r.endDate}</span></td><td data-label="Hours">${r.totalHours}h</td><td data-label="Status">${statusCell}</td><td class="tof-row-actions">${actions}</td></tr>`
          })
          .join('') || `<tr><td colspan="5" class="tof-muted">No requests yet.</td></tr>`
      }</tbody></table>
    </div>
  `

  const typeSel = document.getElementById('demoType')
  const hoursSel = document.getElementById('demoHours')
  const startSel = document.getElementById('demoStartDate')
  const endSel = document.getElementById('demoEndDate')
  const endHint = document.getElementById('demoEndDateHint')
  function updateHours() {
    const opts = typeSel.value === 'pto' ? [8] : [4, 8]
    hoursSel.innerHTML = opts.map((h) => `<option value="${h}">${h} hours/day</option>`).join('')
    endHint.textContent = typeSel.value === 'sick' ? 'Out longer? You can change the end date later.' : ''
  }
  typeSel.addEventListener('change', updateHours)
  updateHours()
  startSel.addEventListener('change', () => {
    if (!startSel.value) return
    endSel.value = autofillEndDate(startSel.value, endSel.value)
  })

  const changeCard = document.getElementById('demoChangeCard')
  const changeCardTitle = document.getElementById('demoChangeCardTitle')
  const changeForm = document.getElementById('demoChangeForm')
  const changeError = document.getElementById('demoChangeError')
  const changeWarnings = document.getElementById('demoChangeWarnings')

  viewEl.querySelectorAll('[data-demo-change]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const r = reqs.find((x) => x.id === btn.dataset.demoChange)
      if (!r) return
      changeError.textContent = ''
      changeWarnings.innerHTML = ''
      changeForm.requestId.value = r.id
      changeForm.startDate.value = r.startDate
      changeForm.endDate.value = r.endDate
      changeForm.hoursPerDay.value = String(r.hoursPerDay)
      changeCardTitle.textContent = r.status === 'approved' ? 'Propose a change (awaiting Bryson)' : 'Change request'
      changeCard.style.display = ''
      changeCard.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  )
  viewEl.querySelectorAll('[data-demo-cancel]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const r = reqs.find((x) => x.id === btn.dataset.demoCancel)
      if (!r) return
      const verb = r.status === 'approved' ? 'ask Bryson to cancel' : 'withdraw'
      if (!confirm(`Are you sure you want to ${verb} this sick request (${r.startDate} \u2013 ${r.endDate})?`)) return
      const result = applySickChange(employee, r, { isCancellation: true })
      if (!result.ok) {
        const rowError = viewEl.querySelector(`[data-row-error="${r.id}"]`)
        if (rowError) {
          rowError.textContent = result.message
          rowError.style.display = ''
        }
        return
      }
      renderEmployeeView(employee)
    })
  )
  document.getElementById('demoChangeCancelBtn').addEventListener('click', () => {
    changeCard.style.display = 'none'
  })
  changeForm.addEventListener('submit', (e) => {
    e.preventDefault()
    changeError.textContent = ''
    changeWarnings.innerHTML = ''
    const r = reqs.find((x) => x.id === changeForm.requestId.value)
    if (!r) return
    const result = applySickChange(employee, r, {
      startDate: changeForm.startDate.value,
      endDate: changeForm.endDate.value,
      hoursPerDay: Number(changeForm.hoursPerDay.value),
    })
    if (!result.ok) {
      changeError.textContent = result.message
      return
    }
    changeCard.style.display = 'none'
    renderEmployeeView(employee, { pendingWarnings: result.warnings })
  })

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
    const overlap = overlapWarning({ startDate, endDate }, currentReqs)
    if (overlap) result.warnings.push(overlap)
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

  const pendingChanges = state.requests.filter((r) => r.status === 'approved' && r.pendingChange).map((r) => ({ ...r, employee: state.employees.find((e) => e.id === r.employeeId) }))

  viewEl.innerHTML = `
    <div class="tof-card">
      <h2>Pending sick-leave changes</h2>
      <p class="tof-muted">An employee proposed a change or cancellation to an already-approved sick request. The original approval stays in effect until you decide.</p>
      <table class="tof-table"><thead><tr><th>Employee</th><th>Currently approved</th><th>Proposed</th><th>Flags</th><th></th></tr></thead>
      <tbody>${
        pendingChanges
          .map((r) => {
            const proposed = r.pendingChange.isCancellation
              ? '<span class="tof-change-pill">Cancel this request</span>'
              : `<span class="tof-date-range">${r.pendingChange.startDate} – ${r.pendingChange.endDate}</span> (${r.pendingChange.hoursPerDay}h/day, ${r.pendingChange.totalHours}h total)`
            const warnings = r.employee ? recomputeChangeWarnings({ request: r, employee: r.employee, otherRequestsForEmployee: state.requests.filter((x) => x.employeeId === r.employeeId) }) : []
            return `<tr>
              <td data-label="Employee">${escapeHtml(r.employee ? r.employee.displayName : r.employeeId)}</td>
              <td data-label="Currently approved"><span class="tof-date-range">${r.startDate} – ${r.endDate}</span> (${r.totalHours}h)</td>
              <td data-label="Proposed">${proposed}</td>
              <td data-label="Flags">${warnings.map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('') || '<span class="tof-muted">None</span>'}</td>
              <td class="tof-row-actions"><button class="btn btn-green" data-approve-change="${r.id}">Approve change</button><button class="btn btn-ghost" data-deny-change="${r.id}">Deny change</button></td>
            </tr>`
          })
          .join('') || `<tr><td colspan="5" class="tof-muted">No pending changes.</td></tr>`
      }</tbody></table>
    </div>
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
  viewEl.querySelectorAll('[data-approve-change]').forEach((btn) => btn.addEventListener('click', () => decideChange(btn.dataset.approveChange, 'approved')))
  viewEl.querySelectorAll('[data-deny-change]').forEach((btn) => btn.addEventListener('click', () => decideChange(btn.dataset.denyChange, 'denied')))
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

// Mirrors the real server's /api/requests/change handler (api/requests/change.js)
// against the in-memory demo state instead of a database. change is either
// { isCancellation: true } or { startDate, endDate, hoursPerDay }.
export function applySickChange(employee, req, change) {
  if (req.type !== 'sick') return { ok: false, message: 'PTO requests cannot be changed or cancelled after submission.' }
  if (req.status !== 'pending' && req.status !== 'approved') return { ok: false, message: 'Only pending or approved requests can be changed.' }
  if (req.status === 'approved' && req.pendingChange) return { ok: false, message: 'A change is already awaiting a decision on this request.' }

  const others = employeeRequests(employee.id).filter((r) => r.id !== req.id)

  if (change.isCancellation) {
    if (req.status === 'pending') {
      req.status = 'cancelled'
      saveState(state)
      logEmail(`To: Bryson (admin)\nSubject: ${employee.displayName} withdrew a pending sick request\n\n${employee.displayName} withdrew their pending sick request for ${req.startDate} to ${req.endDate} before it was decided.`)
      return { ok: true, warnings: [] }
    }
    const check = validateSickChange({
      currentApprovedDays: req.approvedDays,
      isCancellation: true,
      balancesAsOf: employee.balancesAsOf,
    })
    if (!check.allowed) return { ok: false, message: check.reason }
    req.pendingChange = { isCancellation: true, totalHours: 0, proposedAt: new Date().toISOString() }
    saveState(state)
    logEmail(`To: Bryson (admin)\nSubject: ${employee.displayName} is requesting to CANCEL an approved sick request\n\n${employee.displayName} is requesting to cancel their sick request for ${req.startDate} to ${req.endDate}.`)
    return { ok: true, warnings: [] }
  }

  // Same distinction as the real API (api/requests/change.js): a PENDING
  // request's full proposed total is correctly compared against the
  // balance (nothing of its own is held yet), but an APPROVED request's
  // current days are already reflected in/around the balance, so that
  // same full-total comparison double-counts them - check NET NEW hours
  // instead, matching what Bryson's recomputed warnings already show.
  const storedBalanceHours = employee.sickBalanceHours
  const availableBalanceHours = req.status === 'pending'
    ? computeAvailableBalance({ storedBalanceHours, otherRequests: others, type: 'sick', balancesAsOf: employee.balancesAsOf })
    : undefined
  const result = validateRequest({ type: 'sick', startDate: change.startDate, endDate: change.endDate, hoursPerDay: change.hoursPerDay, submittedOn: today(), availableBalanceHours })
  if (!result.valid) return { ok: false, message: result.errors.join(' ') }

  const overlap = overlapWarning({ startDate: change.startDate, endDate: change.endDate }, others)
  if (overlap) result.warnings.push(overlap)

  if (req.status === 'approved') {
    const currentApprovedDays = req.approvedDays
    const netNew = netNewPendingHours(currentApprovedDays, change.startDate, change.endDate, change.hoursPerDay)
    const currentHours = currentApprovedDays && currentApprovedDays.length
      ? approvedDaysHours(currentApprovedDays, employee.balancesAsOf)
      : req.totalHours
    const availableExcludingThis = computeAvailableBalance({ storedBalanceHours, otherRequests: others, type: 'sick', balancesAsOf: employee.balancesAsOf })
    const availableForNetNew = availableExcludingThis - currentHours
    if (netNew > availableForNetNew) {
      result.warnings.push(`This change (${netNew}h of new hours) exceeds the employee's available sick balance (${availableForNetNew}h, after accounting for other pending/approved requests).`)
    }
  }

  if (req.status === 'pending') {
    req.startDate = change.startDate
    req.endDate = change.endDate
    req.hoursPerDay = change.hoursPerDay
    req.totalHours = result.totalHours
    saveState(state)
    return { ok: true, warnings: result.warnings }
  }

  const check = validateSickChange({
    currentApprovedDays: req.approvedDays,
    proposedStartDate: change.startDate,
    proposedEndDate: change.endDate,
    proposedHoursPerDay: change.hoursPerDay,
    balancesAsOf: employee.balancesAsOf,
  })
  if (!check.allowed) return { ok: false, message: check.reason }

  req.pendingChange = { startDate: change.startDate, endDate: change.endDate, hoursPerDay: change.hoursPerDay, totalHours: result.totalHours, isCancellation: false, proposedAt: new Date().toISOString() }
  saveState(state)
  logEmail(`To: Bryson (admin)\nSubject: ${employee.displayName} is requesting a change to an approved sick request\n\n${employee.displayName} is requesting to change their approved sick request from ${req.startDate}-${req.endDate} to ${change.startDate}-${change.endDate}.`)
  return { ok: true, warnings: result.warnings }
}

// Mirrors /api/requests/decide-change.js against the in-memory demo state,
// including re-validating a pending change against the employee's CURRENT
// balancesAsOf before applying it - Bryson may have updated balances
// (moving the payroll cutoff forward) after the employee proposed this
// change but before this decision, which can lock a day the proposal would
// remove or re-value.
function decideChange(requestId, decision) {
  const req = state.requests.find((r) => r.id === requestId)
  if (!req || !req.pendingChange) return
  const employee = state.employees.find((e) => e.id === req.employeeId)
  const change = req.pendingChange

  if (decision === 'denied') {
    req.pendingChange = null
    saveState(state)
    logEmail(`To: ${employee.displayName}\nSubject: Your requested sick leave change was denied\n\nYour requested change to ${req.startDate} to ${req.endDate} was denied. The original approval stands.`)
    renderAdminView()
    return
  }

  const check = validateSickChange({
    currentApprovedDays: req.approvedDays,
    proposedStartDate: change.isCancellation ? undefined : change.startDate,
    proposedEndDate: change.isCancellation ? undefined : change.endDate,
    proposedHoursPerDay: change.isCancellation ? undefined : change.hoursPerDay,
    isCancellation: change.isCancellation,
    balancesAsOf: employee.balancesAsOf,
  })
  if (!check.allowed) {
    alert(`Balances have been updated since this change was proposed, and it can no longer be applied: ${check.reason} Deny it and ask the employee to submit a new change if it still applies.`)
    return
  }

  const decidedAt = new Date().toISOString()
  if (change.isCancellation) {
    req.status = 'cancelled'
    req.pendingChange = null
    req.decidedAt = decidedAt
    saveState(state)
    logEmail(`To: ${employee.displayName}\nSubject: Your sick request was cancelled\n\nYour sick request for ${req.startDate} to ${req.endDate} was cancelled, as you requested.`)
    renderAdminView()
    return
  }

  req.approvedDays = applyApprovedDaysChange(req.approvedDays, change.startDate, change.endDate, change.hoursPerDay, decidedAt)
  req.startDate = change.startDate
  req.endDate = change.endDate
  req.hoursPerDay = change.hoursPerDay
  req.totalHours = change.totalHours
  req.pendingChange = null
  saveState(state)
  logEmail(`To: ${employee.displayName}\nSubject: Your sick leave change was approved\n\nYour sick request is now ${req.startDate} to ${req.endDate}.`)
  renderAdminView()
}

function decide(requestId, status) {
  const req = state.requests.find((r) => r.id === requestId)
  if (!req) return
  const decidedAt = new Date().toISOString()
  req.status = status
  req.decidedAt = decidedAt
  if (status === 'approved') req.approvedDays = buildApprovedDays(req.startDate, req.endDate, req.hoursPerDay, decidedAt)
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
