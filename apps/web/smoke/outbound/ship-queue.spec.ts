/**
 * Outbound v2 ov2/queue-order-line (U2; boards O02ShipQueue, O02bRateOnRow, O06NoSendcloud) — the Ship queue grid by
 * real clicks on the seeded local stack. The file reseeds first and runs in order (Create shipment changes the seed).
 *
 *   Tabs + counts (seed: Ready 12 · Waiting 4 · On hold 2 · Snoozed 2).
 *   Order cell (ov2_order_1, Amazon IT FBM Prime): the tags; Items "+1 more" opens its panel on a click, the row stays.
 *   The order-number link opens the popup (?order=); Esc closes it and the focus is back on the row.
 *   Market filter (?market=DE) narrows the rows; Clear restores them.
 *   On hold: the Carrier · rate cell from POST bulk-rates (stubbed, fixed answer); O06: no active carrier (carriers read
 *     stubbed empty) → the eBay row says "Needs a carrier · Sendcloud is not connected", the banner says so too.
 *   Waiting for stock: "Create anyway…" asks first (Cancel creates nothing); the Holds link opens a new tab, no popup.
 *   Create shipment on ONE Ready order (real bulk-create) → "Shipment created for <no>", the rate (GET …/rates stubbed:
 *     the local stack has no carrier account) and "Buy label · €x"; Buy → print-label STUBBED 200 → the bought words.
 *     CA4: once on old state (the page sat, tabs changed and came back) and once type-then-click (search typed first).
 *   print-label is stubbed in EVERY test (beforeEach): a real label purchase never leaves this Mac.
 *   Looks: 1440 and 390, light and dark, a popover in dark (~/nexus-archive/outbound-v2/queue-order-line/).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')
const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'queue-order-line')

const RATE = { source: 'SENDCLOUD', carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', serviceCode: '101', priceEur: 6.2 }

const grid = (page: Page) => page.getByRole('grid').first()
const rowOf = (page: Page, ref: string) => grid(page).getByRole('row').filter({ hasText: ref })
const dataRows = (page: Page) => grid(page).getByRole('row').filter({ has: page.getByRole('gridcell') })

async function openTab(page: Page, tab: 'ready' | 'waiting' | 'held' | 'snoozed', extra = '') {
  await page.goto(outbound(`?tab=${tab}${extra}`))
  await expect(dataRows(page).first()).toBeVisible()
}

/** bulk-rates: one fixed rate per asked shipment id (the words are asserted, not the mock carrier's). */
async function stubBulkRates(page: Page) {
  const asked: string[][] = []
  await page.route(/\/api\/fulfillment\/shipments\/bulk-rates$/, (route) => {
    const ids = (route.request().postDataJSON() as { ids: string[] }).ids
    asked.push(ids)
    return route.fulfill({ json: { results: ids.map((id) => ({ id, ...RATE, matched: 'CHEAPEST' })) } })
  })
  return asked
}

// In file order (one worker); not serial, so one failure does not hide the others.
test.describe('Ship queue · order line @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
    mkdirSync(SHOTS, { recursive: true })
  })
  // NEVER a real label purchase: print-label answers here, in every test, before anything can press Buy.
  test.beforeEach(async ({ page }) => {
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ id: 'stub', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', serviceCode: RATE.serviceCode, serviceName: RATE.serviceName,
        costCents: 620, currencyCode: 'EUR', trackingNumber: 'GLS0001', labelUrl: null }),
    }))
  })
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('tabs and their counts', async ({ page }) => {
    await openTab(page, 'ready')
    const tabs = page.getByRole('tablist', { name: 'Ship queue' })
    await expect(tabs.getByRole('tab')).toHaveText([/^Ready to ship\s*12$/, /^Waiting for stock\s*4$/, /^On hold\s*2$/, /^Snoozed\s*2$/])
    await expect(tabs.getByRole('tab', { name: /^Ready to ship/ })).toHaveAttribute('aria-selected', 'true')
    await expect(grid(page).getByRole('columnheader')).toContainText(['Order', 'Customer', 'Ship to', 'Items', 'Stock', 'Value', 'Ship by', 'Carrier · rate', 'Action'])
    await tabs.getByRole('tab', { name: /^Waiting for stock/ }).click()
    await expect(page).toHaveURL(/[?&]tab=waiting/)
    await expect(dataRows(page)).toHaveCount(4)
  })

  test('the order cell shows its tags; Items "+1 more" opens on a click and the row stays', async ({ page }) => {
    await openTab(page, 'ready')
    const row = rowOf(page, '402-8812345-1102231')
    const order = row.locator('[col-id="order"]')
    for (const tag of ['Amazon IT', 'FBM', 'Prime']) await expect(order).toContainText(tag)
    await expect(rowOf(page, '305-2231870-5530912').locator('[col-id="order"]')).toContainText('Business')
    await expect(rowOf(page, '13-11902-44871').locator('[col-id="order"]')).toContainText('Own warehouse')
    const items = row.locator('[col-id="items"]')
    await expect(items).toContainText('GALE Touring Jacket')
    await expect(items).toContainText('GALE-JKT-BLK-L')
    await expect(items).toContainText('× 1 · Black · L')
    await items.getByRole('button', { name: 'Show all 2 lines of this order' }).click()
    const panel = page.getByRole('dialog', { name: 'All 2 lines of this order', exact: true })
    await expect(panel).toBeVisible()
    await expect(panel).toContainText('2 lines')
    await expect(page).not.toHaveURL(/[?&]order=/)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(page).not.toHaveURL(/[?&]order=/)
  })

  test('the order-number link opens the popup; Esc closes it and the focus is back on the row', async ({ page }) => {
    await openTab(page, 'ready')
    await rowOf(page, '13-11902-44871').getByRole('link', { name: '13-11902-44871' }).click()
    await expect(page).toHaveURL(/[?&]order=ov2_order_2(&|$)/)
    const dialog = page.getByRole('dialog').first()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Reading the order…')).toBeHidden()
    await expect(dialog).toContainText('13-11902-44871')
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/[?&]order=/)
    await expect(dialog).toBeHidden()
    const focusedRow = await page.evaluate(() => (document.activeElement?.closest('[role="row"]') as HTMLElement | null)?.innerText ?? '')
    expect(focusedRow).toContain('13-11902-44871')
  })

  test('the Market filter narrows the rows; Clear brings them back', async ({ page }) => {
    await openTab(page, 'ready')
    await expect(dataRows(page)).toHaveCount(12)
    await page.getByRole('button', { name: /Market/ }).click()
    const market = page.getByRole('listbox')
    await market.getByText('DE', { exact: true }).click()
    await expect(market.getByLabel('DE', { exact: true })).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/[?&]market=DE(&|$)/)
    await expect(dataRows(page)).toHaveCount(1)
    await expect(dataRows(page).first()).toContainText('305-2231870-5530912')
    await expect(dataRows(page).first()).toContainText('Amazon DE')
    await page.getByRole('button', { name: 'Clear', exact: true }).first().click()
    await expect(page).not.toHaveURL(/[?&]market=/)
    await expect(dataRows(page)).toHaveCount(12)
  })

  test('On hold: the Carrier · rate cell shows the bulk-rates answer', async ({ page }) => {
    const asked = await stubBulkRates(page)
    await openTab(page, 'held')
    await expect.poll(() => asked.flat().sort()).toEqual(['ov2_shipment_1', 'ov2_shipment_2'].sort())
    for (const ref of ['305-6618230-1170045', '13-11902-44610']) {
      const cell = rowOf(page, ref).locator('[col-id="rate"]')
      await expect(cell).toContainText('€6.20 · GLS Business Parcel 0-2 kg')
      await expect(cell).toContainText('Sendcloud')
      await expect(cell).not.toContainText('Reading…')
    }
    await expect(rowOf(page, '305-6618230-1170045').getByRole('button', { name: 'Release' })).toBeVisible()
  })

  test('O06: no active carrier — the eBay row needs a carrier, the Amazon row still reads its rate, the banner says so', async ({ page }) => {
    await page.route(/\/api\/fulfillment\/carriers$/, (route) => route.fulfill({ json: { items: [] } }))
    const asked = await stubBulkRates(page)
    await openTab(page, 'held')
    await expect(page.getByText('Sendcloud is not connected').first()).toBeVisible()
    const ebay = rowOf(page, '13-11902-44610').locator('[col-id="rate"]')
    await expect(ebay).toContainText('Needs a carrier')
    await expect(ebay).toContainText('Sendcloud is not connected')
    await expect(rowOf(page, '305-6618230-1170045').locator('[col-id="rate"]')).toContainText('€6.20')
    expect(asked.flat()).not.toContain('ov2_shipment_2')
  })

  test('Waiting for stock: "Create anyway…" asks first; the Holds link opens a new tab and no popup', async ({ page, context }) => {
    await openTab(page, 'waiting')
    const row = rowOf(page, '402-7710023-9910442')
    await expect(row.locator('[col-id="stock"]')).toContainText('Short 2')
    await row.getByRole('button', { name: /Create a shipment for the whole order although 2 units are short/ }).click()
    const ask = page.getByRole('alertdialog').or(page.getByRole('dialog')).first()
    await expect(ask).toContainText('Create a shipment while stock is short?')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(ask).toBeHidden()
    await expect(dataRows(page)).toHaveCount(4)
    // The unlinked line holds nothing: no Holds link there.
    await expect(rowOf(page, '3401930021').getByRole('link', { name: 'Holds' })).toHaveCount(0)
    const opened = context.waitForEvent('page')
    await row.getByRole('link', { name: 'Holds' }).click()
    const tab = await opened
    await tab.waitForLoadState('domcontentloaded')
    expect(new URL(tab.url()).pathname).toMatch(/\/fulfillment\/stock\/reservations$/)
    await tab.close()
    await expect(page).not.toHaveURL(/[?&]order=/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  /** Create shipment on one Ready row → the banner → Buy (print-label stubbed in beforeEach) → the bought words. */
  async function createAndBuy(page: Page, ref: string, shot?: string) {
    const ratesAsked: string[] = []
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/rates$/, (route) => {
      ratesAsked.push(route.request().url())
      return route.fulfill({ json: { rates: [RATE], weightKg: 0.4, destinationCountry: 'IT' } })
    })
    const buys: Array<{ key: string | null; body: Record<string, unknown> }> = []
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => {
      buys.push({ key: route.request().headers()['idempotency-key'] ?? null, body: route.request().postDataJSON() })
      return route.fallback()
    })
    const created = page.waitForResponse((r) => /\/shipments\/bulk-create$/.test(r.url()) && r.request().method() === 'POST')
    await rowOf(page, ref).getByRole('button', { name: 'Create shipment' }).click()
    expect((await created).ok()).toBe(true)
    const banner = page.locator('.nds-banner, [role="status"], [role="alert"]').filter({ hasText: `Shipment created for ${ref}` }).first()
    await expect(banner).toBeVisible()
    await expect(banner).toContainText('Rate for its shipment: Sendcloud · GLS Business Parcel 0-2 kg')
    await expect(banner.getByRole('link', { name: 'Open in Shipments' })).toBeVisible()
    const buy = banner.getByRole('button', { name: /^Buy label · €6\.20/ })
    await expect(buy).toBeVisible()
    expect(ratesAsked).toHaveLength(1)
    if (shot) await page.screenshot({ path: join(SHOTS, shot) })
    await buy.click()
    const bought = page.getByText('Label bought: GLS Business Parcel 0-2 kg · €6.20').first()
    await expect(bought).toBeVisible()
    expect(buys).toHaveLength(1)
    expect(buys[0].key).toBeTruthy()
    // The print-label body names the rate the person saw (labelBody: source, carrier, service NAME, price); no serviceCode.
    expect(buys[0].body).toMatchObject({ source: 'SENDCLOUD', serviceName: RATE.serviceName, priceCents: 620, currencyCode: 'EUR' })
    // The order left Ready to ship.
    await expect(rowOf(page, ref)).toHaveCount(0)
  }

  test('Create shipment on one order (old state: the page sat and the tabs moved) → created banner → Buy label', async ({ page }) => {
    await openTab(page, 'ready')
    const tabs = page.getByRole('tablist', { name: 'Ship queue' })
    await tabs.getByRole('tab', { name: /^Waiting for stock/ }).click()
    await expect(dataRows(page)).toHaveCount(4)
    await tabs.getByRole('tab', { name: /^Ready to ship/ }).click()
    await expect(dataRows(page)).toHaveCount(12)
    await page.waitForTimeout(1500)
    await createAndBuy(page, '13-11902-44902', 'created-banner-1440-light.png')
  })

  test('Create shipment typed then clicked: search for the order first, then Create shipment → banner → Buy label', async ({ page }) => {
    await openTab(page, 'ready')
    await page.getByLabel('Search order number, customer, email or SKU').fill('13-11903-10288')
    await expect(page).toHaveURL(/[?&]q=13-11903-10288/)
    await expect(dataRows(page)).toHaveCount(1)
    await createAndBuy(page, '13-11903-10288')
  })

  test('keyboard: tabs ←/→, a tile by Enter, search, grid arrows, Enter opens ?order=, Esc back to the row', async ({ page }) => {
    await openTab(page, 'ready')
    // The Create tests above moved orders out of Ready: count what is there now.
    const readyCount = await dataRows(page).count()
    const tabs = page.getByRole('tablist', { name: 'Ship queue' })
    await tabs.getByRole('tab', { name: /^Ready to ship/ }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(tabs.getByRole('tab', { name: /^Waiting for stock/ })).toBeFocused()
    if (!/tab=waiting/.test(page.url())) await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]tab=waiting/)
    await page.keyboard.press('ArrowLeft')
    const ready = tabs.getByRole('tab', { name: /^Ready to ship/ })
    if ((await ready.getAttribute('aria-selected')) !== 'true') await page.keyboard.press('Enter')
    await expect(ready).toHaveAttribute('aria-selected', 'true')
    await expect(page).not.toHaveURL(/[?&]tab=waiting/)
    const overdue = page.getByRole('button', { name: /^Overdue\s*\d+/ })
    await overdue.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]urgency=overdue/)
    await expect(dataRows(page)).toHaveCount(2)
    await page.keyboard.press('Enter')
    await expect(page).not.toHaveURL(/[?&]urgency=/)
    const search = page.getByLabel('Search order number, customer, email or SKU')
    await search.focus()
    await page.keyboard.type('Bellini')
    await expect(page).toHaveURL(/[?&]q=Bellini/)
    await expect(dataRows(page)).toHaveCount(1)
    await search.fill('')
    await expect(page).not.toHaveURL(/[?&]q=/)
    await expect(dataRows(page)).toHaveCount(readyCount)
    // Grid: a cell of row 1, ArrowDown to row 2, Enter opens it; Esc gives the focus back to that row.
    await dataRows(page).nth(0).locator('[col-id="customer"]').click()
    await expect(page).toHaveURL(/[?&]order=ov2_order_1(&|$)/)
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/[?&]order=/)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]order=ov2_order_2(&|$)/)
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/[?&]order=/)
    const focusedRow = await page.evaluate(() => (document.activeElement?.closest('[role="row"]') as HTMLElement | null)?.innerText ?? '')
    expect(focusedRow).toContain('13-11902-44871')
  })

  // Desktop first, then O06, then the phone: the phone hides columns and the grid remembers that (localStorage) for the
  // rest of this test's browser.
  test('looks: 1440 and 390, light and dark; a popover in dark; On hold rates; O06', async ({ page }) => {
    await stubBulkRates(page)
    for (const mode of ['light', 'dark'] as const) {
      await page.setViewportSize(DESKTOP)
      await theme(page, mode)
      await openTab(page, 'ready')
      await expectTheme(page, mode)
      await page.waitForTimeout(500)
      await page.screenshot({ path: join(SHOTS, `queue-1440-${mode}.png`) })
      await openTab(page, 'held')
      await page.waitForTimeout(800)
      await page.screenshot({ path: join(SHOTS, `held-1440-${mode}.png`) })
      await openTab(page, 'waiting')
      await page.screenshot({ path: join(SHOTS, `waiting-1440-${mode}.png`) })
    }
    await openTab(page, 'ready')
    await rowOf(page, '402-8812345-1102231').getByRole('button', { name: 'Show all 2 lines of this order' }).click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(SHOTS, 'popover-more-1440-dark.png') })
    await page.keyboard.press('Escape')
    await theme(page, 'light')
    await page.route(/\/api\/fulfillment\/carriers$/, (route) => route.fulfill({ json: { items: [] } }))
    await openTab(page, 'held')
    await page.waitForTimeout(800)
    await page.screenshot({ path: join(SHOTS, 'o06-held-1440-light.png') })
    await page.unroute(/\/api\/fulfillment\/carriers$/)
    for (const mode of ['light', 'dark'] as const) {
      await page.setViewportSize(PHONE)
      await theme(page, mode)
      await openTab(page, 'ready')
      await expectTheme(page, mode)
      await page.waitForTimeout(500)
      await page.screenshot({ path: join(SHOTS, `queue-390-${mode}.png`) })
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(over, 'no sideways scroll at 390').toBeLessThanOrEqual(0)
    }
  })
})
