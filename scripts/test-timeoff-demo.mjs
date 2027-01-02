// Standalone test for the demo's applySickChange (src/timeoff-demo.js),
// which duplicates the real API's change-proposal logic client-side
// against localStorage instead of a database. The module renders its UI
// and wires up event listeners at import time, so it needs a minimal
// document/localStorage stub to import at all in Node - none of it is
// exercised here, since applySickChange itself never touches the DOM and
// is tested with a fictional employee/request id that matches nothing in
// the module's own seeded state, so it never reads or writes anything
// beyond the object it's given.
// Run with: node scripts/test-timeoff-demo.mjs

function stubEl() {
  return { innerHTML: '', textContent: '', value: '', style: {}, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null }
}
global.document = { getElementById: () => stubEl() }
const localStorageData = new Map()
global.localStorage = {
  getItem: (k) => (localStorageData.has(k) ? localStorageData.get(k) : null),
  setItem: (k, v) => localStorageData.set(k, String(v)),
  removeItem: (k) => localStorageData.delete(k),
}

const { applySickChange } = await import('../src/timeoff-demo.js')
const { buildApprovedDays } = await import('../src/timeoff/rules.js')

let pass = 0
let fail = 0
function check(name, cond) {
  if (cond) {
    pass++
  } else {
    fail++
    console.error(`FAIL: ${name}`)
  }
}

// Followup bug #1, demo side: exact same repro as the real API test in
// test-timeoff-db-integration.mjs - sick Jan 5-7 approved and paid,
// balances through Jan 7 with 16h stored, extending to Jan 8 needs only
// 8 NEW hours. The old code compared the full proposed total (32h)
// against the 16h balance and wrongly warned.
{
  const employee = { id: 'demo-test-emp-1', sickBalanceHours: 16, balancesAsOf: '2027-01-07' }
  const approvedDays = buildApprovedDays('2027-01-05', '2027-01-07', 8, '2027-01-02T00:00:00.000Z')
  const req = {
    id: 'demo-test-req-1', employeeId: employee.id, type: 'sick', status: 'approved',
    startDate: '2027-01-05', endDate: '2027-01-07', hoursPerDay: 8, totalHours: 24,
    approvedDays, pendingChange: null,
  }
  const result = applySickChange(employee, req, { startDate: '2027-01-05', endDate: '2027-01-08', hoursPerDay: 8 })
  check('applySickChange: extending by one day (8h new) against a 16h balance is allowed', result.ok === true)
  check(
    `applySickChange: must not warn using the full 32h total against the 16h balance - got: ${JSON.stringify(result.warnings)}`,
    result.ok === true && !result.warnings.some((w) => /exceeds/i.test(w)),
  )
}

// Sanity check the other direction on a fresh request: a change that
// genuinely needs more net-new hours than are available must still warn.
{
  const employee = { id: 'demo-test-emp-2', sickBalanceHours: 16, balancesAsOf: '2020-01-01' }
  const approvedDays = buildApprovedDays('2027-03-01', '2027-03-01', 8, '2027-01-02T00:00:00.000Z')
  const req = {
    id: 'demo-test-req-2', employeeId: employee.id, type: 'sick', status: 'approved',
    startDate: '2027-03-01', endDate: '2027-03-01', hoursPerDay: 8, totalHours: 8,
    approvedDays, pendingChange: null,
  }
  const result = applySickChange(employee, req, { startDate: '2027-03-01', endDate: '2027-03-09', hoursPerDay: 8 })
  check('applySickChange: a change genuinely needing far more than the available balance is still flagged', result.ok === true && result.warnings.some((w) => /exceeds/i.test(w)))
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
