/**
 * Outbound v2 — Pack station (ov2/pack-station; boards O15PackStation, O16SplitMeasureCustoms). Real clicks on the local
 * stack. Every test reseeds `--scenario picking` (stack.sh reseed: the local nexus_ov2_test only; PL-0912's 4 parcels)
 * and marks those parcels picked through the API. Bulk rates are answered here (page.route), and so is every
 * print-label call: no carrier is ever asked, no label is ever bought.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts pack-station.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')

interface PickedRow { shipmentId: string; orderRef: string; items: { sku: string; quantity: number }[] }

function reseed() {
  if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through the worktree's stack.sh`)
  execFileSync('zsh', [STACK, 'reseed', '--scenario', 'picking'], { stdio: 'pipe', timeout: 180_000 })
}

async function api<T>(page: Page, origin: string, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(async ({ url, method, body }) => {
    const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
    return res.json()
  }, { url: `${origin}${path}`, method, body })
}

async function answerRates(page: Page) {
  await page.route(/\/api\/fulfillment\/shipments\/bulk-rates$/, async (route) => {
    const ids = (route.request().postDataJSON() as { ids: string[] }).ids
    const results = ids.map((id) => ({ id, priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', serviceCode: 'crono', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' }))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results }) })
  })
}

/** Every print-label call is answered here; what was sent is kept for the test. */
async function answerLabel(page: Page, answer: { status: number; body: unknown }) {
  const sent: { body: unknown; key: string | undefined }[] = []
  await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, async (route) => {
    sent.push({ body: route.request().postDataJSON(), key: route.request().headers()['idempotency-key'] })
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
  })
  return sent
}

/** PL-0912's parcels picked now; the API's origin from the Pack home read. */
async function pickAll(page: Page): Promise<{ origin: string; rows: PickedRow[] }> {
  const read = page.waitForResponse((r) => /\/api\/fulfillment\/pick-list\?status=PICKED/.test(r.url()))
  await page.goto(outbound('/pack'))
  const url = (await read).url()
  const origin = url.slice(0, url.indexOf('/api/'))
  const toPick = await api<{ warehouses: { shipments: PickedRow[] }[] }>(page, origin, 'GET', '/api/fulfillment/pick-list?status=DRAFT,READY_TO_PICK&limit=500')
  const rows = toPick.warehouses.flatMap((w) => w.shipments)
  expect(rows.length, 'the picking seed has parcels to pick').toBeGreaterThan(0)
  for (const r of rows) await api(page, origin, 'POST', `/api/fulfillment/pick-list/${r.shipmentId}/picked`, {})
  return { origin, rows }
}

/** The parcel with the most units (#4471: a helmet and two gloves). */
const biggest = (rows: PickedRow[]) => [...rows].sort((a, b) => b.items.reduce((n, i) => n + i.quantity, 0) - a.items.reduce((n, i) => n + i.quantity, 0))[0]

async function openStation(page: Page, row: PickedRow) {
  await page.goto(outbound(`/pack/${row.shipmentId}`))
  if ((page.viewportSize()?.width ?? 1440) < 600) {
    // Phone (O17): the band says "Pack", the floor header the order no.; the label is one line. The compact phone header
    // (fix batch V, F9) draws no crumbs: the hidden crumb link is not the order no. on screen.
    await expect(page.getByRole('heading', { name: 'Pack', exact: true })).toBeVisible()
    await expect(page.getByText(row.orderRef, { exact: true }).filter({ visible: true }).first()).toBeVisible()
    await expect(page.getByText(/^Label: Poste Italiane Crono/)).toBeVisible()
    return
  }
  await expect(page.getByRole('heading', { name: `Pack ${row.orderRef}` })).toBeVisible()
  await expect(page.getByText('Chosen by the shipping rule · rate read')).toBeVisible()
}

const scanBox = (page: Page) => page.getByLabel('Scan items')
async function scan(page: Page, sku: string) {
  await scanBox(page).fill(sku)
  await scanBox(page).press('Enter')
}
async function scanAll(page: Page, row: PickedRow) {
  for (const it of row.items) for (let i = 0; i < it.quantity; i++) await scan(page, it.sku)
}
const printButton = (page: Page) => page.getByRole('button', { name: /^Pack \+ print label/ })
const packOnlyButton = (page: Page) => page.getByRole('button', { name: 'Mark packed only' })

test.describe('Pack station @outbound', () => {
  test.beforeEach(async ({ page }) => {
    reseed()
    await answerRates(page)
  })

  test('O15: header, lines, scans (counted, wrong SKU, one too many), Scan log; the buttons wait with the board reasons', async ({ page }) => {
    const { rows } = await pickAll(page)
    const row = biggest(rows)
    const units = row.items.reduce((n, i) => n + i.quantity, 0)
    await openStation(page, row)

    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(`Pack › ${row.orderRef}`)
    for (const name of ['Pack slip', 'Problem', 'Pack home']) await expect(page.getByRole(name === 'Pack home' ? 'link' : 'button', { name })).toBeVisible()
    await expect(page.locator('.ag-header-cell-text')).toHaveText(['Item', 'Scanned'])
    await expect(page.getByRole('grid').getByText(/^0 of \d+ scanned$/)).toHaveCount(row.items.length)
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText(`${row.items.length} ${row.items.length === 1 ? 'line' : 'lines'} · ${units} ${units === 1 ? 'unit' : 'units'}`)
    // Visual pass (P1 §3.4): the ring, the empty last-scan card, the Sound switch (on by default).
    await expect(page.getByRole('meter', { name: 'Units scanned' })).toHaveAttribute('aria-valuetext', `0 of ${units} units scanned`)
    await expect(page.getByText('Scan the first item: it shows here, big.')).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Scan sound' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByText('Nothing scanned yet.')).toBeVisible()
    await expect(scanBox(page)).toBeFocused()
    await expect(printButton(page)).toHaveText('Pack + print label · €5.92')
    await expect(printButton(page)).toHaveAttribute('aria-description', `${units} units to scan first`)
    await expect(packOnlyButton(page)).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByRole('button', { name: 'Box presets' })).toHaveAttribute('aria-description', 'Coming later: your saved box sizes are only used for sends to Amazon (Outbound › FBA). Type the size of this box here.')

    await scan(page, 'MOSS-BOOT-BRN-43')
    await expect(page.getByRole('alert').filter({ hasText: 'Not in this parcel' })).toContainText(`MOSS-BOOT-BRN-43 is not on ${row.orderRef}. Put it back; nothing was counted.`)
    // Type, then click Count (not Enter).
    await scanBox(page).fill(row.items[0].sku.toLowerCase())
    await page.getByRole('button', { name: 'Count', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: `Counted ${row.items[0].sku}` })).toHaveCount(1)
    await expect(page.getByText(`1 of ${row.items[0].quantity} of this item`)).toBeVisible()
    for (let i = 1; i < row.items[0].quantity; i++) await scan(page, row.items[0].sku)
    await scan(page, row.items[0].sku)
    await expect(page.getByRole('status').filter({ hasText: 'One too many' })).toContainText(`${row.items[0].sku}: only ${row.items[0].quantity} ordered, all counted. Not counted again.`)
    for (const it of row.items.slice(1)) for (let i = 0; i < it.quantity; i++) await scan(page, it.sku)

    await expect(page.getByRole('meter', { name: 'Units scanned' })).toHaveAttribute('aria-valuetext', `${units} of ${units} units scanned`)
    await expect(page.getByRole('grid').getByText(`${row.items[0].quantity} of ${row.items[0].quantity} scanned · 1 too many`)).toBeVisible()
    await expect(page.getByRole('list', { name: 'Scans' }).getByRole('listitem')).toHaveCount(Math.min(6, units + 2))
    await expect(page.getByRole('list', { name: 'Scans' }).getByRole('listitem').first()).toContainText(`${row.items[row.items.length - 1].sku} `)
    await expect(page.getByLabel('Weight')).not.toHaveValue('')
    await expect(printButton(page)).not.toHaveAttribute('aria-disabled', 'true')

    await page.getByLabel('Weight').fill('')
    await expect(printButton(page)).toHaveAttribute('aria-description', 'Type the weight first')
    await page.getByLabel('Weight').fill('99999')
    await expect(page.getByText('Too heavy: check the parcel')).toBeVisible()

    await page.getByRole('switch', { name: 'Scan sound' }).click()
    await expect(page.getByRole('switch', { name: 'Scan sound' })).toHaveAttribute('aria-checked', 'false')
    await page.getByRole('button', { name: 'Start the scans again' }).click()
    await expect(page.getByRole('meter', { name: 'Units scanned' })).toHaveAttribute('aria-valuetext', `0 of ${units} units scanned`)
    await expect(page.getByText('Nothing scanned yet.')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('switch', { name: 'Scan sound' })).toHaveAttribute('aria-checked', 'false')
    await page.getByRole('switch', { name: 'Scan sound' }).click()
  })

  test('Mark packed only packs for real; opened again later it says "Packed before" and keeps the stored weight', async ({ page }) => {
    const { origin, rows } = await pickAll(page)
    const row = rows[0]
    await openStation(page, row)
    await scanAll(page, row)
    await page.getByLabel('Weight').fill('1234')
    await page.getByLabel('Length').fill('30')
    await packOnlyButton(page).click()
    await expect(page.getByRole('status').filter({ hasText: `${row.orderRef} packed. Buy its label in Shipments › Label to buy.` })).toBeVisible()
    const after = await api<{ status: string; weightGrams: number; lengthCm: string }>(page, origin, 'GET', `/api/fulfillment/shipments/${row.shipmentId}`)
    expect(after.status).toBe('PACKED')
    expect(after.weightGrams).toBe(1234)

    // The old saved state: the parcel opened again (a new page), what was stored comes back.
    await openStation(page, row)
    await expect(page.getByRole('status').filter({ hasText: 'Packed before' })).toContainText('Packing again stores the new weight and size.')
    await expect(page.getByLabel('Weight')).toHaveValue('1234')
    await expect(page.getByLabel('Length')).toHaveValue('30')
  })

  test('O15b bought: ONE keyed buy at the rate shown; the end names the next picked parcel and opens it after 3 s', async ({ page }) => {
    const { origin, rows } = await pickAll(page)
    const row = rows[0]
    const sent = await answerLabel(page, { status: 200, body: { id: row.shipmentId, status: 'LABEL_PRINTED', costCents: 592, trackingNumber: 'PQ0420139857IT', labelUrl: null } })
    await openStation(page, row)
    await expect(page.getByText('One click packs, buys this label for €5.92 and opens the PDF; then the next parcel opens.')).toBeVisible()
    await scanAll(page, row)
    await printButton(page).click()

    const end = page.getByRole('region', { name: 'Packed, label printed' })
    await expect(end).toContainText(`${row.orderRef} · Poste Italiane Crono via Amazon Buy Shipping · €5.92 · tracking PQ0420139857IT`)
    await expect(page.getByRole('heading', { name: 'Packed, label printed' })).toBeFocused()
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toEqual({ source: 'AMAZON_BUY_SHIPPING', carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', priceCents: 592, currencyCode: 'EUR' })
    expect(sent[0].key).toBeTruthy()
    expect((await api<{ status: string }>(page, origin, 'GET', `/api/fulfillment/shipments/${row.shipmentId}`)).status).toBe('PACKED')
    // The scan, label and box cards are gone; the lines and the Scan log stay.
    await expect(page.getByLabel('Scan items')).toHaveCount(0)
    await expect(printButton(page)).toHaveCount(0)
    await expect(page.getByText('Nothing scanned yet.').or(page.getByRole('list', { name: 'Scans' }))).toBeVisible()

    // The next parcel is a real one: the oldest picked parcel left (Pack home's read).
    await expect(end.getByRole('heading', { name: 'Next parcel' })).toBeVisible()
    const nextRef = (await end.locator('dt:text-is("Order") + dd').innerText()).trim()
    expect(rows.map((r) => r.orderRef)).toContain(nextRef)
    expect(nextRef).not.toBe(row.orderRef)
    await expect(end.getByRole('status')).toHaveText('Opening it in 3 seconds…')
    for (const name of ['Open the next parcel now', 'Stay here', 'Reprint label', 'Pack home']) await expect(end.getByRole('button', { name })).toBeVisible()
    const next = rows.find((r) => r.orderRef === nextRef)!
    await page.waitForURL(new RegExp(`/pack/${next.shipmentId}$`), { timeout: 8_000 })
    await expect(page.getByRole('heading', { name: `Pack ${nextRef}` })).toBeVisible()
    await expect(page.getByText('Nothing scanned yet.')).toBeVisible()
  })

  test('O15b Stay here stops auto-next; Reprint label opens the stored label; Open the next parcel now opens it', async ({ page, context }) => {
    const { rows } = await pickAll(page)
    const row = rows[0]
    await answerLabel(page, { status: 200, body: { id: row.shipmentId, status: 'LABEL_PRINTED', costCents: 592, trackingNumber: 'PQ0420139857IT', labelUrl: null } })
    const reprints: string[] = []
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/reprint-label$/, async (route) => {
      reprints.push(route.request().url())
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ labelUrl: `${new URL(page.url()).origin}/__ov2-label.pdf` }) })
    })
    // The label tab asks for the stored label's address (headless Chromium downloads a PDF instead of showing it).
    const labelAsked: string[] = []
    await context.route(/\/shipments\/labels\.pdf\?ids=/, (route) => { labelAsked.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4' }) })
    await openStation(page, row)
    await scanAll(page, row)
    await printButton(page).click()
    const end = page.getByRole('region', { name: 'Packed, label printed' })
    await end.getByRole('button', { name: 'Stay here' }).click()
    await expect(end.getByRole('status')).toHaveText('Staying on this parcel.')
    await expect(end.getByRole('button', { name: 'Stay here' })).toHaveCount(0)
    await page.waitForTimeout(4_000)
    await expect(page).toHaveURL(new RegExp(`/pack/${row.shipmentId}$`))

    const popup = page.waitForEvent('popup')
    await end.getByRole('button', { name: 'Reprint label' }).click()
    await popup
    await expect.poll(() => labelAsked.length).toBe(1)
    await expect(page.getByText('Label PDF opened again (Reprint)')).toBeVisible()
    expect(reprints).toHaveLength(1)

    const nextRef = (await end.locator('dt:text-is("Order") + dd').innerText()).trim()
    await end.getByRole('button', { name: 'Open the next parcel now' }).click()
    await expect(page.getByRole('heading', { name: `Pack ${nextRef}` })).toBeVisible()
  })

  test('O15b refused: the carrier words, no money spent, auto-next stops; Try again · € buys at the rate on screen', async ({ page, fences }) => {
    fences.allowConsoleError(/status of 422/)
    const { rows } = await pickAll(page)
    const row = rows[0]
    const refused = await answerLabel(page, { status: 422, body: { error: 'The ship-from address is missing a phone number.' } })
    await openStation(page, row)
    await scanAll(page, row)
    await printButton(page).click()
    const warn = page.getByRole('region', { name: 'Packed, but the label was not bought' })
    await expect(warn).toContainText('Amazon Buy Shipping answered: "The ship-from address is missing a phone number." No money was spent. The parcel stays packed; the next parcel does not open by itself.')
    for (const name of ['Choose another rate', 'Leave it in Label to buy']) await expect(warn.getByRole('button', { name })).toBeVisible()
    expect(refused).toHaveLength(1)
    await page.waitForTimeout(4_000)
    await expect(page).toHaveURL(new RegExp(`/pack/${row.shipmentId}$`))

    await page.unroute(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/)
    const bought = await answerLabel(page, { status: 200, body: { id: row.shipmentId, status: 'LABEL_PRINTED', costCents: 592, trackingNumber: 'PQ0420139857IT', labelUrl: null } })
    await warn.getByRole('button', { name: 'Try again · €5.92' }).click()
    await expect(page.getByRole('region', { name: 'Packed, label printed' })).toBeVisible()
    expect(bought).toHaveLength(1)
    expect(bought[0].body).toMatchObject({ priceCents: 592 })
  })

  test('O15b the last picked parcel: says nothing else is picked, opens nothing', async ({ page }) => {
    const { rows } = await pickAll(page)
    const row = rows[0]
    await answerLabel(page, { status: 200, body: { id: row.shipmentId, status: 'LABEL_PRINTED', costCents: 592, trackingNumber: null, labelUrl: null } })
    await openStation(page, row)
    await page.route(/\/api\/fulfillment\/pick-list\?status=PICKED/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ warehouses: [], totals: { shipments: 0, units: 0 } }) }))
    await scanAll(page, row)
    await printButton(page).click()
    const end = page.getByRole('region', { name: 'Packed, label printed' })
    await expect(end.getByRole('status')).toHaveText('Nothing else is picked: no parcel opens by itself.')
    await expect(end.getByRole('button', { name: 'Open the next parcel now' })).toHaveAttribute('aria-description', 'Nothing else is picked')
    await expect(end.getByRole('button', { name: 'Stay here' })).toHaveCount(0)
    await end.getByRole('button', { name: 'Pack home' }).click()
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pack$/)
  })

  test('O16: Split moves units to a new parcel (real split); the weight check warns; customs holds only the label', async ({ page }) => {
    const { origin, rows } = await pickAll(page)
    const row = biggest(rows)
    await page.route(new RegExp(`/api/fulfillment/shipments/${row.shipmentId}/customs-preflight$`), (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        destinationCountry: 'CH', isInternational: true, isIntraEU: false, currency: 'EUR', totalValue: 263.9, ready: false,
        lines: [
          { sku: row.items[0].sku, productId: null, quantity: 1, totalValue: 189, hsCode: '6201.40', originCountry: 'PK' },
          { sku: 'MOSS-BAG-GRN-12', productId: 'ov2_product_bag', quantity: 1, totalValue: 74.9, hsCode: null, originCountry: 'CN' },
        ],
        issues: [{ sku: 'MOSS-BAG-GRN-12', severity: 'error', code: 'HS_CODE_MISSING', message: 'MOSS-BAG-GRN-12 has no HS code' }],
      }),
    }))
    await openStation(page, row)

    const customs = page.locator('.nds-card').filter({ hasText: 'Customs' }).filter({ hasText: 'Destination CH' })
    await expect(customs).toContainText('Destination CH · Total €263.90')
    await expect(customs).toContainText('Action needed')
    await expect(customs).toContainText('HS code missing')
    await expect(customs.getByRole('link', { name: 'Opens Product in Nexus' })).toHaveAttribute('href', /\/products\/ov2_product_bag$/)
    await scanAll(page, row)
    await expect(printButton(page)).toHaveAttribute('aria-description', 'Customs: MOSS-BAG-GRN-12 has no HS code. Add it to the product, or Mark packed only.')
    await expect(packOnlyButton(page)).not.toHaveAttribute('aria-disabled', 'true')

    const expected = Number(await page.getByLabel('Weight').inputValue())
    await page.getByLabel('Weight').fill(String(Math.round(expected * 1.7)))
    await expect(page.getByText('Too heavy: check the parcel')).toBeVisible()
    await expect(page.getByText(`${(expected / 1000).toFixed(2)} kg expected · ±25 %`)).toBeVisible()

    await page.getByRole('radio', { name: 'Split' }).click()
    await expect(page.locator('.ag-header-cell-text')).toHaveText(['Item', 'Scanned', 'Move to new parcel'])
    await expect(page.getByText('Choose how many of each line move to a new parcel of the same order. The new parcel starts in Pick lists.')).toBeVisible()
    const move = page.getByRole('button', { name: /^Move \d+ units? to a new parcel$/ })
    await expect(move).toHaveAttribute('aria-description', 'Choose what moves to the new parcel')
    const last = row.items[row.items.length - 1]
    await page.getByRole('button', { name: `One more of ${last.sku}` }).click()
    await expect(move).toHaveText('Move 1 unit to a new parcel')
    await move.click()
    await expect(page.getByRole('status').filter({ hasText: `New parcel created for ${row.orderRef} with 1 unit. It starts in Pick lists.` })).toBeVisible()
    await expect(page.getByLabel('Scan items')).toBeVisible()
    const after = await api<{ items: { sku: string; quantity: number }[] }>(page, origin, 'GET', `/api/fulfillment/shipments/${row.shipmentId}`)
    const before = row.items.reduce((n, i) => n + i.quantity, 0)
    expect(after.items.reduce((n, i) => n + i.quantity, 0)).toBe(before - 1)
    await expect(page.getByRole('meter', { name: 'Units scanned' })).toHaveAttribute('aria-valuetext', `0 of ${before - 1} ${before - 1 === 1 ? 'unit' : 'units'} scanned`)
  })

  test('Problem: the problem shelf with a reason (real hold); the parcel then says it is on hold', async ({ page }) => {
    const { origin, rows } = await pickAll(page)
    const row = rows[0]
    await openStation(page, row)
    await page.getByRole('button', { name: 'Problem' }).click()
    const dialog = page.getByRole('dialog', { name: `Put ${row.orderRef} on the problem shelf?` })
    await expect(dialog).toContainText(/It is held with your reason and leaves Pack until someone releases\sit\./)
    await dialog.getByLabel('Reason').selectOption('Wrong item picked')
    await dialog.getByLabel('Note').fill('gloves are blue')
    await dialog.getByRole('button', { name: 'Put on the problem shelf' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('status').filter({ hasText: `${row.orderRef} on hold: Wrong item picked: gloves are blue. It is on the problem shelf (Ship queue › On hold).` })).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'Not packable now' })).toContainText('This parcel is on hold: Wrong item picked: gloves are blue. Release it on the Problem shelf before packing.')
    await expect(page.getByRole('button', { name: 'Problem' })).toHaveAttribute('aria-description', 'This parcel is on the problem shelf already')
    expect((await api<{ status: string }>(page, origin, 'GET', `/api/fulfillment/shipments/${row.shipmentId}`)).status).toBe('ON_HOLD')
  })

  test('keys: one key hint with the board words; / takes the scan box, s switches to Split, h opens Problem', async ({ page }) => {
    const { rows } = await pickAll(page)
    await openStation(page, rows[0])
    await expect(page.getByLabel(/^Keys: a scanner types the SKU and Enter · \/ Scan box · s Scan or split · p Pack \+ print label · m Mark packed only · h Problem shelf$/)).toHaveCount(1)
    await page.getByRole('heading', { name: 'Box' }).click()
    await page.getByRole('radio', { name: 'Scan' }).focus()
    await page.keyboard.press('s')
    await expect(page.getByRole('radio', { name: 'Split' })).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('/')
    await expect(scanBox(page)).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('h')
    const dialog = page.getByRole('dialog', { name: /on the problem shelf\?$/ })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('a parcel that does not exist says so with Pack home', async ({ page, fences }) => {
    fences.allowConsoleError(/404/)
    await page.goto(outbound('/pack/ov2_ship_nope'))
    await expect(page.getByText('This parcel does not exist')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Pack home' }).first()).toBeVisible()
  })

  test('dark: the page and the Problem dialog follow the theme', async ({ page }) => {
    await theme(page, 'dark')
    const { rows } = await pickAll(page)
    await openStation(page, rows[0])
    await expectTheme(page, 'dark')
    await page.getByRole('button', { name: 'Problem' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectTheme(page, 'dark')
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(outbound('/pack/ov2_ship_nope'))
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('Pack station on a phone @outbound', () => {
  test.use({ viewport: PHONE })
  test.beforeEach(async ({ page }) => {
    reseed()
    await answerRates(page)
  })

  test('O17: one scan target, lines n/m, the weight pre-filled, ONE main button with the price that says why it waits', async ({ page }) => {
    const { rows } = await pickAll(page)
    const row = rows[0]
    const units = row.items.reduce((n, i) => n + i.quantity, 0)
    await answerLabel(page, { status: 200, body: { id: row.shipmentId, status: 'LABEL_PRINTED', costCents: 592, trackingNumber: 'PQ0420139857IT', labelUrl: null } })
    await openStation(page, row)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
    await expect(page.getByRole('textbox', { name: 'Scan items' })).toHaveCount(1)
    await expect(page.getByText(`${units} ${units === 1 ? 'unit' : 'units'} to scan`).first()).toBeVisible()
    await expect(page.getByRole('list', { name: 'Lines' }).getByRole('listitem')).toHaveCount(row.items.length)
    await expect(page.getByRole('list', { name: 'Lines' })).toContainText(`0 of ${row.items[0].quantity} scanned`)
    await expect(page.getByRole('meter', { name: 'Units scanned' })).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Scan sound' })).toBeVisible()
    await expect(page.getByLabel('Weight')).not.toHaveValue('')
    await expect(page.getByText('Label: Poste Italiane Crono · Amazon Buy Shipping · €5.92. Scan log on this screen only.')).toBeVisible()
    const main = page.getByRole('button', { name: 'Pack + print label · €5.92' })
    await expect(main).toHaveAttribute('aria-description', `${units} ${units === 1 ? 'unit' : 'units'} to scan first`)
    await expect(page.getByText(`Pack + print label · €5.92 waits: ${units} ${units === 1 ? 'unit' : 'units'} to scan first.`)).toBeVisible()
    // Split, box size, customs and Mark packed only are not on the phone board.
    await expect(page.getByRole('radio', { name: 'Split' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Mark packed only' })).toHaveCount(0)

    const box = page.getByRole('textbox', { name: 'Scan items' })
    for (const it of row.items) for (let i = 0; i < it.quantity; i++) { await box.fill(it.sku); await box.press('Enter') }
    await expect(page.getByRole('list', { name: 'Lines' })).toContainText(`${row.items[0].quantity} of ${row.items[0].quantity} scanned`)
    await expect(main).not.toHaveAttribute('aria-disabled', 'true')
    await main.click()
    await expect(page.getByRole('region', { name: 'Packed, label printed' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Pack \+ print label/ })).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
  })

  test('O17 Problem opens the problem shelf dialog', async ({ page }) => {
    const { rows } = await pickAll(page)
    await openStation(page, rows[0])
    await page.getByRole('button', { name: 'Problem', exact: true }).click()
    await expect(page.getByRole('dialog', { name: `Put ${rows[0].orderRef} on the problem shelf?` })).toBeVisible()
  })
})
