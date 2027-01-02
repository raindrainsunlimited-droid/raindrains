// One-time command-line bootstrap for the very first admin login, run
// directly against the real database — never an HTTP endpoint, since an
// HTTP "create the first admin" route would be reachable by anyone and is
// exactly the kind of thing that becomes a backdoor if it's ever left in.
//
// Usage (with DATABASE_URL set in the environment, e.g. via Vercel CLI's
// `vercel env pull` or exported directly in your shell):
//   node scripts/bootstrap-timeoff-admin.mjs <username> <display name> <email>
//
// Prints a one-time temporary password. The admin account is created with
// mustChangePassword=true, so that temporary password must be changed on
// first sign-in, the same as any employee's. Refuses to run if an admin
// already exists, so it can't be used to create a second, unwanted one.
import crypto from 'node:crypto'
import { getStorage } from '../api/_lib/storage.js'
import { hashPassword } from '../api/_lib/auth.js'
import { todayInEastern } from '../src/timeoff/rules.js'

const [username, displayName, email] = process.argv.slice(2)
if (!username || !displayName || !email) {
  console.error('Usage: node scripts/bootstrap-timeoff-admin.mjs <username> <display name> <email>')
  process.exit(1)
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set in this shell. Set it to the same value configured in Vercel before running this.')
  process.exit(1)
}

const storage = await getStorage()
const existingAdmins = (await storage.listEmployees()).filter((e) => e.role === 'admin')
if (existingAdmins.length > 0) {
  console.error(`Refusing to run: an admin account already exists (${existingAdmins.map((e) => e.username).join(', ')}). Use the admin "Reset password" button instead if access was lost.`)
  process.exit(1)
}

const tempPassword = crypto.randomBytes(9).toString('base64url')
const passwordHash = await hashPassword(tempPassword)
const admin = await storage.createEmployee({
  username,
  passwordHash,
  displayName,
  email,
  role: 'admin',
  hireDate: todayInEastern(),
  ptoBalanceHours: 0,
  sickBalanceHours: 0,
  balancesAsOf: todayInEastern(),
})

console.log(`Admin account created: ${admin.username} (id ${admin.id})`)
console.log(`Temporary password: ${tempPassword}`)
console.log('This must be changed at first sign-in. It is not stored or logged anywhere else.')
process.exit(0)
