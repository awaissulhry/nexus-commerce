/**
 * Outbound v2 — Tracking to channels: the desktop list (ov2/tracking-list; boards O23TrackingFailed, O24TrackingMissing,
 * O23bTrackingStates), the upload's detail and the phone cards (ov2/tracking-detail-phone; O24bTrackingDetail,
 * O23TrackingFailedPhone). Real clicks on the local stack. Every test that retries or sends reseeds the stack first
 * (`stack.sh reseed`), so it always has Failed and Missing rows to press and never passes by skipping.
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/tracking.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/tracking')

/** The Outbound seed again (local test stack only): Failed and Missing have rows to press. Fails loudly, never skips. */
function reseed() {
  const script = process.env.OV2_STACK_SH ?? resolve(process.cwd(), '../../scripts/ov2/stack.sh')
  if (!existsSync(script)) throw new Error(`${script} is missing: run from apps/web or set OV2_STACK_SH`)
  execFileSync(script, ['reseed'], { stdio: 'pipe', timeout: 120_000 })
}

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Tracking to channels' }).first()).toBeVisible()
  // The list has answered: a count in the toolbar (or the tab's empty card).
  await expect(page.locator('.nds-gridcard .nds-toolbar .cnt')).toHaveText(/\d+ (upload|uploads|shipment|shipments)/)
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
/** The Action column is pinned: the grid draws it in a row of its own. */
const ACTION_ROW = '.nds-gridcard .ag-row:has([col-id="action"])'
/** The first row's cell in a column (the pinned order column sits in its own row element). */
const cell = (page: Page, colId: string) => page.locator(`.nds-gridcard .ag-row[row-index="0"] [col-id="${colId}"]`).first()
const rowBoxes = (page: Page) => page.locator('.nds-gridcard .ag-row').getByRole('checkbox')
const detail = (page: Page) => page.getByRole('dialog', { name: /^Tracking upload · / })
const uploadParam = (page: Page) => new URL(page.url()).searchParams.get('upload')
const FIX_HELD = 'Coming later: a shipped parcel keeps its carrier. Settings › Carriers maps carrier names per channel.'

test.describe('Tracking to channels @outbound', () => {
  test('tabs switch by click and by key; channel cards and counts are the server\'s', async ({ page }) => {
    reseed() // Failed has rows: the tab key's focus lands on the first one.
    await open(page)
    await expect(tab(page, 'Failed')).toHaveAttribute('aria-selected', 'true')
    // Visual pass (board O23): four channel cards replace the tiles, "Sending to" and the switch-off banners.
    const cards = page.getByRole('group', { name: 'Channels: press one to show only its uploads' })
    await expect(cards.locator('.nds-card')).toHaveCount(4)
    await expect(page.getByText('Sending to', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Pending > 24 h/ })).toHaveCount(0)

    await tab(page, 'Missing').click()
    await expect(page).toHaveURL(/tab=missing/)
    await expect(page.getByRole('columnheader', { name: 'Shipped' }).or(page.getByText('Nothing missing'))).toBeVisible()

    // A key from inside the page (here the focused tab, not a field): 3 opens Sent, 1 Failed.
    await expect(tab(page, 'Missing')).toBeFocused()
    await page.keyboard.press('3')
    await expect(tab(page, 'Sent')).toHaveAttribute('aria-selected', 'true')
    await expect(page).toHaveURL(/tab=sent/)
    await page.keyboard.press('1')
    await expect(tab(page, 'Failed')).toHaveAttribute('aria-selected', 'true')
    // The tab key keeps the focus in the page: it lands on the new grid's first row, so the next key works at once.
    await expect(page.locator('.nds-gridcard .ag-cell-focus').first()).toBeVisible()
    await page.keyboard.press('2')
    await expect(tab(page, 'Waiting')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.nds-gridcard .ag-cell-focus').or(page.getByText('Nothing waiting')).first()).toBeVisible()
    await page.keyboard.press('1')
    await expect(tab(page, 'Failed')).toHaveAttribute('aria-selected', 'true')

    // A card press shows only its channel (the Channel filter); by keyboard too; pressed again, every channel.
    const ebay = page.getByRole('button', { name: /^eBay, .*Show only eBay$/ })
    await ebay.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/channel=EBAY/)
    const pressed = page.getByRole('button', { name: /^eBay, .*Show every channel$/ })
    await expect(pressed).toHaveAttribute('aria-pressed', 'true')
    await pressed.focus()
    await page.keyboard.press('Space')
    await expect(page).not.toHaveURL(/channel=/)
    // A channel in dry run or off says so on its card: the mode pill, the switch's words in the info icon.
    await expect(cards.getByText(/^(Live|Dry run|Off)$/)).toHaveCount(4)
  })

  test('Status cell: tries as dots ("n of 8 tries"), a stopped upload "Gave up"', async ({ page }) => {
    reseed()
    await open(page)
    const meter = cell(page, 'status').getByRole('meter', { name: 'Tries' })
    await expect(meter).toBeVisible()
    await expect(meter).toHaveAttribute('aria-valuemax', '8')
    await expect(meter).toHaveAttribute('aria-valuetext', /^\d+ of 8 tries( · gave up)?$/)
  })

  test('read failed (O23b): the notice, the cards with "Counts not read", no pager, no search', async ({ page, fences }) => {
    fences.allowConsoleError(/500|Failed to load resource/)
    await page.route('**/api/fulfillment/outbound/tracking-uploads?**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }))
    await page.goto(PAGE)
    // R-V1: one error, in the card: "Could not read the tracking uploads", the server's words, Try again; no banner too.
    await expect(page.getByText('Could not read the tracking uploads')).toHaveCount(1)
    await expect(page.getByText('down', { exact: true })).toBeVisible()
    await expect(page.getByText(/^Could not refresh/)).toHaveCount(0)
    const cards = page.getByRole('group', { name: 'Channels: press one to show only its uploads' })
    await expect(cards.getByText('Counts not read · the list still works')).toHaveCount(4)
    await expect(cards.locator('.nds-stagebar')).toHaveCount(0)
    await expect(page.getByText('Rows per page')).toHaveCount(0)
    await expect(page.getByRole('searchbox')).toHaveCount(0)
    await expect(page.locator('.nds-gridcard button.nds-grid-sheet-help')).toHaveCount(1)
  })

  test('the detail opens by click and by Enter; J / K move; Esc and Close give the focus back to Details', async ({ page }) => {
    await open(page, '?tab=sent')
    const rows = page.locator(ACTION_ROW)
    expect(await rows.count()).toBeGreaterThan(1)
    const first = rows.first().getByRole('button', { name: 'Details' })
    const firstId = await first.getAttribute('data-upload-details')
    await first.click()
    const dialog = detail(page)
    await expect(dialog).toBeVisible()
    await expect.poll(() => uploadParam(page)).toBe(firstId)
    await expect(dialog.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByText('Channel accepted')).toBeVisible()
    await expect(dialog.getByText('Each failed try waits longer: 5 minutes', { exact: false })).toBeVisible()
    // The grid draws only the rows in view: the total is the footer's count, not the drawn rows.
    const total = Number((await page.locator('.nds-grid-sheetfoot .nds-grid-sheet-status-live').textContent())!.replace(/\D/g, ''))
    await expect(dialog.locator('.nds-detail-pos')).toHaveText(`1 of ${total}`)

    // The tabs: Items lists the parcel; Request and answer is Coming later.
    await dialog.getByRole('tab', { name: 'Items' }).click()
    await expect(dialog.getByText('In this parcel')).toBeVisible()
    await dialog.getByRole('tab', { name: /^Request and answer/ }).click()
    await expect(dialog.getByText('no read serves it to this screen yet', { exact: false })).toBeVisible()
    await dialog.getByRole('tab', { name: 'Overview' }).click()

    // J / K walk the tab's rows (the address follows).
    await dialog.focus()
    await page.keyboard.press('j')
    await expect(dialog.locator('.nds-detail-pos')).toHaveText(`2 of ${total}`)
    const secondId = uploadParam(page)
    expect(secondId).not.toBe(firstId)
    await page.keyboard.press('k')
    await expect(dialog.locator('.nds-detail-pos')).toHaveText(`1 of ${total}`)
    await expect.poll(() => uploadParam(page)).toBe(firstId)
    // The Next button by click.
    await dialog.getByRole('button', { name: 'Next upload' }).click()
    await expect.poll(() => uploadParam(page)).toBe(secondId)

    // Esc closes, drops `upload` and gives the focus to the row on show's Details.
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page).not.toHaveURL(/upload=/)
    await expect(page.locator(`[data-upload-details="${secondId}"]`)).toBeFocused()

    // Enter on a focused row opens its detail; Close gives the focus back to its Details.
    await rows.first().locator('[col-id="carrier"]').click()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await expect.poll(() => uploadParam(page)).toBe(firstId)
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect(dialog).toBeHidden()
    await expect(page.locator(`[data-upload-details="${firstId}"]`)).toBeFocused()
  })

  test('Failed: the detail holds "Send another carrier name" and retries from the popup', async ({ page }) => {
    reseed()
    await open(page)
    const details = page.locator(ACTION_ROW).first().getByRole('button', { name: 'Details' })
    await expect(details).toHaveCount(1)
    const id = await details.getAttribute('data-upload-details')
    await details.click()
    const dialog = detail(page)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(/^Last error from /)).toBeVisible()

    // Held, announced, not clickable: it takes the focus (its reason is read), a press and a click change nothing.
    const fix = dialog.getByRole('button', { name: /Send another carrier name/ })
    await expect(fix).toHaveAttribute('aria-disabled', 'true')
    await expect(fix).toHaveAttribute('aria-description', FIX_HELD)
    await fix.focus()
    await expect(fix).toBeFocused()
    await page.keyboard.press('Enter')
    await fix.click({ force: true })
    await expect(dialog).toBeVisible()
    await expect.poll(() => uploadParam(page)).toBe(id)

    // Retry: the detail closes and the list's confirm asks; Cancel gives the focus back to the row's Details.
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: 'Retry 1 upload?' })
    await expect(confirm).toBeVisible()
    await expect(dialog).toBeHidden()
    await expect(page).not.toHaveURL(/upload=/)
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toBeHidden()
    await expect(page.locator(`[data-upload-details="${id}"]`)).toBeFocused()

    await page.locator(`[data-upload-details="${id}"]`).click()
    await detail(page).getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(confirm).toBeVisible()
    const answer = page.waitForResponse((r) => r.url().includes('/api/fulfillment/outbound/tracking-uploads/retry') && r.request().method() === 'POST')
    await confirm.getByRole('button', { name: 'Retry 1', exact: true }).click()
    const res = await answer
    expect(res.status()).toBe(200)
    expect(res.request().headers()['idempotency-key']).toBeTruthy()
    expect(res.request().postDataJSON()).toEqual({ ids: [id] })
    await expect(page.getByText('1 upload queued again')).toBeVisible()
  })

  test('dark: the detail opens dark', async ({ page }) => {
    await theme(page, 'dark')
    await open(page, '?tab=sent')
    await expectTheme(page, 'dark')
    await page.locator(ACTION_ROW).first().getByRole('button', { name: 'Details' }).click()
    const dialog = detail(page)
    await expect(dialog).toBeVisible()
    await expect(dialog).not.toHaveAttribute('data-nds-light', /.*/)
    const rgb = await dialog.evaluate((d) => getComputedStyle(d).backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number))
    expect(rgb[0] + rgb[1] + rgb[2]).toBeLessThan(200)
  })

  test('Failed: tick rows, Retry asks with the count (Cancel, then confirm) and the API answers', async ({ page }) => {
    reseed()
    await open(page)
    const boxes = rowBoxes(page)
    await expect(boxes.first()).toBeVisible()
    const n = await boxes.count()
    for (let i = 0; i < n; i++) await boxes.nth(i).click()
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText(`Selected ${n} of ${n}`)
    const bulk = page.getByRole('button', { name: `Retry ${n}`, exact: true })
    await bulk.click()
    const dialog = page.getByRole('dialog', { name: `Retry ${n} ${n === 1 ? 'upload' : 'uploads'}?` })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('The same tracking number and carrier name are sent again.', { exact: false })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    // Cancel sent nothing and kept the ticks.
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText(`Selected ${n} of ${n}`)

    await bulk.click()
    await expect(dialog).toBeVisible()
    const answer = page.waitForResponse((r) => r.url().includes('/api/fulfillment/outbound/tracking-uploads/retry') && r.request().method() === 'POST')
    await dialog.getByRole('button', { name: `Retry ${n}`, exact: true }).click()
    const res = await answer
    expect(res.status()).toBe(200)
    expect(res.request().headers()['idempotency-key']).toBeTruthy()
    const body = await res.json() as { requeued: number }
    expect(body.requeued).toBe(n)
    await expect(page.getByText(`${n} ${n === 1 ? 'upload' : 'uploads'} queued again`)).toBeVisible()
    // The rows went back to Pending: Failed is empty now.
    await expect(page.getByText('No failed uploads')).toBeVisible()
    await expect(page.getByText('Every tracking number reached its channel.')).toBeVisible()
  })

  test('Failed: a 502 keeps the confirm and the ticks open as "Outcome unknown"; the next press sends the same key once', async ({ page, fences }) => {
    // The faked gateway answer is logged by the browser as a failed resource; that one error is expected here.
    fences.allowConsoleError(/502/)
    reseed()
    await open(page)
    const boxes = rowBoxes(page)
    await expect(boxes.first()).toBeVisible()
    await boxes.first().click()
    const keys: string[] = []
    let first = true
    await page.route('**/api/fulfillment/outbound/tracking-uploads/retry', async (route) => {
      keys.push(route.request().headers()['idempotency-key'])
      if (first) { first = false; await route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad gateway' }) } else await route.continue()
    })
    await page.getByRole('button', { name: 'Retry 1', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Retry 1 upload?' })
    await dialog.getByRole('button', { name: 'Retry 1', exact: true }).click()
    await expect(dialog.getByText('Outcome unknown')).toBeVisible()
    await expect(dialog.getByText(/cannot be queued twice/)).toBeVisible()
    await expect(dialog).toBeVisible()
    await expect(page.locator('.nds-toolbar .cnt')).toHaveText(/^Selected 1 of /)
    const answer = page.waitForResponse((r) => r.url().includes('/tracking-uploads/retry') && r.request().method() === 'POST' && r.status() === 200)
    await dialog.getByRole('button', { name: 'Retry 1', exact: true }).click()
    expect((await (await answer).json() as { requeued: number }).requeued).toBe(1)
    await expect(dialog).toBeHidden()
    expect(keys).toHaveLength(2)
    expect(keys[1]).toBe(keys[0])
    await page.unroute('**/api/fulfillment/outbound/tracking-uploads/retry')
  })

  test('Missing: a row\'s Send asks with the count and queues it', async ({ page }) => {
    reseed()
    await open(page, '?tab=missing')
    const send = page.locator(ACTION_ROW).first().getByRole('button', { name: 'Send', exact: true })
    await expect(send).toHaveCount(1)
    // A missing row reads like an upload row: the buyer after the channel, the parcel's line, the order's tags.
    await expect(cell(page, 'order').locator('.nds-cell-sub')).toHaveText(/ · \S/)
    await expect(cell(page, 'order').locator('.nds-tag').first()).toBeVisible()
    await expect(cell(page, 'items').locator('.nds-cell-sku').first()).toHaveText(/\S/)

    // The ticked rows' verb is there too.
    await rowBoxes(page).first().click()
    await expect(page.getByRole('button', { name: 'Send 1 missing' })).toBeVisible()
    await page.getByRole('button', { name: 'Clear', exact: true }).last().click()
    await expect(page.getByRole('button', { name: 'Send 1 missing' })).toBeHidden()

    await send.click()
    const dialog = page.getByRole('dialog', { name: 'Send tracking for 1 shipment?' })
    await expect(dialog).toBeVisible()
    const answer = page.waitForResponse((r) => r.url().includes('/api/fulfillment/outbound/tracking-uploads/send-missing') && r.request().method() === 'POST')
    await dialog.getByRole('button', { name: 'Send 1', exact: true }).click()
    const res = await answer
    expect(res.status()).toBe(200)
    const body = await res.json() as { queued: number }
    expect(body.queued).toBe(1)
    await expect(page.getByText('1 tracking number queued for the channel')).toBeVisible()
  })

  test('search typed then cleared; the key hint opens', async ({ page }) => {
    await open(page, '?tab=sent')
    const count = page.locator('.nds-toolbar .cnt')
    const before = await count.textContent()
    const first = page.locator('.nds-gridcard .ag-row:has([col-id="order"])').first().locator('.nds-cell-title-link').first()
    const orderNumber = (await first.textContent())?.trim() ?? ''
    expect(orderNumber).not.toBe('')
    const box = page.getByRole('searchbox', { name: 'Search order number, tracking number, customer or SKU' })
    await expect(box).toHaveAttribute('placeholder', 'Search order, tracking or SKU')
    await box.click()
    await box.pressSequentially(orderNumber)
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(orderNumber)
    await expect(count).toHaveText(/^1 upload$/)
    await box.fill('')
    await expect(page).not.toHaveURL(/q=/)
    await expect(count).toHaveText(before ?? '')

    // A SKU and a buyer find their rows too (the API searches order, tracking, SKU and buyer).
    const sku = (await cell(page, 'items').locator('.nds-cell-sku').first().textContent())?.trim() ?? ''
    const buyer = ((await cell(page, 'order').locator('.nds-cell-sub').textContent()) ?? '').split(' · ')[1]?.trim() ?? ''
    expect(sku).not.toBe('')
    expect(buyer).not.toBe('')
    for (const words of [sku, buyer]) {
      await box.fill(words)
      await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(words)
      await expect(cell(page, words === sku ? 'items' : 'order')).toContainText(words)
    }
    await box.fill('')
    await expect(page).not.toHaveURL(/q=/)

    // "/" focuses the search from the page (a focused tab).
    await tab(page, 'Sent').focus()
    await page.keyboard.press('/')
    await expect(box).toBeFocused()

    // The ONE key hint: the sheet footer's `?` (round 2, L2).
    const hint = page.locator('.nds-grid-sheetfoot button.nds-grid-sheet-help')
    await expect(hint).toHaveCount(1)
    await hint.hover()
    await expect(page.getByRole('tooltip')).toHaveText(/^Keys: \/ Search · j Next row · k Previous row · Enter Open the details · 1–4 Tabs$/)
  })

  test('the date chip (V02): "Queued" / "Shipped" opens From and To, writes the address; the count sits by the pages', async ({ page }) => {
    await open(page, '?tab=sent')
    // The count opens the sheet footer (round 2, L2: count · pages · `?`).
    await expect(page.locator('.nds-grid-sheetfoot .nds-grid-sheet-status-live')).toHaveText(/^\d+ (upload|uploads)$/)
    const chips = page.getByRole('group', { name: 'Filters' })
    await chips.getByRole('button', { name: /^Queued/ }).click()
    const from = page.getByLabel('From', { exact: true })
    const to = page.getByLabel('To', { exact: true })
    await expect(from).toHaveAttribute('type', 'date')
    await from.fill('2026-12-01')
    await expect.poll(() => new URL(page.url()).searchParams.get('from')).toBe('2026-12-01')
    await expect(to).toHaveAttribute('min', '2026-12-01')
    await to.fill('2026-12-31')
    await expect.poll(() => new URL(page.url()).searchParams.get('to')).toBe('2026-12-31')
    await expect(from).toHaveAttribute('max', '2026-12-31')
    await page.keyboard.press('Escape')
    await expect(chips.getByRole('button', { name: /^Queued/ })).toHaveAttribute('aria-pressed', 'true')
    await chips.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page).not.toHaveURL(/from=|to=/)

    await tab(page, 'Missing').click()
    await expect(chips.getByRole('button', { name: /^Shipped/ })).toBeVisible()
    await expect(page.locator('.nds-grid-sheetfoot .nds-grid-sheet-status-live').or(page.getByText('Nothing missing')).first()).toBeVisible()
  })

  test('Details, the detail\'s Open the order and an order link write the address', async ({ page }) => {
    await open(page, '?tab=sent')
    const row = page.locator(ACTION_ROW).first()
    await row.getByRole('button', { name: 'Details' }).click()
    await expect(page).toHaveURL(/upload=/)
    // The detail's "Open the order" swaps the detail for the order popup's address.
    await detail(page).getByRole('link', { name: 'Open the order' }).click()
    await expect(page).toHaveURL(/order=/)
    await expect(page).not.toHaveURL(/upload=/)
    await expect(page).toHaveURL(/tab=sent/)
    // The shell's OrderModalHost opens the order (the detail has closed); its Close drops the key. (Not Esc: the
    // pre-U3 order drawer takes no focus, so the first Esc only steps from the cell control back to its cell.)
    await expect(detail(page)).toHaveCount(0)
    const order = page.locator('[role="dialog"]').first()
    await expect(order).toBeVisible()
    await order.getByRole('button', { name: 'Close' }).click()
    await expect(page).not.toHaveURL(/order=/)
    // The row's order link writes it too.
    await page.locator('.nds-gridcard .ag-row:has([col-id="order"])').first().locator('.nds-cell-title-link').first().click()
    await expect(page).toHaveURL(/order=/)
  })

  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}: the page lands in its theme and fits 1440 with no dead space`, async ({ page }) => {
      await theme(page, mode)
      await open(page)
      await expectTheme(page, mode)
      expect(page.viewportSize()).toEqual(DESKTOP)
      const geo = await page.evaluate(() => {
        const card = document.querySelector('.nds-gridcard')!.getBoundingClientRect()
        return { right: Math.round(card.right), width: document.documentElement.scrollWidth, vw: innerWidth }
      })
      expect(geo.width).toBe(geo.vw)
      // Edge to edge (Owner D15, sweep-dock): the grid card ends at the window's right edge, no side gutter.
      expect(geo.vw - geo.right).toBe(0)
    })
  }

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    async function openPhone(page: Page, query = '') {
      const response = await page.goto(`${PAGE}${query}`)
      expect(response?.status()).toBe(200)
      // The list has answered: the count under the cards' bar.
      await expect(page.locator('.nds-cardlist-count')).toHaveText(/\d+ (upload|uploads|shipment|shipments)/)
    }

    test('390 × 844: channel cards one per row, cards, no grid, no horizontal scroll, no key hint', async ({ page }) => {
      await openPhone(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
      await expect(page.locator('.ag-root')).toHaveCount(0)
      await expect(page.locator('.nds-grid-pager .info, button.nds-grid-sheet-help')).toHaveCount(0)
      await expect(page.getByText('Sending to', { exact: true })).toHaveCount(0)
      const chcards = page.getByRole('group', { name: 'Channels: press one to show only its uploads' }).locator('.nds-card')
      await expect(chcards).toHaveCount(4)
      const [a, b] = await Promise.all([chcards.nth(0).boundingBox(), chcards.nth(1).boundingBox()])
      expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1)
      await expect(page.getByRole('button', { name: /^Filters/ })).toBeVisible()
      await expect(page.getByRole('searchbox', { name: 'Search order number, tracking number, customer or SKU' })).toHaveAttribute('placeholder', 'Search or scan')
      // The phone board's header: the shorter sub, no Refresh (the list reads itself every 2 minutes).
      // Fix batch V (F9, lead): the pinned phone header is the title and one actions row; no subtitle on a phone.
      await expect(page.getByText('Tracking numbers we send back to Amazon, eBay, Shopify and Etsy', { exact: true })).toBeHidden()
      await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0)
      // The Failed rows were retried by the tests above: the cards are read on Sent (always seeded).
      await tab(page, 'Sent').click()
      const cards = page.locator('.nds-cardlist-card')
      await expect(cards.first()).toBeVisible()
      // A card: the order link, its status, the tries, and the verbs, 44 px tall for a thumb.
      const card = cards.first()
      await expect(card.locator('.nds-cardlist-link')).toBeVisible()
      await expect(card.locator('.nds-cardlist-aside')).toHaveText('Sent')
      await expect(card.getByRole('meter', { name: 'Tries' })).toHaveAttribute('aria-valuetext', /^\d+ of \d+ tries/)
      // The parcel's line (OrderLine, card size) and the order's tags (OrderTags).
      await expect(card.locator('.nds-cell-sku').first()).toHaveText(/\S/)
      await expect(card.locator('.nds-cell-tags .nds-tag').first()).toBeVisible()
      const details = card.getByRole('button', { name: 'Details' })
      expect((await details.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      const right = await card.evaluate((c) => c.getBoundingClientRect().right)
      expect(right).toBeLessThanOrEqual(PHONE.width)
    })

    test('390 × 844: a card\'s Retry and Send each ask once and queue once', async ({ page }) => {
      reseed()
      await openPhone(page)
      const retry = page.locator('.nds-cardlist-card').first().getByRole('button', { name: 'Retry', exact: true })
      await expect(retry).toHaveCount(1)
      expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await retry.click()
      const ask = page.getByRole('dialog', { name: 'Retry 1 upload?' })
      await expect(ask).toBeVisible()
      const retried = page.waitForResponse((r) => r.url().includes('/tracking-uploads/retry') && r.request().method() === 'POST')
      await ask.getByRole('button', { name: 'Retry 1', exact: true }).click()
      const r1 = await retried
      expect(r1.status()).toBe(200)
      expect((await r1.json() as { requeued: number }).requeued).toBe(1)
      await expect(page.getByText('1 upload queued again')).toBeVisible()

      await tab(page, 'Missing').click()
      const send = page.locator('.nds-cardlist-card').first().getByRole('button', { name: 'Send', exact: true })
      await expect(send).toHaveCount(1)
      await send.click()
      const sendAsk = page.getByRole('dialog', { name: 'Send tracking for 1 shipment?' })
      await expect(sendAsk).toBeVisible()
      const sent = page.waitForResponse((r) => r.url().includes('/tracking-uploads/send-missing') && r.request().method() === 'POST')
      await sendAsk.getByRole('button', { name: 'Send 1', exact: true }).click()
      const r2 = await sent
      expect(r2.status()).toBe(200)
      expect((await r2.json() as { queued: number }).queued).toBe(1)
      await expect(page.getByText('1 tracking number queued for the channel')).toBeVisible()
    })

    test('390 × 844: the detail is a full-screen sheet; Esc gives the focus back to the card', async ({ page }) => {
      await openPhone(page, '?tab=sent')
      const details = page.locator('.nds-cardlist-card').first().getByRole('button', { name: 'Details' })
      const id = await details.getAttribute('data-upload-details')
      await details.click()
      const dialog = detail(page)
      await expect(dialog).toBeVisible()
      const box = (await dialog.boundingBox())!
      expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, PHONE.width, PHONE.height])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(page.locator(`[data-upload-details="${id}"]`)).toBeFocused()
    })
  })
})
