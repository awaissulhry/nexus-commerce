/**
 * Outbound v2 — Analytics, tiles and trend (ov2/analytics-tiles-trend; board O29Analytics). Real clicks on the local stack:
 * the 7 · 30 · 90 switch by click and by key, the five tiles against the server's own answer, the held Export CSV, Refresh,
 * the cost-check banner exactly when the server sends a cost insight, the trend's keyboard, a failed read and Try again,
 * light and dark at 1440, and 390 with nothing scrolling sideways. The tables land with ov2/analytics-tables-phone.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/analytics.spec.ts
 */
import type { Page, Response } from '@playwright/test'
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

test.describe('Analytics @outbound', () => {
  test('the tiles are the server\'s numbers; Export CSV is held; Refresh reads again', async ({ page }) => {
    const a = await open(page)
    await expect(windowOption(page, 30)).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByText(/ – .+ \d{4} · shipped shipments only$/)).toBeVisible()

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
    await bars.last().focus()
    await expect(page.getByText(`Today: ${today} shipped`, { exact: true }).last()).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await expect(bars.nth(a.trend.length - 2)).toBeFocused()
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: `Yesterday: ${yesterday} shipped` })).toBeVisible()
    await page.keyboard.press('Home')
    await expect(bars.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(bars.last()).toBeFocused()
    // Only one bar is a Tab stop.
    expect(await chart(page).locator('[tabindex="0"]').count()).toBe(1)
    // A real pointer: hovering a bar names it.
    await bars.first().hover()
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: `${a.trend.length - 1} days ago: ${a.trend[0].ships} shipped` })).toBeVisible()
  })

  test('the cost check shows exactly when the server sends a cost insight, and dismisses', async ({ page }) => {
    const a = await open(page)
    const banner = page.locator('.nds-banner').filter({ hasText: 'Cost check' })
    if (!a.insights.some((i) => i.kind === 'cost')) {
      await expect(banner).toHaveCount(0)
      return
    }
    await expect(banner).toBeVisible()
    await expect(banner.getByRole('link', { name: 'Open shipping rules' })).toHaveAttribute('href', /\/fulfillment\/outbound\/rules$/)
    await banner.getByRole('button', { name: 'Dismiss' }).click()
    await expect(banner).toHaveCount(0)
  })

  test('a failed read says so with Try again; Try again draws the numbers', async ({ page, fences }) => {
    fences.allowConsoleError(/500|Failed to load resource/)
    await page.route(`**${READ}?days=30`, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Test failure.' }) }))
    await page.goto(PAGE)
    await expect(page.getByText('Could not read the analytics')).toBeVisible()
    await expect(page.getByText('Test failure. Try again in a moment.')).toBeVisible()
    await page.unroute(`**${READ}?days=30`)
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
    })
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})
