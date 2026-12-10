/**
 * Outbound v2 — Pick lists (ov2/pick-list-v2, ov2/pick-batches; boards O11PickLists, O11PickListsPhone, O12Batches,
 * O14EmptyCap). Real clicks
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

  // The order view is the DS DetailModal (ov2/order-modal-frame): on open the focus is on the dialog itself (its title is
  // read first, J / K work at once); Esc closes it and the focus goes back to the link that opened it.
  test('dark: the page is dark, the order popup opens dark with the focus on it; Esc closes it and focus goes back to the order link', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await toPickRows(page)
    await expect(page.getByText('Rows per page')).toHaveCount(0)
    await page.getByRole('button', { name: /^Show the shipments for / }).first().click()
    const link = page.getByRole('list', { name: /^Shipments for / }).locator('a[title="Open the order"]').first()
    const orderRef = (await link.innerText()).trim()
    await link.click()
    await expect(page).toHaveURL(/[?&]order=/)
    const dialog = page.getByRole('dialog').first()
    await expect(dialog).toBeVisible()
    // The order has been read (its number is in the dialog) before Esc: the close is the same on every run.
    await expect(dialog.getByText(orderRef).first()).toBeVisible()
    await expect(dialog).toBeFocused()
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

  test.describe('Batches tab (O12, O14c/d)', () => {
    const reseed = () => execFileSync('zsh', [STACK, 'reseed', '--scenario', 'picking'], { stdio: 'pipe', timeout: 180_000 })
    // Each test starts on the picking seed and frees its 4 shipments (PL-0912 cancelled through the API, as a person on
    // another screen would); the last one leaves the seed as the tests after it expect.
    test.beforeEach(reseed)
    test.afterAll(reseed)

    /** Opens the Batches tab and answers the API's base as the page reaches it (its own list read, up to `/api/`). */
    async function openBatches(page: Page): Promise<string> {
      const read = page.waitForResponse((r) => /\/api\/fulfillment\/pick-batches\?status=OPEN,PICKING/.test(r.url()))
      await open(page, '?status=batches')
      const url = (await read).url()
      return url.slice(0, url.indexOf('/api/'))
    }

    /** A call to the local API from inside the page (its session), as another screen would make it. */
    async function api<T>(page: Page, origin: string, method: string, path: string, body?: unknown): Promise<T> {
      return page.evaluate(async ({ url, method, body }) => {
        const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
        return res.json()
      }, { url: `${origin}${path}`, method, body })
    }

    async function freePl0912(page: Page, origin: string) {
      const list = await api<{ rows: { id: string; code: string; version: number }[] }>(page, origin, 'GET', '/api/fulfillment/pick-batches?status=OPEN,PICKING&limit=200')
      const pl = list.rows.find((b) => b.code === 'PL-0912')
      expect(pl, 'the picking seed has PL-0912 open').toBeTruthy()
      await api(page, origin, 'POST', `/api/fulfillment/pick-batches/${pl!.id}/cancel`, { version: pl!.version })
    }

    test('the list: PL-0912 open, chips with counts; New batch shows its shipments as taken; Esc returns focus', async ({ page }) => {
      await openBatches(page)
      const row = page.getByRole('row').filter({ hasText: 'PL-0912' })
      await expect(row).toBeVisible()
      await expect(row.locator('[col-id="status"]')).toHaveText('Open')
      await expect(row.getByText('Pick to pile')).toBeVisible()
      await expect(row.getByText('Nobody yet')).toBeVisible()
      await expect(row.getByRole('button', { name: 'Open batch PL-0912' })).toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByRole('button', { name: /^Open \+ picking/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(tab(page, 'Batches').locator('.nds-tab-count')).toHaveText('1')
      await expect(page.getByText('Newest first')).toBeVisible()

      await page.getByRole('button', { name: /^Cancelled/ }).click()
      await expect(page.getByText('No batch here')).toBeVisible()
      await page.getByRole('button', { name: /^All/ }).click()
      await expect(page.getByRole('row').filter({ hasText: 'PL-0912' })).toBeVisible()

      const opener = page.getByRole('button', { name: 'New batch' }).first()
      await opener.click()
      const dialog = page.getByRole('dialog', { name: 'New batch' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText('Already in open batch PL-0912').first()).toBeVisible()
      await expect(dialog.getByText('0 of 0 free shipments ticked · a batch holds up to 500')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Create batch' })).toHaveAttribute('aria-disabled', 'true')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(opener).toBeFocused()
    })

    test('New batch: untick one, the suggested mode follows; type a note then click Create — keyed POST, toast, row', async ({ page }) => {
      const origin = await openBatches(page)
      await freePl0912(page, origin)
      await page.getByRole('button', { name: 'Refresh' }).click()
      await expect(page.getByText('No batch here')).toBeVisible()
      await page.getByRole('button', { name: 'New batch' }).first().click()
      const dialog = page.getByRole('dialog', { name: 'New batch' })
      await expect(dialog.getByText('4 of 4 free shipments ticked · a batch holds up to 500')).toBeVisible()
      await expect(dialog.getByText(/^Suggested: Pick (to pile|by order) — \d of 4 have one line/)).toBeVisible()
      await dialog.getByRole('checkbox').first().click()
      await expect(dialog.getByText('3 of 4 free shipments ticked · a batch holds up to 500')).toBeVisible()
      await dialog.getByRole('radio', { name: 'Pick by order' }).click()
      await expect(dialog.getByRole('radio', { name: 'Pick by order' })).toHaveAttribute('aria-checked', 'true')
      await dialog.getByPlaceholder('Optional, for the picker').fill('Fragile first')
      const post = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/fulfillment\/pick-batches$/.test(r.url()))
      await dialog.getByRole('button', { name: 'Create batch (3 shipments)' }).click()
      const request = await post
      expect(request.headers()['idempotency-key']).toBeTruthy()
      expect(request.postDataJSON()).toMatchObject({ mode: 'ORDER', notes: 'Fragile first' })
      expect(request.postDataJSON().shipmentIds).toHaveLength(3)
      await expect(page.getByText(/^B-\d{6}-\d{2} created · 3 shipments$/)).toBeVisible()
      await expect(dialog).toBeHidden()
      const row = page.getByRole('row').filter({ hasText: /B-\d{6}-\d{2}/ })
      await expect(row).toBeVisible()
      await expect(row.getByText('Pick by order')).toBeVisible()
      await expect(tab(page, 'Batches').locator('.nds-tab-count')).toHaveText('1')
    })

    test('New batch: a gateway 503 → "Not sure if the batch was made", the modal stays, the list reads again; pressing again sends the same key', async ({ page, fences }) => {
      fences.allowConsoleError(/status of 503/)
      const origin = await openBatches(page)
      await freePl0912(page, origin)
      await page.getByRole('button', { name: 'Refresh' }).click()
      await expect(page.getByText('No batch here')).toBeVisible()
      const keys: string[] = []
      await page.route(/\/api\/fulfillment\/pick-batches$/, async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        keys.push(route.request().headers()['idempotency-key'] ?? '')
        // The first attempt dies at the gateway (outcome unknown); the second reaches the API.
        return keys.length === 1 ? route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' }) : route.continue()
      })
      await page.getByRole('button', { name: 'New batch' }).first().click()
      const dialog = page.getByRole('dialog', { name: 'New batch' })
      await expect(dialog.getByText('4 of 4 free shipments ticked · a batch holds up to 500')).toBeVisible()
      const reread = page.waitForResponse((r) => /\/api\/fulfillment\/pick-batches\?status=OPEN,PICKING/.test(r.url()))
      await dialog.getByRole('button', { name: 'Create batch (4 shipments)' }).click()
      await expect(dialog.getByText('Not sure if the batch was made')).toBeVisible()
      await expect(dialog.getByText('Pressing again cannot make two.')).toBeVisible()
      await expect(dialog.getByText(/Nothing was created/)).toHaveCount(0)
      await reread
      await dialog.getByRole('button', { name: 'Create batch (4 shipments)' }).click()
      await expect(page.getByText(/^B-\d{6}-\d{2} created · 4 shipments$/)).toBeVisible()
      await expect(dialog).toBeHidden()
      expect(keys).toHaveLength(2)
      expect(keys[0]).toBeTruthy()
      expect(keys[1]).toBe(keys[0])
    })

    test('dark: a shipment taken meanwhile → "The batch was not created" over New batch (O14d); Create with the other 3', async ({ page, fences }) => {
      fences.allowConsoleError(/status of 409/)
      await theme(page, 'dark')
      const origin = await openBatches(page)
      await expectTheme(page, 'dark')
      await freePl0912(page, origin)
      await page.getByRole('button', { name: 'Refresh' }).click()
      await page.getByRole('button', { name: 'New batch' }).first().click()
      const dialog = page.getByRole('dialog', { name: 'New batch' })
      await expect(dialog.getByText('4 of 4 free shipments ticked · a batch holds up to 500')).toBeVisible()
      // Someone else batches one of them between the read and the click.
      const toPick = await api<{ warehouses: { warehouseId: string; shipments: { shipmentId: string; orderRef: string }[] }[] }>(page, origin, 'GET', '/api/fulfillment/pick-list?status=DRAFT,READY_TO_PICK&limit=500')
      const wh = toPick.warehouses.find((w) => w.warehouseId)!
      const taken = wh.shipments[0]!
      await api(page, origin, 'POST', '/api/fulfillment/pick-batches', { warehouseId: wh.warehouseId, shipmentIds: [taken.shipmentId] })
      // The page reads again (as it does every minute and on focus): the ticks are the person's, so the count stays 4 and
      // the taken one only gains its tag. Waiting for that read makes the click below the same on every run.
      const reread = page.waitForResponse((r) => /\/api\/fulfillment\/pick-list\?/.test(r.url()) && r.request().method() === 'GET')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await reread
      const takenRow = dialog.getByRole('listitem').filter({ hasText: taken.orderRef })
      await expect(takenRow.getByText(/^Already in open batch B-\d{6}-\d{2}$/)).toBeVisible()
      await expect(dialog.getByText('4 of 4 free shipments ticked · a batch holds up to 500')).toBeVisible()
      await expect(takenRow.getByRole('checkbox')).toBeChecked()
      await dialog.getByRole('button', { name: 'Create batch (4 shipments)' }).click()
      const refused = page.getByRole('dialog', { name: 'The batch was not created' })
      await expect(refused).toBeVisible()
      await expect(refused.getByText('1 of 4 shipments cannot join a batch right now.')).toBeVisible()
      await expect(refused.getByText(`${taken.orderRef}`)).toBeVisible()
      await expect(refused.getByText(/This shipment is already in another open batch\./)).toBeVisible()
      await expectTheme(page, 'dark')
      expect(await refused.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgb(255, 255, 255)')
      await refused.getByRole('button', { name: 'Create with the other 3' }).click()
      await expect(page.getByText(/^B-\d{6}-\d{2} created · 3 shipments$/)).toBeVisible()
      await expect(refused).toBeHidden()
      await expect(dialog).toBeHidden()
      await expect(tab(page, 'Batches').locator('.nds-tab-count')).toHaveText('2')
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
