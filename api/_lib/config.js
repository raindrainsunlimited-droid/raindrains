// Central place that reads real credentials from environment variables.
// Nothing in this file is a secret itself — it only names the env vars the
// real (non-demo) backend needs, and reports whether each is present.
// Every env var named here is something Bryson must set directly in the
// Vercel project's Environment Variables settings — never in chat or in
// this repo — before the corresponding feature can work for real.

export const REQUIRED_ENV = {
  DATABASE_URL: 'Connection string for the Postgres database (e.g. Vercel Postgres or Neon) that stores employees, balances and requests.',
  SESSION_SECRET: 'A long random string used to sign session cookies and CSRF tokens. Generate one with e.g. `openssl rand -base64 48` and never reuse it elsewhere.',
  RESEND_API_KEY: 'API key for the Resend transactional email service, used to email Bryson on new requests and employees on decisions.',
  ADMIN_NOTIFY_EMAIL: "Bryson's real email address, to receive new-request notifications.",
  FROM_EMAIL: 'The "from" address the notification emails are sent as (must be a domain verified with Resend).',
}

// Optional, NOT required. Only set this if your Postgres provider's
// certificate isn't already verifiable against Node's default trust store
// (Vercel Postgres and Neon both normally are). A PEM-encoded CA
// certificate string to verify the database's TLS connection against.
export const OPTIONAL_ENV = {
  DATABASE_SSL_CA: "A PEM-encoded CA certificate, only needed if your Postgres provider's certificate isn't already covered by Node's default trust store.",
}

export function isStorageConfigured() {
  return Boolean(process.env.DATABASE_URL)
}

export function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.ADMIN_NOTIFY_EMAIL && process.env.FROM_EMAIL)
}

export function isAuthConfigured() {
  return Boolean(process.env.SESSION_SECRET)
}

export function isFullyConfigured() {
  return isStorageConfigured() && isEmailConfigured() && isAuthConfigured()
}

// Throws a clear, safe-to-return-to-the-client error describing exactly
// which setup step is missing, rather than ever falling back to an insecure
// default. Callers should catch this and respond 503, not 500 — it's an
// expected "not set up yet" state, not a crash.
export class NotConfiguredError extends Error {
  constructor(missingVars) {
    super(`Not configured yet. Missing environment variable(s): ${missingVars.join(', ')}.`)
    this.name = 'NotConfiguredError'
    this.missingVars = missingVars
  }
}

export function assertConfigured() {
  const missing = Object.keys(REQUIRED_ENV).filter((key) => !process.env[key])
  if (missing.length) throw new NotConfiguredError(missing)
}
