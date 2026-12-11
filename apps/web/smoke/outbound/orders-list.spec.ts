/**
 * Outbound v2 U17 — Orders › All orders (`/orders`; boards O33OrdersList, O33OrdersListPhone). Shipping moved to Outbound:
 * the banner says so, every order we ship has "Open in Outbound" (→ the Outbound page of its stage), FBA says "Amazon
 * ships it", and the old shipment steps (Create shipments, Print packing slip) are gone. Real clicks on the local stack.
 *
 * Needs the Outbound seed with FBA and FBM orders. The Trash step restores what it moved (real clicks), and the steps
 * that would change the seed for good (Issue invoices, Request reviews, Delete permanently) answer from a page.route
 * mock: the clicks, the request and the banner are real, the server's write is not.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/orders-list.spec.ts
 */
import type { Page } from '@playwright/test'
import { WORKSPACE } from './_fixtures/env'
import { PHONE, expect, expectTheme, test, theme } from './_fixtures/test'

const PAGE = `/w/${WORKSPACE}/orders`

/**
 * A bare address lands on Unshipped (the old list's landing, kept until the Owner decides): every step that wants the
 * whole list names the All tab (`status=ALL`); the landing has its own test.
 */
async function open(page: Page, query = '') {
  const named = /[?&](status|noInvoice|showDeleted|search|customerEmail|list)=/.test(query)
  const q = named ? query : `${query ? `${query}&` : '?'}status=ALL`
  const response = await page.goto(`${PAGE}${q}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  // The list has answered: a count in the toolbar (or the empty card).
  await expect(page.locator('.nds-gridcard .nds-toolbar .cnt').or(page.getByText('No orders here')).first()).toBeVisible()
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
const rows = (page: Page) => page.locator('.nds-gridcard .ag-grid-scrolling-container .ag-row')
const rowBoxes = (page: Page) => page.locator('.nds-gridcard .ag-row').getByRole('checkbox')
const count = (page: Page) => page.locator('.nds-gridcard .nds-toolbar .cnt')

test.describe('Orders list @outbound', () => {
  test('a bare address lands on Unshipped, as the old list did; All stays All', async ({ page }) => {
    const response = await page.goto(PAGE)
    expect(response?.status()).toBe(200)
    await expect(page).toHaveURL(/status=PROCESSING%2CON_HOLD/)
    await expect(tab(page, 'Unshipped')).toHaveAttribute('aria-selected', 'true')
    await tab(page, 'All').click()
    await expect(page).toHaveURL(/status=ALL/)
    await expect(tab(page, 'All')).toHaveAttribute('aria-selected', 'true')
  })

  test('the band, the banner, the six tabs and the fulfilment control are as drawn', async ({ page }) => {
    await open(page)
    await expect(page.getByText('Every order from Amazon, eBay, Shopify and Etsy')).toBeVisible()
    await expect(page.getByRole('link', { name: /Ship queue in Outbound/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /^Trash$/ })).toBeVisible()

    const banner = page.getByRole('status').filter({ hasText: 'Shipping moved to Outbound' })
    await expect(banner).toBeVisible()
    await expect(banner.getByRole('link', { name: 'Go to the ship queue' })).toHaveAttribute('href', /\/fulfillment\/outbound$/)

    for (const name of ['All', 'Pending', 'Unshipped', 'Shipped', 'Cancelled', 'No invoice uploaded']) await expect(tab(page, name)).toBeVisible()
    await expect(tab(page, 'All')).toHaveAttribute('aria-selected', 'true')

    const scope = page.getByRole('radiogroup', { name: 'Fulfilment' })
    for (const name of ['All channels', 'Seller fulfilled (FBM)', 'Fulfilled by Amazon (FBA)']) await expect(scope.getByRole('radio', { name })).toBeVisible()
    for (const name of ['Grid', 'Buyer', 'Financials', 'Returns']) await expect(page.getByRole('radiogroup', { name: 'Columns' }).getByRole('radio', { name })).toBeVisible()

    // The banner goes on Dismiss.
    await banner.getByRole('button', { name: 'Dismiss' }).click()
    await expect(banner).toBeHidden()
  })

  test('tabs switch by click and by key; the fulfilment control narrows the list', async ({ page }) => {
    await open(page)
    await tab(page, 'Unshipped').click()
    await expect(page).toHaveURL(/status=PROCESSING%2CON_HOLD/)
    await expect(tab(page, 'Unshipped')).toHaveAttribute('aria-selected', 'true')
    // A key from inside the page (the focused tab, not a field): 4 opens Shipped, 6 No invoice uploaded, 1 All.
    await page.keyboard.press('4')
    await expect(tab(page, 'Shipped')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('6')
    await expect(page).toHaveURL(/noInvoice=true/)
    await page.keyboard.press('1')
    await expect(tab(page, 'All')).toHaveAttribute('aria-selected', 'true')

    await page.getByRole('radio', { name: 'Fulfilled by Amazon (FBA)' }).click()
    await expect(page).toHaveURL(/fulfillment=FBA/)
    await expect(page.getByRole('radio', { name: 'Fulfilled by Amazon (FBA)' })).toHaveAttribute('aria-checked', 'true')
    // An FBA order goes nowhere in Outbound: Amazon ships it. Every row of this list is FBA.
    await expect(rows(page).first()).toBeVisible()
    const outbound = page.locator('.nds-gridcard [col-id="outbound"]')
    await expect(outbound.getByText('Amazon ships it').first()).toBeVisible()
    await expect(outbound.getByRole('link', { name: /Open in Outbound/ })).toHaveCount(0)
    await expect(rows(page).locator('[col-id="fulfilment"]').getByText('FBA', { exact: true }).first()).toBeVisible()

    // FBM: every row is ours to ship (Open in Outbound), none says Amazon ships it.
    await page.getByRole('radio', { name: 'Seller fulfilled (FBM)' }).click()
    await expect(page).toHaveURL(/fulfillment=FBM/)
    await expect(rows(page).first()).toBeVisible()
    await expect(page.locator('.nds-gridcard').getByText('Amazon ships it')).toHaveCount(0)
    await expect(page.locator('.nds-gridcard [col-id="outbound"]').getByRole('link', { name: /Open in Outbound/ }).first()).toBeVisible()
    await expect(rows(page).locator('[col-id="fulfilment"]').getByText('FBA', { exact: true })).toHaveCount(0)
  })

  test('each row: product line, tags, status, total and Open in Outbound → the order in Outbound', async ({ page }) => {
    await open(page, '?fulfillment=FBM')
    await expect(rows(page).first()).toBeVisible()
    for (const name of ['Order', 'Product', 'Fulfilment', 'Status', 'Total', 'Outbound']) await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
    // No old shipment steps anywhere on the page.
    await expect(page.getByText('Create shipments')).toHaveCount(0)
    await expect(page.getByText(/Print packing slip/)).toHaveCount(0)

    // The page of the row's stage (orders-outbound-links.spec.ts clicks every stage); here: the first row's.
    const link = page.locator('.nds-gridcard [col-id="outbound"]').getByRole('link', { name: /Open in Outbound/ }).first()
    const href = (await link.getAttribute('href'))!
    expect(href).toMatch(/\/fulfillment\/outbound(\/(shipments|tracking|mcf))?\?(order|tab)=[^&]+/)
    await link.click()
    await expect(page).toHaveURL((url) => url.pathname.endsWith(new URL(href, 'http://x').pathname) && url.search.includes(new URL(href, 'http://x').search.slice(1).split('&')[0]))
  })

  test('the lens swaps the columns between Order and Status', async ({ page }) => {
    await open(page)
    const lens = page.getByRole('radiogroup', { name: 'Columns' })
    await lens.getByRole('radio', { name: 'Buyer' }).click()
    await expect(page).toHaveURL(/lens=customer/)
    await expect(page.getByRole('columnheader', { name: 'Buyer', exact: true })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Ships to', exact: true })).toBeVisible()
    await lens.getByRole('radio', { name: 'Financials' }).click()
    await expect(page.getByRole('columnheader', { name: 'Money moves', exact: true })).toBeVisible()
    await lens.getByRole('radio', { name: 'Returns' }).click()
    await expect(page.getByRole('columnheader', { name: 'Return', exact: true })).toBeVisible()
    await lens.getByRole('radio', { name: 'Grid' }).click()
    await expect(page.getByRole('columnheader', { name: 'Product', exact: true })).toBeVisible()
  })

  test('search: type, then click elsewhere; the list and the address follow', async ({ page }) => {
    await open(page)
    const box = page.getByRole('searchbox', { name: 'Search order number, buyer, SKU or title' })
    await box.click()
    await box.fill('zz-no-such-order-zz')
    await page.getByRole('heading', { name: 'Orders', level: 1 }).click()
    await expect(page).toHaveURL(/search=zz-no-such-order-zz/)
    await expect(page.getByText('No orders here')).toBeVisible()
    await page.getByRole('button', { name: 'Clear', exact: true }).first().click()
    await expect(page).not.toHaveURL(/search=/)
  })

  test('ticks swap the toolbar to Issue invoices · Request reviews · Move to Trash…; Trash asks once with the count', async ({ page }) => {
    await open(page)
    const boxes = rowBoxes(page)
    await expect(boxes.first()).toBeVisible()
    await boxes.first().click()
    await expect(count(page)).toHaveText('Selected 1')
    await expect(page.getByRole('button', { name: 'Issue invoices' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Request reviews' })).toBeVisible()
    const trash = page.getByRole('button', { name: 'Move to Trash…' })
    await trash.click()
    const dialog = page.getByRole('dialog', { name: 'Move 1 order to Trash?' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('They leave every list. Nothing is sent to the channels.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep them' }).click()
    await expect(dialog).toBeHidden()
    // Keep sent nothing and kept the tick.
    await expect(count(page)).toHaveText('Selected 1')

    await trash.click()
    const answer = page.waitForResponse((r) => r.url().includes('/api/orders/bulk-soft-delete') && r.request().method() === 'POST')
    await dialog.getByRole('button', { name: 'Move to Trash', exact: true }).click()
    const res = await answer
    expect(res.status()).toBe(200)
    const [moved] = (res.request().postDataJSON() as { ids: string[] }).ids
    await expect(page.getByText('1 order moved to Trash')).toBeVisible()

    // Put it back from Trash (real clicks): the seed stays as it was.
    await open(page, '?showDeleted=true')
    await expect(page.getByText('Trash', { exact: true }).first()).toBeVisible()
    const row = page.locator(`.nds-gridcard .ag-row[row-id="${moved}"]`).first()
    await row.getByRole('checkbox').click()

    // Delete permanently asks for the typed word; the answer is mocked, so the order is still there to restore.
    await page.route('**/api/orders/bulk-hard-delete', (route) => route.fulfill({ json: { purged: 1, skipped: 0, warnings: [], dependents: { orders: 1 } } }))
    await page.getByRole('button', { name: 'Delete permanently…' }).click()
    const purge = page.getByRole('dialog', { name: 'Delete 1 order permanently?' })
    await expect(purge).toBeVisible()
    const purgeButton = purge.getByRole('button', { name: 'Delete permanently', exact: true })
    // Held until DELETE is typed (aria-disabled, still focusable): a click sends nothing.
    await expect(purgeButton).toHaveAttribute('aria-disabled', 'true')
    let purgeSent = false
    page.on('request', (r) => { if (r.url().includes('/api/orders/bulk-hard-delete')) purgeSent = true })
    await purgeButton.click({ force: true })
    expect(purgeSent).toBe(false)
    await purge.getByRole('textbox').click()
    await purge.getByRole('textbox').fill('DELETE')
    const purged = page.waitForRequest((r) => r.url().includes('/api/orders/bulk-hard-delete') && r.method() === 'POST')
    await purgeButton.click()
    expect((await purged).postDataJSON()).toEqual({ ids: [moved] })
    await expect(page.getByText('1 order deleted permanently')).toBeVisible()
    await page.unroute('**/api/orders/bulk-hard-delete')

    await open(page, '?showDeleted=true')
    await page.locator(`.nds-gridcard .ag-row[row-id="${moved}"]`).first().getByRole('checkbox').click()
    const back = page.waitForResponse((r) => r.url().includes('/api/orders/bulk-restore') && r.request().method() === 'POST')
    await page.getByRole('button', { name: 'Restore' }).click()
    expect((await back).status()).toBe(200)
    await expect(page.getByText('1 order restored')).toBeVisible()
  })

  test('Issue invoices and Request reviews: real clicks, the answers in the banner', async ({ page }) => {
    await page.route('**/api/orders/bulk-issue-invoices', (route) => route.fulfill({ json: { newlyIssued: 1, alreadyIssued: 0, failed: 0, errors: [] } }))
    await page.route('**/api/orders/bulk-request-reviews', (route) => route.fulfill({
      json: { results: [{ orderId: 'x', outcome: 'waiting', words: 'Queued' }], counts: { sent: 0, waiting: 1, not_sent: 0, failed: 0, held: 0 }, words: '1 waiting' },
    }))
    await open(page)
    await rowBoxes(page).first().click()
    const issued = page.waitForRequest((r) => r.url().includes('/api/orders/bulk-issue-invoices') && r.method() === 'POST')
    await page.getByRole('button', { name: 'Issue invoices' }).click()
    expect(((await issued).postDataJSON() as { orderIds: string[] }).orderIds).toHaveLength(1)
    await expect(page.getByText('Invoices issued for 1 order')).toBeVisible()

    await rowBoxes(page).first().click()
    const asked = page.waitForRequest((r) => r.url().includes('/api/orders/bulk-request-reviews') && r.method() === 'POST')
    await page.getByRole('button', { name: 'Request reviews' }).click()
    expect(((await asked).postDataJSON() as { orderIds: string[] }).orderIds).toHaveLength(1)
    await expect(page.getByText('Review requests queued')).toBeVisible()
    await expect(page.getByText(/1 waiting: queued, sent later\./)).toBeVisible()
  })

  test('a filter only the address holds is a chip; Clear takes every filter out', async ({ page }) => {
    await open(page, '?customerEmail=nobody%40example.com&marketplace=IT&status=SHIPPED')
    const chip = page.getByRole('button', { name: 'Remove the filter Buyer: nobody@example.com' })
    await expect(chip).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove the filter Market: IT' })).toBeVisible()
    await chip.click()
    await expect(page).not.toHaveURL(/customerEmail=/)
    await expect(page).toHaveURL(/marketplace=IT/)
    await page.getByRole('button', { name: 'Clear', exact: true }).first().click()
    await expect(page).not.toHaveURL(/marketplace=/)
    // The tab is not a filter: it stays.
    await expect(page).toHaveURL(/status=SHIPPED/)
  })

  test('a header sorts on the server; Export CSV is the same list as CSV', async ({ page }) => {
    await open(page)
    const total = page.getByRole('columnheader', { name: 'Total', exact: true })
    const read = page.waitForRequest((r) => r.url().includes('/api/orders?') && r.url().includes('sortBy=totalPrice'))
    await total.click()
    await read
    await expect(page).toHaveURL(/sortBy=totalPrice/)
    const csv = page.getByRole('link', { name: 'Export CSV' })
    await expect(csv).toHaveAttribute('href', /\/api\/orders\/export\.csv\?.*sortBy=totalPrice/)
  })

  test('the row menu opens the order on its invoice and refund', async ({ page }) => {
    await open(page)
    const first = page.locator('.nds-gridcard [col-id="outbound"]').getByRole('button', { name: /^More for order / }).first()
    await first.click()
    await expect(page.getByRole('menuitem', { name: 'Manage invoice' })).toHaveAttribute('href', /\/orders\/[^/?]+\?tab=fiscal$/)
    await expect(page.getByRole('menuitem', { name: 'Refund' })).toHaveAttribute('href', /\/orders\/[^/?]+\?tab=fulfillment#refund$/)
    await page.keyboard.press('Escape')
  })

  test('Mark shipped… asks once with the count; Keep sends nothing; the answer is a banner (write stubbed)', async ({ page }) => {
    let sent: { orderIds: string[] } | null = null
    let key: string | null = null
    await page.route('**/api/orders/bulk-mark-shipped', (route) => {
      sent = route.request().postDataJSON() as { orderIds: string[] }
      key = route.request().headers()['idempotency-key'] ?? null
      return route.fulfill({ json: { ok: true, updated: 1, shipped: 1, refused: [], untaken: [] } })
    })
    await open(page)
    await rowBoxes(page).first().click()
    await page.getByRole('button', { name: 'Mark shipped…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Mark 1 order shipped?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep them' }).click()
    await expect(dialog).toBeHidden()
    expect(sent).toBeNull()
    await page.getByRole('button', { name: 'Mark shipped…' }).click()
    await dialog.getByRole('button', { name: 'Mark shipped', exact: true }).click()
    await expect(page.getByText('1 order marked shipped')).toBeVisible()
    expect(sent!.orderIds).toHaveLength(1)
    // Keyed: the write carries its Idempotency-Key.
    expect(key).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('⋯ More keeps the old toolbar: density, auto-refresh, Refresh now, Columns…, the snapshot, Review rules', async ({ page }) => {
    await open(page)
    const more = page.getByRole('button', { name: 'More for the orders list' })
    await more.click()
    for (const name of ['Compact rows', 'Comfortable rows', 'Spacious rows', 'Off (live feed only)', 'Every 5 minutes', 'Every 15 minutes']) {
      await expect(page.getByRole('menuitemcheckbox', { name })).toBeVisible()
    }
    await expect(page.getByRole('menuitem', { name: 'Review rules' })).toHaveAttribute('href', /\/marketing\/reviews\/requests\/rules$/)
    // Density: spacious rows are taller than compact ones.
    const height = async () => (await rows(page).first().boundingBox())!.height
    const compact = await height()
    await page.getByRole('menuitemcheckbox', { name: 'Spacious rows' }).click()
    await expect.poll(height).toBeGreaterThan(compact)
    // Refresh now reads the list again.
    await more.click()
    const read = page.waitForRequest((r) => r.url().includes('/api/orders?'))
    await page.getByRole('menuitem', { name: 'Refresh now' }).click()
    await read
    // Columns…: untick Status, the column goes; tick it, it comes back.
    await more.click()
    await page.getByRole('menuitem', { name: 'Columns…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Columns' })
    await dialog.getByRole('checkbox', { name: 'Status' }).click()
    await expect(page.getByRole('columnheader', { name: 'Status', exact: true })).toHaveCount(0)
    await dialog.getByRole('checkbox', { name: 'Status' }).click()
    await expect(page.getByRole('columnheader', { name: 'Status', exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Done' }).click()
  })

  test('Lists ▾ opens the old Buyers, Financials and Returns lists and comes back', async ({ page }) => {
    await open(page)
    await page.getByRole('button', { name: 'Open another list' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Returns list' }).click()
    await expect(page).toHaveURL(/list=returns/)
    await page.getByRole('button', { name: 'Open another list' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Buyers list' }).click()
    await expect(page).toHaveURL(/list=customers/)
    await page.getByRole('button', { name: 'Orders grid' }).click()
    await expect(page).not.toHaveURL(/list=/)
    await expect(rows(page).first()).toBeVisible()
  })

  test('Esc clears the ticks; the ONE key hint sits by the pager', async ({ page }) => {
    await open(page)
    await rowBoxes(page).first().click()
    await expect(count(page)).toHaveText('Selected 1')
    await page.locator('.nds-gridcard .ag-row').first().locator('[col-id="status"]').click()
    await page.keyboard.press('Escape')
    await expect(count(page)).not.toHaveText(/^Selected/)
    // The ONE key hint is the sheet footer's `?` (round 2, L2); no pager glyph besides it.
    const help = page.locator('.nds-grid-sheetfoot button.nds-grid-sheet-help')
    await expect(help).toHaveCount(1)
    await expect(page.locator('.nds-grid-pager .info')).toHaveCount(0)
    await help.hover()
    await expect(page.getByRole('tooltip')).toContainText('Keys: / Search')
  })

  test('dark: the Trash confirm opens dark', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await rowBoxes(page).first().click()
    await page.getByRole('button', { name: 'Move to Trash…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Move 1 order to Trash?' })
    await expect(dialog).toBeVisible()
    const rgb = await dialog.evaluate((d) => getComputedStyle(d).backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number))
    expect(rgb[0] + rgb[1] + rgb[2]).toBeLessThan(200)
    await dialog.getByRole('button', { name: 'Keep them' }).click()
  })
})

test.describe('Orders list on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('cards with the short words, no header actions, Show n more, Open in Outbound', async ({ page }) => {
    const response = await page.goto(PAGE)
    expect(response?.status()).toBe(200)
    await expect(page.getByText('Every order, every channel')).toBeVisible()
    await expect(page.getByRole('link', { name: /Ship queue in Outbound/ })).toHaveCount(0)
    for (const name of ['All', 'Seller (FBM)', 'Amazon (FBA)']) await expect(page.getByRole('radio', { name, exact: true })).toBeVisible()
    const cards = page.locator('.nds-cardlist-card')
    await expect(cards.first()).toBeVisible()
    expect(await cards.count()).toBeLessThanOrEqual(6)
    await expect(cards.first().getByRole('link', { name: /Open in Outbound/ }).or(cards.first().getByText('Amazon ships it'))).toBeVisible()
    const more = page.getByRole('button', { name: /^Show \d[\d,]* more$/ })
    if (await more.count()) {
      const before = await cards.count()
      await more.click()
      await expect.poll(() => cards.count()).toBeGreaterThan(before)
    }
    // No horizontal scroll at 390.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('one ⋯ holds the old lists and the More items, 44 px targets; an old list keeps its bar on one line', async ({ page }) => {
    await page.goto(`${PAGE}?status=ALL`)
    const menu = page.getByRole('button', { name: 'More for the orders list' })
    await expect(menu).toBeVisible()
    expect((await menu.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await menu.click()
    const returns = page.getByRole('menuitemcheckbox', { name: 'Returns list' })
    await expect(returns).toBeVisible()
    expect((await returns.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    // The menu stays inside the screen.
    const panel = (await page.getByRole('menu', { name: 'More for the orders list' }).boundingBox())!
    expect(panel.x).toBeGreaterThanOrEqual(0)
    expect(panel.x + panel.width).toBeLessThanOrEqual(390)
    await expect(page.getByRole('menuitemcheckbox', { name: 'Spacious rows' })).toBeVisible()
    await returns.click()
    await expect(page).toHaveURL(/list=returns/)
    const back = page.getByRole('button', { name: 'Orders grid' })
    const more = page.getByRole('button', { name: 'More for the orders list' })
    const [b, m] = [(await back.boundingBox())!, (await more.boundingBox())!]
    expect(Math.abs(b.y - m.y)).toBeLessThan(8)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})
