/**
 * Outbound v2 U17 — Orders › All orders (`/orders`; boards O33OrdersList, O33OrdersListPhone). Shipping moved to Outbound:
 * the banner says so, every order we ship has "Open in Outbound" (→ `/fulfillment/outbound?order=<id>`), FBA says "Amazon
 * ships it", and the old shipment steps (Create shipments, Print packing slip) are gone. Real clicks on the local stack.
 *
 * The Trash step reseeds first and restores what it moved, so the seed stays as it was.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/orders-list.spec.ts
 */
import type { Page } from '@playwright/test'
import { WORKSPACE } from './_fixtures/env'
import { PHONE, expect, expectTheme, test, theme } from './_fixtures/test'

const PAGE = `/w/${WORKSPACE}/orders`

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  // The list has answered: a count in the toolbar (or the empty card).
  await expect(page.locator('.nds-gridcard .nds-toolbar .cnt').or(page.getByText('No orders here'))).toBeVisible()
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
const rows = (page: Page) => page.locator('.nds-gridcard .ag-center-cols-container .ag-row')
const rowBoxes = (page: Page) => page.locator('.nds-gridcard .ag-row').getByRole('checkbox')
const count = (page: Page) => page.locator('.nds-gridcard .nds-toolbar .cnt')

test.describe('Orders list @outbound', () => {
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
    for (const name of ['Grid', 'Customer', 'Financials', 'Returns']) await expect(page.getByRole('radiogroup', { name: 'Columns' }).getByRole('radio', { name })).toBeVisible()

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
    // An FBA order goes nowhere in Outbound: Amazon ships it.
    await expect(rows(page).first().or(page.getByText('No orders here'))).toBeVisible()
    if (await rows(page).count()) await expect(page.locator('.nds-gridcard [col-id="outbound"]').getByText('Amazon ships it').first()).toBeVisible()
  })

  test('each row: product line, tags, status, total and Open in Outbound → the order in Outbound', async ({ page }) => {
    await open(page, '?fulfillment=FBM')
    await expect(rows(page).first()).toBeVisible()
    for (const name of ['Order', 'Product', 'Fulfilment', 'Status', 'Total', 'Outbound']) await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
    // No old shipment steps anywhere on the page.
    await expect(page.getByText('Create shipments')).toHaveCount(0)
    await expect(page.getByText(/Print packing slip/)).toHaveCount(0)

    const link = page.locator('.nds-gridcard [col-id="outbound"]').getByRole('link', { name: /Open in Outbound/ }).first()
    const href = await link.getAttribute('href')
    expect(href).toMatch(/\/fulfillment\/outbound\?order=[^&]+$/)
    const id = new URL(href!, 'http://x').searchParams.get('order')
    await link.click()
    await expect(page).toHaveURL(new RegExp(`/fulfillment/outbound\\?order=${id}`))
  })

  test('the lens swaps the columns between Order and Status', async ({ page }) => {
    await open(page)
    const lens = page.getByRole('radiogroup', { name: 'Columns' })
    await lens.getByRole('radio', { name: 'Customer' }).click()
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
    await expect(page.getByText('1 moved to Trash')).toBeVisible()

    // Put it back from Trash (real clicks): the seed stays as it was.
    await open(page, '?showDeleted=true')
    await expect(page.getByText('Trash', { exact: true }).first()).toBeVisible()
    const row = page.locator(`.nds-gridcard .ag-row[row-id="${moved}"]`).first()
    await row.getByRole('checkbox').click()
    const back = page.waitForResponse((r) => r.url().includes('/api/orders/bulk-restore') && r.request().method() === 'POST')
    await page.getByRole('button', { name: 'Restore' }).click()
    expect((await back).status()).toBe(200)
    await expect(page.getByText('1 order restored')).toBeVisible()
  })

  test('Esc clears the ticks; the ONE key hint sits by the pager', async ({ page }) => {
    await open(page)
    await rowBoxes(page).first().click()
    await expect(count(page)).toHaveText('Selected 1')
    await page.locator('.nds-gridcard .ag-row').first().locator('[col-id="status"]').click()
    await page.keyboard.press('Escape')
    await expect(count(page)).not.toHaveText(/^Selected/)
    await expect(page.locator('.nds-grid-pager [aria-label^="Keys: / Search"]').or(page.locator('.nds-grid-pager').getByLabel(/Keys: \/ Search/))).toHaveCount(1)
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
})
