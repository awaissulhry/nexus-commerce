/**
 * D1 A — "out or critical" is one set of SKUs on Replenishment: the strip's number = the suppliers' rows + the SKUs with no
 * supplier + the made SKUs = the Suggestions bar; a supplier's open lines say the same level as Suggestions. Read only.
 *
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page replenishment \
 *     -c smoke/supply/supply.config.ts smoke/supply/one-critical.spec.ts
 */
import type { Page } from '@playwright/test'
import { PHONE, expect, replenishment, test } from '../_area/test'

const R = replenishment()
const COUNT = /(\d+) out or critical/
const sum = (texts: string[]) => texts.reduce((n, t) => n + Number(COUNT.exec(t)?.[1] ?? 0), 0)

/** Opens a page, waits for its rows' supply statuses, and gives the strip's own number (GET …/replenishment/flow). */
async function open(page: Page, path: string): Promise<number> {
  const flow = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/fulfillment/replenishment/flow') && r.ok())
  const levels = page.waitForResponse(r => /\/fulfillment\/supply\?.*\bids=/.test(r.url()) && r.ok())
  expect((await page.goto(path))?.status()).toBe(200)
  await levels
  const { toDecide } = await (await flow).json() as { toDecide: { critical: number } }
  return toDecide.critical
}

test.describe('Replenishment, one meaning of critical @supply', () => {
  test('suppliers + no supplier + made = the strip = the Suggestions bar', async ({ page }) => {
    await open(page, `${R}/by-supplier?view=in-house`)
    const grid = page.locator('.ag-root').first()
    await expect(grid.locator('.ag-row').first()).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Supply status' })).toBeVisible()
    const madeUrgent = grid.locator('.ag-cell[col-id=supply]').filter({ hasText: /^(Out|Critical)$/ })

    const made = await madeUrgent.count()

    const strip = await open(page, `${R}/by-supplier`)
    expect(strip).toBeGreaterThan(0)
    const rows = page.locator('.ag-root').first().locator('.ag-row')
    await expect.poll(async () => sum(await rows.allInnerTexts()) + made).toBe(strip)
    await expect(page.getByText(`${strip} out or critical`).first()).toBeVisible()
    await expect(page.getByText(/crit\.|Every urgency/)).toHaveCount(0)

    expect(await open(page, R)).toBe(strip)
    const bar = page.getByRole('group', { name: 'Supply status' })
    await expect.poll(async () => {
      const of = async (word: string) => Number(/: (\d+)/.exec(await bar.getByRole('button', { name: new RegExp(`^${word}: `) }).getAttribute('aria-label') ?? '')?.[1] ?? 0)
      return await of('Out') + await of('Critical')
    }).toBe(strip)
  })

  test('the filter follows the status, an old ?urgency= link still works', async ({ page }) => {
    await open(page, `${R}/by-supplier?urgency=CRITICAL`)
    const rows = page.locator('.ag-root').first().locator('.ag-row')
    await expect(rows.first()).toBeVisible()
    await expect.poll(async () => (await rows.allInnerTexts()).filter(t => /SKUs?\b/.test(t)).every(t => COUNT.test(t))).toBe(true)
  })

  test('phone: the cards say the same number', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await open(page, `${R}/by-supplier?view=in-house`)
    await expect(page.getByText(/SKUs? to make/).first()).toBeVisible()
    const made = await page.locator('.nds-cardlist').first().getByText(/^(Out|Critical)$/).count()
    const strip = await open(page, `${R}/by-supplier`)
    await expect.poll(async () => sum([...(await page.locator('.nds-cardlist').first().innerText()).matchAll(/\d+ out or critical/g)].map(m => m[0])) + made).toBe(strip)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  })
})
