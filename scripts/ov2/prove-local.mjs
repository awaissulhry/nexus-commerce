#!/usr/bin/env node
/**
 * Outbound v2 (local build only) — P6 of `stack.sh prove`: a real browser, signed in as the smoke owner, proves that the
 * web app on --base talks to THIS local stack and holds the Outbound seed. Dropped before the final PR.
 *
 *   1. the smoke nonce comes back through the page's own API proxy (the product search) → the app answering is the one
 *      on nexus_ov2_test, never production (backend-url.ts falls back to the production API when a variable is missing);
 *   2. the Outbound page opens, and the answers it reads hold the seed's numbers:
 *      Ship queue tabs ready 12 · waiting 4 · held 2 · snoozed 2 (--scenario picking: ready 8)
 *      tracking uploads failed + dead 2 · pending 1 · sent 3 · missing 2 · orders 34 (the seed's, by the "ov2" channel ids)
 *      (pending, sent and orders plus what the hero + history orders add: ov2-seed.json counts.extraUploads /
 *      counts.ordersListed — the Orders list hides cancelled orders, so review's 3 Trash orders are not in it)
 *   3. every request the browser made went to a loopback host (0 requests elsewhere), and no console error.
 *
 *   node scripts/ov2/prove-local.mjs --base http://localhost:3201 --seed <smoke.json> [--ov2 <ov2-seed.json>]
 */
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { authenticatedStudioPage } from '../studio-browser-auth.mjs'

const args = process.argv.slice(2)
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const base = value('--base') ?? 'http://localhost:3200'
const smoke = JSON.parse(readFileSync(value('--seed') ?? '', 'utf8'))
const ov2 = value('--ov2') ? JSON.parse(readFileSync(value('--ov2'), 'utf8')) : { scenario: 'base', workspace: smoke.workspaces.a }
const workspace = ov2.workspace ?? smoke.workspaces.a
const origin = new URL(base).origin
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) { console.error('✗ --base must be a loopback URL'); process.exit(1) }

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const outside = []
const consoleErrors = []
let failed = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failed++
  console.log(`   ${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (expected ${JSON.stringify(expected)})`}`)
}

process.env.STUDIO_TEST_EMAIL = smoke.email
process.env.STUDIO_TEST_PASSWORD = smoke.password
const browser = await chromium.launch()
// Watch every request from the first one, sign-in included: authenticatedStudioPage makes its own context, so the
// watcher goes on each context as it is made, before any page opens.
const newContext = browser.newContext.bind(browser)
browser.newContext = async (options) => {
  const context = await newContext(options)
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && !LOOPBACK.has(url.hostname)) outside.push(`${request.method()} ${url.host}`)
  })
  return context
}
try {
  const page = await authenticatedStudioPage(browser, { base: `${origin}/w/${workspace}`, viewport: { width: 1440, height: 900 } })
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 200)) })

  await page.goto(`${origin}/w/${workspace}/fulfillment/outbound`, { waitUntil: 'load', timeout: 300_000 })
  // Read through the page's own proxy, as the screens do (the business comes from the page URL).
  const api = (path) => page.evaluate(async (p) => {
    const response = await fetch(`/backend/api${p}`, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)

  const nonce = await api(`/products?search=${encodeURIComponent(smoke.nonce)}&limit=5`)
  const names = JSON.stringify(nonce.body ?? '')
  check('nonce visible through the page proxy', names.includes(smoke.nonce), true)

  const tabs = await api('/fulfillment/outbound/pending-orders?tab=ready')
  check('API answer (ship queue)', tabs.status, 200)
  check('Ship queue tabs', tabs.body?.counts?.tabs, { ready: ov2.scenario === 'picking' ? 8 : 12, waiting: 4, held: 2, snoozed: 2 })
  if (ov2.scenario === 'picking') {
    const batches = await api('/fulfillment/pick-batches')
    const codes = JSON.stringify(batches.body ?? '').match(/PL-0912/g) ?? []
    check('pick batch PL-0912 listed', [batches.status, codes.length > 0], [200, true])
  } else {
    const u = tabs.body?.counts ?? {}
    const rows = tabs.body?.items ?? []
    // Calendar days in Europe/Rome (lead ruling B Q1; the API's rule is ship-by-urgency.ts). This is an independent
    // reading: whole Rome days between two instants, not the API's midnight edges.
    const romeDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' })
    const days = (a, b) => (Date.parse(romeDay.format(new Date(a))) - Date.parse(romeDay.format(new Date(b)))) / 86_400_000
    const bucket = (shipBy, now) => {
      if (!shipBy) return 'UNKNOWN'
      const t = Date.parse(shipBy)
      if (t < now) return 'OVERDUE'
      const d = days(t, now)
      return d === 0 ? 'TODAY' : d === 1 ? 'TOMORROW' : d < 7 ? 'THIS_WEEK' : 'LATER'
    }
    const tally = (list) => ['OVERDUE', 'TODAY', 'TOMORROW', 'THIS_WEEK', 'LATER', 'UNKNOWN'].map((k) => list.filter((x) => x === k).length)
    // 1. The seed is the board: the Ready rows' dates moved back by the seeder's shift, at the board clock (Wed 9 Dec
    //    2026 15:00 Rome), give FIXTURES.views.shipQueue.urgencyReady.
    const boardClock = Date.parse('2026-12-09T14:00:00Z')
    const unshift = (shipBy) => shipBy && new Date(Date.parse(shipBy) - (ov2.shiftMs ?? 0)).toISOString()
    check('Ready at the board clock (overdue / today / tomorrow / this week / later / unknown)', tally(rows.map((r) => bucket(unshift(r.shipByDate), boardClock))), [2, 4, 3, 2, 0, 1])
    // 2. The API applies the rule on today's clock: its counts and each row's tag. The seed keeps the board's distance
    //    from now, so these equal the board numbers between 03:00 and 15:00 Rome; at other hours a date crosses a midnight.
    const now = Date.now()
    const expected = tally(rows.map((r) => bucket(r.shipByDate, now)))
    check('Ready by ship-by now (API counts = calendar days)', [u.overdue, u.today, u.tomorrow, u.thisWeek, u.later, u.unknown], expected)
    check('Ready row tags = calendar days', rows.filter((r) => r.urgency !== bucket(r.shipByDate, now)).map((r) => r.channelOrderId), [])
  }

  const uploads = await api('/fulfillment/outbound/tracking-uploads')
  check('API answer (tracking uploads)', uploads.status, 200)
  const c = uploads.body?.counts ?? {}
  // The board's numbers, plus what the seed's hero + history orders add (ov2-seed.json counts.extraUploads).
  const extra = ov2.counts?.extraUploads ?? { pending: 0, sent: 0 }
  check('Tracking uploads failed+dead / pending / sent / missing', [c.failed + c.dead, c.pending, c.sent, c.missing], [2, 1 + extra.pending, 3 + extra.sent, 2])

  const orders = await api('/orders?pageSize=100')
  check('API answer (orders)', orders.status, 200)
  const list = orders.body?.orders ?? orders.body?.items ?? orders.body?.data ?? []
  // The list with no status chosen hides cancelled, refunded and returned orders (the Orders list's rule, OX.17): compare
  // with what the seed says it shows (ov2-seed.json counts.ordersListed; an older seed file: every seeded order).
  check('orders', orders.body?.total ?? orders.body?.pagination?.total ?? list.length, ov2.counts?.ordersListed ?? ov2.counts?.orders ?? 34)

  check('requests to non-loopback hosts', outside, [])
  check('console errors', consoleErrors, [])
  await page.context().close()
} finally {
  await browser.close()
}
if (failed) { console.error(`✗ P6: ${failed} check(s) failed`); process.exit(1) }
console.log('   ✓ P6 green')
