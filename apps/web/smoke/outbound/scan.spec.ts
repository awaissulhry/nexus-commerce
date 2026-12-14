/**
 * Outbound v2 ov2/scan (P1 §2d; boards O01 / O02) — the header scan box on the Ship queue, by real keys and clicks:
 * an order number, a SKU and a parcel's tracking number find their order; ↓ + Enter opens it in the order popup; from
 * 3 characters "Filter the queue by “q”" puts the words in the queue's search; Esc closes the list, a second Esc
 * empties the box; nothing found says so. Looks: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/scan/).
 * Seed: ov2_order_11 = eBay 13-11903-10288 (Chiara Neri, in the queue) · ov2_shipment_6 = tracking 00009921447233.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const box = (page: import('@playwright/test').Page) => page.getByRole('combobox', { name: /Scan or type an order number/ })
const list = (page: import('@playwright/test').Page) => page.getByRole('listbox', { name: /Scan or type an order number/ })

test.describe('Scan box @outbound', () => {
  test('an order number: one hit with channel and buyer; ↓ + Enter opens the order popup', async ({ page }) => {
    await page.goto(outbound())
    await box(page).click()
    await page.keyboard.type('13-11903-102', { delay: 30 })
    const hit = list(page).getByRole('option', { name: /Order 13-11903-10288/ })
    await expect(hit).toBeVisible()
    await expect(hit).toContainText('eBay · Chiara Neri · opens the order')
    await expect(list(page).getByRole('option', { name: 'Filter the queue by “13-11903-102”' })).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(box(page)).toHaveAttribute('aria-activedescendant', /.+/)
    await expect(hit).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]order=ov2_order_11(&|$)/)
    await expect(box(page)).toHaveValue('')
  })

  // A scanner types the whole code with no pause and sends Enter at once — before the 150 ms wait and the read.
  test('scanner: an order number + Enter at once opens the order popup', async ({ page }) => {
    await page.goto(outbound())
    await box(page).click()
    await page.keyboard.type('13-11903-10288', { delay: 0 })
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]order=ov2_order_11(&|$)/)
    await expect(page).not.toHaveURL(/[?&]q=/)
    await expect(box(page)).toHaveValue('')
  })

  test('scanner: a tracking number + Enter at once opens the order on that parcel', async ({ page }) => {
    await page.goto(outbound())
    await box(page).click()
    await page.keyboard.type('00009921447233', { delay: 0 })
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]order=ov2_order_23&parcel=ov2_shipment_6(&|$)/)
    await expect(page).not.toHaveURL(/[?&]q=/)
  })

  test('nothing found is said in a polite status', async ({ page }) => {
    await page.goto(outbound())
    await box(page).fill('ZZQ-NOTHING-43')
    await expect(page.getByRole('status').filter({ hasText: 'No order or SKU matches yet' })).toHaveCount(1)
  })

  test('a SKU: "Has SKU × qty"; a click on the hit opens that order', async ({ page }) => {
    await page.goto(outbound())
    await box(page).fill('MOSS-BAG-GRN')
    const hits = list(page).getByRole('option', { name: /^Order / })
    await expect(hits.first()).toBeVisible()
    await expect(hits.first()).toContainText('Has MOSS-BAG-GRN-12 × 1 · opens the order')
    expect(await hits.count()).toBeLessThanOrEqual(4)
    await hits.first().click()
    await expect(page).toHaveURL(/[?&]order=ov2_order_\d+/)
  })

  test('a tracking number finds the parcel: the popup opens on it', async ({ page }) => {
    await page.goto(outbound())
    await box(page).fill('00009921447233')
    const hit = list(page).getByRole('option', { name: /Order / })
    await expect(hit).toContainText('Tracking 00009921447233 · opens the parcel')
    await hit.click()
    await expect(page).toHaveURL(/[?&]order=ov2_order_23&parcel=ov2_shipment_6(&|$)/)
  })

  test('"Filter the queue by …" sets the search; Esc closes, a second Esc empties', async ({ page }) => {
    await page.goto(outbound())
    await box(page).fill('Elena')
    const filter = list(page).getByRole('option', { name: 'Filter the queue by “Elena”' })
    await expect(filter).toBeVisible()
    await filter.click()
    await expect(page).toHaveURL(/[?&]q=Elena(&|$)/)
    await expect(page.getByRole('searchbox', { name: /Search order number/ })).toHaveValue('Elena')

    await box(page).fill('13-11903')
    await expect(list(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list(page)).toHaveCount(0)
    await expect(box(page)).toHaveValue('13-11903')
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveValue('')
  })

  test('nothing found says so', async ({ page }) => {
    await page.goto(outbound())
    await box(page).fill('ZZQ-NOTHING-42')
    await expect(list(page)).toContainText('No order or SKU matches yet')
    await expect(list(page).getByRole('option', { name: 'Filter the queue by “ZZQ-NOTHING-42”' })).toBeVisible()
  })

  for (const mode of ['light', 'dark'] as const) {
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      test(`look ${size} ${mode}`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await page.goto(outbound())
        await expectTheme(page, mode)
        // Phone (board O02ShipQueuePhone): the scan box opens from the Scan icon beside the title.
        if (size === '390') await page.getByRole('button', { name: /Scan or type an order number/ }).click()
        await box(page).fill('13-11902')
        await expect(list(page).getByRole('option').first()).toBeVisible()
        const field = await box(page).boundingBox()
        if (size === '1440') expect(Math.round(field?.width ?? 0)).toBeGreaterThan(260)
        await page.screenshot({ path: join(homedir(), 'nexus-archive', 'outbound-v2', 'scan', `scan-${size}-${mode}.png`) })
      })
    }
  }
})
