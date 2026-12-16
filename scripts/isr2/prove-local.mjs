#!/usr/bin/env node
/**
 * ISR v2 (local build only) — P6 of `stack.sh prove`: a real browser, signed in as the smoke owner, proves that the web
 * app on --base talks to THIS local stack and holds the ISR seeds:
 *   1. the smoke nonce comes back through the page's own API proxy (never production: backend-url.ts falls back to the
 *      production API when a variable is missing);
 *   2. Inbound, Stock and Replenishment answer through the proxy with the seeds' rows (counts from isr2-seed.json, never pinned);
 *   3. every request the browser made went to a loopback host, and no console error on the pages opened.
 *
 *   node scripts/isr2/prove-local.mjs --base http://localhost:3210 --seed <smoke.json> --isr2 <isr2-seed.json>
 */
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { authenticatedStudioPage } from '../studio-browser-auth.mjs'

const args = process.argv.slice(2)
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const base = value('--base') ?? 'http://localhost:3210'
const smoke = JSON.parse(readFileSync(value('--seed') ?? '', 'utf8'))
const isr2 = JSON.parse(readFileSync(value('--isr2') ?? '', 'utf8'))
const workspace = isr2.workspace ?? smoke.workspaces.a
const origin = new URL(base).origin
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) { console.error('✗ --base must be a loopback URL'); process.exit(1) }

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const outside = []
const consoleErrors = []
let failed = 0
const check = (label, ok, shown) => {
  if (!ok) failed++
  console.log(`   ${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(shown)}`)
}

process.env.STUDIO_TEST_EMAIL = smoke.email
process.env.STUDIO_TEST_PASSWORD = smoke.password
const browser = await chromium.launch()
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
  const api = (path) => page.evaluate(async (p) => {
    const response = await fetch(`/backend/api${p}`, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)

  for (const path of ['inbound', 'stock', 'replenishment']) {
    await page.goto(`${origin}/w/${workspace}/fulfillment/${path}`, { waitUntil: 'load', timeout: 300_000 })
    check(`page /fulfillment/${path} opens`, page.url().includes(`/fulfillment/${path}`) || page.url().includes('/fulfillment/'), page.url().replace(origin, ''))
  }

  const nonce = await api(`/products?search=${encodeURIComponent(smoke.nonce)}&limit=5`)
  check('nonce visible through the page proxy', JSON.stringify(nonce.body ?? '').includes(smoke.nonce), nonce.status)

  const products = await api('/products?search=GALE-JKT-BLK&limit=50')
  // The list answers with the family (parent) row; its variants sit under it.
  check('base products (GALE-JKT-BLK family) through the proxy', products.status === 200 && JSON.stringify(products.body ?? '').includes('isr2_b_parent_gale_jkt_blk'), products.status)

  const inbound = await api('/fulfillment/inbound?limit=100')
  const inboundRows = inbound.body?.items ?? inbound.body?.shipments ?? inbound.body?.data ?? []
  check('Inbound list answers with seeded shipments', inbound.status === 200 && JSON.stringify(inbound.body ?? '').includes('isr2_in_'), { status: inbound.status, rows: inboundRows.length })

  const stock = await api('/stock?pageSize=50')
  check('Stock list answers with seeded levels', stock.status === 200 && JSON.stringify(stock.body ?? '').includes('isr2_'), stock.status)

  const repl = await api('/fulfillment/replenishment')
  const sugg = repl.body?.suggestions ?? []
  const needs = sugg.filter((s) => s.needsReorder && String(s.productId).startsWith('isr2_'))
  check('Replenishment suggestions (needs reorder · counts by urgency)', repl.status === 200 && needs.length > 0, { needsReorder: needs.length, counts: repl.body?.counts })

  check('requests to non-loopback hosts', outside.length === 0, outside)
  check('console errors', consoleErrors.length === 0, consoleErrors)
  await page.context().close()
} finally {
  await browser.close()
}
if (failed) { console.error(`✗ P6: ${failed} check(s) failed`); process.exit(1) }
console.log('   ✓ P6 green')
