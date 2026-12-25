/**
 * Outbound v2 — Pick lists (ov2/pick-list-v2, ov2/pick-batches, ov2/pick-batch-detail; boards O11PickLists,
 * O11PickListsPhone, O12Batches, O13Batch, O13BatchPhone, O13bAutoGroup, O14EmptyCap). Real clicks
 * on the local stack. Independent of run order (a full outbound run changes the shared data in other specs): every
 * describe reseeds the `--scenario picking` seed itself (stack.sh reseed: the local nexus_ov2_test only; PL-0912 OPEN,
 * 4 shipments to pick) — beforeAll where its tests only read, beforeEach where a test writes — so no test relies on
 * rows another spec or test left, and none runs on an empty list and turns green doing nothing.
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

/** The picking seed, fresh: PL-0912 OPEN with its 4 shipments, nothing picked. */
function reseed() {
  if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through the worktree's stack.sh`)
  execFileSync('zsh', [STACK, 'reseed', '--scenario', 'picking'], { stdio: 'pipe', timeout: 180_000 })
}

test.describe('Pick lists @outbound', () => {
  // ── Reads only: one fresh seed for the describe ──
  test.describe('the walk (reads only)', () => {
    test.beforeAll(reseed)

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
      await expect(page.locator('.ag-row-selected')).toHaveCount(0)
      await expect(page.locator('.nds-grid-sheet-status-live')).toHaveText(/^\d+ rows?$/)
      await page.getByRole('button', { name: `Hide the shipments for ${sku}` }).click()
      await expect(list).toBeHidden()
    })

    test('j / k walk the bins and skip an open row\'s shipments; columns do not sort', async ({ page }) => {
      await open(page)
      await toPickRows(page)
      await page.getByRole('button', { name: /^Show the shipments for / }).first().click()
      await expect(page.getByRole('list', { name: /^Shipments for / })).toBeVisible()
      await page.getByRole('gridcell', { name: 'A-03-1', exact: true }).click()
      await page.keyboard.press('j')
      await expect(page.getByRole('gridcell', { name: 'A-03-2', exact: true })).toBeFocused()
      await page.keyboard.press('k')
      await expect(page.getByRole('gridcell', { name: 'A-03-1', exact: true })).toBeFocused()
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
      await expect(page.locator('.ag-row-selected')).toHaveCount(0)
      await expect(page.locator('.nds-grid-sheet-status-live')).toHaveText('1 row')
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
        await expect(page.locator('.nds-grid-pager .info, button.nds-grid-sheet-help, [aria-label^="Keys:"]')).toHaveCount(0)
        const scan = page.getByLabel('Scan a SKU or bin to tick it')
        await scan.fill('MOSS-BOOT-BRN-43')
        await scan.press('Enter')
        await expect(page.getByText('MOSS-BOOT-BRN-43 is not on this list. Put it back.')).toBeVisible()

        // Visual pass: the progress ring (CountMeter) says the bins ticked; the units in the basket under it.
        const progress = page.getByRole('meter', { name: 'Bins ticked' })
        await expect(progress).toHaveAttribute('aria-valuetext', /^0 of \d+ bins ticked$/)
        await expect(page.getByText(/^0 of \d+ units? in the basket$/)).toBeVisible()
        await scan.fill('GALE-JKT-BLK-M')
        await scan.press('Enter')
        await expect(page.getByText(/^Ticked GALE-JKT-BLK-M · 1 from A-03-1$/)).toBeVisible()
        await expect(progress).toHaveAttribute('aria-valuetext', /^1 of \d+ bins ticked$/)
        await page.getByRole('button', { name: 'Picked', exact: true }).click()
        await expect(progress).toHaveAttribute('aria-valuetext', /^2 of \d+ bins ticked$/)
        await expect(page.getByRole('button', { name: /^Mark all \d+ picked$/ })).toBeVisible()
      })
    })
  })

  // ── Every test here writes: each starts on a fresh seed ──
  test.describe('Batches tab (O12, O13, O13b, O14c/d/e)', () => {
    // A test that needs free shipments cancels PL-0912 through the API, as a person on another screen would.
    test.beforeEach(reseed)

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

    /**
     * Frees PL-0912's shipments and reads the page again, waiting for BOTH reads: New batch ticks the free shipments
     * once, when it opens, so it must open on the To pick read that already has them free.
     */
    async function freeAndRead(page: Page, origin: string) {
      await freePl0912(page, origin)
      const toPick = page.waitForResponse((r) => /\/api\/fulfillment\/pick-list\?status=DRAFT/.test(r.url()) && r.ok())
      const batches = page.waitForResponse((r) => /\/api\/fulfillment\/pick-batches\?status=OPEN,PICKING&limit=50/.test(r.url()) && r.ok())
      await page.getByRole('button', { name: 'Refresh' }).click()
      await Promise.all([toPick, batches])
      await expect(page.getByText('No batch here')).toBeVisible()
    }

    test('the list: PL-0912 open, chips with counts; New batch shows its shipments as taken; Esc returns focus', async ({ page }) => {
      await openBatches(page)
      const row = page.getByRole('row').filter({ hasText: 'PL-0912' })
      await expect(row).toBeVisible()
      await expect(row.locator('[col-id="status"]')).toHaveText('Open')
      await expect(row.getByText('Pick to pile')).toBeVisible()
      await expect(row.getByText('Nobody yet')).toBeVisible()
      await expect(row.getByRole('button', { name: 'Open PL-0912' })).not.toHaveAttribute('aria-disabled')
      await expect(row.getByRole('button', { name: 'Open batch PL-0912' })).toHaveText('PL-0912')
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
      await freeAndRead(page, origin)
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
      await freeAndRead(page, origin)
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
      await freeAndRead(page, origin)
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

    // ── One batch (O13, O13p, O13b, O14e) ──

    async function pl0912(page: Page, origin: string) {
      const list = await api<{ rows: { id: string; code: string; version: number }[] }>(page, origin, 'GET', '/api/fulfillment/pick-batches?status=OPEN,PICKING&limit=200')
      const pl = list.rows.find((b) => b.code === 'PL-0912')
      expect(pl, 'the picking seed has PL-0912 open').toBeTruthy()
      return pl!
    }

    /** Opens PL-0912 from the Batches tab with a real click on Open; the dialog has read the batch. */
    async function openPl0912(page: Page) {
      const origin = await openBatches(page)
      const opener = page.getByRole('row').filter({ hasText: 'PL-0912' }).getByRole('button', { name: 'Open PL-0912' })
      await opener.click()
      await expect(page).toHaveURL(/[?&]batch=/)
      const dialog = page.getByRole('dialog', { name: 'Batch PL-0912' })
      await expect(dialog.getByLabel(/^IT-MAIN · Pick to pile · 4 shipments · \d+ units$/)).toBeVisible()
      return { origin, opener, dialog }
    }

    test('O13: Open shows the batch (Pile, Per order saves the mode), J / K walk the open batches, Esc returns focus to Open', async ({ page }) => {
      const { origin, opener, dialog } = await openPl0912(page)
      await expect(dialog.getByText('Open', { exact: true })).toBeVisible()
      await expect(dialog.getByRole('tab', { name: /^Pile/ })).toHaveAttribute('aria-selected', 'true')
      await expect(dialog.getByText(/^0 of \d+ rows ticked on this screen \(ticks are a walking aid, not saved\)$/)).toBeVisible()
      await expect(dialog.getByRole('textbox', { name: 'Notes' })).toHaveValue('Morning wave')
      await expect(dialog.getByRole('button', { name: 'Mark 4 shipments picked' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Start picking' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Print' })).not.toHaveAttribute('aria-disabled', 'true')
      // A tap on a pile row ticks it (a walking aid: nothing is sent).
      await dialog.getByRole('row').nth(1).getByRole('gridcell').nth(2).click()
      await expect(dialog.getByText(/^1 of \d+ rows ticked on this screen/)).toBeVisible()

      const patch = page.waitForRequest((r) => r.method() === 'PATCH' && /\/api\/fulfillment\/pick-batches\/[^/?]+$/.test(r.url()))
      await dialog.getByRole('tab', { name: /^Per order/ }).click()
      expect((await patch).postDataJSON()).toMatchObject({ mode: 'ORDER', version: expect.any(Number) })
      await expect(dialog.getByLabel(/^IT-MAIN · Pick by order · 4 shipments/)).toBeVisible()
      await expect(dialog.getByRole('button', { name: /^Remove .+ from the batch$/ })).toHaveCount(4)

      // A second open batch (one shipment taken out of PL-0912 into its own): J / K move between them.
      const pl = await pl0912(page, origin)
      const one = await api<{ orders: { shipmentId: string }[] }>(page, origin, 'GET', `/api/fulfillment/pick-batches/${pl.id}`)
      const out = one.orders[0]!.shipmentId
      await api(page, origin, 'POST', `/api/fulfillment/pick-batches/${pl.id}/remove`, { shipmentIds: [out], version: pl.version })
      await api(page, origin, 'POST', '/api/fulfillment/pick-batches', { warehouseId: (await api<{ batch: { warehouseId: string } }>(page, origin, 'GET', `/api/fulfillment/pick-batches/${pl.id}`)).batch.warehouseId, shipmentIds: [out] })
      const reread = page.waitForResponse((r) => /\/api\/fulfillment\/pick-batches\?status=OPEN,PICKING&limit=200/.test(r.url()))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await reread
      await expect(dialog.getByLabel(/^IT-MAIN · Pick by order · 3 shipments/)).toBeVisible()
      await expect(dialog.getByText(/^2 of 2$/)).toBeVisible()
      await dialog.focus()
      await expect(page.getByRole('group', { name: 'Move between open batches' })).toBeVisible()
      await page.keyboard.press('k')
      await expect(page.getByRole('dialog', { name: /^Batch B-\d{6}-\d{2}$/ })).toBeVisible()
      await expect(page.getByText(/^1 of 2$/)).toBeVisible()
      await page.keyboard.press('j')
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(page).not.toHaveURL(/[?&]batch=/)
      await expect(opener).toBeFocused()
    })

    test('O13: picker and Start picking save with the version; a batch changed meanwhile → "This batch changed since you opened it", read again', async ({ page, fences }) => {
      fences.allowConsoleError(/status of 409/)
      const { origin, dialog } = await openPl0912(page)
      const picker = dialog.getByRole('combobox', { name: 'Picker' })
      const me = (await picker.locator('option').nth(1).textContent())!.trim()
      const patch = page.waitForRequest((r) => r.method() === 'PATCH')
      await picker.selectOption({ index: 1 })
      expect((await patch).postDataJSON()).toMatchObject({ assignedToUserId: expect.any(String), version: expect.any(Number) })
      await expect(page.getByText(`Batch given to ${me}`)).toBeVisible()

      // Someone else starts it on another screen; this dialog still holds the old version (old state), then the click.
      const pl = await pl0912(page, origin)
      await api(page, origin, 'PATCH', `/api/fulfillment/pick-batches/${pl.id}`, { version: pl.version, status: 'PICKING' })
      const refused = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.status() === 409)
      await dialog.getByRole('button', { name: 'Start picking' }).click()
      await refused
      await expect(dialog.getByText('This batch changed since you opened it')).toBeVisible()
      await expect(dialog.getByText('Someone else saved it (it is Picking now). Nothing of yours was saved. Read it again, then try once more.')).toBeVisible()
      // The batch was read again: it shows Picking and Start picking is gone.
      await expect(dialog.getByText('Picking', { exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Start picking' })).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Read again' }).click()
      await expect(dialog.getByText('This batch changed since you opened it')).toHaveCount(0)
    })

    test('dark: Cancel batch asks first (stacked, dark), Keep batch keeps it; Cancel batch frees its shipments', async ({ page }) => {
      await theme(page, 'dark')
      const { dialog } = await openPl0912(page)
      await expectTheme(page, 'dark')
      await dialog.getByRole('button', { name: 'Cancel batch' }).click()
      const ask = page.getByRole('dialog', { name: 'Cancel batch PL-0912?' })
      await expect(ask).toBeVisible()
      await expect(ask.getByText('Its 4 shipments go back to To pick. Nothing is picked or moved.')).toBeVisible()
      await expect(ask.getByText('A cancelled batch stays in the list as Cancelled. Its shipments can join a new batch.')).toBeVisible()
      expect(await ask.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgb(255, 255, 255)')
      await page.keyboard.press('Escape')
      await expect(ask).toBeHidden()
      await expect(dialog).toBeVisible()
      // The confirm's way back is "Keep batch" (lead ruling 2026-12-11: never "Cancel" beside "Cancel batch").
      await dialog.getByRole('button', { name: 'Cancel batch' }).click()
      await expect(ask.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)
      await ask.getByRole('button', { name: 'Keep batch', exact: true }).click()
      await expect(ask).toBeHidden()
      await expect(dialog.getByRole('button', { name: 'Mark 4 shipments picked' })).toBeVisible()
      await dialog.getByRole('button', { name: 'Cancel batch' }).click()
      const post = page.waitForRequest((r) => r.method() === 'POST' && /\/pick-batches\/[^/]+\/cancel$/.test(r.url()))
      await ask.getByRole('button', { name: 'Cancel batch' }).click()
      const request = await post
      expect(request.headers()['idempotency-key']).toBeTruthy()
      expect(request.postDataJSON()).toEqual({ version: expect.any(Number) })
      await expect(page.getByText('PL-0912 cancelled · 4 shipments back on To pick')).toBeVisible()
      await expect(ask).toBeHidden()
      await expect(dialog.getByText('This batch was cancelled. Its shipments went back to To pick.')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Close' }).last()).toBeVisible()
      await expect(dialog.getByRole('button', { name: /^Mark \d+ shipments? picked$/ })).toHaveCount(0)
    })

    test('Picker: the team read fills the list; a failed read says so, Try again or the short list (never an empty list)', async ({ page, fences }) => {
      fences.allowConsoleError(/status of 503/)
      let fail = true
      await page.route(/\/api\/fulfillment\/pick-batches\/pickers$/, async (route) => {
        if (fail) return route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' })
        const real = await route.fetch()
        const body = await real.json() as { pickers: unknown[]; total: number }
        // The list was cut: the screen says how many it shows of how many.
        return route.fulfill({ response: real, json: { ...body, total: body.pickers.length + 600 } })
      })
      const { dialog } = await openPl0912(page)
      const picker = dialog.getByRole('combobox', { name: 'Picker' })
      await expect(dialog.getByText('The team could not be read: Nexus answered 503.')).toBeVisible()
      await expect(picker).toBeDisabled()
      await expect(dialog.getByText('The team could not be read', { exact: true })).toBeVisible()
      await expect(picker.locator('option')).toHaveText(['Nobody yet'])

      // The short list: the signed-in person (and the current picker) without waiting for the team.
      await dialog.getByRole('button', { name: 'Use the short list' }).click()
      await expect(picker).toBeEnabled()
      await expect(dialog.getByText('The team could not be read: only you and the current picker are offered.')).toBeVisible()
      expect(await picker.locator('option').count()).toBe(2)

      // Try again reads the team: everyone by name, and the cut said.
      fail = false
      await dialog.getByRole('button', { name: 'Try again' }).click()
      await expect(dialog.getByText(/^Showing the first \d+ of \d+ people, by name\.$/)).toBeVisible()
      await expect(dialog.getByText(/The team could not be read/)).toHaveCount(0)
      await expect(picker.locator('option').first()).toHaveText('Nobody yet')
      expect(await picker.locator('option').count()).toBeGreaterThan(1)
    })

    test('Notes: type then click Save note → PATCH {version, notes}; a 503 says not sure, keeps the text, holds Save until the re-read', async ({ page, fences }) => {
      fences.allowConsoleError(/status of 503/)
      const { dialog } = await openPl0912(page)
      const notes = dialog.getByRole('textbox', { name: 'Notes' })
      const save = dialog.getByRole('button', { name: 'Save note' })
      await expect(save).toHaveAttribute('aria-disabled', 'true')
      await notes.fill('Use the trolley')
      await expect(dialog.getByText('Not saved yet.')).toBeVisible()

      let first = true
      await page.route(/\/api\/fulfillment\/pick-batches\/[^/?]+$/, async (route) => {
        if (route.request().method() !== 'PATCH' || !first) return route.continue()
        first = false
        return route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' })
      })
      const reread = page.waitForResponse((r) => r.request().method() === 'GET' && /\/api\/fulfillment\/pick-batches\/[^/?]+$/.test(r.url()))
      await save.click()
      await expect(dialog.getByText('Not sure if the change was saved')).toBeVisible()
      await reread
      // Nothing was saved (the 503 never reached the API): the text is still there and Save works again.
      await expect(notes).toHaveValue('Use the trolley')
      await expect(save).not.toHaveAttribute('aria-disabled', 'true')
      const patch = page.waitForRequest((r) => r.method() === 'PATCH')
      await save.click()
      expect((await patch).postDataJSON()).toEqual({ version: expect.any(Number), notes: 'Use the trolley' })
      await expect(page.getByText('Note saved')).toBeVisible()
      await expect(notes).toHaveValue('Use the trolley')
      await expect(save).toHaveAttribute('aria-disabled', 'true')
    })

    test('On hold: a held shipment shows its tag and hold note, and the banner says Mark picked skips it', async ({ page }) => {
      let held = ''
      await page.route(/\/api\/fulfillment\/pick-batches\/[^/?]+$/, async (route) => {
        if (route.request().method() !== 'GET') return route.continue()
        const real = await route.fetch()
        const body = await real.json() as { orders: { orderRef: string; held?: boolean; heldReason?: string | null }[] }
        if (body.orders?.[0]) { body.orders[0].held = true; body.orders[0].heldReason = 'Address check'; held = body.orders[0].orderRef }
        return route.fulfill({ response: real, json: body })
      })
      const read = page.waitForResponse((r) => /\/api\/fulfillment\/pick-batches\?status=OPEN,PICKING/.test(r.url()))
      await open(page, '?status=batches')
      await read
      await page.getByRole('row').filter({ hasText: 'PL-0912' }).getByRole('button', { name: 'Open PL-0912' }).click()
      const dialog = page.getByRole('dialog', { name: 'Batch PL-0912' })
      await expect(dialog.getByLabel(/^IT-MAIN · Pick to pile · 4 shipments · \d+ units · 1 on hold$/)).toBeVisible()
      await expect(dialog.getByText('1 shipment on hold: Mark picked skips it')).toBeVisible()
      await expect(dialog.getByText(`${held} — Hold note: Address check`)).toBeVisible()
      await expect(dialog.getByText('1 shipment on hold is skipped')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Mark 3 shipments picked' })).toBeVisible()
      await dialog.getByRole('tab', { name: /^Per order/ }).click()
      await expect(dialog.getByText('On hold', { exact: true })).toBeVisible()
      await expect(dialog.getByText('Hold note: Address check. Mark picked skips it until the hold is released.')).toBeVisible()
    })

    test('Print prints the batch\'s own sheet (facts, the walk with tick boxes), nothing else of the page', async ({ page }) => {
      // The browser's print dialog cannot be driven: window.print is replaced by a recorder; the paper is the print media.
      await page.addInitScript(() => {
        const w = window as unknown as { printed: number; print: () => void }
        w.printed = 0
        w.print = () => { w.printed += 1 }
      })
      const { dialog } = await openPl0912(page)
      await dialog.getByRole('button', { name: 'Print' }).click()
      await expect.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1)
      expect(await page.evaluate(() => document.body.hasAttribute('data-print-sheet'))).toBe(true)
      await page.emulateMedia({ media: 'print' })
      await expect(page.getByRole('heading', { level: 1, name: 'Batch PL-0912' })).toBeVisible()
      await expect(page.getByText('Morning wave').last()).toBeVisible()
      await expect(page.getByText('Done', { exact: true })).toBeVisible()
      await expect(dialog).toBeHidden()
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
      await page.emulateMedia({ media: 'screen' })
      expect(await page.evaluate(() => document.body.hasAttribute('data-print-sheet'))).toBe(false)
      await expect(dialog).toBeVisible()
      await expect(page.getByText('Done', { exact: true })).toHaveCount(0)
    })

    test('O14e: a shipment picked meanwhile is skipped — "PL-0912: 3 shipments picked, 1 skipped" with its reason, the batch shows Picked', async ({ page }) => {
      const { origin, dialog } = await openPl0912(page)
      const pl = await pl0912(page, origin)
      const one = await api<{ orders: { shipmentId: string; orderRef: string }[] }>(page, origin, 'GET', `/api/fulfillment/pick-batches/${pl.id}`)
      const early = one.orders[0]!
      // Picked on its own from the pick list, after this dialog read the batch (old state).
      await api(page, origin, 'POST', `/api/fulfillment/pick-list/${early.shipmentId}/picked`, {})
      await dialog.getByRole('button', { name: 'Mark 4 shipments picked' }).click()
      await expect(dialog.getByText('PL-0912: 3 shipments picked, 1 skipped')).toBeVisible()
      await expect(dialog.getByText(`${early.orderRef} — already picked: only a shipment not picked yet is marked.`)).toBeVisible()
      await expect(dialog.getByText('This batch is picked. Its shipments wait on Pack.')).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'Open Pack' })).toBeVisible()
      await expect(dialog.getByText('Picked', { exact: true }).first()).toBeVisible()
    })

    test('Mark batch picked: a gateway 503 → "not sure", the same key and body go again → all picked, the dialog closes', async ({ page, fences }) => {
      fences.allowConsoleError(/status of 503/)
      const { dialog } = await openPl0912(page)
      const sent: { key: string; body: string }[] = []
      await page.route(/\/api\/fulfillment\/pick-batches\/[^/]+\/picked$/, async (route) => {
        sent.push({ key: route.request().headers()['idempotency-key'] ?? '', body: route.request().postData() ?? '' })
        return sent.length === 1 ? route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' }) : route.continue()
      })
      await dialog.getByRole('button', { name: 'Mark 4 shipments picked' }).click()
      await expect(dialog.getByText('Not sure if the batch was marked picked')).toBeVisible()
      await expect(dialog.getByText('Pressing again cannot do it twice.')).toBeVisible()
      await dialog.getByRole('button', { name: 'Mark 4 shipments picked' }).click()
      await expect(page.getByText('PL-0912: 4 shipments picked')).toBeVisible()
      await expect(dialog).toBeHidden()
      expect(sent).toHaveLength(2)
      expect(sent[1]).toEqual(sent[0])
      expect(sent[0]!.key).toBeTruthy()
    })

    test('Per order: Remove from batch takes one shipment back to To pick (keyed)', async ({ page }) => {
      const { dialog } = await openPl0912(page)
      await dialog.getByRole('tab', { name: /^Per order/ }).click()
      const first = dialog.getByRole('button', { name: /^Remove .+ from the batch$/ }).first()
      const ref = (await first.getAttribute('aria-label'))!.replace(/^Remove (.+) from the batch$/, '$1')
      const post = page.waitForRequest((r) => r.method() === 'POST' && /\/pick-batches\/[^/]+\/remove$/.test(r.url()))
      await first.click()
      const request = await post
      expect(request.headers()['idempotency-key']).toBeTruthy()
      expect(request.postDataJSON()).toMatchObject({ shipmentIds: [expect.any(String)], version: expect.any(Number) })
      await expect(page.getByText(`${ref} left the batch; it is back on To pick`)).toBeVisible()
      await expect(dialog.getByLabel(/^IT-MAIN · Pick by order · 3 shipments/)).toBeVisible()
    })

    test('O13b: Batches by order shape from To pick — groups by lines, Buy + print labels held, untick one, Create 1 batch', async ({ page }) => {
      const origin = await openBatches(page)
      await freePl0912(page, origin)
      await open(page)
      await toPickRows(page)
      await page.getByRole('button', { name: 'Batches by order shape' }).click()
      const dialog = page.getByRole('dialog', { name: 'Batches by order shape' })
      await expect(dialog.getByText('The free shipments on To pick (IT-MAIN), split by how many lines they have.')).toBeVisible()
      await expect(dialog.getByText('Shipments already in an open batch are left out.')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Buy + print labels for the batch' })).toHaveAttribute('aria-disabled', 'true')
      await expect(dialog.getByRole('link', { name: 'After picking: bulk Buy labels in Shipments' })).toBeVisible()
      const single = dialog.getByRole('region', { name: 'One line each: labels first' })
      const multi = dialog.getByRole('region', { name: 'Several lines: pick by order' })
      const singles = await single.getByRole('listitem').count()
      const multis = await multi.getByRole('listitem').count()
      expect(singles + multis, 'the 4 freed shipments are on To pick').toBe(4)
      // The group to keep is one with shipments; the other is unticked (or has none).
      const keep = singles > 0 ? single : multi
      const drop = singles > 0 ? multi : single
      if ((await drop.getByRole('listitem').count()) > 0) {
        await expect(dialog.getByRole('button', { name: 'Create 2 batches' })).toBeVisible()
        await drop.getByRole('checkbox').click()
      }
      const post = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/fulfillment\/pick-batches$/.test(r.url()))
      await dialog.getByRole('button', { name: 'Create 1 batch' }).click()
      const request = await post
      expect(request.headers()['idempotency-key']).toBeTruthy()
      expect(request.postDataJSON()).toMatchObject({ mode: keep === single ? 'PILE' : 'ORDER' })
      expect(request.postDataJSON().shipmentIds).toHaveLength(keep === single ? singles : multis)
      await expect(page.getByText(/^B-\d{6}-\d{2} created$/)).toBeVisible()
      await expect(dialog).toBeHidden()
      await expect(tab(page, 'Batches')).toHaveAttribute('aria-selected', 'true')
    })

    test.describe('phone (O13p)', () => {
      test.use({ viewport: PHONE })

      test('the batch as the floor walk: type a SKU then Enter ticks it; Cancel asks first; no key hint', async ({ page }) => {
        // The phone has no Batches list (O13p opens from its address): the API's base comes from the pick list read.
        const read = page.waitForResponse((r) => /\/api\/fulfillment\/pick-list\?/.test(r.url()))
        await open(page)
        const url = (await read).url()
        const pl = await pl0912(page, url.slice(0, url.indexOf('/api/')))
        // Board O13p: the phone's floor walk is titled by the batch code, not the page name.
        expect((await page.goto(`${PAGE}?status=batches&batch=${pl.id}`))?.status()).toBe(200)
        await expect(page.getByRole('heading', { name: 'PL-0912' }).first()).toBeVisible()
        await expect(page.getByText('Pick to pile · Nobody yet')).toBeVisible()
        await expect(page.locator('[aria-label^="Keys:"]')).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Mark batch picked' })).toBeVisible()
        // Visual pass: the progress ring (CountMeter) says the bins ticked; the units in the basket under it.
        const progress = page.getByRole('meter', { name: 'Bins ticked' })
        await expect(progress).toHaveAttribute('aria-valuetext', /^0 of \d+ bins ticked$/)
        await expect(page.getByText(/^0 of \d+ units? in the basket$/)).toBeVisible()
        const scan = page.getByLabel('Scan a SKU or bin to tick it')
        await scan.fill('GALE-JKT-BLK-M')
        await scan.press('Enter')
        await expect(page.getByText(/^Ticked GALE-JKT-BLK-M · \d+ from /)).toBeVisible()
        await expect(progress).toHaveAttribute('aria-valuetext', /^1 of \d+ bins ticked$/)
        await page.getByRole('button', { name: 'Cancel', exact: true }).click()
        const ask = page.getByRole('dialog', { name: 'Cancel batch PL-0912?' })
        await expect(ask).toBeVisible()
        await ask.getByRole('button', { name: 'Keep batch', exact: true }).click()
        await expect(ask).toBeHidden()
        await expect(progress).toHaveAttribute('aria-valuetext', /^1 of \d+ bins ticked$/)
      })
    })
  })

  test.describe('Mark all (writes)', () => {
    test.beforeAll(reseed)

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
      // Board O14: shipments were picked today, so the empty To pick is earned: "All picked · n today", its way on Pack.
      await expect(page.getByRole('heading', { name: /^All picked · \d+ today$/ })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Open Pack' })).toHaveAttribute('href', /\/fulfillment\/outbound\/pack/)
      await expect(tab(page, 'To pick').locator('.nds-tab-count')).toHaveText('0')
      await tab(page, 'Picked').click()
      await expect(page.getByRole('row').filter({ hasText: 'PL-0912' }).or(page.getByRole('button', { name: /^Show the shipments for / })).first()).toBeVisible()
      await expect(page.getByRole('button', { name: /^Mark all/ })).toHaveCount(0)
    })
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})
