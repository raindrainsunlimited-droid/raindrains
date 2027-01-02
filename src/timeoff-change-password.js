import { apiFetch } from './timeoff-client.js'

const form = document.getElementById('changePasswordForm')
const errorEl = document.getElementById('changePasswordError')
const successEl = document.getElementById('changePasswordSuccess')
const currentPasswordRow = document.getElementById('currentPasswordRow')

async function init() {
  try {
    const { me } = await apiFetch('/api/me')
    // A forced first-time change never had a real password the employee
    // chose themselves, so there's nothing to confirm - only ask for the
    // current password on a voluntary, later change.
    if (me.mustChangePassword) {
      currentPasswordRow.style.display = 'none'
      form.currentPassword.required = false
    }
  } catch (err) {
    if (err.status === 401) window.location.href = '/employee-time-off/'
  }
}
init()

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  errorEl.textContent = ''
  successEl.textContent = ''
  const currentPassword = form.currentPassword.value
  const newPassword = form.newPassword.value
  const confirmNewPassword = form.confirmNewPassword.value
  if (newPassword !== confirmNewPassword) {
    errorEl.textContent = 'New password and confirmation do not match.'
    return
  }
  try {
    const result = await apiFetch('/api/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } })
    successEl.textContent = 'Password updated.'
    window.location.href = result.role === 'admin' ? '/employee-time-off/admin/' : '/employee-time-off/employee/'
  } catch (err) {
    errorEl.textContent = err.message
  }
})
