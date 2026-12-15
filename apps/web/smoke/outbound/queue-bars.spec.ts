/**
 * Outbound visual pass — the Ship queue (boards O02ShipQueue, O02ShipQueuePhone, O03WaitingForStock, O05EmptyLoadingError):
 * the Due bar (its chips are the Due filter), the Today bar (GET /outbound/today), the new cells (DueCell bar, stock check /
 * cells, hold Pill, dimmed "—") and the earned all-clear. Reads only: every request that is not a GET is refused and
 * counted (must stay 0). Shots for the look check go to ~/nexus-archive/outbound-v2/v-w3-queue/.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts queue-bars.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const STACK = join(__dirname, '../../../../scripts/ov2/stack.sh')
/**
 * The base seed, fresh: its first two Ready orders are 21 h and 3 h late whatever the hour. The pick specs before this
 * file leave the picking seed, which puts the four most urgent orders in a pick list; the first Ready order is then due
 * in 5 h, which after 19:00 is tomorrow: no bar to look at.
 */
const reseed = () => { execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 }) }
const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'v-w3-queue')

async function readOnly(page: Page): Promise<string[]> {
  const writes: string[] = []
  await page.route(/\/api\//, async (route) => {
    const req = route.request()
    if (req.method() === 'GET') return route.fallback()
    if (/\/shipments\/bulk-rates$/.test(req.url())) {
      const ids = (req.postDataJSON() as { ids: string[] }).ids
      return route.fulfill({ json: { results: ids.map((id) => ({ id, source: 'SENDCLOUD', carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', serviceCode: '101', priceEur: 6.2, matched: 'CHEAPEST' })) } })
    }
    writes.push(`${req.method()} ${new URL(req.url()).pathname}`)
    return route.fulfill({ status: 409, json: { success: false, error: 'Read-only test' } })
  })
  return writes
}

const grid = (page: Page) => page.getByRole('grid').first()
const dataRows = (page: Page) => grid(page).getByRole('row').filter({ has: page.getByRole('gridcell') })
const dueBar = (page: Page) => page.getByRole('group', { name: 'Due', exact: true })

test.describe('Ship queue · Due and Today bars @outbound', () => {
  test.use({ viewport: DESKTOP })
  test.beforeAll(() => { mkdirSync(SHOTS, { recursive: true }); reseed() })

  test('the Due bar replaces the tiles: six chips with counts and %, a press filters, a second press clears; keys ← → and Space', async ({ page }) => {
    const writes = await readOnly(page)
    await page.goto(outbound('?tab=ready'))
    await expect(dataRows(page).first()).toBeVisible()
    const bar = dueBar(page)
    await expect(bar).toContainText(/Due\s*\d+ ready/)
    for (const label of ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', 'No ship-by date']) {
      await expect(bar.getByRole('button', { name: new RegExp(`^${label}: \\d+ orders, \\d+ %$`) })).toHaveCount(1)
    }
    // The first part with orders (a part at 0 is held with its reason; which one has orders moves with the clock).
    let pick: string | null = null
    for (const label of ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later']) {
      if ((await bar.getByRole('button', { name: new RegExp(`^${label}: `) }).getAttribute('aria-disabled')) !== 'true') { pick = label; break }
    }
    expect(pick, 'some Due part has orders').not.toBeNull()
    const chip = bar.getByRole('button', { name: new RegExp(`^${pick}: `) })
    await chip.click()
    await expect(page).toHaveURL(/[?&]urgency=/)
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    // The toolbar's Due chip shows the same pick.
    await expect(page.getByRole('group', { name: 'Filters' })).toContainText(new RegExp(pick!, 'i'))
    await chip.click()
    await expect(page).not.toHaveURL(/[?&]urgency=/)
    // Keys: one Tab stop, → moves, Space presses, Esc clears.
    await chip.focus()
    await page.keyboard.press('Space')
    await expect(page).toHaveURL(/[?&]urgency=/)
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/[?&]urgency=/)
    await page.keyboard.press('ArrowRight')
    await expect(chip).not.toBeFocused()
    await expect(bar.locator('button:focus')).toHaveCount(1)
    expect(writes).toEqual([])
  })

  test('the Today bar reads /today: shipped · labelled · to go of due, the late from before, and a legend', async ({ page }) => {
    await readOnly(page)
    await page.route(/\/api\/fulfillment\/outbound\/today$/, async (route) => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      return route.fulfill({ json: { ...body, due: { total: 12, shipped: 2, labelled: 3, inProgress: 3, noParcel: 4, overdueOpen: 2 } } })
    })
    await page.goto(outbound('?tab=ready'))
    const today = page.getByRole('group', { name: /^Today: 2 shipped, 3 labelled, 7 to go of 12 due, 2 late from before$/ })
    await expect(today).toContainText('2 shipped · 3 labelled · 7 to go of 12 due · 2 late from before')
    for (const words of ['Shipped', 'Labelled', 'In progress', 'Not started']) await expect(today).toContainText(words)
  })

  test('a failed /today read says "—", never 0; nothing due says "Nothing due today"', async ({ page, fences }) => {
    fences.allowConsoleError(/503|Failed to load resource/)
    await readOnly(page)
    await page.route(/\/api\/fulfillment\/outbound\/today$/, (route) => route.fulfill({ status: 503, json: { error: 'Nexus answered 503.' } }))
    await page.goto(outbound('?tab=ready'))
    await expect(dataRows(page).first()).toBeVisible()
    await expect(page.getByRole('group', { name: 'Today', exact: true })).toContainText('Today—')
    await page.unroute(/\/api\/fulfillment\/outbound\/today$/)
    await page.route(/\/api\/fulfillment\/outbound\/today$/, async (route) => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      return route.fulfill({ json: { ...body, due: { total: 0, shipped: 0, labelled: 0, inProgress: 0, noParcel: 0, overdueOpen: 0 } } })
    })
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByText('Nothing due today')).toBeVisible()
  })

  test('cells: ship-by bar on late rows, a stock check, dimmed "—" for the rate; Waiting: "n of m · SKU" cells; On hold: the kind Pill', async ({ page }) => {
    await readOnly(page)
    await page.goto(outbound('?tab=ready'))
    await expect(dataRows(page).first()).toBeVisible()
    const first = dataRows(page).first()   // sorted by Ship by: the most overdue one
    await expect(first.locator('[col-id="shipBy"] [data-variant="bar"]')).toBeVisible()
    await expect(first.locator('[col-id="stock"]').getByRole('img', { name: 'Stock covers every line' })).toBeVisible()
    await expect(first.locator('[col-id="rate"]')).toHaveText('—')
    await page.goto(outbound('?tab=waiting'))
    await expect(dataRows(page).first()).toBeVisible()
    await expect(grid(page).locator('[col-id="stock"]').getByRole('meter').first()).toHaveAttribute('aria-valuetext', /^\d+ of \d+$/)
    await page.goto(outbound('?tab=held'))
    await expect(dataRows(page).first()).toBeVisible()
    const pill = grid(page).locator('[col-id="stock"]').getByLabel(/^On hold: /).first()
    await expect(pill).toHaveText(/^(Rule|Address|Stock|Manual)$/)
  })

  test('O05 earned: an empty Ready tab after parcels left today says "All ready orders out · n shipped today"', async ({ page }) => {
    await readOnly(page)
    await page.route(/\/api\/fulfillment\/outbound\/today$/, async (route) => {
      const body = await (await route.fetch()).json() as { done: Record<string, number> }
      return route.fulfill({ json: { ...body, done: { ...body.done, shipped: 23 } } })
    })
    await page.route(/\/api\/fulfillment\/outbound\/pending-orders\?.*tab=ready/, async (route) => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      return route.fulfill({ json: { ...body, items: [], total: 0, totalPages: 1 } })
    })
    await page.goto(outbound('?tab=ready'))
    await expect(page.getByRole('heading', { name: 'All ready orders out · 23 shipped today' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Show waiting for stock \(\d+\)$/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open End of day' })).toBeVisible()
    await page.screenshot({ path: join(SHOTS, 'earned-1440-light.png') })
    await page.getByRole('button', { name: 'Open End of day' }).click()
    await expect(page).toHaveURL(/\/outbound\/end-of-day/)
    // End of day reads today too: let that read finish through the route, then drop it (no fetch after the test ends).
    await expect(page.getByRole('heading', { name: 'End of day', exact: true }).first()).toBeVisible()
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('looks: queue, waiting, held at 1440 and the queue at 390, light and dark', async ({ page }) => {
    await readOnly(page)
    for (const mode of ['light', 'dark'] as const) {
      await theme(page, mode)
      for (const tab of ['ready', 'waiting', 'held'] as const) {
        await page.setViewportSize(DESKTOP)
        await page.goto(outbound(`?tab=${tab}`))
        await expectTheme(page, mode)
        await expect(dataRows(page).first()).toBeVisible()
        await expect(page.getByRole('group', { name: /^Today/ })).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `${tab}-1440-${mode}.png`) })
      }
      await page.setViewportSize(PHONE)
      await page.goto(outbound('?tab=ready'))
      await expectTheme(page, mode)
      await expect(page.getByRole('list', { name: 'Ship queue' }).getByRole('listitem').first()).toBeVisible()
      // Owner rule 12-14: every pressable Due chip is at least 44 px tall on a phone.
      const chips = page.locator('.nds-stagebar[data-variant="share"] button.nds-stagebar-chip')
      await expect(chips.first()).toBeVisible()
      for (const h of await chips.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44)
      // The phone keeps the page one column wide: no sideways scroll.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
      await page.screenshot({ path: join(SHOTS, `ready-390-${mode}.png`), fullPage: false })
    }
  })
})
