import { apiFetch } from './timeoff-client.js'

const form = document.getElementById('loginForm')
const errorEl = document.getElementById('loginError')

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  errorEl.textContent = ''
  const username = form.username.value.trim()
  const password = form.password.value
  try {
    const data = await apiFetch('/api/auth/login', { method: 'POST', body: { username, password } })
    if (data.mustChangePassword) {
      window.location.href = '/employee-time-off/change-password/'
      return
    }
    window.location.href = data.role === 'admin' ? '/employee-time-off/admin/' : '/employee-time-off/employee/'
  } catch (err) {
    if (err.status === 503) {
      errorEl.textContent = 'This isn\u2019t connected to a real database yet, so real logins can\u2019t work. Try Demo Mode below instead.'
    } else if (err.status === 429) {
      errorEl.textContent = err.message
    } else {
      errorEl.textContent = 'Incorrect username or password.'
    }
  }
})
