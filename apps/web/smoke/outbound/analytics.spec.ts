/**
 * Outbound v2 — Analytics (ov2/analytics-tiles-trend + ov2/analytics-tables-phone; boards O29Analytics, O29AnalyticsPhone).
 * Real clicks on the local stack: the 7 · 30 · 90 switch by click and by key, the five tiles against the server's own
 * answer (visual pass: deltas against the window before, readings per day), the held Export CSV, Refresh, the cost-check
 * banner exactly when the server sends a cost insight, the stacked days (one stop, press a day), a failed read and Try
 * again, the bar-list cards (time to ship, carriers, on time by channel · by market, cost by source) with "Show as
 * table", packed by, light and dark at 1440, and 390 with nothing sideways.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/analytics.spec.ts
 */
import type { Locator, Page, Response } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/analytics')
const READ = '/api/fulfillment/outbound/analytics'

interface Answer {
  totals: { shipped: number }
  sla: { onTime: number; late: number }
  cost: { coverage: { withCost: number; total: number } }
  trend: Array<{ date: string; ships: number }>
  insights: Array<{ kind: string }>
}

/** The analytics read, any window (a URL predicate: no glob guessing over `?`). */
const anyRead = (url: URL) => url.pathname.endsWith(READ)
const readOf = (days: number) => (url: URL) => anyRead(url) && url.searchParams.get('days') === String(days)
const isRead = (days: number) => (r: Response) => r.url().endsWith(`${READ}?days=${days}`) && r.request().method() === 'GET'

/** Opens the page (with an address query from an earlier visit, if any) and returns the server's answer it drew. */
async function open(page: Page, query = '', days = 30): Promise<Answer> {
  const read = page.waitForResponse(isRead(days))
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  const answer = await (await read).json() as Answer
  await expect(page.getByRole('heading', { name: 'Analytics' }).first()).toBeVisible()
  await expect(tile(page, 'Shipped')).toBeVisible()
  return answer
}

const tile = (page: Page, label: string) => page.locator('.nds-metric').filter({ has: page.locator('.lbl', { hasText: label }) })
const windowOption = (page: Page, days: number) => page.getByRole('radiogroup', { name: 'Window' }).getByRole('radio', { name: `${days} days` })
const chart = (page: Page) => page.getByRole('group', { name: /^Shipments per day, / })
/** The day bars: toggle buttons (press a day for its numbers). */
const dayBars = (page: Page) => chart(page).locator('button[aria-pressed]')
/** The line under the chart. */
const live = (page: Page) => page.locator('.nds-daybars-tip')

/** The table cards' numbers, served over the real answer: the seed may have too few carriers, channels or packers. */
const TABLES = {
  totals: { shipped: 412, totalCostCents: 251283, avgCostCents: 684 },
  sla: { onTime: 389, late: 23, lateRate: 23 / 412 },
  cost: {
    bySource: [
      { source: 'SENDCLOUD_ESTIMATE', count: 236, totalCostCents: 173600, estimated: true },
      { source: 'BUY_SHIPPING_QUOTE', count: 131, totalCostCents: 77683, estimated: false },
    ],
    estimatedCostCents: 173600, estimated: true, coverage: { withCost: 367, total: 412 },
  },
  byCarrier: [
    { carrierCode: 'SENDCLOUD', count: 248, costCount: 236, totalCostCents: 173600, avgCostCents: 736, lateCount: 17, onTimeCount: 229, lateRate: 17 / 246, estimated: true },
    { carrierCode: 'AMAZON_BUY_SHIPPING', count: 131, costCount: 131, totalCostCents: 77683, avgCostCents: 593, lateCount: 4, onTimeCount: 125, lateRate: 4 / 129, estimated: false },
    { carrierCode: 'MANUAL', count: 33, costCount: 0, totalCostCents: 0, avgCostCents: null, lateCount: 2, onTimeCount: 31, lateRate: 2 / 33, estimated: false },
  ],
  byChannelSLA: [
    { channel: 'AMAZON', count: 208, lateCount: 7, onTimeCount: 201, lateRate: 7 / 208, avgTimeToShipHours: 14.2 },
    { channel: 'EBAY', count: 112, lateCount: 9, onTimeCount: 100, lateRate: 9 / 109, avgTimeToShipHours: 22.8 },
    { channel: 'SHOPIFY', count: 92, lateCount: 7, onTimeCount: 85, lateRate: 7 / 92, avgTimeToShipHours: 20.1 },
  ],
  byMarketplaceSLA: [
    { channel: 'AMAZON', marketplace: 'IT', count: 150, lateCount: 3, onTimeCount: 147, lateRate: 3 / 150 },
    { channel: 'EBAY', marketplace: 'IT', count: 112, lateCount: 9, onTimeCount: 100, lateRate: 9 / 109 },
    { channel: 'SHOPIFY', marketplace: null, count: 92, lateCount: 7, onTimeCount: 85, lateRate: 7 / 92 },
    { channel: 'AMAZON', marketplace: null, count: 58, lateCount: 4, onTimeCount: 54, lateRate: 4 / 58 },
  ],
  byPicker: [
    { operator: 'u1', displayName: 'Sara M.', known: true, hidden: false, count: 231, medianCycleMinutes: 11, samples: 198 },
    { operator: 'magazzino2', displayName: null, known: false, hidden: false, count: 17, medianCycleMinutes: 22, samples: 9 },
    // The server never sends an e-mail: a user whose name is e-mail-shaped comes with no name, and e-mail-shaped free
    // text comes as a per-answer key (hidden-1). Both print as "A teammate", never with the old-entry tag.
    { operator: 'u3', displayName: null, known: true, hidden: false, count: 6, medianCycleMinutes: 15, samples: 5 },
    { operator: 'hidden-1', displayName: null, known: false, hidden: true, count: 4, medianCycleMinutes: 30, samples: 3 },
  ],
  insights: [],
}

/** Serves the real answer with TABLES on top; 7 days has its own Sendcloud count (61), so a switch shows in the tables. */
async function serveTables(page: Page) {
  await page.route(anyRead, async (route) => {
    const real = await route.fetch()
    const body = await real.json() as Record<string, unknown>
    const seven = new URL(route.request().url()).searchParams.get('days') === '7'
    const byCarrier = seven ? [{ ...TABLES.byCarrier[0], count: 61 }, ...TABLES.byCarrier.slice(1)] : TABLES.byCarrier
    await route.fulfill({ response: real, json: { ...body, ...TABLES, byCarrier } })
  })
}

const card = (page: Page, title: string) =>
  // A title with an info tip has the tip in its accessible name: match the title's start.
  page.locator('.nds-card').filter({ has: page.getByRole('heading', { name: new RegExp(`^${title}`) }) })
const rowOf = (scope: Locator, text: string) => scope.getByRole('row').filter({ hasText: text })

/** Presses Tab (at most 12 times) until `target` has focus; fails if it never does. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((el) => el === document.activeElement)) return
  }
  await expect(target).toBeFocused()
}

test.describe('Analytics @outbound', () => {
  test('the tiles are the server\'s numbers; Export CSV is held; Refresh reads again', async ({ page }) => {
    const a = await open(page)
    await expect(windowOption(page, 30)).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByText(/ – .+ \d{4} · Rome days · shipped shipments only$/)).toBeVisible()

    await expect(tile(page, 'Shipped').locator('.val')).toHaveText(a.totals.shipped.toLocaleString('en-GB'))
    // The change against the window before (a second read of twice the days) and the readings per day.
    await expect(tile(page, 'Shipped').locator('.dlt')).toHaveText(/^([+−]\d+%|same as before)$/)
    await expect(tile(page, 'Shipped').locator('.nds-metric-trend')).toBeVisible()
    await expect(tile(page, 'Late rate').locator('.dlt')).toHaveText(/^([+−]\d+\.\d pt|same as before)$/)
    const cover = a.cost.coverage
    await expect(tile(page, 'Shipments with a cost').locator('.hint')).toHaveText(`${cover.withCost} of ${cover.total} carry a label cost`)
    await expect(tile(page, 'Average label cost')).toBeVisible()

    // Held, not disabled: it takes focus and says why.
    const exportCsv = page.getByRole('button', { name: /Export CSV/ })
    await expect(exportCsv).toHaveAttribute('aria-disabled', 'true')
    await expect(exportCsv).toHaveAttribute('aria-description', 'Coming later: the analytics read has no CSV export yet.')
    await exportCsv.focus()
    await expect(exportCsv).toBeFocused()

    const again = page.waitForResponse(isRead(30))
    await page.getByRole('button', { name: 'Refresh' }).click()
    expect((await again).status()).toBe(200)
  })

  test('the window switches by click and by key, and the address keeps it', async ({ page }) => {
    await open(page)
    // One read per window (fix batch V, F4): the answer carries the window before it (`previous`), no second read.
    const seven = page.waitForResponse(isRead(7))
    await windowOption(page, 7).click()
    expect((await (await seven).json() as { previous?: unknown }).previous).toBeTruthy()
    await expect(page).toHaveURL(/days=7/)
    await expect(dayBars(page)).toHaveCount(7)

    // ← → move the choice (radiogroup): 7 → 30 drops the query (30 is the default).
    await expect(windowOption(page, 7)).toBeFocused()
    const thirty = page.waitForResponse(isRead(30))
    await page.keyboard.press('ArrowRight')
    await thirty
    await expect(windowOption(page, 30)).toHaveAttribute('aria-checked', 'true')
    await expect(page).not.toHaveURL(/days=/)
    await expect(dayBars(page)).toHaveCount(30)
  })

  test('old saved state: an address with ?days=90 opens on 90 days, and Refresh keeps it', async ({ page }) => {
    const a = await open(page, '?days=90', 90)
    await expect(windowOption(page, 90)).toHaveAttribute('aria-checked', 'true')
    await expect(dayBars(page)).toHaveCount(a.trend.length)
    const again = page.waitForResponse(isRead(90))
    await page.getByRole('button', { name: 'Refresh' }).click()
    await again
    await expect(page).toHaveURL(/days=90/)
  })

  test('the trend: one stop, ← → Home End walk the days and the line says the count', async ({ page }) => {
    const a = await open(page)
    const bars = dayBars(page)
    // The line under the chart says the window's total (the board's words), never "UTC".
    await expect(live(page)).toHaveText(/^\d+ shipped, \d+ late in 30 Rome days$/)
    const today = a.trend[a.trend.length - 1].ships
    const yesterday = a.trend[a.trend.length - 2].ships
    // Real Tab presses from the window switch (a real click) until the chart's one stop: the last day.
    await windowOption(page, 30).click()
    await tabTo(page, bars.last())
    await expect(live(page)).toHaveText(new RegExp(`^\\w{3} \\d{1,2} \\w{3}: ${today} shipped(, \\d+ late)?$`))
    // While a bar has focus the line is hidden from a screen reader (the bar's own name is read once).
    await expect(live(page)).toHaveAttribute('aria-hidden', 'true')
    await page.keyboard.press('ArrowLeft')
    await expect(bars.nth(a.trend.length - 2)).toBeFocused()
    await expect(live(page)).toHaveText(new RegExp(`: ${yesterday} shipped(, \\d+ late)?$`))
    await page.keyboard.press('Home')
    await expect(bars.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(bars.last()).toBeFocused()
    // Only one bar is a Tab stop.
    expect(await chart(page).locator('[tabindex="0"]').count()).toBe(1)
    // A real pointer: hovering a bar names it.
    await bars.first().hover()
    await expect(live(page)).toHaveText(new RegExp(`: ${a.trend[0].ships} shipped(, \\d+ late)?$`))
    // Enter presses the day: its numbers under the chart; again lets it go. The keys walk back to the last day (the hover
    // above named the first one in the line).
    await page.keyboard.press('Home')
    await page.keyboard.press('End')
    await expect(bars.last()).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(bars.last()).toHaveAttribute('aria-pressed', 'true')
    // Board O29: the pressed day is one line, "Tue 8 Dec: 21 shipped, 3 late · press again to clear".
    await expect(live(page)).toHaveText(new RegExp(`^\\w{3} \\d{1,2} \\w{3}: ${today} shipped, \\d+ late · press again to clear$`))
    await expect(page.getByRole('link', { name: 'Open this day in Shipments' })).toHaveAttribute('href', /shippedFrom=\d{4}-\d{2}-\d{2}&shippedTo=/)
    await page.keyboard.press('Enter')
    await expect(bars.last()).toHaveAttribute('aria-pressed', 'false')
  })

  test('the cost check: the server\'s cost insight in words, Open shipping rules, Dismiss; another window brings it back', async ({ page }) => {
    // The seed may carry no cost insight: serve the real answer with the board's two carriers and their insight on top.
    await page.route(anyRead, async (route) => {
      const real = await route.fetch()
      const body = await real.json() as Record<string, unknown>
      await route.fulfill({
        response: real,
        json: {
          ...body,
          byCarrier: [
            { carrierCode: 'SENDCLOUD', count: 248, costCount: 236, totalCostCents: 173600, avgCostCents: 736, lateCount: 17, onTimeCount: 226, lateRate: 0.07, estimated: true },
            { carrierCode: 'AMAZON_BUY_SHIPPING', count: 131, costCount: 131, totalCostCents: 77683, avgCostCents: 593, lateCount: 4, onTimeCount: 129, lateRate: 0.03, estimated: false },
          ],
          insights: [{ kind: 'cost', severity: 'warning', message: 'Switch SENDCLOUD → AMAZON_BUY_SHIPPING', carrierCode: 'SENDCLOUD', savingsCentsPerMonth: 35464 }],
        },
      })
    })
    await open(page)
    const banner = page.locator('.nds-banner').filter({ hasText: 'Cost check' })
    await expect(banner).toBeVisible()
    await expect(banner).toContainText('Sendcloud costs €1.43 more per shipment than Amazon Buy Shipping on average. Moving its 248 shipments would save about €355 a month at this volume.')
    await expect(banner).toContainText('Buy Shipping only prints labels for Amazon orders, and the Sendcloud side is an estimate.')
    await expect(banner.getByRole('link', { name: 'Open shipping rules' })).toHaveAttribute('href', /\/fulfillment\/outbound\/rules$/)
    await banner.getByRole('button', { name: 'Dismiss' }).click()
    await expect(banner).toHaveCount(0)
    // A dismissed check comes back with another window.
    await windowOption(page, 7).click()
    await expect(banner).toBeVisible()
    // The link opens the rules page.
    await banner.getByRole('link', { name: 'Open shipping rules' }).click()
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/rules$/)
  })

  test('the "estimated" tag explains itself to the keyboard', async ({ page }) => {
    // Served with an estimated cost, so the tag is always there to reach.
    await page.route(anyRead, async (route) => {
      const real = await route.fetch()
      const body = await real.json() as { cost: Record<string, unknown> }
      await route.fulfill({ response: real, json: { ...body, cost: { ...body.cost, estimated: true } } })
    })
    await open(page)
    const tag = tile(page, 'Average label cost').getByRole('note', { name: /^estimated: / })
    // Real keys: the window switch is the stop before it (the tiles themselves are not stops).
    await windowOption(page, 30).click()
    await page.keyboard.press('Tab')
    await expect(tag).toBeFocused()
    await expect(page.getByRole('tooltip')).toHaveText('Part of this is the Sendcloud method price, not a carrier bill')
  })

  test('a failed read says so with Try again; Try again draws the numbers', async ({ page, fences }) => {
    fences.allowConsoleError(/500|Failed to load resource/)
    const thirty = readOf(30)
    await page.route(thirty, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Test failure.' }) }))
    await page.goto(PAGE)
    await expect(page.getByText('Could not read the analytics')).toBeVisible()
    // R-V1: the server's own words, as they came.
    await expect(page.getByText('Test failure.', { exact: true })).toBeVisible()
    await page.unroute(thirty)
    const read = page.waitForResponse(isRead(30))
    await page.getByRole('button', { name: 'Try again' }).click()
    await read
    await expect(tile(page, 'Shipped')).toBeVisible()
    await expect(page.getByText('Could not read the analytics')).toHaveCount(0)
  })

  test('the cards: time to ship, carriers, on time and cost as bar lists; Show as table keeps the numbers; packed by', async ({ page }) => {
    await serveTables(page)
    await open(page)

    const tts = card(page, 'Time to ship')
    for (const b of ['Under 12 h', '12–24 h', '24–48 h', '48–72 h', 'Over 72 h']) await expect(tts.getByRole('row').filter({ hasText: b })).toHaveCount(1)
    await expect(tts).toContainText(/Median .+ · p95 .+ · p99 .+/)

    const cost = card(page, 'Label cost by source')
    await expect(cost).toContainText('€2,512.83 in all · €1,736.00 estimated')
    await expect(rowOf(cost, 'Sendcloud method price')).toContainText('€1,736.00')
    await expect(cost).toContainText('236 shipments · 69.1% · estimated')
    await expect(cost.getByRole('progressbar', { name: '367 of 412 shipped shipments carry a cost (89.1%)' })).toBeVisible()
    await expect(cost).toContainText('45 have none (Sendcloud 12, Manual carrier 33). They are left out of the average.')

    const carriers = card(page, 'Carriers')
    await expect(rowOf(carriers, 'Sendcloud')).toContainText('248 · 17 late')
    await expect(carriers).toContainText('€7.36 per shipment · €1,736.00 · estimated')
    await expect(carriers).toContainText('No cost stored')
    // Show as table: the earlier grid with the late rate as a danger tag over 4 %.
    await carriers.getByRole('button', { name: 'Show as table' }).click()
    await expect(rowOf(carriers, 'Sendcloud').locator('.nds-tag.danger')).toHaveText('6.9%')
    await carriers.getByRole('button', { name: 'Show as bars' }).click()
    // Time to deliver opens Sendcloud's window on its Metrics tab (board O31cCarrierMetrics; a real click).
    await carriers.getByRole('link', { name: 'Time to deliver' }).click()
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/carriers\?carrier=SENDCLOUD&tab=metrics$/)
    await page.goBack()

    const packed = card(page, 'Packed by')
    await expect(rowOf(packed, 'Sara M.')).toContainText('11 min (198)')
    await expect(rowOf(packed, 'magazzino2')).toContainText('old free-text entry')
    await expect(packed).not.toContainText('hidden-1')
    await expect(packed.getByRole('row').filter({ hasText: 'A teammate' })).toHaveCount(2)
    await expect(page.locator('.nds-card [aria-sort]')).toHaveCount(0)
  })

  test('the old free-text entry explains itself to the keyboard', async ({ page }) => {
    await serveTables(page)
    await open(page)
    const packed = card(page, 'Packed by')
    const tip = packed.getByRole('note', { name: /^old free-text entry: / })
    // The DS rule for a grid that reads (readGridKeys.ts): the grid is ONE Tab stop, the arrows move between cells, and
    // Enter on a cell moves to its one control. Real keys from the card before it (a real click on its "By channel" tab,
    // already chosen): Tab past that card's table into this one, the arrows to the old entry's cell, Enter.
    await expect(rowOf(packed, 'magazzino2')).toBeVisible()
    await card(page, 'On time').getByRole('tab', { name: 'By channel' }).click()
    const grid = packed.locator('.ag-root-wrapper')
    const inGrid = () => grid.evaluate((el) => el.contains(document.activeElement))
    for (let i = 0; i < 5 && !(await inGrid()); i++) await page.keyboard.press('Tab')
    expect(await inGrid()).toBe(true)
    const focusedCell = page.locator('.ag-cell:focus')
    for (let i = 0; i < 8; i++) {
      if (await focusedCell.count() && (await focusedCell.locator('.nds-tag-tip').count())) break
      await page.keyboard.press(await focusedCell.count() && (await rowOf(packed, 'magazzino2').locator('.ag-cell:focus').count()) ? 'ArrowLeft' : 'ArrowDown')
    }
    await expect(rowOf(packed, 'magazzino2').locator('.ag-cell:focus .nds-tag-tip')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(tip).toBeFocused()
    await expect(page.getByRole('tooltip')).toHaveText('Saved before names were stored with each pack')
  })

  test('a window switch changes the tables: 7 → 30 days', async ({ page }) => {
    await serveTables(page)
    await open(page, '?days=7', 7)
    const sendcloud = rowOf(card(page, 'Carriers'), 'Sendcloud')
    await expect(sendcloud).toContainText('61')
    const thirty = page.waitForResponse(isRead(30))
    await windowOption(page, 30).click()
    await thirty
    await expect(sendcloud).toContainText('248')
    await expect(sendcloud).not.toContainText('61')
  })

  test('On time: By channel · By market by click and by key; the tab bar is one stop', async ({ page }) => {
    await serveTables(page)
    await open(page)
    const onTime = card(page, 'On time')
    await expect(onTime).toContainText('412 shipped · 23 late')
    const byChannel = onTime.getByRole('tab', { name: 'By channel' })
    const byMarket = onTime.getByRole('tab', { name: 'By market' })
    await expect(byChannel).toHaveAttribute('aria-selected', 'true')
    await expect(onTime).toContainText('3.4% late · 14.2 h to ship on average')
    await expect(rowOf(onTime, 'eBay')).toContainText('112 · 9 late')

    await byMarket.click()
    await expect(byMarket).toHaveAttribute('aria-selected', 'true')
    await expect(onTime).toContainText('6.9% late')
    await expect(rowOf(onTime, 'Amazon IT')).toContainText('150 · 3 late')

    // ← goes back to By channel and keeps the focus on the bar.
    await page.keyboard.press('ArrowLeft')
    await expect(byChannel).toHaveAttribute('aria-selected', 'true')
    await expect(byChannel).toBeFocused()
    await expect(onTime).toContainText('14.2 h to ship on average')
    await page.keyboard.press('End')
    await expect(byMarket).toBeFocused()
    await expect(byMarket).toHaveAttribute('aria-selected', 'true')
    expect(await onTime.getByRole('tab').evaluateAll((tabs) => tabs.filter((t) => t.getAttribute('tabindex') !== '-1').length)).toBe(1)
  })

  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}: the page lands in its theme and fits 1440 with nothing sideways`, async ({ page }) => {
      await theme(page, mode)
      await open(page)
      await expectTheme(page, mode)
      expect(page.viewportSize()).toEqual(DESKTOP)
      const geo = await page.evaluate(() => {
        const strip = document.querySelector('.nds-metrics')!.getBoundingClientRect()
        const card = document.querySelector('[role="group"][aria-label^="Shipments per day"]')!.closest('.nds-card')!.getBoundingClientRect()
        return { width: document.documentElement.scrollWidth, vw: innerWidth, strip: Math.round(strip.right), card: Math.round(card.right) }
      })
      expect(geo.width).toBe(geo.vw)
      // The tiles and the trend card end on the same right edge.
      expect(geo.card).toBe(geo.strip)
    })
  }

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390 × 844: nothing scrolls sideways, even at 90 days', async ({ page }) => {
      await open(page, '?days=90', 90)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
      const right = await chart(page).evaluate((c) => c.getBoundingClientRect().right)
      expect(right).toBeLessThanOrEqual(PHONE.width)
      // 90 bars share the width and every one is drawn.
      await expect(dayBars(page)).toHaveCount(90)
      expect((await dayBars(page).first().boundingBox())!.width).toBeGreaterThan(0)
    })

    test('390: the phone board\'s cards, no Export CSV, nothing sideways', async ({ page }) => {
      await serveTables(page)
      await open(page)
      // The phone board draws neither Export CSV nor Refresh, nor Show as table.
      await expect(page.getByRole('button', { name: /Export CSV/ })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Show as table' })).toHaveCount(0)
      await expect(page.getByRole('grid')).toHaveCount(0)

      await expect(card(page, 'Label cost by source')).toContainText('367 of 412 shipped shipments carry a cost (89.1%)')
      await expect(rowOf(card(page, 'Carriers'), 'Sendcloud')).toContainText('248 · 17 late')
      // Phone short words (fix batch V, F4): "3.4% late · 14.2 h", without "to ship on average".
      await expect(card(page, 'On time')).toContainText('Amazon3.4% late · 14.2 h208 · 7 late')
      await expect(card(page, 'On time')).not.toContainText('to ship on average')

      const packers = page.getByRole('list', { name: 'Packed by' }).getByRole('listitem')
      await expect(packers.first()).toContainText('Sara M.231 · 11 min')
      await expect(packers.nth(1)).toContainText('old entry')
      await expect(packers.filter({ hasText: 'A teammate' })).toHaveCount(2)

      // Nothing scrolls sideways, and every card ends inside the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
      const rights = await page.locator('.nds-card').evaluateAll((cards) => cards.map((c) => c.getBoundingClientRect().right))
      for (const right of rights) expect(right).toBeLessThanOrEqual(PHONE.width)
    })
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})
