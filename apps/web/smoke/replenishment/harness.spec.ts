/**
 * ISR v2 harness check for replenishment (W0-T1, Lane S): the fences work and the page opens on the local stack in light and
 * dark, at 1440 and 390. The page's own specs (lane-owned, smoke/replenishment/<unit>.spec.ts) replace nothing here.
 */
import { DESKTOP, expect, expectTheme, replenishment, PHONE, test, theme } from '../_area/test'
import { seedJsonPath } from '../_area/env'
import { existsSync } from 'node:fs'

test.describe('@replenishment harness', () => {
  test('@replenishment the seed is there and the page opens (light, desktop)', async ({ page }) => {
    expect(existsSync(seedJsonPath())).toBe(true)
    await theme(page, 'light')
    await page.setViewportSize(DESKTOP)
    const res = await page.goto(replenishment())
    expect(res?.status() ?? 0).toBeLessThan(400)
    await expectTheme(page, 'light')
    await expect(page.locator('main').first()).toBeVisible()
  })

  test('@replenishment the page opens (dark, phone)', async ({ page }) => {
    await theme(page, 'dark')
    await page.setViewportSize(PHONE)
    const res = await page.goto(replenishment())
    expect(res?.status() ?? 0).toBeLessThan(400)
    await expectTheme(page, 'dark')
    await expect(page.locator('main').first()).toBeVisible()
  })

  test('@replenishment the no-permission member is refused, never shown data', async ({ noPermission }) => {
    await noPermission.goto(replenishment())
    await expect(noPermission.locator('body')).not.toContainText('PO-2026-0412')
  })
})
