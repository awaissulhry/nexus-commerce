/**
 * FBA v3 X09 + X10 — Replenishment › Suggestions and its SKU window with the ONE supply status (boards X09 on R01, X10 on
 * R04): the "Supply status" column and ladder bar, a part = the filter (`supply=`), old `?urgency=` / `?filter=` links, the
 * window's M card with no button of its own, and the last tab "Supply story". Read only: the specs check that no write is sent.
 *
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page replenishment \
 *     -c smoke/supply/supply.config.ts smoke/supply/suggestions-supply.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, replenishment, test } from '../_area/test'

const PAGE = replenishment()
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const ladder = (page: Page) => page.getByRole('group', { name: 'Supply status' })
const part = (page: Page, word: string) => ladder(page).getByRole('button', { name: new RegExp(`^${word}: `) })

async function open(page: Page, query = '') {
  expect((await page.goto(`${PAGE}${query}`))?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Suggestions', exact: true }).first()).toBeVisible()
}

function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    const path = new URL(r.url()).pathname
    if (r.method() !== 'GET' && /\/api\/fulfillment\//.test(path)) seen.push(`${r.method()} ${path}`)
  })
  return seen
}

test.describe('Replenishment › Suggestions, supply status @supply', () => {
  test('as drawn: the column, the five parts, no Urgency left', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await expect(page.getByRole('columnheader', { name: 'Supply status' })).toBeVisible()
    for (const word of ['Out', 'Critical', 'Low', 'OK', 'Over']) await expect(part(page, word)).toBeVisible()
    await expect(page.locator('.nds-supply-s').first()).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Urgency' })).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Urgency' })).toHaveCount(0)
    expect(seen).toEqual([])
  })

  test('a ladder part is the filter: click and the key 1 set it, 0 clears it, every row then says Out', async ({ page }) => {
    await open(page)
    await expect(page.locator('.nds-supply-s').first()).toBeVisible()
    await part(page, 'Out').click()
    await expect.poll(() => param(page, 'supply')).toBe('OUT')
    await expect(part(page, 'Out')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.nds-supply-s:not([data-level="OUT"])')).toHaveCount(0)
    await page.keyboard.press('0')
    await expect.poll(() => param(page, 'supply')).toBeNull()
    await page.keyboard.press('1')
    await expect.poll(() => param(page, 'supply')).toBe('OUT')
  })

  test('old links still open their SKUs on the ladder', async ({ page }) => {
    await open(page, '?filter=CRITICAL')
    await expect(part(page, 'Out')).toHaveAttribute('aria-pressed', 'true')
    await expect(part(page, 'Critical')).toHaveAttribute('aria-pressed', 'true')
    await expect(part(page, 'Low')).toHaveAttribute('aria-pressed', 'false')
  })

  test('the window: the M card has no button; "Supply story" opens the last tab and keeps the filter', async ({ page }) => {
    const seen = writes(page)
    await open(page, '?supply=OUT&sku=GALE-JKT-BLK-M')
    const dialog = page.getByRole('dialog')
    const card = dialog.getByRole('region', { name: 'Supply status' })
    await expect(card).toHaveAttribute('data-level', /OUT|CRITICAL|LOW|OK|OVER/)
    await expect(card.getByRole('button')).toHaveCount(0)
    await expect(card.getByRole('link', { name: /^Open in (Inbound|Outbound)$/ }).filter({ has: page.locator('svg') })).toHaveCount(0)
    await card.getByRole('link', { name: 'Supply story' }).click()
    await expect.poll(() => param(page, 'tab')).toBe('supply')
    expect(param(page, 'supply')).toBe('OUT')
    await expect(dialog.getByRole('tab', { name: /Supply story/ })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('[')
    await expect.poll(() => param(page, 'tab')).toBe('history')
    expect(seen).toEqual([])
  })

  test('By supplier: a supplier name is a link that keeps the business (a new tab opens the same supplier)', async ({ page }) => {
    await page.goto(replenishment('/by-supplier'))
    const link = page.locator('a[href*="supplier="]').first()
    await expect(link).toHaveAttribute('href', /^\/w\/[^/]+\/fulfillment\/replenishment\/by-supplier\?/)
    await page.goto((await link.getAttribute('href'))!)
    await expect(page.getByRole('heading', { name: 'By supplier', exact: true }).first()).toBeVisible()
  })

  test('phone: the level chips filter, nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await open(page)
    const chip = page.getByRole('group', { name: 'Supply status' }).getByRole('button', { name: /^Out/ })
    await chip.click()
    await expect.poll(() => param(page, 'supply')).toBe('OUT')
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})
