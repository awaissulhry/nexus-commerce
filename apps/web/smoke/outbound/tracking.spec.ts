/**
 * Outbound v2 — Tracking to channels, the desktop list (ov2/tracking-list; boards O23TrackingFailed, O24TrackingMissing,
 * O23bTrackingStates). Real clicks on the local stack. Runs on a fresh seed AND again without one (old saved state): a
 * retried or sent row has left Failed / Missing then, so those tests check the tab's empty card instead of the confirm.
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts smoke/outbound/tracking.spec.ts
 */
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/tracking')

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Tracking to channels' }).first()).toBeVisible()
  // The list has answered: a count in the toolbar (or the tab's empty card).
  await expect(page.locator('.nds-gridcard .nds-toolbar .cnt')).toHaveText(/\d+ (upload|uploads|shipment|shipments)/)
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
const rowBoxes = (page: Page) => page.locator('.nds-gridcard .ag-row').getByRole('checkbox')

test.describe('Tracking to channels @outbound', () => {
  test('tabs switch by click and by key; tiles and counts are the server\'s', async ({ page }) => {
    await open(page)
    await expect(tab(page, 'Failed')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('Sending to', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Failed/ }).first()).toHaveAttribute('aria-pressed', 'true')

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

    // The "Pending > 24 h" tile opens Pending with its filter, a second press lifts it.
    const tile = page.getByRole('button', { name: /^Pending > 24 h/ })
    await tile.click()
    await expect(tab(page, 'Pending')).toHaveAttribute('aria-selected', 'true')
    await expect(tile).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(/old=1/)
    await tile.click()
    await expect(tile).toHaveAttribute('aria-pressed', 'false')
  })

  test('Failed: tick rows, Retry asks with the count (Cancel, then confirm) and the API answers', async ({ page }) => {
    await open(page)
    const boxes = rowBoxes(page)
    if (await boxes.count() === 0) {
      // Old saved state: the rows were retried by the first run.
      await expect(page.getByText('No failed uploads')).toBeVisible()
      await expect(page.getByText('Every tracking number reached its channel.')).toBeVisible()
      return
    }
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
  })

  test('Missing: a row\'s Send asks with the count and queues it', async ({ page }) => {
    await open(page, '?tab=missing')
    const send = page.locator('.nds-gridcard .ag-row').first().getByRole('button', { name: 'Send', exact: true })
    if (await send.count() === 0) {
      await expect(page.getByText('Nothing missing')).toBeVisible()
      await expect(page.getByText('Every shipped parcel with a tracking number has an upload.')).toBeVisible()
      return
    }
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
    await expect(page.getByText(body.queued === 1 ? '1 tracking number queued for the channel' : 'No tracking number was queued')).toBeVisible()
  })

  test('search typed then cleared; the key hint opens', async ({ page }) => {
    await open(page, '?tab=sent')
    const count = page.locator('.nds-toolbar .cnt')
    const before = await count.textContent()
    const first = page.locator('.nds-gridcard .ag-row').first().locator('.nds-cell-title-link').first()
    const orderNumber = (await first.textContent())?.trim() ?? ''
    expect(orderNumber).not.toBe('')
    const box = page.getByRole('searchbox', { name: 'Search order number or tracking number' })
    await box.click()
    await box.pressSequentially(orderNumber)
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(orderNumber)
    await expect(count).toHaveText(/^1 upload$/)
    await box.fill('')
    await expect(page).not.toHaveURL(/q=/)
    await expect(count).toHaveText(before ?? '')

    // "/" focuses the search from the page (a focused tab).
    await tab(page, 'Sent').focus()
    await page.keyboard.press('/')
    await expect(box).toBeFocused()

    // The ONE key hint, by the pager.
    const hint = page.locator('.nds-grid-pager .info')
    await expect(hint).toHaveCount(1)
    await hint.hover()
    await expect(page.getByRole('tooltip')).toHaveText(/^Keys: \/ Search · j Next row · k Previous row · Enter Open the details · 1–4 Tabs$/)
  })

  test('an order link and Details write the address', async ({ page }) => {
    await open(page, '?tab=sent')
    const row = page.locator('.nds-gridcard .ag-row').first()
    await row.getByRole('button', { name: 'Details' }).click()
    await expect(page).toHaveURL(/upload=/)
    await row.locator('.nds-cell-title-link').first().click()
    await expect(page).toHaveURL(/order=/)
    await expect(page).toHaveURL(/tab=sent/)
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
      expect(geo.vw - geo.right).toBe(16)
    })
  }

  test.describe('phone', () => {
    test.use({ viewport: PHONE })
    test('390 × 844: no horizontal scroll, no key hint', async ({ page }) => {
      await open(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
      await expect(page.locator('.nds-grid-pager .info')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Filters/ })).toBeVisible()
    })
  })
})
