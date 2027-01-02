// Shared fetch helper for the real (server-backed) time-off pages.
// Not used by the demo, which never talks to a server at all.
export function getCookie(name) {
  const match = document.cookie.match(new RegExp('(^|; )' + name + '=([^;]*)'))
  return match ? decodeURIComponent(match[2]) : null
}

export async function apiFetch(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (method !== 'GET') {
    const csrf = getCookie('tof_csrf')
    if (csrf) headers['X-CSRF-Token'] = csrf
  }
  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.message || data.error || `Request failed (${res.status})`)
    err.status = res.status
    err.data = data
    throw err
  }
  return data
}

export function formatDate(iso) {
  if (!iso) return ''
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`)
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function badgeClass(status) {
  return `tof-badge tof-badge-${status}`
}

// Escapes any server-provided string (display names, email log text, etc.)
// before it's interpolated into innerHTML. Every string value that
// ultimately came from user input (an employee's own display name, set by
// an admin, but still not something to trust blindly) must go through
// this, even where it currently looks harmless.
export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
