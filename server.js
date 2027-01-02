import express from 'express'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = join(__dirname, 'public')

const app = express()

app.get(['/carrolton', '/carrolton/'], (req, res) => res.redirect(301, '/carrollton/'))
app.get(['/review', '/review/'], (req, res) => res.redirect(302, 'https://g.page/r/CfFriXdNrUAYEAE/review'))

// Local-dev-only adapter for the /api/* serverless functions. Vercel routes
// these itself in production (this server.js is never used there — see
// vercel.json's buildCommand/outputDirectory), but mounting them here lets
// the employee-time-off pages be exercised against the real handlers on a
// local machine. Each handler already speaks plain (req.method, req.body,
// req.headers) / (res.status().setHeader().send()), which Express's req/res
// implement natively, so no adapter shim is needed beyond JSON body parsing.
app.use('/api', express.json())
const apiRoutes = [
  ['/api/auth/login', './api/auth/login.js'],
  ['/api/auth/logout', './api/auth/logout.js'],
  ['/api/me', './api/me.js'],
  ['/api/requests/create', './api/requests/create.js'],
  ['/api/requests/list', './api/requests/list.js'],
  ['/api/requests/decide', './api/requests/decide.js'],
  ['/api/admin/employees', './api/admin/employees.js'],
  ['/api/admin/balances', './api/admin/balances.js'],
]
for (const [route, modulePath] of apiRoutes) {
  const { default: handler } = await import(modulePath)
  app.all(route, handler)
}

app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }))

app.use((req, res) => {
  res.status(404).type('html').send('<h1>404 — Page not found</h1><p><a href="/">Back to Rain Drains home</a></p>')
})

const port = process.env.PORT || 3000
app.listen(port, () => {
  console.log(`Rain Drains site listening on port ${port}`)
})
