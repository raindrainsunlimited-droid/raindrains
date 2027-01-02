import { apiFetch, formatDate, badgeClass, escapeHtml } from './timeoff-client.js'
import { computeAvailableBalance, autofillEndDate } from './timeoff/rules.js'

const balancesEl = document.getElementById('balances')
const tableBody = document.getElementById('requestsBody')
const form = document.getElementById('newRequestForm')
const errorEl = document.getElementById('requestError')
const warningsEl = document.getElementById('requestWarnings')
const hoursSelect = document.getElementById('hoursPerDay')
const typeSelect = document.getElementById('leaveType')
const startDateInput = document.getElementById('startDate')
const endDateInput = document.getElementById('endDate')
const endDateHint = document.getElementById('endDateHint')

const changeCard = document.getElementById('changeCard')
const changeCardTitle = document.getElementById('changeCardTitle')
const changeForm = document.getElementById('changeForm')
const changeError = document.getElementById('changeError')
const changeWarnings = document.getElementById('changeWarnings')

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
  endDateHint.textContent = type === 'sick' ? 'Out longer? You can change the end date later.' : ''
}
typeSelect.addEventListener('change', updateHoursOptions)
updateHoursOptions()

// Auto-fill the end date to match the start date (for both PTO and sick),
// so a single-day request never requires filling the same date in twice.
// Only nudges the end date forward when it would otherwise land before the
// new start date - a deliberately-chosen later end date is left alone.
startDateInput.addEventListener('change', () => {
  if (!startDateInput.value) return
  endDateInput.value = autofillEndDate(startDateInput.value, endDateInput.value)
})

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

// Sick requests only - PTO has no change/cancel workflow at all, per spec.
function canChange(r) {
  return r.type === 'sick' && (r.status === 'pending' || (r.status === 'approved' && !r.pendingChange))
}

function renderRequests() {
  tableBody.innerHTML = myRequests
    .map((r) => {
      let statusCell = `<span class="${badgeClass(r.status)}">${escapeHtml(r.status)}</span>`
      if (r.status === 'approved' && r.pendingChange) {
        statusCell += r.pendingChange.isCancellation
          ? '<div class="tof-change-pill">Cancellation pending</div>'
          : `<div class="tof-change-pill">Change pending: ${formatDate(r.pendingChange.startDate)} – ${formatDate(r.pendingChange.endDate)}</div>`
      }
      const actions = canChange(r)
        ? `<button class="btn btn-ghost" data-change="${r.id}">Change end date</button> <button class="btn btn-ghost" data-cancel="${r.id}">Cancel request</button><div class="tof-error" data-row-error="${r.id}" style="display:none;margin-top:6px"></div>`
        : ''
      return `<tr>
        <td data-label="Type">${escapeHtml(r.type.toUpperCase())}</td>
        <td data-label="Dates"><span class="tof-date-range">${formatDate(r.startDate)} – ${formatDate(r.endDate)}</span></td>
        <td data-label="Hours">${r.totalHours}h</td>
        <td data-label="Status">${statusCell}</td>
        <td class="tof-row-actions">${actions}</td>
      </tr>`
    })
    .join('') || `<tr><td colspan="5" class="tof-muted">No requests yet.</td></tr>`

  tableBody.querySelectorAll('[data-change]').forEach((btn) => btn.addEventListener('click', () => openChangeForm(btn.dataset.change)))
  tableBody.querySelectorAll('[data-cancel]').forEach((btn) => btn.addEventListener('click', () => cancelRequest(btn.dataset.cancel)))
}

function openChangeForm(requestId) {
  const r = myRequests.find((x) => x.id === requestId)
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
}

async function cancelRequest(requestId) {
  const r = myRequests.find((x) => x.id === requestId)
  if (!r) return
  const verb = r.status === 'approved' ? 'ask Bryson to cancel' : 'withdraw'
  if (!confirm(`Are you sure you want to ${verb} this sick request (${formatDate(r.startDate)} \u2013 ${formatDate(r.endDate)})?`)) return
  try {
    await apiFetch('/api/requests/change', { method: 'POST', body: { requestId, isCancellation: true } })
    await load()
  } catch (err) {
    // Shown next to the specific request, not in the unrelated "Request
    // time off" form card above it - that card can be off-screen on
    // mobile by the time someone taps Cancel down in the requests table.
    const rowError = tableBody.querySelector(`[data-row-error="${requestId}"]`)
    if (rowError) {
      rowError.textContent = err.message
      rowError.style.display = ''
    } else {
      errorEl.textContent = err.message
    }
  }
}

changeForm.addEventListener('submit', async (e) => {
  e.preventDefault()
  changeError.textContent = ''
  changeWarnings.innerHTML = ''
  try {
    const result = await apiFetch('/api/requests/change', {
      method: 'POST',
      body: {
        requestId: changeForm.requestId.value,
        startDate: changeForm.startDate.value,
        endDate: changeForm.endDate.value,
        hoursPerDay: Number(changeForm.hoursPerDay.value),
      },
    })
    if (result.warnings && result.warnings.length) {
      changeWarnings.innerHTML = result.warnings.map((w) => `<div class="tof-warn">${escapeHtml(w)}</div>`).join('')
    }
    changeCard.style.display = 'none'
    await load()
  } catch (err) {
    changeError.textContent = (err.data && err.data.errors && err.data.errors.join(' ')) || err.message
  }
})

document.getElementById('changeCancelBtn').addEventListener('click', () => {
  changeCard.style.display = 'none'
})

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
