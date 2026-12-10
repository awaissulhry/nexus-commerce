/**
 * Outbound v2 — Pick lists, part 1 (ov2/pick-list-v2; boards O11PickLists, O11PickListsPhone, O14EmptyCap). Real clicks
 * on the local stack. The file reseeds the `--scenario picking` seed itself first (stack.sh reseed: the local
 * nexus_ov2_test only; PL-0912, 4 shipments to pick), so no test runs on an empty list and turns green doing nothing.
 * Mark all runs last and leaves To pick empty (O14a), which that test checks.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3201 npx playwright test -c smoke/outbound.config.ts smoke/outbound/pick.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/pick-list')

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Pick lists' }).first()).toBeVisible()
}

/** The worktree's stack script; the seed it writes goes to the local Outbound v2 database only. */
const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')

/** The To pick list answered with rows (the seed has 5). An empty list fails here, by name. */
async function toPickRows(page: Page): Promise<number> {
  const rows = page.getByRole('button', { name: /^(Show|Hide) the shipments for / })
  await expect(rows.first(), 'To pick is empty: the picking seed did not land (stack.sh reseed --scenario picking)').toBeVisible()
  return rows.count()
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })

test.describe('Pick lists @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through the worktree's stack.sh`)
    execFileSync('zsh', [STACK, 'reseed', '--scenario', 'picking'], { stdio: 'pipe', timeout: 180_000 })
  })

  test('tabs carry their counts and switch by click and by key (1 · 2 · 3)', async ({ page }) => {
    await open(page)
    await toPickRows(page)
    await expect(tab(page, 'To pick')).toHaveAttribute('aria-selected', 'true')
    for (const name of ['To pick', 'Picked', 'Batches']) await expect(tab(page, name).locator('.nds-tab-count')).toHaveText(/^\d+$/)

    await tab(page, 'Picked').click()
    await expect(page).toHaveURL(/status=picked/)
    await expect(tab(page, 'Picked')).toBeFocused()
    await page.keyboard.press('1')
    await expect(tab(page, 'To pick')).toHaveAttribute('aria-selected', 'true')
    await expect(page).not.toHaveURL(/status=/)
    await page.keyboard.press('3')
    await expect(tab(page, 'Batches')).toHaveAttribute('aria-selected', 'true')
    await expect(page).toHaveURL(/status=batches/)
  })

  test('the chevron opens a row\'s shipments with their tags, batch and Pack; the order opens in the popup address', async ({ page }) => {
    await open(page)
    await toPickRows(page)
    const chevron = page.getByRole('button', { name: /^Show the shipments for / }).first()
    const sku = (await chevron.getAttribute('aria-label'))!.replace('Show the shipments for ', '')
    await chevron.click()
    const list = page.getByRole('list', { name: `Shipments for ${sku}` })
    await expect(list).toBeVisible()
    await expect(page.getByRole('button', { name: `Hide the shipments for ${sku}` })).toHaveAttribute('aria-expanded', 'true')
    await expect(list.getByText('PL-0912')).toBeVisible()
    await expect(list.getByRole('link', { name: /^Pack / }).first()).toHaveAttribute('href', /\/fulfillment\/outbound\/pack\//)
    await expect(list.getByRole('link', { name: 'Open the order' }).or(list.locator('a[title="Open the order"]')).first()).toHaveAttribute('href', /[?&]order=/)
    // Opening the chevron does not tick the row.
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText(/rows ·/)
    await page.getByRole('button', { name: `Hide the shipments for ${sku}` }).click()
    await expect(list).toBeHidden()
  })

  test('j / k walk the bins and skip an open row\'s shipments; columns do not sort', async ({ page }) => {
    await open(page)
    await toPickRows(page)
    await page.getByRole('button', { name: /^Show the shipments for / }).first().click()
    await expect(page.getByRole('list', { name: /^Shipments for / })).toBeVisible()
    await page.getByRole('gridcell', { name: 'A-03-1' }).click()
    await page.keyboard.press('j')
    await expect(page.getByRole('gridcell', { name: 'A-03-2' })).toBeFocused()
    await page.keyboard.press('k')
    await expect(page.getByRole('gridcell', { name: 'A-03-1' })).toBeFocused()
    await page.getByRole('columnheader', { name: 'Bin' }).click()
    await expect(page.getByRole('columnheader', { name: 'Bin' })).not.toHaveAttribute('aria-sort', /ascending|descending/)
  })

  test('search: type, then click — no match, Clear search, then tick a found row (held Mark picked, Clear)', async ({ page }) => {
    await open(page)
    await toPickRows(page)
    const box = page.getByRole('searchbox', { name: 'Search SKU, product, bin or order number' })
    await box.fill('zz-not-on-this-list')
    await expect(page.getByText('No row matches')).toBeVisible()
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect(box).toHaveValue('')

    await box.fill('B-01-4')
    await expect(page).toHaveURL(/q=B-01-4/)
    const row = page.getByRole('row').filter({ hasText: 'XAVIA-GLV-RED-S' }).first()
    await expect(row).toBeVisible()
    await row.getByText('XAVIA Summer Gloves', { exact: false }).click()
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText(/^Ticked 1 of 1 row · \d+ shipments? complete$/)
    const mark = page.getByRole('button', { name: /^Mark (picked|\d+ shipments? picked)$/ })
    await expect(mark).toBeVisible()
    if (await mark.getAttribute('aria-disabled')) await expect(mark).toHaveAttribute('aria-description', /Tick every row of a shipment/)
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText(/^1 row · /)
  })

  test('dark: the page is dark, the order popup opens dark; Esc closes it and focus goes back to the order link', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await toPickRows(page)
    await expect(page.getByText('Rows per page')).toHaveCount(0)
    await page.getByRole('button', { name: /^Show the shipments for / }).first().click()
    const link = page.getByRole('list', { name: /^Shipments for / }).locator('a[title="Open the order"]').first()
    await link.click()
    await expect(page).toHaveURL(/[?&]order=/)
    const dialog = page.getByRole('dialog').first()
    await expect(dialog).toBeVisible()
    await expectTheme(page, 'dark')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page).not.toHaveURL(/[?&]order=/)
    await expect(link).toBeFocused()
  })

  test('header scan box: 300 px before Print; a bin lists its orders and opens one; "Filter the pick list by" sets the search', async ({ page }) => {
    await open(page)
    await toPickRows(page)
    const scan = page.getByRole('combobox', { name: 'Scan or type an order number, tracking number, SKU or batch code' })
    await expect(scan).toHaveAttribute('placeholder', 'Scan order, tracking, SKU or batch')
    const box = await scan.evaluate((el) => (el.closest('.nds-suggest, [class*="scan"]') ?? el).getBoundingClientRect().toJSON())
    const print = await page.getByRole('button', { name: 'Print' }).boundingBox()
    expect(Math.round(box.width)).toBe(300)
    expect(box.right).toBeLessThanOrEqual(print!.x)
    await scan.fill('B-01-4')
    const hits = page.getByRole('option', { name: /Has XAVIA-GLV-RED-S/ })
    await expect(hits).toHaveCount(2)
    await page.getByRole('option', { name: /Filter the pick list by “B-01-4”/ }).click()
    await expect(page).toHaveURL(/q=B-01-4/)
    await expect(page.getByRole('searchbox', { name: 'Search SKU, product, bin or order number' })).toHaveValue('B-01-4')
    await scan.fill('#4471')
    await page.getByRole('option', { name: /Order #4471/ }).click()
    await expect(page).toHaveURL(/[?&]order=/)
    await expect(page.getByRole('dialog').first()).toBeVisible()
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })

    test('the floor walk: scan a wrong SKU, scan the next one, tap Picked; no key hint', async ({ page }) => {
      await open(page)
      await expect(page.getByText('Next bin'), 'To pick is empty: the picking seed did not land').toBeVisible()
      await expect(page.locator('.nds-grid-pager .info, [aria-label^="Keys:"]')).toHaveCount(0)
      const scan = page.getByLabel('Scan a SKU or bin to tick it')
      await scan.fill('MOSS-BOOT-BRN-43')
      await scan.press('Enter')
      await expect(page.getByText('MOSS-BOOT-BRN-43 is not on this list. Put it back.')).toBeVisible()

      const progress = page.getByText(/^0 of \d+ bins · 0 of \d+ units$/)
      await expect(progress).toBeVisible()
      await scan.fill('GALE-JKT-BLK-M')
      await scan.press('Enter')
      await expect(page.getByText(/^Ticked GALE-JKT-BLK-M · 1 from A-03-1$/)).toBeVisible()
      await expect(page.getByText(/^1 of \d+ bins/)).toBeVisible()
      await page.getByRole('button', { name: 'Picked', exact: true }).click()
      await expect(page.getByText(/^2 of \d+ bins/)).toBeVisible()
      await expect(page.getByRole('button', { name: /^Mark all \d+ picked$/ })).toBeVisible()
    })
  })

  test('Mark all N picked sends one call per shipment; To pick empties (O14a) and Picked holds them', async ({ page }) => {
    await open(page)
    await toPickRows(page)
    {
      const all = page.getByRole('button', { name: /^Mark all \d+ picked$/ })
      const count = Number((await all.textContent())!.match(/\d+/)![0])
      const calls: number[] = []
      page.on('response', (r) => { if (/\/api\/fulfillment\/pick-list\/[^/]+\/picked$/.test(r.url())) calls.push(r.status()) })
      await all.click()
      await expect(page.getByText(`${count} shipments marked picked · they wait on Pack`)).toBeVisible()
      expect(calls).toEqual(Array(count).fill(200))
    }
    await expect(page.getByText('Nothing to pick')).toBeVisible()
    await expect(page.getByText('New shipments show here once they are created in the ship queue.')).toBeVisible()
    await expect(tab(page, 'To pick').locator('.nds-tab-count')).toHaveText('0')
    await tab(page, 'Picked').click()
    await expect(page.getByRole('row').filter({ hasText: 'PL-0912' }).or(page.getByRole('button', { name: /^Show the shipments for / })).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^Mark all/ })).toHaveCount(0)
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})
