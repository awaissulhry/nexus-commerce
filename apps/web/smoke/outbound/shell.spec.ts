/**
 * Outbound v2 ov2/shell (P1 §2h) — the frame with real clicks on the seeded stack: the menu button opens the area's
 * pages (live rows only, O-01 order, the Ship queue count), a row click navigates, Esc closes and gives focus back; the
 * crumbs follow the boards; a sheet page pins its band at the top while the page scrolls; 1440 and 390, light and dark.
 */
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const ROWS = ['Ship queue', 'Pick lists', 'Pack', 'Shipments', 'End of day', 'Tracking to channels', 'FBA', 'FNSKU labels', 'MCF orders', 'Removals', 'Analytics', 'Shipping rules', 'Carriers', 'Warehouse routing']

test.describe('Outbound shell @outbound', () => {
  test('the menu: live rows in order, the Ship queue count, a click navigates, Esc gives focus back', async ({ page }) => {
    await page.goto(outbound())
    const toggle = page.getByRole('button', { name: /^Expand .*navigation$/i })
    await toggle.click()
    const menu = page.getByRole('navigation', { name: 'Outbound navigation' })
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('link')).toHaveText(ROWS.map(r => new RegExp(`^${r}`)))
    // The seeded queue has orders: its count shows, as a number above 0.
    await expect(menu.getByRole('link', { name: /^Ship queue/ })).toHaveText(/^Ship queue\s*[1-9]\d*$/)
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(toggle).toBeFocused()

    await toggle.click()
    await menu.getByRole('link', { name: /^Shipments/ }).click()
    await expect(page).toHaveURL(new RegExp(`${outbound('/shipments')}$`))
    await expect(page.getByRole('heading', { level: 1, name: 'Shipments' })).toBeVisible()
  })

  test('the crumbs follow the boards', async ({ page }) => {
    await page.goto(outbound())
    const crumbs = page.locator('.nds-pagehdr nav, .nds-pagehdr [aria-label="Breadcrumb"]').first()
    await expect(crumbs).toHaveText(/^Fulfillment\s*›\s*Outbound$/)
    await page.goto(outbound('/fba'))
    await expect(page.locator('.nds-pagehdr').first()).toContainText(/Fulfillment\s*›\s*Outbound\s*›\s*Amazon ships\s*›\s*FBA/)
    await page.goto(outbound('/rules'))
    await expect(page.locator('.nds-pagehdr').first()).toContainText(/Outbound\s*›\s*Settings\s*›\s*Shipping rules/)
  })

  for (const mode of ['light', 'dark'] as const) {
    for (const [name, size] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      test(`${name} ${mode}: the sheet band stays at the top after a scroll, no horizontal scroll`, async ({ page }) => {
        await page.setViewportSize(size)
        await theme(page, mode)
        await page.goto(outbound())
        await expectTheme(page, mode)
        await expect(page.getByRole('heading', { level: 1, name: 'Ship queue' })).toBeVisible()
        const band = page.locator('.nds-area-frame-band')
        await expect(band).toBeVisible()
        const at = await page.evaluate(() => {
          const scroller = document.querySelector('main') as HTMLElement
          scroller.scrollTop = 400
          const b = document.querySelector('.nds-area-frame-band') as HTMLElement
          return { band: Math.round(b.getBoundingClientRect().top), main: Math.round(scroller.getBoundingClientRect().top), over: document.documentElement.scrollWidth - window.innerWidth }
        })
        expect(at.band).toBe(at.main)
        expect(at.over).toBeLessThanOrEqual(0)
      })
    }
  }

  // Ask AI stands in the top bar (2026-12-24): nothing floats over the page, so no control can be under it.
  for (const path of ['', '/tracking', '/pick-list', '/shipments']) {
    test(`390: nothing floats over ${path || '/'}, and Ask AI is a 44 px button in the top bar`, async ({ page }) => {
      await page.setViewportSize(PHONE)
      await page.goto(outbound(path))
      await expect(page.locator('h1')).toBeVisible()
      const ask = page.getByRole('banner').getByRole('button', { name: 'Ask AI' })
      await expect(ask).toBeVisible()
      await expect(page.locator('[data-nds-fab]')).toHaveCount(0)
      const box = await ask.boundingBox()
      expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44)
    })
  }
})
