/**
 * The pre-walk audit's smaller faults (look/PRE-WALK-AUDIT.md 7, 9–14, 16), read only, on the local stack.
 *
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page stock \
 *     -c smoke/supply/supply.config.ts smoke/supply/walk-fixes-2.spec.ts
 */
import { PHONE, expect, inbound, replenishment, stock, test } from '../_area/test'

test.describe('Pre-walk audit, smaller faults @supply', () => {
  test('7: the Overview counts On hand from the shelves: Reserved + Available', async ({ page }) => {
    const read = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/api/stock/kpis') && r.ok())
    await page.goto(stock(''))
    const k = await (await read).json()
    expect(k.totalStockUnits).toBe(k.totalReserved + k.totalAvailable)
    await expect(page.locator('main').getByText(k.totalStockUnits.toLocaleString('en-GB'), { exact: true }).first()).toBeVisible()
  })

  test('10, 13: Movements shows names and photos, never a record id', async ({ page }) => {
    await page.goto(stock('/movements'))
    const main = page.locator('main')
    await expect(main.getByText(/^TR-\d+/).first()).toBeVisible()
    await expect(main.getByText(/isr2_st_|smoke_[0-9a-f]{8}/)).toHaveCount(0)
    await expect(main.locator('.ag-row img').first()).toBeVisible()
  })

  test('11: on a phone a shipment tile keeps its units apart from its tag', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await page.goto(inbound('/receive'))
    const tile = page.locator('main a', { hasText: 'Urgent' }).first()
    await expect(tile).toBeVisible()
    const tag = (await tile.getByText(/Urgent/).first().boundingBox())!
    const units = (await tile.getByText(/^of \d+ units$/).boundingBox())!
    expect(tag.x + tag.width <= units.x || tag.y + tag.height <= units.y || units.y + units.height <= tag.y).toBe(true)
  })

  test('9, 12: no builder codes on screen', async ({ page }) => {
    for (const path of [inbound('/receive'), inbound('/problems'), stock('/movements'), stock('/amazon-fba'), stock('/valuation'), stock('/insights')]) {
      await page.goto(path)
      await expect(page.locator('main h1, main h2').first()).toBeVisible()
      await page.waitForTimeout(1500)
      expect(await page.locator('main').innerText(), path).not.toMatch(/\bBE-|backend [SML]\b|\bstub\b|switch-over|GET \//)
    }
  })

  test('14: on a phone the job count is whole', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await page.goto(replenishment('/health'))
    const count = page.locator('main .nds-toolbar > .cnt').first()
    await expect(count).toContainText('jobs')
    expect(await count.evaluate((e) => e.getBoundingClientRect().right <= e.closest('.nds-gridcard')!.getBoundingClientRect().right)).toBe(true)
  })

  test('on Suggestions the SKU and its place tag are whole', async ({ page }) => {
    await page.goto(replenishment(''))
    const tags = page.locator('main .ag-row [col-id="product"] .nds-tag')
    await expect(tags.first()).toBeVisible()
    const cut = await tags.evaluateAll((all) => all.filter((t) => t.getBoundingClientRect().right > t.closest('.nds-cell-sub')!.getBoundingClientRect().right + 0.5 || t.scrollWidth > t.clientWidth).map((t) => t.parentElement!.textContent))
    expect(cut).toEqual([])
  })

  test('16: a family line is whole', async ({ page }) => {
    await page.goto(replenishment(''))
    const line = page.locator('main').getByText(/\d+ of \d+ sizes need stock/).first()
    await expect(line).toBeVisible()
    expect(await line.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  })
})
