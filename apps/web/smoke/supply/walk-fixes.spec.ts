/**
 * The pre-walk audit's faults (look/PRE-WALK-AUDIT.md 1, 2, 3, 6), by real clicks on the local stack. Read only.
 *
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page stock \
 *     -c smoke/supply/supply.config.ts smoke/supply/walk-fixes.spec.ts
 */
import { PHONE, expect, inbound, stock, test } from '../_area/test'

test.describe('Pre-walk audit faults @supply', () => {
  test('1: a PO link on Quality check opens that purchase order', async ({ page }) => {
    await page.goto(inbound('/qc'))
    const link = page.locator('a[href*="/fulfillment/purchase-orders/"]').first()
    const number = (await link.innerText()).trim()
    const read = page.waitForResponse((r) => /\/api\/fulfillment\/purchase-orders\/[^/?]+$/.test(new URL(r.url()).pathname))
    await link.click()
    expect((await read).status()).toBe(200)
    await expect(page.getByText(number).first()).toBeVisible()
  })

  test('2: a family with a size out never says "Nothing to do"', async ({ page }) => {
    await page.goto(stock('?product=AIREON-HLM-BLK'))
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Out of stock', { exact: true }).first()).toBeVisible()
    await expect(dialog.getByText(/^1 size out of stock/)).toBeVisible()
    await expect(dialog.getByText('Nothing to do')).toHaveCount(0)
  })

  for (const [name, path] of [['Quality check', inbound('/qc')], ['Reserved', stock('/reserved')], ['Counts', stock('/counts')]] as const) {
    test(`3: ${name} on a phone: the page never slides sideways, the last tab is reachable`, async ({ page }) => {
      await page.setViewportSize(PHONE)
      await page.goto(path)
      const last = page.locator('main [role=tab]').last()
      await expect(last).toBeVisible()
      await last.click()
      await expect(last).toHaveAttribute('aria-selected', 'true')
      const main = await page.locator('main').evaluate((m) => ({ extra: m.scrollWidth - m.clientWidth, left: m.scrollLeft }))
      expect(main).toEqual({ extra: 0, left: 0 })
    })
  }

  test('6: a count card on a phone is named, not a record id', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await page.goto(stock('/counts'))
    await expect(page.getByRole('link', { name: 'Auto count (ABC) · IT-MAIN' }).first()).toBeVisible()
    await expect(page.getByText(/isr2_st_count/)).toHaveCount(0)
  })
})
