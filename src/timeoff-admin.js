import { apiFetch, formatDate, badgeClass, escapeHtml } from './timeoff-client.js'
import { computeAvailableBalance } from './timeoff/rules.js'

const pendingBody = document.getElementById('pendingBody')
const pendingChangesBody = document.getElementById('pendingChangesBody')
const allBody = document.getElementById('allBody')
const employeesBody = document.getElementById('employeesBody')
const addEmployeeForm = document.getElementById('addEmployeeForm')
const addEmployeeResult = document.getElementById('addEmployeeResult')
const errorBanner = document.getElementById('adminError')

let employees = []
let requests = []

function employeeName(id) {
  const e = employees.find((e) => e.id === id)
  return escapeHtml(e ? e.displayName : id)
}

function renderRequests() {
  const pending = requests.filter((r) => r.status === 'pending')
  pendingBody.innerHTML =
    pending
      .map(
        (r) => `<tr>
          <td data-label="Employee">${employeeName(r.employeeId)}</td>
          <td data-label="Type">${escapeHtml(r.type.toUpperCase())}</td>
          <td data-label="Dates"><span class="tof-date-range">${formatDate(r.startDate)} – ${formatDate(r.endDate)}</span></td>
          <td data-label="Hours">${r.totalHours}h</td>
          <td data-label="Flags">${(r.warnings || []).map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('') || '<span class="tof-muted">None</span>'}</td>
          <td class="tof-row-actions">
            <button class="btn btn-green" data-approve="${r.id}">Approve</button>
            <button class="btn btn-ghost" data-deny="${r.id}">Deny</button>
          </td>
        </tr>`
      )
      .join('') || `<tr><td colspan="6" class="tof-muted">No pending requests.</td></tr>`

  const pendingChanges = requests.filter((r) => r.status === 'approved' && r.pendingChange)
  pendingChangesBody.innerHTML =
    pendingChanges
      .map((r) => {
        const proposed = r.pendingChange.isCancellation
          ? '<span class="tof-change-pill">Cancel this request</span>'
          : `<span class="tof-date-range">${formatDate(r.pendingChange.startDate)} – ${formatDate(r.pendingChange.endDate)}</span> (${r.pendingChange.hoursPerDay}h/day, ${r.pendingChange.totalHours}h total)`
        return `<tr>
          <td data-label="Employee">${employeeName(r.employeeId)}</td>
          <td data-label="Currently approved"><span class="tof-date-range">${formatDate(r.startDate)} – ${formatDate(r.endDate)}</span> (${r.totalHours}h)</td>
          <td data-label="Proposed">${proposed}</td>
          <td data-label="Flags">${(r.changeWarnings || []).map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('') || '<span class="tof-muted">None</span>'}</td>
          <td class="tof-row-actions">
            <button class="btn btn-green" data-approve-change="${r.id}">Approve change</button>
            <button class="btn btn-ghost" data-deny-change="${r.id}">Deny change</button>
          </td>
        </tr>`
      })
      .join('') || `<tr><td colspan="5" class="tof-muted">No pending changes.</td></tr>`

  allBody.innerHTML = requests
    .map(
      (r) => `<tr>
        <td data-label="Employee">${employeeName(r.employeeId)}</td>
        <td data-label="Type">${escapeHtml(r.type.toUpperCase())}</td>
        <td data-label="Dates"><span class="tof-date-range">${formatDate(r.startDate)} – ${formatDate(r.endDate)}</span></td>
        <td data-label="Hours">${r.totalHours}h</td>
        <td data-label="Status"><span class="${badgeClass(r.status)}">${escapeHtml(r.status)}</span></td>
      </tr>`
    )
    .join('')

  pendingBody.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', () => decide(btn.dataset.approve, 'approved')))
  pendingBody.querySelectorAll('[data-deny]').forEach((btn) => btn.addEventListener('click', () => decide(btn.dataset.deny, 'denied')))
  pendingChangesBody.querySelectorAll('[data-approve-change]').forEach((btn) => btn.addEventListener('click', () => decideChange(btn.dataset.approveChange, 'approved')))
  pendingChangesBody.querySelectorAll('[data-deny-change]').forEach((btn) => btn.addEventListener('click', () => decideChange(btn.dataset.denyChange, 'denied')))
}

async function decide(requestId, decision) {
  try {
    await apiFetch('/api/requests/decide', { method: 'POST', body: { requestId, decision } })
    await loadRequests()
  } catch (err) {
    errorBanner.textContent = err.message
  }
}

async function decideChange(requestId, decision) {
  try {
    await apiFetch('/api/requests/decide-change', { method: 'POST', body: { requestId, decision } })
    await loadRequests()
  } catch (err) {
    errorBanner.textContent = err.message
  }
}

function renderEmployees() {
  employeesBody.innerHTML = employees
    .map((e) => {
      const ownRequests = requests.filter((r) => r.employeeId === e.id)
      const ptoAvailable = computeAvailableBalance({ storedBalanceHours: e.ptoBalanceHours, otherRequests: ownRequests, type: 'pto', balancesAsOf: e.balancesAsOf })
      const sickAvailable = computeAvailableBalance({ storedBalanceHours: e.sickBalanceHours, otherRequests: ownRequests, type: 'sick', balancesAsOf: e.balancesAsOf })
      return `<tr>
        <td data-label="Name">${escapeHtml(e.displayName)}${e.active ? '' : ' <span class="tof-muted">(inactive)</span>'}</td>
        <td data-label="Hired"><span class="tof-date-range">${formatDate(e.hireDate)}</span></td>
        <td data-label="Balances">
          <div>PTO: ${ptoAvailable}h avail. / ${e.ptoBalanceHours}h stored</div>
          <div>Sick: ${sickAvailable}h avail. / ${e.sickBalanceHours}h stored</div>
          <form data-balances-for="${e.id}" class="tof-grid-2" style="margin-top:8px">
            <div class="tof-field"><label>PTO hours</label><input type="number" step="0.01" name="ptoBalanceHours" value="${e.ptoBalanceHours}" required></div>
            <div class="tof-field"><label>Sick hours</label><input type="number" step="0.01" name="sickBalanceHours" value="${e.sickBalanceHours}" required></div>
            <div class="tof-field"><label>Balances through</label><input type="date" name="balancesAsOf" value="${String(e.balancesAsOf).slice(0, 10)}" required title="Last day of the pay period these balances include, not the day you're entering this"></div>
            <div class="tof-field"><label>Hire date</label><input type="date" name="hireDate" value="${String(e.hireDate).slice(0, 10)}" required></div>
            <button class="btn btn-ghost" type="submit">Save balances</button>
          </form>
        </td>
        <td class="tof-row-actions">
          <button class="btn btn-ghost" data-reset="${e.id}">Reset password</button>
          ${e.active ? `<button class="btn btn-ghost" data-deactivate="${e.id}">Deactivate</button>` : `<button class="btn btn-ghost" data-reactivate="${e.id}">Reactivate</button>`}
        </td>
      </tr>`
    })
    .join('')

  employeesBody.querySelectorAll('[data-reset]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const result = await apiFetch('/api/admin/employees', { method: 'POST', body: { action: 'reset-password', employeeId: btn.dataset.reset } })
      alert(`New temporary password: ${result.temporaryPassword}\n\nShare this with the employee directly (not by email). They'll be required to set their own password at next sign-in.`)
    })
  )
  employeesBody.querySelectorAll('[data-deactivate]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await apiFetch('/api/admin/employees', { method: 'POST', body: { action: 'deactivate', employeeId: btn.dataset.deactivate } })
      await loadEmployees()
    })
  )
  employeesBody.querySelectorAll('[data-reactivate]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await apiFetch('/api/admin/employees', { method: 'POST', body: { action: 'reactivate', employeeId: btn.dataset.reactivate } })
      await loadEmployees()
    })
  )
  employeesBody.querySelectorAll('[data-balances-for]').forEach((formEl) =>
    formEl.addEventListener('submit', async (e) => {
      e.preventDefault()
      const employeeId = formEl.dataset.balancesFor
      await apiFetch('/api/admin/balances', {
        method: 'POST',
        body: {
          employeeId,
          ptoBalanceHours: Number(formEl.ptoBalanceHours.value),
          sickBalanceHours: Number(formEl.sickBalanceHours.value),
          balancesAsOf: formEl.balancesAsOf.value,
          hireDate: formEl.hireDate.value,
        },
      })
      await loadEmployees()
    })
  )
}

async function loadRequests() {
  const res = await apiFetch('/api/requests/list')
  requests = res.requests
  renderRequests()
  renderEmployees()
}

async function loadEmployees() {
  const res = await apiFetch('/api/admin/employees')
  employees = res.employees
  renderRequests()
  renderEmployees()
}

addEmployeeForm.addEventListener('submit', async (e) => {
  e.preventDefault()
  addEmployeeResult.textContent = ''
  try {
    const result = await apiFetch('/api/admin/employees', {
      method: 'POST',
      body: {
        action: 'create',
        username: addEmployeeForm.username.value.trim(),
        displayName: addEmployeeForm.displayName.value.trim(),
        email: addEmployeeForm.email.value.trim(),
        hireDate: addEmployeeForm.hireDate.value,
        ptoBalanceHours: Number(addEmployeeForm.ptoBalanceHours.value || 0),
        sickBalanceHours: Number(addEmployeeForm.sickBalanceHours.value || 0),
        balancesAsOf: addEmployeeForm.balancesAsOf.value,
      },
    })
    addEmployeeResult.textContent = `Created. Temporary password: ${result.temporaryPassword} (share this directly, not by email). They'll be required to set their own password at next sign-in.`
    addEmployeeForm.reset()
    await loadEmployees()
  } catch (err) {
    addEmployeeResult.textContent = err.message
  }
})

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
  window.location.href = '/employee-time-off/'
})

async function init() {
  try {
    await loadEmployees()
    await loadRequests()
  } catch (err) {
    if (err.status === 401) {
      window.location.href = '/employee-time-off/'
      return
    }
    if (err.status === 403 && err.data && err.data.error === 'must_change_password') {
      window.location.href = '/employee-time-off/change-password/'
      return
    }
    if (err.status === 503) {
      errorBanner.textContent = 'This page isn\u2019t connected to a real database yet, so there\u2019s no real data to show. See the Demo Mode page instead.'
    } else {
      errorBanner.textContent = err.message
    }
  }
}
init()
