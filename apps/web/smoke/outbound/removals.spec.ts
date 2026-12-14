/**
 * Outbound v2 — Removals (ov2/removals; board O28Removals). Coming later: the page reads and writes nothing. Real clicks
 * on the local stack: the heading, the tabs (by click and by keys 1–2), the wizard "How it will work" (Next step / Back,
 * Send to Amazon held with its reason), New removal held, the keyboard path, Esc gives the focus back to the opener, and
 * not one request to the API from anything done on the page.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3201 npx playwright test -c smoke/outbound.config.ts smoke/outbound/removals.spec.ts
 */
import type { Page, Request } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/removals')
const NEW_REMOVAL_HELD = 'Coming later: FBA removals have no service or route yet'
const SEND_HELD = 'Coming later: no route sends a removal yet'

/** Every API call made from now on: fetch, XHR and event streams. Next's own route prefetches (`_rsc`) are pages, not
 *  API calls. */
function apiRequests(page: Page) {
  const seen: string[] = []
  page.on('request', (r: Request) => {
    if (!['fetch', 'xhr', 'eventsource', 'websocket'].includes(r.resourceType())) return
    const url = new URL(r.url())
    if (url.searchParams.has('_rsc') || r.headers()['rsc'] === '1' || url.pathname.startsWith('/_next/')) return
    seen.push(`${r.method()} ${url.origin}${url.pathname}`)
  })
  return seen
}

async function open(page: Page) {
  const response = await page.goto(PAGE)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: /^Removals\s*Coming later$/ })).toBeVisible()
  await expect(page.getByText('Coming later: this list reads nothing yet')).toBeVisible()
  // The shell's own reads (sign-in, menu counts) settle before the page is used.
  await page.waitForLoadState('networkidle')
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name })
const steps = (page: Page) => page.getByRole('dialog', { name: 'New removal: how it will work' })

test.describe('Removals @outbound', () => {
  test('the board: heading, banner, tabs, the MOSS sample on Open and the empty Done; nothing asks the API', async ({ page }) => {
    await open(page)
    const api = apiRequests(page)
    await expect(page.getByText('Take units back from Amazon FBA, or have Amazon dispose of them')).toBeVisible()
    await expect(page.getByText('Coming later: removals are not read yet')).toBeVisible()
    await expect(page.getByText('Preview of the list')).toBeVisible()
    await expect(page.getByText('Sample row, not live data')).toBeVisible()

    await expect(tab(page, 'Open')).toHaveAttribute('aria-selected', 'true')
    const row = page.getByRole('row').filter({ hasText: 'RMV-2291' })
    await expect(row).toHaveCount(1)
    for (const words of ['Return to our warehouse', 'MOSS Tank Bag 12 L', 'MOSS-BAG-GRN-12', 'Amazon IT FBA', 'IT-MAIN', 'Shipped by Amazon', 'Step 2 of 4', 'in progress', 'Made in Seller Central', 'Thu 3 Dec']) {
      await expect(row.getByText(words, { exact: false }).first()).toBeVisible()
    }
    await expect(page.getByText(/AIRMESH/i)).toHaveCount(0)
    // Compact rows, 32 px photo (lead R1; board 49 px rows).
    expect((await row.first().boundingBox())?.height ?? 99).toBeLessThanOrEqual(52)

    await tab(page, 'Done').click()
    await expect(tab(page, 'Done')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('Nothing here in the preview')).toBeVisible()
    await expect(page.getByText('Completed and cancelled removals will show here.')).toBeVisible()
    await tab(page, 'Open').click()
    await expect(page.getByRole('row').filter({ hasText: 'RMV-2291' })).toHaveCount(1)

    // New removal is held: focusable, its reason announced, a click does nothing.
    const add = page.getByRole('button', { name: 'New removal' })
    await expect(add).toHaveAttribute('aria-disabled', 'true')
    await expect(add).toHaveAttribute('aria-description', NEW_REMOVAL_HELD)
    expect(await add.getAttribute('disabled'), 'never plain disabled').toBeNull()
    await add.click({ force: true }) // a real click on a held control: Playwright counts aria-disabled as disabled
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // The wizard, by real clicks, to its held last step.
    await page.getByRole('button', { name: 'How it will work' }).click()
    const dialog = steps(page)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Coming later. Nothing on this preview sends anything.')).toBeVisible()
    await expect(dialog.getByText('Draft: SKUs, units, Return or Dispose')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Back' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Next step' }).click()
    await expect(dialog.getByRole('button', { name: 'Back' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Next step' }).click()
    const send = dialog.getByRole('button', { name: 'Send to Amazon' })
    await expect(send).toHaveAttribute('aria-disabled', 'true')
    await expect(send).toHaveAttribute('aria-description', SEND_HELD)
    expect(await send.getAttribute('disabled'), 'never plain disabled').toBeNull()
    await expect(dialog.getByRole('button', { name: 'Next step' })).toHaveCount(0)
    await send.click({ force: true })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Back' }).click()
    await expect(dialog.getByRole('button', { name: 'Next step' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Close' }).first().click()
    await expect(dialog).toHaveCount(0)

    await page.waitForTimeout(500)
    expect(api, 'requests to the API from the Removals page').toEqual([])
  })

  test('keyboard: 1–2 switch the tabs, the wizard by keys, Esc gives the focus back to How it will work', async ({ page }) => {
    await open(page)
    const api = apiRequests(page)
    await tab(page, 'Open').focus()
    await page.keyboard.press('2')
    await expect(tab(page, 'Done')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('1')
    await expect(tab(page, 'Open')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: 'Show the keyboard shortcuts' }).or(page.getByLabel('Keys: 1–2 Tabs'))).toHaveCount(1)

    const opener = page.getByRole('button', { name: 'How it will work' })
    await opener.focus()
    await page.keyboard.press('Enter')
    const dialog = steps(page)
    await expect(dialog).toBeVisible()
    // Next step twice by keys: the focus lands on the held Send to Amazon, still inside the dialog.
    await dialog.getByRole('button', { name: 'Next step' }).focus()
    await page.keyboard.press('Enter')
    await dialog.getByRole('button', { name: 'Next step' }).focus()
    await page.keyboard.press('Enter')
    const send = dialog.getByRole('button', { name: 'Send to Amazon' })
    await expect(send).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()

    await page.waitForTimeout(500)
    expect(api, 'requests to the API from the Removals page').toEqual([])
  })

  test('dark: the page and the wizard follow the theme', async ({ page }) => {
    await theme(page, 'dark')
    await open(page)
    await expectTheme(page, 'dark')
    await page.getByRole('button', { name: 'How it will work' }).click()
    await expect(steps(page)).toBeVisible()
    const bg = await steps(page).evaluate((el) => getComputedStyle(el).backgroundColor)
    const light = await page.evaluate(() => getComputedStyle(document.body).color)
    // Dark surface: the dialog's background is darker than the body's text colour.
    const lum = (rgb: string) => (rgb.match(/\d+/g) ?? ['0', '0', '0']).slice(0, 3).reduce((a, n) => a + Number(n), 0)
    expect(lum(bg)).toBeLessThan(lum(light))
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390: no sideways scroll, no key hint, the wizard opens', async ({ page }) => {
      await open(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      await expect(page.getByLabel('Keys: 1–2 Tabs')).toHaveCount(0)
      // A card list on a phone (as FBA shipments and MCF), not a grid that scrolls inside its card.
      await expect(page.getByRole('grid')).toHaveCount(0)
      const card = page.locator('li').filter({ hasText: 'RMV-2291' })
      await expect(card).toHaveCount(1)
      await expect(card.getByText('MOSS Tank Bag 12 L', { exact: false })).toBeVisible()
      await expect(card.getByText('Shipped by Amazon').first()).toBeVisible()
      await page.getByRole('button', { name: 'How it will work' }).click()
      await expect(steps(page)).toBeVisible()
    })
  })
})
