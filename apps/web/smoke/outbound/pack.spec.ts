/**
 * Outbound v2 — Pack home (ov2/pack-home; boards O15aPackHome, O15aPackHomePhone). Real clicks on the local stack.
 * Every describe reseeds `--scenario picking` (stack.sh reseed: the local nexus_ov2_test only; PL-0912's 4 parcels to
 * pick) and marks those parcels picked through the API, so Next to pack has rows of its own and never runs empty.
 * Bulk rates are answered here (page.route): no carrier is ever asked.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3201 npx playwright test -c smoke/outbound.config.ts smoke/outbound/pack.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/pack')
const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')

interface PickedRow { shipmentId: string; orderRef: string; items: { sku: string }[] }

function reseed() {
  if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through the worktree's stack.sh`)
  execFileSync('zsh', [STACK, 'reseed', '--scenario', 'picking'], { stdio: 'pipe', timeout: 180_000 })
}

/** A call to the local API from inside the page (its session), as another screen would make it. */
async function api<T>(page: Page, origin: string, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(async ({ url, method, body }) => {
    const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
    return res.json()
  }, { url: `${origin}${path}`, method, body })
}

/** Rates as a carrier would answer: the first parcel the rule's service, every other one no rate. */
async function answerRates(page: Page) {
  await page.route(/\/api\/fulfillment\/shipments\/bulk-rates$/, async (route) => {
    const ids = (route.request().postDataJSON() as { ids: string[] }).ids
    const results = ids.map((id, i) => (i === 0
      ? { id, priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', serviceCode: 'crono', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' }
      : { id, error: 'No carrier offers a rate for this parcel.' }))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results }) })
  })
}

/** Opens Pack home; the API's origin comes from its own Picked read. */
async function open(page: Page): Promise<string> {
  const read = page.waitForResponse((r) => /\/api\/fulfillment\/pick-list\?status=PICKED/.test(r.url()))
  const response = await page.goto(PAGE)
  expect(response?.status()).toBe(200)
  const url = (await read).url()
  return url.slice(0, url.indexOf('/api/'))
}

/** PL-0912's parcels, picked now (oldest first), and the page read again. */
async function pickAll(page: Page): Promise<PickedRow[]> {
  const origin = await open(page)
  const toPick = await api<{ warehouses: { shipments: PickedRow[] }[] }>(page, origin, 'GET', '/api/fulfillment/pick-list?status=DRAFT,READY_TO_PICK&limit=500')
  const rows = toPick.warehouses.flatMap((w) => w.shipments)
  expect(rows.length, 'the picking seed has parcels to pick').toBeGreaterThan(0)
  for (const r of rows) await api(page, origin, 'POST', `/api/fulfillment/pick-list/${r.shipmentId}/picked`, {})
  await open(page)
  await expect(page.locator('.nds-toolbar .cnt')).toHaveText('Next to pack, oldest first')
  await expect(page.getByText(`${rows.length} ${rows.length === 1 ? 'parcel' : 'parcels'} picked, waiting to pack`, { exact: true })).toBeVisible()
  return rows
}

const scanBox = (page: Page, label = 'Scan the order no., batch, tracking or a SKU') => page.getByLabel(label)

test.describe('Pack home @outbound', () => {
  test.beforeEach(async ({ page }) => {
    reseed()
    await answerRates(page)
  })

  test('Next to pack: rows oldest first, Next, the rule\'s price or why none, Problem shelf and Pick lists, Pack opens the station', async ({ page }) => {
    const rows = await pickAll(page)
    await expect(scanBox(page)).toBeFocused()
    await expect(page.getByRole('heading', { name: 'Pack' }).first()).toBeVisible()
    await expect(page.getByText('Scan anything on the parcel: it opens, you pack, the next one opens')).toBeVisible()
    await expect(page.locator('.ag-header-cell-text')).toHaveText(['Order', 'Waiting', 'Items', 'Units', 'Batch', 'Label (shipping rule)', ''])
    // Visual pass (board O15a): the waiting row (Pack flow + the oldest wait), and the scan box's placeholder.
    await expect(page.getByRole('navigation', { name: 'Pack flow' })).toBeVisible()
    await expect(scanBox(page)).toHaveAttribute('placeholder', 'Order no., batch, SKU or tracking')
    const grid = page.getByRole('grid')
    await expect(grid.getByText('Next', { exact: true })).toHaveCount(1)
    await expect(grid.getByText('Poste Italiane Crono · €5.92')).toHaveCount(1)
    await expect(grid.getByText('Amazon Buy Shipping')).toHaveCount(1)
    await expect(grid.getByText('No price')).toHaveCount(rows.length - 1)
    await expect(grid.getByText('PL-0912').first()).toBeVisible()
    const shelf = page.locator('.nds-toolbar').getByRole('link', { name: /^Problem shelf/ })
    await expect(shelf).toHaveAttribute('href', /\/fulfillment\/outbound\?tab=held$/)
    await expect(shelf.locator('.nds-tag')).toHaveText(/^\d+$/)
    await expect(page.getByRole('link', { name: 'Pick lists' })).toHaveAttribute('href', /\/fulfillment\/outbound\/pick-list$/)
    await expect(grid.locator('a[title="Open the order"]').first()).toHaveAttribute('href', /\/fulfillment\/outbound\/pack\?order=/)

    const first = page.getByRole('link', { name: /^Pack / }).first()
    const href = await first.getAttribute('href')
    await first.click()
    await expect(page).toHaveURL(new RegExp(`${href!.replace(/[.?]/g, '\\$&')}$`))
  })

  test('scan: a wrong code says so and Clear empties it; an order no. opens its parcel', async ({ page }) => {
    const rows = await pickAll(page)
    const box = scanBox(page)
    await box.fill('XAVIA-NOPE-1')
    await box.press('Enter')
    const alert = page.getByRole('alert').filter({ hasText: 'No match' })
    await expect(alert).toContainText('Nothing picked matches "XAVIA-NOPE-1" and no shipment has that tracking. Check the parcel is picked, or look it up in Shipments.')
    await alert.getByRole('button', { name: 'Clear' }).click()
    await expect(alert).toBeHidden()
    await expect(box).toBeFocused()

    const target = rows[rows.length - 1]
    await box.fill(target.orderRef)
    await box.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/fulfillment/outbound/pack/${target.shipmentId}$`))
  })

  test('scan: a tracking no. of a parcel already packed says where it is (Shipments lookup)', async ({ page }) => {
    await pickAll(page)
    await page.route(/\/api\/fulfillment\/shipments\/search\?/, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ items: [{ id: 'ov2_ship_x', orderId: 'ov2_order_x', status: 'LABEL_PRINTED', trackingNumber: '00340434161094042557', order: { channelOrderId: '13-11902-45120', channel: 'EBAY', marketplace: 'EBAY-GLOBAL' } }] }),
    }))
    const box = scanBox(page)
    await box.fill('00340434161094042557')
    await box.press('Enter')
    const banner = page.getByRole('status').filter({ hasText: 'Already packed' })
    await expect(banner).toContainText('Tracking 00340434161094042557 is 13-11902-45120 (eBay), label printed. Nothing to pack here.')
    await expect(banner.getByRole('link', { name: 'Open in Shipments' })).toHaveAttribute('href', /\/fulfillment\/outbound\/shipments\?order=ov2_order_x&parcel=ov2_ship_x$/)
  })

  test('scan: a parcel picked after the page loaded opens (the list is read again), never "No match"', async ({ page }) => {
    const origin = await open(page)
    const toPick = await api<{ warehouses: { shipments: PickedRow[] }[] }>(page, origin, 'GET', '/api/fulfillment/pick-list?status=DRAFT,READY_TO_PICK&limit=500')
    const rows = toPick.warehouses.flatMap((w) => w.shipments)
    expect(rows.length, 'the picking seed has parcels to pick').toBeGreaterThan(1)
    const late = rows[rows.length - 1]
    for (const r of rows.slice(0, -1)) await api(page, origin, 'POST', `/api/fulfillment/pick-list/${r.shipmentId}/picked`, {})
    await open(page)
    await expect(page.getByText(`${rows.length - 1} ${rows.length - 1 === 1 ? 'parcel' : 'parcels'} picked, waiting to pack`, { exact: true })).toBeVisible()
    // Picked on another device while this page shows its list: the page does not know it yet.
    await api(page, origin, 'POST', `/api/fulfillment/pick-list/${late.shipmentId}/picked`, {})
    const box = scanBox(page)
    await box.fill(late.orderRef)
    await box.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/fulfillment/outbound/pack/${late.shipmentId}$`))
  })

  test('scan: a picked parcel past the list opens by itself; a held one says why and never opens', async ({ page, fences }) => {
    // The station then reads the made-up parcel for real: the API answers 404 there (not this screen's read).
    fences.allowConsoleError(/404/)
    await pickAll(page)
    let status = 'PICKED'
    await page.route(/\/api\/fulfillment\/shipments\/search\?/, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ items: [{ id: 'ov2_ship_ghost', orderId: 'ov2_order_ghost', status, trackingNumber: 'TRK-GHOST-1', order: { channelOrderId: '999-0000000-0000001', channel: 'AMAZON', marketplace: 'IT' } }] }),
    }))
    await page.route(/\/api\/fulfillment\/shipments\/ov2_ship_ghost$/, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(status === 'PICKED' ? { id: 'ov2_ship_ghost', status: 'PICKED', heldAt: null, heldReason: null } : { id: 'ov2_ship_ghost', status: 'ON_HOLD', heldAt: '2026-12-10T09:00:00.000Z', heldReason: 'Address check' }),
    }))
    const box = scanBox(page)

    status = 'ON_HOLD'
    await box.fill('TRK-GHOST-1')
    await box.press('Enter')
    const held = page.getByRole('status').filter({ hasText: 'This parcel is on hold' })
    await expect(held).toContainText('Tracking: TRK-GHOST-1')
    await expect(held).toContainText('This parcel is on hold: Address check.')
    await expect(held.getByRole('link', { name: 'Problem shelf' })).toHaveAttribute('href', /\/fulfillment\/outbound\?tab=held$/)
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pack$/)

    status = 'PICKED'
    await box.fill('999-0000000-0000001')
    await box.press('Enter')
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pack\/ov2_ship_ghost$/)
  })

  test('scan: a SKU in two parcels (or a batch of several) → a choice; nothing opens until one is picked', async ({ page }) => {
    // Two parcels hold the same SKU: the second parcel's first line is given the first parcel's SKU.
    let shared = ''
    await page.route(/\/api\/fulfillment\/pick-list\?status=PICKED/, async (route) => {
      const res = await route.fetch()
      const body = await res.json() as { warehouses: { shipments: PickedRow[] }[] }
      const all = body.warehouses.flatMap((w) => w.shipments)
      if (all.length >= 2) { shared = all[0].items[0].sku; all[1].items[0].sku = shared }
      await route.fulfill({ response: res, json: body })
    })
    await pickAll(page)
    expect(shared).not.toBe('')
    const box = scanBox(page)
    await box.fill(shared)
    await box.press('Enter')
    const choice = page.getByRole('status').filter({ hasText: 'Several parcels match' })
    await expect(choice).toContainText(`2 picked parcels hold ${shared}: choose the one in your hands.`)
    const links = choice.getByRole('list', { name: 'Matching parcels' }).getByRole('link')
    await expect(links).toHaveCount(2)
    await page.waitForTimeout(300)
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pack$/)

    await box.fill('PL-0912')
    await box.press('Enter')
    await expect(choice).toContainText(/Batch PL-0912 has \d+ parcels to pack: choose the one in your hands\./)
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pack$/)
    const href = await links.nth(1).getAttribute('href')
    await links.nth(1).click()
    await expect(page).toHaveURL(new RegExp(`${href!.replace(/[.?]/g, '\\$&')}$`))
  })

  test('keys: / takes the scan box, j walks the rows, Enter opens the focused parcel; one key hint', async ({ page }) => {
    await pickAll(page)
    // The ONE key hint is the sheet footer's `?` (round 2, L2).
    const help = page.locator('.nds-grid-sheetfoot button.nds-grid-sheet-help')
    await expect(help).toHaveCount(1)
    await help.hover()
    await expect(page.getByRole('tooltip')).toHaveText(/^Keys: \/ Scan box · Enter Open the match · j Next row · k Previous row/)
    await page.mouse.move(0, 0)
    // AG numbers its rows from the header (1): the first parcel is row 2.
    const units = (n: number) => page.locator(`[role=row][aria-rowindex="${n + 1}"] [col-id="units"]`)
    await units(1).click()
    await page.keyboard.press('/')
    await expect(scanBox(page)).toBeFocused()
    await units(1).click()
    // A person's keys come slower than a scanner's burst (the scan box reads bursts anywhere on the page): wait as one.
    await page.waitForTimeout(120)
    await page.keyboard.press('j')
    const focusedRow = () => page.evaluate(() => `${document.activeElement?.closest('[role=row]')?.getAttribute('aria-rowindex')} ${document.activeElement?.getAttribute('col-id')}`)
    await expect.poll(focusedRow).toBe('3 units')
    const second = await page.locator('[role=row][aria-rowindex="3"]').getByRole('link', { name: /^Pack / }).getAttribute('href')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`${second!.replace(/[.?#]/g, '\\$&')}$`))
  })

  test('a failed read says so with Try again; nothing picked → Nothing to pack', async ({ page, fences }) => {
    fences.allowConsoleError(/500|Failed to load resource/)
    await page.route(/\/api\/fulfillment\/pick-list\?status=PICKED/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Database is resting.' }) }))
    await open(page)
    // R-V1: "Could not read <thing>", the server's words, one Try again.
    await expect(page.getByText('Could not read the picked parcels')).toBeVisible()
    await expect(page.getByText('Database is resting.', { exact: true })).toBeVisible()
    await page.unroute(/\/api\/fulfillment\/pick-list\?status=PICKED/)
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('Nothing to pack')).toBeVisible()
    await expect(page.getByText('Picked parcels wait here, oldest first. Mark them picked in Pick lists.')).toBeVisible()
  })

  test('a failed Refresh keeps the rows and their rates; no cell says it is reading', async ({ page, fences }) => {
    fences.allowConsoleError(/500|Failed to load resource/)
    await pickAll(page)
    const grid = page.getByRole('grid')
    await expect(grid.getByText('Poste Italiane Crono · €5.92')).toHaveCount(1)
    await page.route(/\/api\/fulfillment\/pick-list\?status=PICKED/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Database is resting.' }) }))
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByText('Could not refresh the picked parcels')).toBeVisible()
    await expect(grid.getByText('Poste Italiane Crono · €5.92')).toHaveCount(1)
    await expect(grid.getByText('Reading the rate…')).toHaveCount(0)
  })

  test('dark: the page follows the theme', async ({ page }) => {
    await theme(page, 'dark')
    await pickAll(page)
    await expectTheme(page, 'dark')
    await expect(page.locator('.nds-gridcard, .nds-grid-card').first()).toBeVisible()
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})

test.describe('Pack home on a phone @outbound', () => {
  test.use({ viewport: PHONE })
  test.beforeEach(async ({ page }) => {
    reseed()
    await answerRates(page)
  })

  test('floor: one scan box, two tiles, every parcel a row that opens its station; no key hint, no sideways scroll', async ({ page }) => {
    const origin = await open(page)
    const toPick = await api<{ warehouses: { shipments: PickedRow[] }[] }>(page, origin, 'GET', '/api/fulfillment/pick-list?status=DRAFT,READY_TO_PICK&limit=500')
    const rows = toPick.warehouses.flatMap((w) => w.shipments)
    for (const r of rows) await api(page, origin, 'POST', `/api/fulfillment/pick-list/${r.shipmentId}/picked`, {})
    await open(page)
    await expect(scanBox(page, 'Scan the order no., batch or a SKU')).toBeVisible()
    const tiles = page.getByRole('group', { name: 'Work' })
    await expect(tiles.getByRole('link', { name: /Next to pack/ })).toContainText(String(rows.length))
    await expect(tiles.getByRole('link', { name: /Problem shelf/ })).toHaveAttribute('href', /\/fulfillment\/outbound\?tab=held$/)
    const list = page.getByRole('list', { name: 'Next to pack' })
    await expect(list.getByRole('listitem')).toHaveCount(rows.length)
    await expect(page.locator('.nds-grid-pager')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await list.getByRole('link').first().click()
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pack\/[^/?]+$/)
  })
})
