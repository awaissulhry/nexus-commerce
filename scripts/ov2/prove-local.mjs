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
try {
  const page = await authenticatedStudioPage(browser, { base: `${origin}/w/${workspace}`, viewport: { width: 1440, height: 900 } })
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && !LOOPBACK.has(url.hostname)) outside.push(`${request.method()} ${url.host}`)
  })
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
    // The dates moved by (now − fixture clock), so the buckets hold on any day (reseed first: hours later they drift).
    // The API buckets by rolling 24 h windows (shipment-read.service.ts pendingOrdersWhere); the board's
    // FIXTURES.views.shipQueue.urgencyReady counts calendar days (2/4/3/2/1): ship-by Thu 12:00 is "today" here,
    // "tomorrow" on the board. LEDGER QUESTION 2026-12-10 B — change this line if the lead rules for calendar days.
    check('Ready by ship-by (overdue / today / tomorrow / this week / unknown)', [u.overdue, u.today, u.tomorrow, u.thisWeek, u.unknown], [2, 5, 2, 2, 1])
  }

  const uploads = await api('/fulfillment/outbound/tracking-uploads')
  check('API answer (tracking uploads)', uploads.status, 200)
  const c = uploads.body?.counts ?? {}
  check('Tracking uploads failed+dead / pending / sent / missing', [c.failed + c.dead, c.pending, c.sent, c.missing], [2, 1, 3, 2])

  const orders = await api('/orders?pageSize=100')
  check('API answer (orders)', orders.status, 200)
  const list = orders.body?.orders ?? orders.body?.items ?? orders.body?.data ?? []
  check('orders', orders.body?.total ?? orders.body?.pagination?.total ?? list.length, 34)

  check('requests to non-loopback hosts', outside, [])
  check('console errors', consoleErrors, [])
  await page.context().close()
} finally {
  await browser.close()
}
if (failed) { console.error(`✗ P6: ${failed} check(s) failed`); process.exit(1) }
console.log('   ✓ P6 green')
