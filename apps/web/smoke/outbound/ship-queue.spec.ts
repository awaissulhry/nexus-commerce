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
// The Action column is pinned: the grid draws it in a row of its own, so a button is found by the row's index.
const dataRows = (page: Page) => grid(page).locator('.ag-row:has([col-id="order"])')
const rowOf = (page: Page, ref: string) => dataRows(page).filter({ hasText: ref })
const actionOf = async (page: Page, ref: string) => {
  const index = await rowOf(page, ref).first().getAttribute('row-index')
  return grid(page).locator(`.ag-row[row-index="${index}"] [col-id="action"]`)
}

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

/** Nothing shipped today: an empty Ready tab shows the plain empty state (the earned all-clear is queue-bars.spec.ts). */
async function noneShippedToday(page: Page) {
  await page.route(/\/api\/fulfillment\/outbound\/today$/, async (route) => {
    const body = await (await route.fetch()).json() as { done: Record<string, number> }
    return route.fulfill({ json: { ...body, done: { ...body.done, shipped: 0 } } })
  })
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
    await expect((await actionOf(page, '305-6618230-1170045')).getByRole('button', { name: 'Release' })).toBeVisible()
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
    await expect(row.locator('[col-id="stock"]')).toContainText(/\d+ of \d+\s*· /)
    await (await actionOf(page, '402-7710023-9910442')).getByRole('button', { name: /Create a shipment for the whole order although 2 units are short/ }).click()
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
    expect(new URL(tab.url()).pathname).toMatch(/\/fulfillment\/stock\/reserved$/)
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
    await (await actionOf(page, ref)).getByRole('button', { name: 'Create shipment' }).click()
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
    // The Due bar's chip is the Due filter (visual pass): Enter presses it, Enter again drops it.
    const overdue = page.getByRole('group', { name: 'Due', exact: true }).getByRole('button', { name: /^Overdue: \d+ orders/ })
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
      // A phone shows cards, not the grid.
      await page.goto(outbound('?tab=ready'))
      await expect(page.getByRole('list', { name: 'Ship queue' }).getByRole('listitem').first()).toBeVisible()
      await expect(page.getByRole('grid')).toHaveCount(0)
      await expectTheme(page, mode)
      await page.waitForTimeout(500)
      await page.screenshot({ path: join(SHOTS, `queue-390-${mode}.png`) })
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(over, 'no sideways scroll at 390').toBeLessThanOrEqual(0)
    }
  })
})

/**
 * Outbound v2 ov2/queue-select-bulk (U2 PR 2; boards O02d, O04, O03, O05, O02c) — by real clicks, with every write
 * stubbed (bulk-create, ship-what-we-have) so the seed is never changed here; the reads are the local stack's own,
 * except where a state needs an answer the seed cannot give (a second page, an empty tab, a failed read).
 */
test.describe('Ship queue · select and bulk @outbound', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => route.fulfill({ status: 500, json: { error: 'stubbed: no label here' } }))
  })
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  /** The Ready page read (pageSize 50) answers with all but the last 2 rows and says there are 2 pages: "Select all" shows. */
  async function secondPage(page: Page) {
    await page.route(/\/api\/fulfillment\/outbound\/pending-orders\?.*tab=ready.*pageSize=50/, async (route) => {
      const res = await route.fetch()
      const body = await res.json() as { items: { id: string }[]; total: number }
      return route.fulfill({ json: { ...body, items: body.items.slice(0, Math.max(1, body.items.length - 2)), totalPages: 2 } })
    })
  }

  test('O02d: tick the page → "Select all N matching" → Create N shipments in one call → 3 fail → Retry sends only those 3', async ({ page }) => {
    await secondPage(page)
    const calls: string[][] = []
    await page.route(/\/api\/fulfillment\/shipments\/bulk-create$/, (route) => {
      const ids = (route.request().postDataJSON() as { orderIds: string[] }).orderIds
      calls.push(ids)
      if (calls.length === 1) {
        const errors = [{ orderId: ids[0], reason: 'shipment already exists' }, { orderId: ids[1], reason: 'order not found' }, { orderId: ids[2], reason: 'shipment already exists' }]
        return route.fulfill({ json: { created: ids.length - 3, errors } })
      }
      return route.fulfill({ json: { created: 0, errors: ids.map((orderId) => ({ orderId, reason: 'shipment already exists' })) } })
    })
    await openTab(page, 'ready')
    const onPage = await dataRows(page).count()
    // The header tick (AG names it "Column with Header Selection"; other specs click it the same way).
    await page.locator('.nds-gridcard .ag-header-select-all').first().click()
    const toolbar = page.locator('.nds-toolbar').first()
    await expect(toolbar).toContainText(`Selected ${onPage} of ${onPage} on this page`)
    const total = onPage + 2
    await toolbar.getByRole('button', { name: `Select all ${total} matching` }).click()
    await expect(toolbar).toContainText(`All ${total} matching orders are selected`)
    await toolbar.getByRole('button', { name: `Create ${total} shipments` }).click()
    await expect.poll(() => calls.length).toBe(1)
    expect(calls[0]).toHaveLength(total)
    const result = page.getByRole('dialog').filter({ hasText: '3 orders got no shipment' })
    await expect(result).toBeVisible()
    await expect(result).toContainText(`${total - 3} of ${total} shipments were created.`)
    await expect(result).toContainText('order not found')
    await expect(result).toContainText('The created shipments moved to Shipments. These orders stay in the queue.')
    await result.getByRole('button', { name: 'Retry 3 failed' }).click()
    await expect.poll(() => calls.length).toBe(2)
    expect(calls[1]).toEqual(calls[0].slice(0, 3))
  })

  test('O04: three rows ticked — Create 3 shipments, Hold held with its reason, Snooze until…, Clear, Export ticked', async ({ page }) => {
    await openTab(page, 'ready')
    for (const i of [0, 1, 2]) await dataRows(page).nth(i).getByRole('checkbox').click()
    const toolbar = page.locator('.nds-toolbar').first()
    await expect(toolbar.getByRole('button', { name: 'Create 3 shipments' })).toBeVisible()
    const hold = toolbar.getByRole('button', { name: 'Hold' })
    await expect(hold).toHaveAttribute('aria-disabled', 'true')
    await expect(hold).toHaveAttribute('aria-description', /An order is held through its shipment/)
    await expect(toolbar.getByRole('button', { name: /Export ticked/ })).toBeVisible()
    await toolbar.getByRole('button', { name: 'Snooze the ticked orders until' }).click()
    await expect(page.getByRole('menuitem')).toHaveText(['1 hour', '4 hours', 'Tomorrow 9:00', '3 days'])
    await page.keyboard.press('Escape')
    await toolbar.getByRole('button', { name: 'Clear' }).click()
    await expect(page.getByLabel('Search order number, customer, email or SKU')).toBeVisible()
  })

  test('O04: a double press of the bulk Create sends ONE bulk-create call', async ({ page }) => {
    const calls: string[][] = []
    await page.route(/\/api\/fulfillment\/shipments\/bulk-create$/, async (route) => {
      calls.push((route.request().postDataJSON() as { orderIds: string[] }).orderIds)
      await new Promise((r) => setTimeout(r, 400))
      return route.fulfill({ json: { created: 0, errors: [] } })
    })
    await openTab(page, 'ready')
    for (const i of [0, 1, 2]) await dataRows(page).nth(i).getByRole('checkbox').click()
    await page.locator('.nds-toolbar').first().getByRole('button', { name: 'Create 3 shipments' }).dblclick()
    await expect.poll(() => calls.length).toBe(1)
    await page.waitForTimeout(1200)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toHaveLength(3)
  })

  test('O03: bulk Ship what we have names every order that got no part shipment, with the API\'s reason', async ({ page, fences }) => {
    fences.allowConsoleError(/409|Failed to load resource/) // the 409s below are this test's own stubs
    const asked: string[] = []
    await page.route(/\/api\/fulfillment\/outbound\/orders\/[^/]+\/ship-what-we-have$/, (route) => {
      asked.push(route.request().url())
      return asked.length === 1
        ? route.fulfill({ json: { ok: true } })
        : route.fulfill({ status: 409, json: { error: 'stubbed: the stock moved' } })
    })
    await openTab(page, 'waiting')
    const short = ['402-7710023-9910442', '13-11902-44955', '#4468']
    for (const ref of short) await rowOf(page, ref).getByRole('checkbox').click()
    await page.locator('.nds-toolbar').first().getByRole('button', { name: 'Ship what we have' }).click()
    const ask = page.getByRole('alertdialog').or(page.getByRole('dialog')).first()
    await expect(ask).toContainText('Ship what we have for 3 orders?')
    await ask.getByRole('button', { name: 'Ship what we have' }).click()
    await expect.poll(() => asked.length).toBe(3)
    const result = page.getByRole('dialog').filter({ hasText: '2 orders got no part shipment' })
    await expect(result).toBeVisible()
    await expect(result).toContainText('1 of 3 part shipments were created.')
    await expect(result.getByText('stubbed: the stock moved')).toHaveCount(2)
    await expect(result).toContainText('The part shipments moved to Shipments; the rest of each order waits on hold.')
    await page.keyboard.press('Escape')
    await expect(result).toBeHidden()
    // The bulk button that opened it is gone (ticks cleared): the focus lands on the search box, not the page.
    await expect(page.getByLabel('Search order number, customer, email or SKU')).toBeFocused()
  })

  test('O03: Waiting has no Carrier · rate column; a short row ships what we have (asks first, one call for that order)', async ({ page }) => {
    const parts: string[] = []
    await page.route(/\/api\/fulfillment\/outbound\/orders\/[^/]+\/ship-what-we-have$/, (route) => {
      parts.push(route.request().url())
      return route.fulfill({ json: { ok: true } })
    })
    await openTab(page, 'waiting')
    await expect(grid(page).getByRole('columnheader', { name: 'Carrier · rate' })).toHaveCount(0)
    const row = rowOf(page, '402-7710023-9910442')
    await expect(row.locator('[col-id="stock"]')).toContainText(/0 of 2\s*· MOSS-BOOT-BRN-43/)
    await (await actionOf(page, '402-7710023-9910442')).getByRole('button', { name: 'Ship what we have' }).click()
    const ask = page.getByRole('alertdialog').or(page.getByRole('dialog')).first()
    await expect(ask).toContainText('Ship what we have for 402-7710023-9910442?')
    await ask.getByRole('button', { name: 'Ship what we have' }).click()
    await expect.poll(() => parts.length).toBe(1)
    await page.getByRole('tablist', { name: 'Ship queue' }).getByRole('tab', { name: /^Ready to ship/ }).click()
    await expect(grid(page).getByRole('columnheader', { name: 'Carrier · rate' })).toBeVisible()
  })

  test('O05: empty Ready offers the waiting orders; a failed read says so and Try again reads; a failed refresh keeps the rows', async ({ page, fences }) => {
    fences.allowConsoleError(/503|Failed to load resource/) // the 503s below are this test's own stubs
    await noneShippedToday(page)
    await page.route(/\/api\/fulfillment\/outbound\/pending-orders\?.*tab=ready/, async (route) => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      return route.fulfill({ json: { ...body, items: [], total: 0, totalPages: 1 } })
    })
    await page.goto(outbound('?tab=ready'))
    await expect(page.getByText('Nothing to ship — all caught up')).toBeVisible()
    await page.getByRole('button', { name: /^Show waiting for stock \(\d+\)$/ }).click()
    await expect(page).toHaveURL(/[?&]tab=waiting/)
    await expect(dataRows(page).first()).toBeVisible()
    await page.unroute(/\/api\/fulfillment\/outbound\/pending-orders\?.*tab=ready/)

    await page.route(/\/api\/fulfillment\/outbound\/pending-orders\?/, (route) => route.fulfill({ status: 503, json: { error: 'Nexus answered 503.' } }))
    await page.goto(outbound('?tab=held'))
    await expect(page.getByText('Could not read the ship queue')).toBeVisible()
    await page.unroute(/\/api\/fulfillment\/outbound\/pending-orders\?/)
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(dataRows(page).first()).toBeVisible()

    await page.route(/\/api\/fulfillment\/outbound\/pending-orders\?/, (route) => route.fulfill({ status: 503, json: { error: 'Nexus answered 503.' } }))
    await page.getByRole('button', { name: 'Refresh' }).click()
    const banner = page.getByRole('status').filter({ hasText: 'Could not refresh the ship queue' })
    await expect(banner).toContainText(/What you see is from the last read \(today \d\d:\d\d\)\./)
    await expect(dataRows(page).first()).toBeVisible()
  })

  test('O05: the grid that comes back after an empty tab or a failed read keeps the tab on screen, not the remembered one', async ({ page, fences }) => {
    fences.allowConsoleError(/503|Failed to load resource/) // the 503 below is this test's own stub
    const selected = () => page.getByRole('tablist', { name: 'Ship queue' }).getByRole('tab', { selected: true })
    await openTab(page, 'snoozed') // the last-used memory now says Snoozed
    await page.waitForTimeout(1200)
    await page.goto(outbound())
    await expect(selected()).toHaveText(/^Snoozed/)
    await page.getByRole('tablist', { name: 'Ship queue' }).getByRole('tab', { name: /^Ready to ship/ }).click()
    await expect(dataRows(page).first()).toBeVisible()
    await noneShippedToday(page)
    await page.route(/\/api\/fulfillment\/outbound\/pending-orders\?.*tab=ready/, async (route) => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      return route.fulfill({ json: { ...body, items: [], total: 0, totalPages: 1 } })
    })
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByText('Nothing to ship — all caught up')).toBeVisible()
    await page.unroute(/\/api\/fulfillment\/outbound\/pending-orders\?.*tab=ready/)
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(dataRows(page).first()).toBeVisible()
    await page.waitForTimeout(800)
    await expect(selected()).toHaveText(/^Ready to ship/)

    await openTab(page, 'snoozed') // remembered again
    await page.waitForTimeout(1200)
    await page.route(/\/api\/fulfillment\/outbound\/pending-orders\?/, (route) => route.fulfill({ status: 503, json: { error: 'Nexus answered 503.' } }))
    await page.goto(outbound('?tab=ready')) // a link to Ready while the first read fails
    await expect(page.getByText('Could not read the ship queue')).toBeVisible()
    await page.unroute(/\/api\/fulfillment\/outbound\/pending-orders\?/)
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(dataRows(page).first()).toBeVisible()
    await page.waitForTimeout(800)
    await expect(selected()).toHaveText(/^Ready to ship/)
  })

  test('O05: a filter that matches nothing says "No orders match"; Clear filters brings the rows back', async ({ page }) => {
    await openTab(page, 'ready')
    await page.getByLabel('Search order number, customer, email or SKU').fill('no-such-order-zzz')
    // The grid's empty state (the Due bar says it too since fix batch V, F1: "No orders match the search or filters").
    await expect(page.locator('.nds-grid-noRows-title')).toHaveText('No orders match')
    await expect(page.getByText('No orders match the search or filters')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(dataRows(page).first()).toBeVisible()
  })

  test('O02c: the Views menu offers Save as view… and holds "Show my views as tabs" with the board\'s reason', async ({ page }) => {
    await openTab(page, 'ready')
    await page.getByRole('button', { name: /^Views/ }).click()
    await expect(page.getByRole('menuitem', { name: /Save as view…/ })).toBeVisible()
    const tabs = page.getByRole('menuitem', { name: /Show my views as tabs/ })
    await expect(tabs).toHaveAttribute('aria-disabled', 'true')
    await expect(tabs).toContainText('Coming later: views as tabs, each with its own filters and columns, need new backend (size S).')
    await page.keyboard.press('Escape')
  })
})

/**
 * Outbound v2 ov2/queue-phone (U2 PR 3; board O02ShipQueuePhone) — the Ship queue at 390×844 by real taps: the DS card
 * list instead of the grid, scrolling tabs, Select → ticks → Create n shipments, a card's own Create shipment → the
 * created banner → Buy label. Every write is stubbed (bulk-create, print-label) and so is the created order's read (no
 * real shipment exists after a stubbed create): the seed is never changed here.
 */
test.describe('Ship queue · phone 390 @outbound', () => {
  // A phone: real taps need a touch screen.
  test.use({ viewport: PHONE, hasTouch: true })
  // The order-line describe really creates shipments (Ready 12 → 10): start from the seed again.
  test.beforeAll(() => {
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
  })
  // NEVER a real label purchase: print-label answers here, in every test.
  test.beforeEach(async ({ page }) => {
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ id: 'stub', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', serviceCode: RATE.serviceCode, serviceName: RATE.serviceName,
        costCents: 620, currencyCode: 'EUR', trackingNumber: 'GLS0001', labelUrl: null }),
    }))
  })
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  const cards = (page: Page) => page.getByRole('list', { name: 'Ship queue' }).getByRole('listitem')
  const cardOf = (page: Page, ref: string) => cards(page).filter({ hasText: ref })
  async function openPhone(page: Page, tab: 'ready' | 'waiting' | 'held' | 'snoozed' = 'ready', extra = '') {
    await page.goto(outbound(`?tab=${tab}${extra}`))
    await expect(cards(page).first()).toBeVisible()
  }
  /** bulk-create answers "all created" and records each call's order ids. */
  async function stubCreate(page: Page) {
    const calls: string[][] = []
    await page.route(/\/api\/fulfillment\/shipments\/bulk-create$/, (route) => {
      const ids = (route.request().postDataJSON() as { orderIds: string[] }).orderIds
      calls.push(ids)
      return route.fulfill({ json: { created: ids.length, errors: [] } })
    })
    return calls
  }
  const tapHeight = async (page: Page, name: string | RegExp) => (await page.getByRole('button', { name }).first().boundingBox())?.height ?? 0

  test('cards instead of the grid, no sideways scroll, tabs switch by a tap, the order number opens the order', async ({ page }) => {
    await openPhone(page)
    await expect(page.getByRole('grid')).toHaveCount(0)
    await expect(cards(page)).toHaveCount(12)
    const card = cardOf(page, '402-8812345-1102231')
    for (const words of ['Amazon IT', 'FBM', 'Prime', 'GALE Touring Jacket', 'Customer', 'Value']) await expect(card).toContainText(words)
    await expect(card.getByRole('img', { name: 'Stock covers every line' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Create shipment' })).toBeVisible()
    expect(await tapHeight(page, 'Create shipment')).toBeGreaterThanOrEqual(44)
    await expect(page.getByText(/^\d+ orders · Ship by, soonest first$/)).toBeVisible()
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(over, 'no sideways scroll at 390').toBeLessThanOrEqual(0)

    const tabs = page.getByRole('tablist', { name: 'Ship queue' })
    await tabs.getByRole('tab', { name: /^Waiting for stock/ }).tap()
    await expect(page).toHaveURL(/[?&]tab=waiting/)
    await expect(cards(page)).toHaveCount(4)
    await expect(cards(page).first().getByRole('button', { name: /Create a shipment for the whole order|Create anyway/ })).toBeVisible()
    await tabs.getByRole('tab', { name: /^Ready to ship/ }).tap()
    await expect(cards(page)).toHaveCount(12)

    await cardOf(page, '13-11902-44871').getByRole('link', { name: '13-11902-44871' }).tap()
    await expect(page).toHaveURL(/[?&]order=ov2_order_2(&|$)/)
    const dialog = page.getByRole('dialog').first()
    await expect(dialog).toContainText('13-11902-44871')
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/[?&]order=/)
  })

  test('Filters (n) opens the filter sheet; Done closes it', async ({ page }) => {
    await openPhone(page)
    await page.getByRole('button', { name: /^Filters/ }).tap()
    const sheet = page.getByRole('dialog', { name: 'Filters' })
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText('Channel')
    await expect(sheet).toContainText('Market')
    await sheet.getByRole('button', { name: 'Done' }).tap()
    await expect(sheet).toBeHidden()
  })

  test('Select → tick two cards → Create 2 shipments sends ONE bulk-create with both (old state: the tabs moved first)', async ({ page }) => {
    const calls = await stubCreate(page)
    await openPhone(page)
    const tabs = page.getByRole('tablist', { name: 'Ship queue' })
    await tabs.getByRole('tab', { name: /^On hold/ }).tap()
    await expect(cards(page)).toHaveCount(2)
    const readyRead = page.waitForResponse((r) => /\/outbound\/pending-orders\?.*tab=ready/.test(r.url()))
    await tabs.getByRole('tab', { name: /^Ready to ship/ }).tap()
    await readyRead
    await expect(cards(page)).toHaveCount(12)

    await page.getByRole('button', { name: 'Select', exact: true }).tap()
    await page.getByRole('checkbox', { name: 'Select 13-11902-44871' }).tap()
    await page.getByRole('checkbox', { name: 'Select 305-2231870-5530912' }).tap()
    await expect(page.getByText('2 selected')).toBeVisible()
    const create = page.getByRole('button', { name: 'Create 2 shipments' })
    await expect(create).toBeVisible()
    expect(await tapHeight(page, 'Create 2 shipments')).toBeGreaterThanOrEqual(44)
    await create.tap()
    await expect.poll(() => calls.length).toBe(1)
    expect(calls[0]).toHaveLength(2)
    await expect(page.getByText(/2 shipments created/i).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create 2 shipments' })).toHaveCount(0)
  })

  test('a short card\'s "Create anyway…" asks first, then sends one bulk-create for that order', async ({ page }) => {
    const calls = await stubCreate(page)
    await openPhone(page, 'waiting')
    const card = cardOf(page, '402-7710023-9910442')
    await expect(card).toContainText(/\d+ of \d+\s*· /)
    await card.getByRole('button', { name: /Create a shipment for the whole order although 2 units are short/ }).tap()
    const ask = page.getByRole('alertdialog').or(page.getByRole('dialog')).first()
    await expect(ask).toContainText('Create a shipment while stock is short?')
    expect(calls).toHaveLength(0)
    await ask.getByRole('button', { name: 'Create shipment' }).tap()
    await expect.poll(() => calls.length).toBe(1)
    expect(calls[0]).toHaveLength(1)
  })

  test('a double tap of the bulk Create sends ONE bulk-create; Select → Done leaves select mode with no ticks', async ({ page }) => {
    const calls: string[][] = []
    await page.route(/\/api\/fulfillment\/shipments\/bulk-create$/, async (route) => {
      calls.push((route.request().postDataJSON() as { orderIds: string[] }).orderIds)
      await new Promise((r) => setTimeout(r, 400))
      return route.fulfill({ json: { created: 0, errors: [] } })
    })
    await openPhone(page)
    await page.getByRole('button', { name: 'Select', exact: true }).tap()
    await page.getByRole('checkbox', { name: 'Select 13-11902-44871' }).tap()
    await page.getByRole('checkbox', { name: 'Select 305-2231870-5530912' }).tap()
    const create = page.getByRole('button', { name: 'Create 2 shipments' })
    await create.tap()
    await create.tap({ force: true }).catch(() => {})
    await expect.poll(() => calls.length).toBe(1)
    await page.waitForResponse((r) => /\/outbound\/pending-orders\?/.test(r.url()))
    expect(calls).toHaveLength(1)
    // The ticks went with the run: select mode ended and Select holds the focus.
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeFocused()

    await page.getByRole('button', { name: 'Select', exact: true }).tap()
    await page.getByRole('checkbox', { name: 'Select 13-11902-44871' }).tap()
    await expect(page.getByText('1 selected')).toBeVisible()
    await page.getByRole('button', { name: 'Done' }).tap()
    await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeVisible()
    await expect(page.getByText('1 selected')).toHaveCount(0)
  })

  test('typed then tapped: search an order, its card\'s Create shipment → "Shipment created" → Buy label · €6.20', async ({ page }) => {
    const ref = '13-11902-44902'
    const calls = await stubCreate(page)
    // The stubbed create made no shipment: the order's read answers with the one it would have made.
    await page.route(/\/api\/fulfillment\/outbound\/orders\/[^/?]+$/, (route) => (route.request().method() !== 'GET' ? route.fallback() : route.fulfill({
      json: { shipments: [{ id: 'ship_stub_1', status: 'DRAFT', carrierCode: 'SENDCLOUD', serviceCode: null, serviceName: null, version: 1, labelPrintedAt: null,
        carrierShipmentId: null, labelUrl: null, createdAt: new Date().toISOString() }] },
    })))
    await page.route(/\/api\/fulfillment\/shipments\/ship_stub_1\/rates$/, (route) => route.fulfill({ json: { rates: [RATE], weightKg: 0.4, destinationCountry: 'IT' } }))
    const buys: Array<string | null> = []
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => {
      buys.push(route.request().headers()['idempotency-key'] ?? null)
      return route.fallback()
    })

    await openPhone(page)
    await page.getByLabel('Search order number, customer, email or SKU').fill(ref)
    await expect(page).toHaveURL(new RegExp(`[?&]q=${ref}`))
    await expect(cards(page)).toHaveCount(1)
    await cardOf(page, ref).getByRole('button', { name: 'Create shipment' }).tap()
    await expect.poll(() => calls.length).toBe(1)
    const banner = page.locator('.nds-banner').filter({ hasText: `Shipment created for ${ref}` }).first()
    await expect(banner).toBeVisible()
    await expect(banner).toBeInViewport()
    // Its top (the title, Open in Shipments, ×) is not under the frame's pinned band.
    const topShows = await banner.evaluate((b) => {
      const r = b.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 2)
      return r.top >= 0 && !!hit && b.contains(hit)
    })
    expect(topShows, 'the created banner top is on screen, not under the pinned band').toBe(true)
    await expect(page.getByLabel(`Shipment created for ${ref}`)).toBeFocused()
    await expect(banner.getByRole('link', { name: 'Open in Shipments' })).toBeVisible()
    const buy = banner.getByRole('button', { name: /^Buy label · €6\.20/ })
    await expect(buy).toBeVisible()
    await page.screenshot({ path: join(SHOTS, 'phone-created-banner-390-light.png') })
    await buy.tap()
    await expect(page.getByText('Label bought: GLS Business Parcel 0-2 kg · €6.20').first()).toBeVisible()
    expect(buys).toHaveLength(1)
    expect(buys[0]).toBeTruthy()
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(over, 'no sideways scroll at 390').toBeLessThanOrEqual(0)
  })
})
