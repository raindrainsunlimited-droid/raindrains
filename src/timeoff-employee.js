import { apiFetch, formatDate, badgeClass, escapeHtml } from './timeoff-client.js'
import { computeAvailableBalance } from './timeoff/rules.js'

const balancesEl = document.getElementById('balances')
const tableBody = document.getElementById('requestsBody')
const form = document.getElementById('newRequestForm')
const errorEl = document.getElementById('requestError')
const warningsEl = document.getElementById('requestWarnings')
const hoursSelect = document.getElementById('hoursPerDay')
const typeSelect = document.getElementById('leaveType')

let me = null
let myRequests = []

function updateHoursOptions() {
  const type = typeSelect.value
  hoursSelect.innerHTML = ''
  const options = type === 'pto' ? [8] : [4, 8]
  options.forEach((h) => {
    const opt = document.createElement('option')
    opt.value = String(h)
    opt.textContent = `${h} hours/day`
    hoursSelect.appendChild(opt)
  })
}
typeSelect.addEventListener('change', updateHoursOptions)
updateHoursOptions()

function renderBalances() {
  const ptoAvailable = computeAvailableBalance({
    storedBalanceHours: me.ptoBalanceHours,
    otherRequests: myRequests,
    type: 'pto',
    balancesAsOf: me.balancesAsOf,
  })
  const sickAvailable = computeAvailableBalance({
    storedBalanceHours: me.sickBalanceHours,
    otherRequests: myRequests,
    type: 'sick',
    balancesAsOf: me.balancesAsOf,
  })
  balancesEl.innerHTML = `
    <div class="tof-balance-pill"><div class="n">${ptoAvailable}h</div><div class="l">PTO available</div></div>
    <div class="tof-balance-pill"><div class="n">${sickAvailable}h</div><div class="l">Sick available</div></div>
    <div class="tof-muted" style="align-self:center">Balances as of ${formatDate(me.balancesAsOf)}. Updated by Bryson by hand after each payroll.</div>
  `
}

function renderRequests() {
  tableBody.innerHTML = myRequests
    .map(
      (r) => `<tr>
        <td data-label="Type">${escapeHtml(r.type.toUpperCase())}</td>
        <td data-label="Dates"><span class="tof-date-range">${formatDate(r.startDate)} – ${formatDate(r.endDate)}</span></td>
        <td data-label="Hours">${r.totalHours}h</td>
        <td data-label="Status"><span class="${badgeClass(r.status)}">${escapeHtml(r.status)}</span></td>
      </tr>`
    )
    .join('') || `<tr><td colspan="4" class="tof-muted">No requests yet.</td></tr>`
}

async function load() {
  try {
    const [meRes, reqRes] = await Promise.all([apiFetch('/api/me'), apiFetch('/api/requests/list')])
    me = meRes.me
    myRequests = reqRes.requests
    document.getElementById('welcome').textContent = `Welcome, ${me.displayName}`
    renderBalances()
    renderRequests()
  } catch (err) {
    if (err.status === 401) {
      window.location.href = '/employee-time-off/'
      return
    }
    if (err.status === 403 && err.data && err.data.error === 'must_change_password') {
      window.location.href = '/employee-time-off/change-password/'
      return
    }
    document.getElementById('welcome').textContent = 'Could not load your data.'
    if (err.status === 503) {
      document.querySelector('.tof-wrap').insertAdjacentHTML(
        'afterbegin',
        `<div class="tof-banner">This page isn\u2019t connected to a real database yet, so there\u2019s no real data to show. See the Demo Mode page instead.</div>`
      )
    }
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  errorEl.textContent = ''
  warningsEl.innerHTML = ''
  const type = typeSelect.value
  const startDate = form.startDate.value
  const endDate = form.endDate.value
  const hoursPerDay = Number(hoursSelect.value)
  try {
    const result = await apiFetch('/api/requests/create', { method: 'POST', body: { type, startDate, endDate, hoursPerDay } })
    if (result.warnings && result.warnings.length) {
      warningsEl.innerHTML = result.warnings.map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('')
    }
    form.reset()
    updateHoursOptions()
    await load()
  } catch (err) {
    errorEl.textContent = (err.data && err.data.errors && err.data.errors.join(' ')) || err.message
  }
})

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
  window.location.href = '/employee-time-off/'
})

load()
