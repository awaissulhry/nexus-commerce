/**
 * Outbound v2 — MCF orders (ov2/mcf; boards O27McfOrders, O27McfOrdersPhone). Real clicks on the local stack, on the
 * seeded MCF orders (#4460 Processing, #4463 Planning, 13-11900-70415 Complete). NEVER presses a real "Cancel at Amazon":
 * every cancel test opens the ask and leaves with "Keep it". Sync is a read at Amazon; on the local stack Amazon is not
 * configured, so its notice says "Not read" with the API's reason — either notice passes, nothing changes.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/mcf.spec.ts
 */
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/mcf')

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'MCF orders' })).toBeVisible()
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
const count = (page: Page) => page.locator('.nds-gridcard .nds-toolbar .cnt')
const rowOf = (page: Page, order: string) => page.locator('.nds-gridcard .ag-row', { hasText: order })

test.describe('MCF orders @outbound', () => {
  test.use({ viewport: DESKTOP })

  test('the old Stock address moves here; the menu has the row under Amazon ships', async ({ page }) => {
    await page.goto(PAGE.replace('/fulfillment/outbound/mcf', '/fulfillment/stock/mcf'))
    await expect(page).toHaveURL(new RegExp(`${PAGE}$`))
    await expect(page.locator('.nds-pagehdr').first()).toContainText(/Outbound\s*›\s*Amazon ships\s*›\s*MCF orders/)
  })

  test('tabs by click and by key; Active is the default; the counts are the rows', async ({ page }) => {
    await open(page)
    await expect(tab(page, 'Active')).toHaveAttribute('aria-selected', 'true')
    await expect(count(page)).toHaveText('2 MCF orders')
    // Never read: the cron's step; once a row was read (a Sync on this stack), when and the next read (visual pass).
    await expect(page.locator('.nds-gridcard .nds-toolbar')).toContainText(/Amazon is read every 15 minutes|Read from Amazon .+ · next read/)
    await expect(rowOf(page, '#4460')).toContainText('Processing')
    await expect(rowOf(page, '#4463')).toContainText('Planning')

    await tab(page, 'All').click()
    await expect(page).toHaveURL(/tab=all/)
    await expect(count(page)).toHaveText('3 MCF orders')

    // A key from inside the page (the focused tab): 3 opens Complete, 2 Active again.
    await page.keyboard.press('3')
    await expect(tab(page, 'Complete')).toHaveAttribute('aria-selected', 'true')
    await expect(rowOf(page, '13-11900-70415')).toContainText('DHL · JJD000390012345678')
    // A finished order has Sync only.
    await expect(rowOf(page, '13-11900-70415').getByRole('button', { name: 'Cancel…' })).toHaveCount(0)
    await page.keyboard.press('2')
    await expect(tab(page, 'Active')).toHaveAttribute('aria-selected', 'true')
  })

  test('visual pass (O27): tab counts, the At Amazon bar filters by status, the row step line', async ({ page }) => {
    await open(page)
    await expect(tab(page, 'All')).toContainText('3')
    await expect(tab(page, 'Active')).toContainText('2')
    await expect(tab(page, 'Complete')).toContainText('1')
    const bar = page.getByRole('group', { name: 'MCF orders at Amazon by status' })
    await expect(bar).toContainText('3 MCF orders · 2 active')
    await expect(rowOf(page, '#4460')).toContainText('Step 4 of 5')
    // Planning sits in Active: the tab stays, the rows narrow.
    await bar.getByRole('button', { name: /^Planning/ }).click()
    await expect(page).toHaveURL(/[?&]status=PLANNING/)
    await expect(count(page)).toHaveText('1 MCF order')
    await expect(rowOf(page, '#4463')).toHaveCount(1)
    // Complete is not in Active: the page goes to All.
    await bar.getByRole('button', { name: /^Complete/ }).click()
    await expect(page).toHaveURL(/[?&]tab=all/)
    await expect(rowOf(page, '13-11900-70415')).toHaveCount(1)
    await expect(count(page)).toHaveText('1 MCF order')
    await bar.getByRole('button', { name: /^Complete/ }).click()
    await expect(page).not.toHaveURL(/status=/)
    await expect(count(page)).toHaveText('3 MCF orders')
  })

  test('Refresh reads the list again and says so', async ({ page }) => {
    await open(page)
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByText('List read again')).toBeVisible()
  })

  test('a row\'s Sync: Amazon\'s answer in the notice (skipped, with a note, when the stack cannot reach Amazon)', async ({ page, fences }) => {
    await open(page)
    await rowOf(page, '#4460').getByRole('button', { name: 'Sync #4460 from Amazon' }).click()
    const notice = page.getByText(/^(Read from Amazon: |Not read: )MCF-4460/)
    await expect(notice).toBeVisible()
    if ((await notice.textContent())?.startsWith('Not read')) {
      // Without AMAZON_MCF_LIVE the API answers Sync with 400 "MCF: SP-API not configured"; the browser logs that 400.
      fences.allowConsoleError(/status of 400/)
      // The local stack runs without AMAZON_MCF_LIVE: the API answers "MCF: SP-API not configured" and nothing changes.
      test.info().annotations.push({ type: 'stack', description: 'Amazon MCF is not configured on this stack: Sync answered "Not read"' })
      await expect(page.getByText(/SP-API not configured/).first()).toBeVisible()
      await expect(count(page)).toHaveText('2 MCF orders')
      test.skip(true, 'The stack cannot reach Amazon: the success notice is not reachable here')
    }
    await expect(page.getByText(/^Read from Amazon: MCF-4460 (still|now) /)).toBeVisible()
    await expect(page.getByText(/Nexus also reads Amazon every 15 minutes/)).toBeVisible()
  })

  test('the old saved state: the address of a Complete tab with an order open', async ({ page }) => {
    await open(page, '?tab=all')
    const href = await rowOf(page, '13-11900-70415').getByRole('link', { name: '13-11900-70415' }).getAttribute('href')
    const orderId = new URL(href!, 'http://x').searchParams.get('order')
    expect(orderId).toBeTruthy()
    await open(page, `?tab=complete&order=${orderId}`)
    await expect(tab(page, 'Complete')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/tab=complete/)
    await expect(rowOf(page, '13-11900-70415')).toContainText('Complete')
  })

  test('type then click: a typed reason, then Keep it — no cancel is posted', async ({ page }) => {
    await open(page)
    const posts: string[] = []
    page.on('request', (r) => { if (r.method() === 'POST' && /\/cancel$/.test(new URL(r.url()).pathname)) posts.push(r.url()) })
    await rowOf(page, '#4460').getByRole('button', { name: 'Cancel…' }).click()
    const ask = page.getByRole('dialog', { name: 'Cancel 1 MCF order at Amazon?' })
    await ask.getByLabel('Reason (optional)').pressSequentially('Buyer asked to stop it')
    await expect(ask.getByLabel('Reason (optional)')).toHaveValue('Buyer asked to stop it')
    await ask.getByRole('button', { name: 'Keep it' }).click()
    await expect(ask).toBeHidden()
    expect(posts).toEqual([])
    // Asked again: a fresh field (nothing was sent, so nothing is kept).
    await rowOf(page, '#4460').getByRole('button', { name: 'Cancel…' }).click()
    await expect(ask.getByLabel('Reason (optional)')).toHaveValue('')
    await ask.getByRole('button', { name: 'Keep it' }).click()
  })

  test('tick two, Cancel 2… asks once with the count; Keep it changes nothing and gives the focus back', async ({ page }) => {
    await open(page)
    await rowOf(page, '#4460').getByRole('checkbox').click()
    await rowOf(page, '#4463').getByRole('checkbox').click()
    await expect(count(page)).toHaveText(/Selected 2 of 2/)
    await expect(page.getByRole('button', { name: /Sync 2/ })).toBeVisible()
    const opener = page.getByRole('button', { name: /Cancel 2…/ })
    await opener.click()
    const ask = page.getByRole('dialog', { name: 'Cancel 2 MCF orders at Amazon?' })
    await expect(ask).toBeVisible()
    await expect(ask).toContainText('MCF-4460 · #4460')
    await expect(ask).toContainText('MCF-4463 · #4463')
    await expect(ask).toContainText('ship them from IT-MAIN or refund them there')
    await expect(ask.getByRole('button', { name: 'Cancel at Amazon' })).toBeVisible()
    await ask.getByLabel('Reason (optional)').fill('Buyer changed address')
    await ask.getByRole('button', { name: 'Keep it' }).click()
    await expect(ask).toBeHidden()
    await expect(opener).toBeFocused()
    await expect(rowOf(page, '#4460')).toContainText('Processing')
    await expect(rowOf(page, '#4463')).toContainText('Planning')

    // Esc clears the ticks.
    await page.keyboard.press('Escape')
    await expect(count(page)).toHaveText('2 MCF orders')
  })

  test('a row\'s Cancel… asks for that order alone; Esc keeps it', async ({ page }) => {
    await open(page)
    await rowOf(page, '#4463').getByRole('button', { name: 'Cancel…' }).click()
    const ask = page.getByRole('dialog', { name: 'Cancel 1 MCF order at Amazon?' })
    await expect(ask).toContainText('The Shopify order stays open')
    await page.keyboard.press('Escape')
    await expect(ask).toBeHidden()
    await expect(rowOf(page, '#4463')).toContainText('Planning')
  })

  test('the order number opens the order popup', async ({ page }) => {
    await open(page)
    await rowOf(page, '#4460').getByRole('link', { name: '#4460' }).click()
    await expect(page).toHaveURL(/order=/)
    await expect(page.getByRole('dialog')).toBeVisible()
  })

  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}: the ask opens in the page's theme`, async ({ page }) => {
      await theme(page, mode)
      await open(page)
      await expectTheme(page, mode)
      await rowOf(page, '#4460').getByRole('button', { name: 'Cancel…' }).click()
      const ask = page.getByRole('dialog', { name: 'Cancel 1 MCF order at Amazon?' })
      await expect(ask).toBeVisible()
      await ask.getByRole('button', { name: 'Keep it' }).click()
    })
  }
})

test.describe('MCF orders on a phone @outbound', () => {
  test.use({ viewport: PHONE })

  test('cards, no Refresh, no key hint, no horizontal scroll; a card\'s Cancel asks and Keep it keeps', async ({ page }) => {
    await open(page)
    // Fix batch V (F9, lead): the pinned phone header is the title and one actions row; no subtitle on a phone.
    await expect(page.getByRole('heading', { level: 1, name: 'MCF orders' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0)
    const cards = page.getByRole('list', { name: 'MCF orders' })
    // The cards are the list's own items (each card's step line has its own hidden list of steps).
    await expect(cards.locator(':scope > li')).toHaveCount(2)
    const card = cards.locator(':scope > li').filter({ hasText: '#4463' })
    await expect(card).toContainText('Shopify · ')
    await expect(card).toContainText('No tracking yet')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await card.getByRole('button', { name: 'Cancel #4463 at Amazon…' }).click()
    const ask = page.getByRole('dialog', { name: 'Cancel 1 MCF order at Amazon?' })
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Keep it' }).click()
    await expect(ask).toBeHidden()
  })
})
