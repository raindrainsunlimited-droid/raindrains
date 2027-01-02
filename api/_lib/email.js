// Transactional email via Resend's plain HTTPS API (no SDK dependency
// needed — Node 18+ has global fetch). Inactive until RESEND_API_KEY,
// ADMIN_NOTIFY_EMAIL and FROM_EMAIL are all set in the Vercel project's
// environment variables (never in this repo).
import { isEmailConfigured, NotConfiguredError } from './config.js'

async function sendViaResend({ to, subject, text }) {
  if (!isEmailConfigured()) throw new NotConfiguredError(['RESEND_API_KEY', 'ADMIN_NOTIFY_EMAIL', 'FROM_EMAIL'])
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: process.env.FROM_EMAIL, to: [to], subject, text }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Resend API error (${res.status}): ${body}`)
  }
}

export async function sendNewRequestNotification({ employeeName, type, startDate, endDate, totalHours, warnings }) {
  const warningsText = warnings && warnings.length ? `\n\nFlags:\n${warnings.map((w) => `- ${w}`).join('\n')}` : ''
  await sendViaResend({
    to: process.env.ADMIN_NOTIFY_EMAIL,
    subject: `New ${type.toUpperCase()} request from ${employeeName}`,
    text: `${employeeName} requested ${type.toUpperCase()} leave from ${startDate} to ${endDate} (${totalHours} hours total).${warningsText}\n\nLog in to the time-off admin page to approve or deny it.`,
  })
}

export async function sendDecisionNotification({ employeeEmail, employeeName, type, startDate, endDate, status }) {
  await sendViaResend({
    to: employeeEmail,
    subject: `Your ${type.toUpperCase()} request was ${status}`,
    text: `Hi ${employeeName},\n\nYour ${type.toUpperCase()} request for ${startDate} to ${endDate} was ${status}.\n\n- Rain Drains`,
  })
}
