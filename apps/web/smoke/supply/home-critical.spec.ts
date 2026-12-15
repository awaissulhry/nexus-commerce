/**
 * The Fulfillment home counts the same "out or critical" SKUs as the Replenishment strip, and its link opens exactly them.
 * Read only.
 *
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page replenishment \
 *     -c smoke/supply/supply.config.ts smoke/supply/home-critical.spec.ts
 */
import { expect, replenishment, test } from '../_area/test'

test('home = the strip = the list its link opens @supply', async ({ page }) => {
  expect((await page.goto(replenishment().replace(/\/replenishment$/, '')))?.status()).toBe(200)
  const link = page.getByRole('link', { name: /to reorder: out or critical/ })
  await expect(link).toBeVisible()
  const home = Number(/^(\d+)/.exec((await link.innerText()).trim())?.[1])
  expect(home).toBeGreaterThan(0)

  const flow = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/fulfillment/replenishment/flow') && r.ok())
  await link.click()
  expect((await (await flow).json() as { toDecide: { critical: number } }).toDecide.critical).toBe(home)
  expect(new URL(page.url()).searchParams.get('supply')).toBe('OUT,CRITICAL')
  // The list's own count, after its supply statuses are read.
  await expect(page.getByText(`${home} to decide`, { exact: true }).first()).toBeVisible()
})
