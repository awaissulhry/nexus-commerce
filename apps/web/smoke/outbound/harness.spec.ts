/**
 * Outbound v2 harness self-check (ov2/e2e-harness): the owner session opens Outbound on the seeded stack with no console
 * error and no request leaving this Mac; the no-permission session is refused; light and dark land on <html>; the phone
 * size holds. Unit specs (shell, ship queue, …) build on these fixtures; this file only proves the fixtures work.
 */
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

test.describe('Outbound v2 harness @outbound', () => {
  test('outbound(): every path is under the seeded business', () => {
    expect(outbound()).toBe('/w/nexus_legacy_workspace/fulfillment/outbound')
    expect(outbound('/shipments')).toBe('/w/nexus_legacy_workspace/fulfillment/outbound/shipments')
    expect(outbound('pick-list')).toBe('/w/nexus_legacy_workspace/fulfillment/outbound/pick-list')
    expect(outbound('?order=x')).toBe('/w/nexus_legacy_workspace/fulfillment/outbound?order=x')
  })

  test('owner: the Ship queue opens on the local stack (fences: no console error, nothing leaves this Mac)', async ({ page }) => {
    const response = await page.goto(outbound())
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('heading', { name: 'Ship queue' }).first()).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(outbound())
  })

  test('no-permission: the same page is refused', async ({ noPermission }) => {
    await noPermission.goto(outbound())
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })

  for (const mode of ['light', 'dark'] as const) {
    test(`theme: ${mode} lands on <html>`, async ({ page }) => {
      await theme(page, mode)
      await page.goto(outbound())
      await expectTheme(page, mode)
    })
  }

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390 × 844: no horizontal scroll', async ({ page }) => {
      await page.goto(outbound())
      await expect(page.getByRole('heading', { name: 'Ship queue' }).first()).toBeVisible()
      expect(page.viewportSize()).toEqual(PHONE)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
    })
  })

  test('desktop is the default size', async ({ page }) => {
    expect(page.viewportSize()).toEqual(DESKTOP)
  })
})
