import { NotConfiguredError } from './config.js'

export function sendJson(res, statusCode, data) {
  res.status(statusCode).setHeader('Content-Type', 'application/json').send(JSON.stringify(data))
}

// Wraps a Vercel serverless handler so every error path returns a clean
// JSON error instead of leaking a stack trace, and "not configured yet" is
// reported as 503 (a real, expected state right now) rather than a 500.
export function withErrorHandling(handler) {
  return async (req, res) => {
    try {
      await handler(req, res)
    } catch (err) {
      if (err instanceof NotConfiguredError) {
        sendJson(res, 503, { error: 'not_configured', message: err.message })
        return
      }
      const statusCode = err.statusCode || 500
      if (statusCode === 500) {
        console.error(err)
        sendJson(res, 500, { error: 'server_error', message: 'Something went wrong.' })
        return
      }
      sendJson(res, statusCode, { error: err.code || 'request_error', message: err.message })
    }
  }
}

export function getClientIp(req) {
  const xff = req.headers['x-forwarded-for']
  if (xff) return String(xff).split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}
