/**
 * Outbound v2 — Analytics, tiles and trend (ov2/analytics-tiles-trend; board O29Analytics). Real clicks on the local stack:
 * the 7 · 30 · 90 switch by click and by key, the five tiles against the server's own answer, the held Export CSV, Refresh,
 * the cost-check banner exactly when the server sends a cost insight, the trend's keyboard, a failed read and Try again,
 * light and dark at 1440, and 390 with nothing scrolling sideways. The tables land with ov2/analytics-tables-phone.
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
const isRead = (days: number) => (r: Response) => r.url().includes(`${READ}?days=${days}`) && r.request().method() === 'GET'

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
/** The line under the chart. */
const live = (page: Page) => page.locator('.nds-daybars-tip')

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
    await expect(page.getByText(/ – .+ \d{4} · last 30 × 24 h · shipped shipments only$/)).toBeVisible()

    await expect(tile(page, 'Shipped').locator('.val')).toHaveText(a.totals.shipped.toLocaleString('en-GB'))
    await expect(tile(page, 'Shipped').locator('.hint')).toHaveText('in the last 30 days')
    await expect(tile(page, 'Median time to ship').locator('.hint')).toHaveText(/^(p95 .+ · p99 .+|No shipped order has a purchase date)$/)
    const withSla = a.sla.late + a.sla.onTime
    await expect(tile(page, 'Late rate').locator('.hint'))
      .toHaveText(withSla > 0 ? `${a.sla.late} late of ${withSla} (after the ship-by)` : 'No shipped order has a ship-by')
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
    const seven = page.waitForResponse(isRead(7))
    await windowOption(page, 7).click()
    await seven
    await expect(page).toHaveURL(/days=7/)
    await expect(tile(page, 'Shipped').locator('.hint')).toHaveText('in the last 7 days')
    await expect(chart(page).getByRole('img')).toHaveCount(7)

    // ← → move the choice (radiogroup): 7 → 30 drops the query (30 is the default).
    await expect(windowOption(page, 7)).toBeFocused()
    const thirty = page.waitForResponse(isRead(30))
    await page.keyboard.press('ArrowRight')
    await thirty
    await expect(windowOption(page, 30)).toHaveAttribute('aria-checked', 'true')
    await expect(page).not.toHaveURL(/days=/)
    await expect(chart(page).getByRole('img')).toHaveCount(30)
  })

  test('old saved state: an address with ?days=90 opens on 90 days, and Refresh keeps it', async ({ page }) => {
    const a = await open(page, '?days=90', 90)
    await expect(windowOption(page, 90)).toHaveAttribute('aria-checked', 'true')
    await expect(chart(page).getByRole('img')).toHaveCount(a.trend.length)
    const again = page.waitForResponse(isRead(90))
    await page.getByRole('button', { name: 'Refresh' }).click()
    await again
    await expect(page).toHaveURL(/days=90/)
  })

  test('the trend: one stop, ← → Home End walk the days and the line says the count', async ({ page }) => {
    const a = await open(page)
    const bars = chart(page).getByRole('img')
    await expect(page.getByText('Point at a day to see its count.')).toBeVisible()
    const today = a.trend[a.trend.length - 1].ships
    const yesterday = a.trend[a.trend.length - 2].ships
    // Real Tab presses from the window switch (a real click) until the chart's one stop: the last day.
    await windowOption(page, 30).click()
    await tabTo(page, bars.last())
    await expect(live(page)).toHaveText(new RegExp(`^\\w{3} \\d{1,2} \\w{3}: ${today} shipped$`))
    // While a bar has focus the line is hidden from a screen reader (the bar's own name is read once).
    await expect(live(page)).toHaveAttribute('aria-hidden', 'true')
    await page.keyboard.press('ArrowLeft')
    await expect(bars.nth(a.trend.length - 2)).toBeFocused()
    await expect(live(page)).toHaveText(new RegExp(`: ${yesterday} shipped$`))
    await page.keyboard.press('Home')
    await expect(bars.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(bars.last()).toBeFocused()
    // Only one bar is a Tab stop.
    expect(await chart(page).locator('[tabindex="0"]').count()).toBe(1)
    // A real pointer: hovering a bar names it.
    await bars.first().hover()
    await expect(live(page)).toHaveText(new RegExp(`: ${a.trend[0].ships} shipped$`))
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
            { carrierCode: 'SENDCLOUD', count: 248, costCount: 236, totalCostCents: 173600, avgCostCents: 736, lateCount: 17, lateRate: 0.07, estimated: true },
            { carrierCode: 'AMAZON_BUY_SHIPPING', count: 131, costCount: 131, totalCostCents: 77683, avgCostCents: 593, lateCount: 4, lateRate: 0.03, estimated: false },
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
    await expect(page.getByText('Test failure. Try again in a moment.')).toBeVisible()
    await page.unroute(thirty)
    const read = page.waitForResponse(isRead(30))
    await page.getByRole('button', { name: 'Try again' }).click()
    await read
    await expect(tile(page, 'Shipped')).toBeVisible()
    await expect(page.getByText('Could not read the analytics')).toHaveCount(0)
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
      await expect(chart(page).getByRole('img')).toHaveCount(90)
      expect((await chart(page).getByRole('img').first().boundingBox())!.width).toBeGreaterThan(0)
    })
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})
