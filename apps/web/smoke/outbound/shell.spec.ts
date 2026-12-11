/**
 * Outbound v2 ov2/shell (P1 §2h) — the frame with real clicks on the seeded stack: the menu button opens the area's
 * pages (live rows only, O-01 order, the Ship queue count), a row click navigates, Esc closes and gives focus back; the
 * crumbs follow the boards; a sheet page pins its band at the top while the page scrolls; 1440 and 390, light and dark.
 */
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const ROWS = ['Ship queue', 'Pick lists', 'Pack', 'Shipments', 'End of day', 'Tracking to channels', 'FBA shipments', 'FBA automation', 'FNSKU labels', 'MCF orders', 'Removals', 'Analytics', 'Shipping rules', 'Carriers', 'Warehouse routing']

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
    await expect(page.locator('.nds-pagehdr').first()).toContainText(/Fulfillment\s*›\s*Outbound\s*›\s*Amazon ships\s*›\s*FBA shipments/)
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

  // ov2/shell-phone-fix: on a phone the floating Ask AI button sits over the bottom-right corner; at the end of the page
  // no control may be under it (the AreaFrame keeps the button's room while it is on screen).
  for (const path of ['', '/tracking', '/pick-list', '/shipments']) {
    test(`390: at the end of ${path || '/'} no control is under Ask AI`, async ({ page }) => {
      await page.setViewportSize(PHONE)
      await page.goto(outbound(path))
      await expect(page.locator('[data-nds-fab]')).toBeVisible()
      await expect(page.locator('h1')).toBeVisible()
      await page.waitForTimeout(800)
      const under = await page.evaluate(async () => {
        for (const el of [document.scrollingElement, document.querySelector('main')] as Array<HTMLElement | null>) if (el) el.scrollTop = el.scrollHeight
        await new Promise((r) => setTimeout(r, 300))
        const fab = document.querySelector('[data-nds-fab]')!.getBoundingClientRect()
        const page = document.querySelector('.nds-area-frame-sheet, .nds-area-frame-content')
        const end = Math.max(0, ...[...(page?.children ?? [])].map((el) => el.getBoundingClientRect().bottom))
        const controls = [...document.querySelectorAll('main button, main a, main input, main [role="tab"]')]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > fab.left && r.left < fab.right && r.bottom > fab.top && r.top < fab.bottom })
          .map((el) => (el.textContent || el.getAttribute('aria-label') || '').trim())
        return { controls, endAboveButton: end <= fab.top + 1 }
      })
      expect(under).toEqual({ controls: [], endAboveButton: true })
    })
  }
})
