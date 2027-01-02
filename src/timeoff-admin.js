import { apiFetch, formatDate, badgeClass } from './timeoff-client.js'
import { computeAvailableBalance } from './timeoff/rules.js'

const pendingBody = document.getElementById('pendingBody')
const allBody = document.getElementById('allBody')
const employeesBody = document.getElementById('employeesBody')
const addEmployeeForm = document.getElementById('addEmployeeForm')
const addEmployeeResult = document.getElementById('addEmployeeResult')
const errorBanner = document.getElementById('adminError')

let employees = []
let requests = []

function employeeName(id) {
  const e = employees.find((e) => e.id === id)
  return e ? e.display_name : id
}

function renderRequests() {
  const pending = requests.filter((r) => r.status === 'pending')
  pendingBody.innerHTML =
    pending
      .map(
        (r) => `<tr>
          <td>${employeeName(r.employee_id)}</td>
          <td>${r.type.toUpperCase()}</td>
          <td>${formatDate(r.start_date)} – ${formatDate(r.end_date)}</td>
          <td>${r.total_hours}h</td>
          <td class="tof-row-actions">
            <button class="btn btn-green" data-approve="${r.id}">Approve</button>
            <button class="btn btn-ghost" data-deny="${r.id}">Deny</button>
          </td>
        </tr>`
      )
      .join('') || `<tr><td colspan="5" class="tof-muted">No pending requests.</td></tr>`

  allBody.innerHTML = requests
    .map(
      (r) => `<tr>
        <td>${employeeName(r.employee_id)}</td>
        <td>${r.type.toUpperCase()}</td>
        <td>${formatDate(r.start_date)} – ${formatDate(r.end_date)}</td>
        <td>${r.total_hours}h</td>
        <td><span class="${badgeClass(r.status)}">${r.status}</span></td>
      </tr>`
    )
    .join('')

  pendingBody.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', () => decide(btn.dataset.approve, 'approved')))
  pendingBody.querySelectorAll('[data-deny]').forEach((btn) => btn.addEventListener('click', () => decide(btn.dataset.deny, 'denied')))
}

async function decide(requestId, decision) {
  try {
    await apiFetch('/api/requests/decide', { method: 'POST', body: { requestId, decision } })
    await loadRequests()
  } catch (err) {
    errorBanner.textContent = err.message
  }
}

function renderEmployees() {
  employeesBody.innerHTML = employees
    .map((e) => {
      const ptoAvailable = computeAvailableBalance({
        storedBalanceHours: e.pto_balance_hours,
        otherRequests: requests.filter((r) => r.employee_id === e.id).map((r) => ({ type: r.type, status: r.status, totalHours: r.total_hours })),
        type: 'pto',
      })
      const sickAvailable = computeAvailableBalance({
        storedBalanceHours: e.sick_balance_hours,
        otherRequests: requests.filter((r) => r.employee_id === e.id).map((r) => ({ type: r.type, status: r.status, totalHours: r.total_hours })),
        type: 'sick',
      })
      return `<tr>
        <td>${e.display_name}${e.active ? '' : ' <span class="tof-muted">(inactive)</span>'}</td>
        <td>${formatDate(e.hire_date)}</td>
        <td>
          <div>PTO: ${ptoAvailable}h avail. / ${e.pto_balance_hours}h stored</div>
          <div>Sick: ${sickAvailable}h avail. / ${e.sick_balance_hours}h stored</div>
          <form data-balances-for="${e.id}" class="tof-grid-2" style="margin-top:8px">
            <input type="number" name="ptoBalanceHours" placeholder="PTO hrs" value="${e.pto_balance_hours}" required>
            <input type="number" name="sickBalanceHours" placeholder="Sick hrs" value="${e.sick_balance_hours}" required>
            <input type="date" name="balancesAsOf" value="${String(e.balances_as_of).slice(0, 10)}" required>
            <button class="btn btn-ghost" type="submit">Save balances</button>
          </form>
        </td>
        <td class="tof-row-actions">
          <button class="btn btn-ghost" data-reset="${e.id}">Reset password</button>
          ${e.active ? `<button class="btn btn-ghost" data-deactivate="${e.id}">Deactivate</button>` : ''}
        </td>
      </tr>`
    })
    .join('')

  employeesBody.querySelectorAll('[data-reset]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const result = await apiFetch('/api/admin/employees', { method: 'POST', body: { action: 'reset-password', employeeId: btn.dataset.reset } })
      alert(`New temporary password: ${result.temporaryPassword}\n\nShare this with the employee directly (not by email).`)
    })
  )
  employeesBody.querySelectorAll('[data-deactivate]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await apiFetch('/api/admin/employees', { method: 'POST', body: { action: 'deactivate', employeeId: btn.dataset.deactivate } })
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
        balancesAsOf: addEmployeeForm.hireDate.value,
      },
    })
    addEmployeeResult.textContent = `Created. Temporary password: ${result.temporaryPassword} (share this directly, not by email).`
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
    if (err.status === 503) {
      errorBanner.textContent = 'This page isn\u2019t connected to a real database yet, so there\u2019s no real data to show. See the Demo Mode page instead.'
    } else {
      errorBanner.textContent = err.message
    }
  }
}
init()
