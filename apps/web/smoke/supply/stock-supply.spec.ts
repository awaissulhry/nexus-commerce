/**
 * FBA v3 FW-6 — Stock › Overview with the supply status (board X05 on S01): the Status column is the SupplyCell, the
 * "Supply status" ladder bar sits above the grid (a part = the Status filter, kept in the address as `supply=`), the
 * Status chip lists the ladder words + Where, and "Supply desk N" in Needs a look opens Replenishment › Supply desk (X19).
 * Real clicks on the local stack; nothing here writes (every supply read is a GET), and never an Amazon FBA quantity.
 *
 *   ISR2_BASE_URL=http://localhost:3214 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page stock \
 *     -c smoke/supply/supply.config.ts smoke/supply/stock-supply.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, stock, test } from '../_area/test'

const PAGE = stock()
const LEVELS = ['Out', 'Critical', 'Low', 'OK', 'Over']

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Overview', exact: true }).first()).toBeVisible()
}

const ladder = (page: Page) => page.getByRole('group', { name: 'Supply status' })
const part = (page: Page, word: string) => ladder(page).getByRole('button', { name: new RegExp(`^${word}: `) })
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)

/** Every write a supply read could be mistaken for, seen while a test runs. */
function writes(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    const path = new URL(r.url()).pathname
    if (r.method() !== 'GET' && /\/api\/(fulfillment\/supply|fba\/)/.test(path)) seen.push(`${r.method()} ${path}`)
  })
  return seen
}

test.describe('Stock › Overview, supply status @supply', () => {
  test('as drawn: the Supply status column, the ladder bar with its five parts, the desk chip held', async ({ page }) => {
    const seen = writes(page)
    await open(page)
    await expect(page.getByRole('columnheader', { name: 'Supply status' })).toBeVisible()
    await expect(ladder(page)).toBeVisible()
    for (const word of LEVELS) await expect(part(page, word)).toBeVisible()
    await expect(ladder(page)).toContainText('own + Amazon')
    // The old stock status bar is gone: the ladder is the one status bar.
    await expect(page.getByRole('group', { name: 'Stock status' })).toHaveCount(0)
    const desk = page.getByRole('link', { name: /Supply desk/ })
    await expect(desk).toHaveAttribute('href', /\/fulfillment\/replenishment\/supply-desk$/)
    // The cells have answered: none is still reading.
    await expect(page.locator('.nds-supply-s[aria-busy="true"]')).toHaveCount(0)
    await expect(page.locator('.nds-supply-s').first()).toBeVisible()
    expect(seen).toEqual([])
  })

  test('a cell’s one link opens the page that acts with the SKU', async ({ page }) => {
    await open(page)
    // The cells have answered first (a skip on a still-reading page would prove nothing).
    await expect(page.locator('.nds-supply-s').first()).toBeVisible()
    await expect(page.locator('.nds-supply-s[aria-busy="true"]')).toHaveCount(0)
    const links = page.locator('a.nds-supply-next')
    test.skip((await links.count()) === 0, 'no SKU in the seed has a next step')
    await expect(links.first()).toHaveAttribute('href', /\/fulfillment\/(replenishment|inbound|outbound\/fba|stock)\?(sku|shipment|product)=/)
  })

  test('a ladder part is the Status filter: in the address, the list reads the matching products of the whole catalogue, Esc clears', async ({ page }) => {
    await open(page)
    const out = part(page, 'Out')
    test.skip((await out.getAttribute('aria-disabled')) === 'true', 'no SKU is Out in the seed')
    const list = page.waitForResponse((r) => /\/api\/stock\/(products|by-product)$/.test(new URL(r.url()).pathname) && !!new URL(r.url()).searchParams.get('ids'))
    await out.click()
    await expect.poll(() => param(page, 'supply')).toBe('OUT')
    expect((await list).ok(), 'the list reads the matching ids, not only this page (SK-4b)').toBe(true)
    await expect(out).toHaveAttribute('aria-pressed', 'true')
    await out.press('Escape')
    await expect.poll(() => param(page, 'supply')).toBeNull()
  })

  test('the Status chip lists the ladder words and Where; Clear drops the supply filter', async ({ page }) => {
    await open(page, '?supply=LOW&supplyWhere=OWN')
    await expect(part(page, 'Low')).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /^Status/ }).first().click()
    const list = page.getByRole('listbox', { name: 'Status' })
    for (const word of [...LEVELS, 'Where: own', 'Where: Amazon FBA', 'Where: both']) {
      await expect(list.getByRole('checkbox', { name: new RegExp(`^${word}`) })).toBeVisible()
    }
    await expect(list.getByRole('checkbox', { name: /^Low/ })).toBeChecked()
    await expect(list.getByRole('checkbox', { name: 'Where: own' })).toBeChecked()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Clear', exact: true }).first().click()
    await expect.poll(() => param(page, 'supply')).toBeNull()
    await expect.poll(() => param(page, 'supplyWhere')).toBeNull()
  })

  test.describe('phone 390', () => {
    test.use({ viewport: PHONE })
    test('the ladder above the cards, each card with its level word, the desk held in Needs a look', async ({ page }) => {
      await open(page)
      await expect(ladder(page)).toBeVisible()
      for (const word of LEVELS) await expect(part(page, word)).toBeVisible()
      const width = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(width, 'nothing runs past 390 px').toBeLessThanOrEqual(390)
      const looks = page.getByRole('button', { name: /^Needs a look/ })
      if (await looks.count()) {
        await looks.click()
        await expect(page.getByRole('menuitem', { name: /Supply desk/ })).not.toHaveAttribute('aria-disabled', 'true')
      }
    })
  })
})
