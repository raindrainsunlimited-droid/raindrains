import { chromium } from 'playwright'

const browser = await chromium.launch()
const base = 'http://localhost:3000'

async function shot(path, viewport, name, setup) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  await page.goto(base + path, { waitUntil: 'networkidle' })
  if (setup) await setup(page)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  await page.screenshot({ path: `/tmp/tof-shots/${name}.png`, fullPage: true })
  console.log(name, 'overflow:', overflow, 'scrollWidth:', await page.evaluate(() => document.documentElement.scrollWidth), 'clientWidth:', await page.evaluate(() => document.documentElement.clientWidth))
  await page.close()
}

const mobile = { width: 375, height: 900 }
const desktop = { width: 1280, height: 900 }

// Seed a pending request with warnings in the demo (short notice PTO for under-90-day employee)
async function seedDemo(page) {
  await page.selectOption('#actorSelect', 'demo-2') // under-90-days employee
  await page.waitForTimeout(200)
  const today = await page.evaluate(() => new Date().toISOString().slice(0,10))
  await page.fill('input[name="startDate"]', today)
  await page.fill('input[name="endDate"]', today)
  await page.selectOption('#demoType', 'pto')
  await page.click('#demoRequestForm button[type=submit]')
  await page.waitForTimeout(300)
  await page.selectOption('#actorSelect', 'admin')
  await page.waitForTimeout(300)
}

await shot('/employee-time-off/', mobile, 'login-mobile')
await shot('/employee-time-off/', desktop, 'login-desktop')
await shot('/employee-time-off/change-password/', mobile, 'changepw-mobile')
await shot('/employee-time-off/change-password/', desktop, 'changepw-desktop')
await shot('/employee-time-off/demo/', mobile, 'demo-admin-mobile', seedDemo)
await shot('/employee-time-off/demo/', desktop, 'demo-admin-desktop', seedDemo)
await shot('/employee-time-off/employee/', mobile, 'employee-mobile')
await shot('/employee-time-off/admin/', mobile, 'admin-mobile')

await browser.close()
