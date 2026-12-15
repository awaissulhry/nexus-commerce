/**
 * The Inbound actions that change units or money, for real on the local stack: hold and release, failed and scrap, over
 * the expected count, undo, a split Quality check decision, close short. Each test clicks the screen, checks EVERY write
 * the screen sent (one press = one booking; an extra write fails), reloads, and reads the result back from the server:
 * the line, the stock at the warehouse, and the problem or the PO line.
 * It WRITES. Reseed before each run:
 *
 *   zsh scripts/isr2/stack.sh reseed inbound
 *   ISR2_BASE_URL=http://localhost:<port> zsh scripts/isr2/stack.sh e2e --tree <worktree> --page inbound \
 *     -c smoke/inbound.config.ts receive-writes
 */
import type { Locator, Page } from '@playwright/test'
import { WORKSPACE } from '../_area/env'
import { DESKTOP, expect, inbound, PHONE, test } from '../_area/test'

interface Receipt { id: string; quantity: number; qcStatus: string | null; notes?: string | null }
interface Problem { id: string; reasonCode: string; status: string; quantityImpact: number | null; costImpactCents: number | null; description: string | null; inboundShipmentItemId?: string | null }
interface Line {
  id: string; sku: string; productId: string; purchaseOrderItemId: string | null; unitCostCents: number | null
  quantityExpected: number; quantityReceived: number; quantityPassed: number; quantityHeld: number; quantityFailed: number; quantityScrapped: number
  receipts: Receipt[]; discrepancies: Problem[]
}
interface Shipment { id: string; status: string; closedAt: string | null; purchaseOrderId: string | null; warehouse: { code: string } | null; items: Line[] }
interface PoLine { id: string; quantityOrdered: number; quantityReceived: number; quantityCancelled: number }

const ship = (po: string) => `isr2_in_ship_${po.toLowerCase().replaceAll('-', '_')}`
const NEW = ship('PO-2026-0402'), PART = ship('PO-2026-0412'), QC = ship('PO-2026-0405'), SHORT = ship('PO-2026-0391')

/** A read straight from the server, with the browser's session: never what the screen holds. */
async function read<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/backend/api${path}`, { headers: { 'x-nexus-workspace-id': WORKSPACE } })
  expect(res.ok(), `GET ${path}: ${res.status()}`).toBe(true)
  return await res.json() as T
}
const readShipment = (page: Page, id: string) => read<Shipment>(page, `/fulfillment/inbound/${id}`)

interface State { ship: Shipment; line: Line; stock: number; total: number }
/** The line, the stock of its product at the shipment's warehouse, and the product's total. */
async function state(page: Page, shipmentId: string, sku: string): Promise<State> {
  const s = await readShipment(page, shipmentId)
  const line = s.items.find((l) => l.sku === sku)
  if (!line) throw new Error(`${shipmentId} has no line ${sku}`)
  const p = await read<{ product: { totalStock: number }; stockLevels: Array<{ quantity: number; location: { code: string } }> }>(page, `/stock/product/${line.productId}`)
  return { ship: s, line, stock: p.stockLevels.filter((l) => l.location.code === s.warehouse?.code).reduce((n, l) => n + l.quantity, 0), total: p.product.totalStock }
}

type Delta = { received?: number; good?: number; held?: number; failed?: number; scrapped?: number; receipts?: number; stock?: number }
/** After a reload: the server's line and stock moved by exactly these numbers, and nothing else on the line moved. */
async function expectMoved(page: Page, before: State, d: Delta): Promise<State> {
  await page.reload()
  const now = await state(page, before.ship.id, before.line.sku)
  const moved = {
    received: now.line.quantityReceived - before.line.quantityReceived, good: now.line.quantityPassed - before.line.quantityPassed,
    held: now.line.quantityHeld - before.line.quantityHeld, failed: now.line.quantityFailed - before.line.quantityFailed,
    scrapped: now.line.quantityScrapped - before.line.quantityScrapped, receipts: now.line.receipts.length - before.line.receipts.length,
    stock: now.stock - before.stock, total: now.total - before.total,
  }
  const stock = d.stock ?? 0
  expect(moved, `${before.line.sku}: what the server moved`).toEqual({
    received: d.received ?? 0, good: d.good ?? 0, held: d.held ?? 0, failed: d.failed ?? 0, scrapped: d.scrapped ?? 0, receipts: d.receipts ?? 0, stock, total: stock,
  })
  return now
}

/** Every write the page sends to Inbound, as the end of its path ("/receive"). */
function writesOf(page: Page): string[] {
  const sent: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (r.method() !== 'GET' && path.includes('/fulfillment/inbound')) sent.push(path.slice(path.lastIndexOf('/')))
  })
  return sent
}
/** Press, wait for the answer of that write, and check that the server took it. */
async function press(page: Page, button: Locator, end: string, how: 'click' | 'dblclick' = 'click') {
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(end))
  await button[how]()
  const res = await answer
  expect(res.ok(), `POST …${end}: ${res.status()} ${res.ok() ? '' : await res.text()}`).toBe(true)
}

async function openLine(page: Page, b: State) {
  await page.goto(inbound(`/receive?shipment=${b.ship.id}&line=${b.line.id}`))
  await expect(page.locator('main').getByText(`Received ${b.line.quantityReceived} of ${b.line.quantityExpected}`)).toBeVisible()
}
const count = async (page: Page, n: number) => { await page.locator('main').getByRole('textbox', { name: 'Count now' }).fill(String(n)) }
const plus = (page: Page, bucket: 'Hold' | 'Failed' | 'Scrap') => page.locator('main').getByRole('button', { name: `${bucket} plus 1`, exact: true })
const save = (page: Page, words: string) => page.locator('main').getByRole('button', { name: `Save · ${words}`, exact: true })
const session = (page: Page, sku: string) => page.locator('main').getByRole('table', { name: 'This session' }).getByRole('row').filter({ hasText: sku })

/** "€1,231.41" → 123141 cents. */
const cents = (words: string | null): number => {
  const m = /€([\d,]+(?:\.\d\d)?)/.exec(words ?? '')
  if (!m) throw new Error(`no euro amount in "${words}"`)
  return Math.round(Number(m[1].replaceAll(',', '')) * 100)
}
/** The money at stake as a person reads it: the Problems step on Arrivals (whole euros) and the tile on Problems. */
async function atStake(page: Page): Promise<{ arrivals: number; problems: number }> {
  await page.goto(inbound())
  const step = page.getByRole('link', { name: /^Problems: \d+, €.* at stake/ })
  await expect(step).toBeVisible()
  const arrivals = cents(await step.getAttribute('aria-label'))
  await page.goto(inbound('/problems'))
  const tile = page.locator('button[title="Show at stake"]')
  await expect(tile).toContainText('€')
  return { arrivals, problems: cents(await tile.textContent()) }
}

test.describe('@inbound writes: units and money', () => {
  test('@inbound hold, then release: held units are not in stock until the release', async ({ page }) => {
    const sent = writesOf(page)
    const before = await state(page, NEW, 'GALE-JKT-RED-S')
    await openLine(page, before)
    await count(page, 2)
    await plus(page, 'Hold').click()
    await plus(page, 'Hold').click()
    await press(page, save(page, '2 on hold'), '/receive', 'dblclick')
    const row = session(page, before.line.sku)
    await expect(row).toHaveCount(1)
    await expect(row.getByText('Hold 2', { exact: true })).toBeVisible()
    await expect(row).not.toContainText('Stock +')
    const held = await expectMoved(page, before, { received: 2, held: 2, receipts: 1 })
    expect(sent).toEqual(['/receive'])

    // The release, from the phone's line list (the count on the button is the held count).
    await page.setViewportSize(PHONE)
    await page.goto(inbound(`/receive?shipment=${NEW}`))
    await press(page, page.getByRole('button', { name: 'Release 2', exact: true }), '/release-hold', 'dblclick')
    await expect(page.getByRole('button', { name: 'Release 2', exact: true })).toHaveCount(0)
    await page.setViewportSize(DESKTOP)
    await expectMoved(page, held, { good: 2, held: -2, stock: 2 })
    expect(sent).toEqual(['/receive', '/release-hold'])
  })

  test('@inbound failed and scrap: the scrap needs a reason, and only the good unit is stock', async ({ page }) => {
    const sent = writesOf(page)
    const before = await state(page, NEW, 'GALE-JKT-BLK-S')
    await openLine(page, before)
    await count(page, 3)
    await plus(page, 'Failed').click()
    await plus(page, 'Scrap').click()
    await save(page, '1 good · 1 failed · 1 scrap').click()
    const ask = page.getByRole('dialog', { name: 'Why scrap?' })
    const go = ask.getByRole('button', { name: 'Save and scrap' })
    await expect(go).toHaveAttribute('aria-disabled', 'true')
    expect(sent, 'no reason, nothing is booked').toEqual([])
    const reason = 'Torn sleeve (browser test)'
    await ask.getByRole('textbox', { name: 'Reason' }).fill(reason)
    await press(page, go, '/scrap')
    const row = session(page, before.line.sku)
    await expect(row).toHaveCount(1)
    for (const words of ['Good', 'Failed 1', 'Scrap 1']) await expect(row.getByText(words, { exact: true })).toBeVisible()
    await expect(row).toContainText('Stock +1')
    await expectMoved(page, before, { received: 3, good: 1, failed: 1, scrapped: 1, receipts: 2, stock: 1 })
    expect(sent).toEqual(['/receive', '/scrap'])
    const decided = await read<{ items: Array<{ action: string; quantity: number; from: string; reason: string | null; line: { id: string } }> }>(page, '/fulfillment/inbound/qc-decided?action=scrapped&days=7&page=1&pageSize=50')
    expect(decided.items.filter((d) => d.line.id === before.line.id).map(({ action, quantity, from, reason: why }) => ({ action, quantity, from, why })))
      .toEqual([{ action: 'scrapped', quantity: 1, from: 'FAILED', why: reason }])
  })

  test('@inbound over the expected count: it asks first, then books what was chosen', async ({ page }) => {
    const sent = writesOf(page)
    // Report: everything is booked, and the units over go to Problems.
    const before = await state(page, PART, 'GALE-JKT-BLK-XL')
    const left = before.line.quantityExpected - before.line.quantityReceived
    expect(left, 'the seed leaves units to come').toBeGreaterThan(0)
    await openLine(page, before)
    await count(page, left + 1)
    await save(page, `${left + 1} good`).click()
    const ask = page.getByRole('dialog', { name: '1 more than expected' })
    await expect(ask).toContainText('Nothing is booked until you choose.')
    expect(sent, 'the question books nothing').toEqual([])
    await press(page, ask.getByRole('button', { name: `Receive ${left + 1} · report 1 over` }), '/discrepancies')
    await expect(session(page, before.line.sku)).toContainText(`Stock +${left + 1}`)
    const after = await expectMoved(page, before, { received: left + 1, good: left + 1, receipts: 1, stock: left + 1 })
    const had = new Set(before.line.discrepancies.map((p) => p.id))
    expect(after.line.discrepancies.filter((p) => !had.has(p.id)).map((p) => [p.reasonCode, p.quantityImpact, p.status])).toEqual([['OVER_SHIP', -1, 'REPORTED']])
    expect(sent).toEqual(['/receive', '/discrepancies'])

    // Put aside: the line ends at the expected count, and the unit over is nowhere.
    const second = await state(page, PART, 'GALE-JKT-BLK-L')
    const fits = second.line.quantityExpected - second.line.quantityReceived
    expect(fits, 'the seed leaves units to come').toBeGreaterThan(0)
    await openLine(page, second)
    await count(page, fits + 1)
    await save(page, `${fits + 1} good`).click()
    await ask.getByText(`Receive ${fits}, put 1 aside`).click()
    await press(page, ask.getByRole('button', { name: `Receive ${fits} · put 1 aside` }), '/receive')
    await expect(session(page, second.line.sku)).toContainText(`Stock +${fits}`)
    const full = await expectMoved(page, second, { received: fits, good: fits, receipts: 1, stock: fits })
    expect(full.line.quantityReceived).toBe(full.line.quantityExpected)
    expect(full.line.discrepancies).toHaveLength(second.line.discrepancies.length)
    expect(sent).toEqual(['/receive', '/discrepancies', '/receive'])
  })

  test('@inbound undo a receipt: the line and the stock are back at the numbers before', async ({ page }) => {
    const sent = writesOf(page)
    const before = await state(page, NEW, 'GALE-JKT-BLK-XL')
    await openLine(page, before)
    await count(page, 4)
    await press(page, save(page, '4 good'), '/receive')
    const row = session(page, before.line.sku)
    await expect(row).toContainText('Stock +4')
    const booked = await state(page, NEW, before.line.sku)
    expect([booked.line.quantityReceived - before.line.quantityReceived, booked.stock - before.stock]).toEqual([4, 4])

    await row.getByRole('button', { name: 'Undo' }).click()
    const ask = page.getByRole('dialog', { name: 'Undo the last receipt?' })
    await press(page, ask.getByRole('button', { name: 'Undo · −4' }), '/receive')
    await expect(ask).toHaveCount(0)
    await expect(row).toHaveCount(2)
    await expect(row.first()).toContainText('Undone')
    await expect(row.first().getByRole('cell', { name: '-4', exact: true })).toBeVisible()
    await expect(row.getByRole('button', { name: 'Undo' }), 'an undo is not undone').toHaveCount(0)
    const back = await expectMoved(page, before, { receipts: 2 })
    expect(back.line.receipts.filter((r) => !before.line.receipts.some((o) => o.id === r.id)).reduce((n, r) => n + r.quantity, 0)).toBe(0)
    expect(sent).toEqual(['/receive', '/receive'])
  })

  test('@inbound a Quality check decision in two parts: 3 of 5 pass into stock, the other 2 are scrapped', async ({ page }) => {
    const sent = writesOf(page)
    const before = await state(page, QC, 'GALE-JKT-GRY-L')
    const { sku } = before.line
    expect(before.line.quantityHeld, 'the seed holds 5').toBe(5)
    const stakeBefore = await atStake(page)
    await page.goto(inbound(`/qc?ship=${QC}`))
    const line = page.getByRole('row').filter({ hasText: sku })
    await line.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Pass 5 held…' }).click()
    const pass = page.getByRole('dialog', { name: /^Pass \d held units into stock$/ })
    await pass.getByRole('button', { name: `${sku}: one less` }).click()
    await pass.getByRole('button', { name: `${sku}: one less` }).click()
    await press(page, pass.getByRole('button', { name: 'Pass 3 held units', exact: true }), '/release-hold')
    await expect(page.getByText('3 units passed into stock.')).toBeVisible()
    const passed = await expectMoved(page, before, { good: 3, held: -3, stock: 3 })
    expect(sent).toEqual(['/release-hold'])

    await line.getByRole('button', { name: `More for ${sku}` }).click()
    await page.getByRole('menuitem', { name: 'Scrap 2 held…' }).click()
    const scrap = page.getByRole('dialog', { name: 'Scrap 2 held units' })
    const go = scrap.getByRole('button', { name: 'Scrap 2 units', exact: true })
    await go.click()
    await expect(scrap.getByText('Give a reason: what is wrong with them.')).toBeVisible()
    expect(sent, 'no reason, nothing is scrapped').toEqual(['/release-hold'])
    await scrap.getByRole('button', { name: 'Wrong spec' }).click()
    await press(page, go, '/scrap')
    await expect(page.getByText('2 units scrapped. 1 Quality problem filed for the supplier.')).toBeVisible()
    const after = await expectMoved(page, passed, { held: -2, scrapped: 2 })
    const had = new Set(before.line.discrepancies.map((p) => p.id))
    expect(after.line.discrepancies.filter((p) => !had.has(p.id)).map((p) => [p.reasonCode, p.quantityImpact, p.costImpactCents]))
      .toEqual([['QUALITY_ISSUE', 2, 2 * before.line.unitCostCents!]])
    const claim = 2 * before.line.unitCostCents!
    expect(claim % 100, 'whole euros: the Arrivals step shows no cents').toBe(0)
    expect(await atStake(page)).toEqual({ arrivals: stakeBefore.arrivals + claim, problems: stakeBefore.problems + claim })
    expect(sent).toEqual(['/release-hold', '/scrap'])
  })

  test('@inbound close short: refused while units wait in Quality check, then the missing units leave the PO', async ({ page }) => {
    const sent = writesOf(page)
    const short = await state(page, SHORT, 'AIREON-HLM-BLK-58')
    const missing = short.line.quantityExpected - short.line.quantityReceived
    expect(missing, 'the seed leaves units missing').toBeGreaterThan(0)
    const openDialog = async () => {
      await page.goto(inbound(`/receive?shipment=${SHORT}`))
      await page.getByRole('button', { name: 'Close short…', exact: true }).click()
      return page.getByRole('dialog', { name: /^Close .* short\?$/ })
    }
    let dialog = await openDialog()
    await expect(dialog.getByText('It cannot close yet')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /^Close short/ })).toHaveCount(0)
    await dialog.getByRole('link', { name: 'Open Quality check' }).click()

    // Decide the one held and the one failed unit of this shipment.
    await press(page, page.getByRole('row').filter({ hasText: 'AIREON-HLM-WHT-58' }).getByRole('button', { name: 'Pass 1', exact: true }), '/release-hold')
    await page.getByRole('tab', { name: /^Failed/ }).click()
    await page.getByRole('row').filter({ hasText: 'AIREON-HLM-BLK-60' }).getByRole('button', { name: 'Scrap 1…', exact: true }).click()
    const scrap = page.getByRole('dialog', { name: 'Scrap 1 failed unit' })
    await scrap.getByRole('button', { name: 'Faulty' }).click()
    await press(page, scrap.getByRole('button', { name: 'Scrap 1 unit', exact: true }), '/scrap')
    await expect(scrap).toHaveCount(0)

    const ready = await state(page, SHORT, short.line.sku)
    const po = async () => (await read<{ items: PoLine[] }>(page, `/fulfillment/purchase-orders/${ready.ship.purchaseOrderId}`)).items.find((i) => i.id === ready.line.purchaseOrderItemId)!
    const poBefore = await po()
    dialog = await openDialog()
    await expect(dialog.getByRole('row').filter({ hasText: short.line.sku })).toContainText(`−${missing}`)
    await press(page, dialog.getByRole('button', { name: `Close short · ${missing} units` }), '/close')
    await expect(page.getByText(`Closed short: ${missing} units on 1 line.`)).toBeVisible()

    // Nothing is received or stocked by a close; the shipment, the PO line and the supplier problem say the rest.
    const after = await expectMoved(page, ready, {})
    expect(after.ship.status).toBe('CLOSED')
    expect(after.ship.closedAt).not.toBeNull()
    expect(await po()).toMatchObject({ quantityReceived: poBefore.quantityReceived, quantityCancelled: poBefore.quantityCancelled + missing })
    expect(after.line.discrepancies.filter((p) => p.reasonCode === 'SHORT_SHIP').map((p) => [p.quantityImpact, p.costImpactCents]))
      .toEqual([[missing, missing * ready.line.unitCostCents!]])
    expect(sent).toEqual(['/release-hold', '/scrap', '/close'])
  })
})
