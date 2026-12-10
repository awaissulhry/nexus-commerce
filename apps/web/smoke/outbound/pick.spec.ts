/**
 * Outbound v2 — Pick lists, part 1 (ov2/pick-list-v2; boards O11PickLists, O11PickListsPhone, O14EmptyCap). Real clicks
 * on the local stack. Runs on a fresh `--scenario picking` seed (PL-0912: 4 shipments to pick) AND again without a reseed
 * (old saved state): Mark all has moved them to Picked then, so the To pick tests check the empty card (O14a) instead.
 *
 *   stack.sh reseed --scenario picking
 *   OUTBOUND_BASE_URL=http://localhost:3201 npx playwright test -c smoke/outbound.config.ts smoke/outbound/pick.spec.ts
 */
import type { Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/pick-list')

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Pick lists' }).first()).toBeVisible()
}

/** The To pick list answered: its rows, or the empty card. */
async function toPickRows(page: Page): Promise<number> {
  const rows = page.getByRole('button', { name: /^(Show|Hide) the shipments for / })
  await expect(rows.first().or(page.getByText('Nothing to pick'))).toBeVisible()
  return rows.count()
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })

test.describe('Pick lists @outbound', () => {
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
    if (await toPickRows(page) === 0) {
      await expect(page.getByRole('link', { name: 'Open the ship queue' })).toBeVisible()
      return
    }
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

  test('search: type, then click — no match, Clear search, then tick a found row (held Mark picked, Clear)', async ({ page }) => {
    await open(page)
    if (await toPickRows(page) === 0) return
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

  test('dark: the page is dark and the rows-per-page menu opens dark; Esc closes it and focus goes back', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    if (await toPickRows(page) === 0) return
    const trigger = page.getByRole('combobox', { name: 'Rows per page' }).or(page.getByRole('button', { name: /Rows per page/ })).first()
    await trigger.click()
    await expect(page.getByRole('option', { name: '100' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('option', { name: '100' })).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })

    test('the floor walk: scan a wrong SKU, scan the next one, tap Picked; no key hint', async ({ page }) => {
      await open(page)
      await expect(page.getByText('Next bin').or(page.getByText('Nothing to pick'))).toBeVisible()
      if (await page.getByText('Nothing to pick').isVisible()) return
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
    const n = await toPickRows(page)
    if (n > 0) {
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
