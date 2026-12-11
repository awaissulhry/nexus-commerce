/**
 * Outbound v2 — Shipments sheet (ov2/shipments-sheet; boards O18LabelToBuy, O18bStates). Real clicks on the local stack.
 * The base seed puts 2 parcels on Label to buy: 402-6630112-7781045 (Sendcloud, GLS Business Parcel 0-2 kg) and
 * 23-11905-20417 (eBay UK, manual carrier). Every describe reseeds (stack.sh reseed: the local nexus_ov2_test only).
 *
 * Buying a label must never reach a carrier, not even a sandbox: POST bulk-rates and POST print-label are answered here
 * by page.route (the request never leaves the browser). Hold, Move to trash and Enter tracking write the local database.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3201 npx playwright test -c smoke/outbound.config.ts smoke/outbound/shipments.spec.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const PAGE = outbound('/shipments')
const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')
const AMAZON = '402-6630112-7781045'
const EBAY = '23-11905-20417'

function reseed() {
  if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through the worktree's stack.sh`)
  execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
}

/** The grid's column heads, the tick column's empty one left out. */
const heads = async (page: Page) => (await page.locator('.nds-gridcard .ag-header-cell-text').allTextContents()).filter(Boolean)
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
/** A grid row's main part (the one with the Order cell; the pinned Action column has its own row element). */
const rows = (page: Page) => page.locator('.nds-gridcard .ag-row:has([col-id="order"])')
const rowOf = (page: Page, ref: string) => rows(page).filter({ hasText: ref })
const actionOf = async (page: Page, ref: string) => {
  const index = await rowOf(page, ref).first().getAttribute('row-index')
  return page.locator(`.nds-gridcard .ag-row[row-index="${index}"]:has([col-id="action"])`)
}

/** bulk-rates, answered here: €6.20 GLS for every Sendcloud parcel asked. */
async function fakeRates(page: Page, priceEur = 6.2) {
  await page.route('**/api/fulfillment/shipments/bulk-rates', async (route: Route) => {
    const { ids } = route.request().postDataJSON() as { ids: string[] }
    await route.fulfill({ json: { results: ids.map((id) => ({ id, priceEur, carrier: 'gls', serviceName: 'GLS Business Parcel 0-2 kg', serviceCode: 'gls_0_2', source: 'SENDCLOUD', matched: 'SERVICE' })) } })
  })
}

/** A parcel's own rates (the order popup's Parcels tab), answered here: the popup never asks a carrier. */
async function fakeParcelRates(page: Page) {
  await page.route('**/api/fulfillment/shipments/*/rates', async (route: Route) => { await route.fulfill({ json: { rates: [] } }) })
}

interface Buy { body: Record<string, unknown>; key: string | undefined }
/** print-label, answered here (never a carrier): each call's body and key, and the answer the test gives. */
async function fakeBuy(page: Page, answer: (n: number) => { status: number; json?: unknown; body?: string }) {
  const calls: Buy[] = []
  await page.route('**/api/fulfillment/shipments/*/print-label', async (route: Route) => {
    calls.push({ body: route.request().postDataJSON() as Record<string, unknown>, key: route.request().headers()['idempotency-key'] })
    const a = answer(calls.length)
    await route.fulfill(a.json !== undefined ? { status: a.status, json: a.json } : { status: a.status, contentType: 'text/plain', body: a.body ?? '' })
  })
  return calls
}

async function open(page: Page, query = '') {
  const response = await page.goto(`${PAGE}${query}`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Shipments' }).first()).toBeVisible()
}

/** Label to buy answered with its 2 seeded rows. */
async function labelToBuy(page: Page) {
  await expect(rowOf(page, AMAZON).first(), 'Label to buy is empty: the base seed did not land (stack.sh reseed)').toBeVisible()
  await expect(rows(page)).toHaveCount(2)
}

test.describe('Shipments @outbound', () => {
  test.describe('reads', () => {
    test.beforeAll(reseed)

    test('the band, six tabs with server counts, the columns of Label to buy, the key hint', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await expect(page.getByText('Parcels from our own warehouses, from label to delivery')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible()
      for (const name of ['Label to buy', 'Label printed', 'In transit', 'Delivered', 'Exceptions', 'Trash']) await expect(tab(page, name)).toBeVisible()
      await expect(tab(page, 'Label to buy').locator('.nds-tab-count')).toHaveText('2')
      await expect(tab(page, 'Label to buy')).toHaveAttribute('aria-selected', 'true')
      expect(await heads(page)).toEqual(['Order', 'Items', 'Status', 'Carrier · tracking', 'Created', 'Action'])
      await expect(page.locator('.nds-toolbar .cnt')).toHaveText('2 shipments')
      await expect(page.getByText('shipments in Label to buy')).toBeVisible()
      await expect(page.getByRole('searchbox', { name: 'Search tracking, order number, customer or SKU' })).toBeVisible()
    })

    test('the rate on the row: Buy label · €6.20; the manual parcel: Enter tracking', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await expect((await actionOf(page, AMAZON)).getByRole('button', { name: 'Buy label · €6.20' })).toBeVisible()
      await expect((await actionOf(page, EBAY)).getByRole('button', { name: 'Enter tracking' })).toBeVisible()
      await expect(rowOf(page, AMAZON).first()).toContainText('GLS Business Parcel 0-2 kg')
    })

    test('tabs switch by click and by key; the tab is in the address; other tabs have no actions', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await tab(page, 'Delivered').click()
      await expect(page).toHaveURL(/tab=delivered/)
      await expect(rows(page).first(), 'Delivered is empty: the base seed has 2').toBeVisible()
      await expect.poll(() => heads(page)).toEqual(['Order', 'Items', 'Carrier · tracking', 'Delivered', 'Label cost', 'To channel'])
      await expect(page.locator('.nds-gridcard [col-id="action"]')).toHaveCount(0)
      await page.keyboard.press('6')
      await expect(tab(page, 'Trash')).toHaveAttribute('aria-selected', 'true')
      await expect(page).toHaveURL(/tab=trash/)
      await page.keyboard.press('1')
      await expect(tab(page, 'Label to buy')).toHaveAttribute('aria-selected', 'true')
      await expect(page).not.toHaveURL(/tab=/)
    })

    test('a filter lives in the address, narrows the rows ("1 shown of 2") and Clear filters brings them back', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await page.getByRole('button', { name: /^Carrier/ }).first().click()
      await page.getByRole('option', { name: 'Manual carrier' }).click()
      await expect(page).toHaveURL(/carrier=MANUAL/)
      await expect(rows(page)).toHaveCount(1)
      await expect(page.locator('.nds-toolbar .cnt')).toHaveText('1 shown of 2')
      await page.getByRole('searchbox', { name: 'Search tracking, order number, customer or SKU' }).fill('no-such-order-zzz')
      await expect(page).toHaveURL(/q=no-such-order-zzz/)
      await expect(page.getByText('No shipments match')).toBeVisible()
      await page.getByRole('button', { name: 'Clear filters' }).click()
      await expect(page).not.toHaveURL(/carrier=|q=/)
      await expect(rows(page)).toHaveCount(2)
    })

    test('the order number opens the order popup (?order=)', async ({ page }) => {
      await fakeRates(page)
      await fakeParcelRates(page)
      await open(page)
      await labelToBuy(page)
      const link = rowOf(page, AMAZON).first().locator('.nds-cell-title-link')
      await expect(link).toHaveAttribute('href', /[?&]order=/)
      await link.click()
      await expect(page).toHaveURL(/[?&]order=/)
      await expect(page.getByRole('dialog').first()).toBeVisible()
    })

    test('a failed read: "Shipments did not load", the code, Try again; filters kept', async ({ page, fences }) => {
      fences.allowConsoleError(/500/)
      let fail = true
      await page.route('**/api/fulfillment/shipments?*', async (route) => {
        if (fail && route.request().method() === 'GET') await route.fulfill({ status: 500, json: { error: 'boom' } })
        else await route.continue()
      })
      await fakeRates(page)
      await open(page, '?carrier=SENDCLOUD')
      await expect(page.getByText('Shipments did not load')).toBeVisible()
      await expect(page.getByText('The server answered 500. Your filters are kept.')).toBeVisible()
      fail = false
      await page.getByRole('button', { name: 'Try again' }).click()
      await expect(rowOf(page, AMAZON).first()).toBeVisible()
      await expect(page).toHaveURL(/carrier=SENDCLOUD/)
    })
  })

  test.describe('buying (carrier answered here, never reached)', () => {
    test.beforeEach(reseed)

    test('Buy label · €6.20: one keyed call with the rate shown; the notice says what the server charged', async ({ page }) => {
      await fakeRates(page)
      const calls = await fakeBuy(page, () => ({ status: 200, json: { id: 'x', status: 'LABEL_PRINTED', costCents: 640, currencyCode: 'EUR', trackingNumber: 'GLS123', labelUrl: null } }))
      await open(page)
      await labelToBuy(page)
      await (await actionOf(page, AMAZON)).getByRole('button', { name: 'Buy label · €6.20' }).click()
      await expect(page.getByText(`Label bought for ${AMAZON}`)).toBeVisible()
      await expect(page.getByText(/€6\.40 · Sendcloud GLS Business Parcel 0-2 kg\. It is in Label printed/)).toBeVisible()
      expect(calls).toHaveLength(1)
      expect(calls[0].body).toEqual({ source: 'SENDCLOUD', carrier: 'gls', serviceName: 'GLS Business Parcel 0-2 kg', priceCents: 620, currencyCode: 'EUR' })
      expect(calls[0].key).toBeTruthy()
    })

    test('PRICE_CHANGED: said in words, nothing bought, no second call', async ({ page, fences }) => {
      fences.allowConsoleError(/409/)
      await fakeRates(page)
      const calls = await fakeBuy(page, () => ({ status: 409, json: { code: 'PRICE_CHANGED', error: 'The price changed', now: { priceCents: 710, currencyCode: 'EUR' } } }))
      await open(page)
      await labelToBuy(page)
      await (await actionOf(page, AMAZON)).getByRole('button', { name: 'Buy label · €6.20' }).click()
      await expect(page.getByRole('alert').or(page.locator('.nds-banner')).filter({ hasText: 'The price changed to €7.10: nothing was bought' }).first()).toBeVisible()
      await page.waitForTimeout(500)
      expect(calls).toHaveLength(1)
    })

    test('no answer: "Not sure", Buy held until a read; the next press sends the SAME key and buys once', async ({ page, fences }) => {
      fences.allowConsoleError(/502|Failed to load/)
      await fakeRates(page)
      const calls = await fakeBuy(page, (n) => (n === 1
        ? { status: 502, body: 'Bad gateway' }
        : { status: 200, json: { id: 'x', status: 'LABEL_PRINTED', costCents: 620, trackingNumber: 'GLS1', labelUrl: null } }))
      await open(page)
      await labelToBuy(page)
      const buy = (await actionOf(page, AMAZON)).getByRole('button', { name: 'Buy label · €6.20' })
      await buy.click()
      await expect(page.getByText(`Not sure the label for ${AMAZON} was bought`)).toBeVisible()
      // The list read that follows shows the parcel still to buy: Buy is offered again, with the kept key.
      await expect(buy).not.toHaveAttribute('aria-disabled', 'true')
      await buy.click()
      await expect(page.getByText(`Label bought for ${AMAZON}`)).toBeVisible()
      expect(calls).toHaveLength(2)
      expect(calls[0].key).toBeTruthy()
      expect(calls[1].key).toBe(calls[0].key)
    })

    test('bulk: one parcel answers LABEL_BOUGHT_STATE_CHANGED: honest words, no Retry for it', async ({ page, fences }) => {
      // The faked 409 is logged by the browser as a failed resource; that one error is expected here.
      fences.allowConsoleError(/409/)
      // Both seeded parcels as Sendcloud parcels on the list read (the manual one has no label to buy).
      await page.route('**/api/fulfillment/shipments?*', async (route) => {
        try {
          const response = await route.fetch()
          const json = await response.json() as { items?: Array<{ carrierCode: string }> }
          for (const item of json.items ?? []) if (item.carrierCode === 'MANUAL') item.carrierCode = 'SENDCLOUD'
          await route.fulfill({ response, json })
        } catch {
          // The page aborted this read (a newer read replaced it): nothing to answer.
        }
      })
      await fakeRates(page)
      const calls = await fakeBuy(page, (n) => (n === 1
        ? { status: 200, json: { id: 'x', status: 'LABEL_PRINTED', costCents: 620, trackingNumber: 'GLS1', labelUrl: null } }
        : { status: 409, json: { code: 'LABEL_BOUGHT_STATE_CHANGED', labelBought: true, error: 'A label was bought but the shipment changed meanwhile.', trackingNumber: 'GLS2' } }))
      await open(page)
      await labelToBuy(page)
      await expect((await actionOf(page, EBAY)).getByRole('button', { name: 'Buy label · €6.20' })).toBeVisible()
      await page.locator('.nds-gridcard .ag-header-select-all').first().click()
      await page.getByRole('button', { name: 'Buy 2 labels · €12.40' }).click()
      await page.getByRole('dialog', { name: 'Buy 2 labels for €12.40?' }).getByRole('button', { name: /^Buy 2 labels/ }).click()
      const result = page.getByRole('dialog', { name: /1 of 2 labels bought · €6\.20\+ spent/ })
      await expect(result).toBeVisible()
      await expect(result.getByText('Bought, not recorded')).toBeVisible()
      await expect(result.getByText(/bought at the carrier but not recorded on its parcel/)).toBeVisible()
      await expect(result.getByText(/Nothing was charged/)).toHaveCount(0)
      await expect(result.getByRole('button', { name: /^Retry failed/ })).toHaveCount(0)
      expect(calls).toHaveLength(2)

      // The parcel stays on Label to buy with no label: a list read, and a reload of the page, never free it.
      const NOT_RECORDED = 'A label was already bought at the carrier for this parcel, but Nexus did not record it. Open the order and check with the carrier before buying again.'
      await page.keyboard.press('Escape')
      await expect(result).toBeHidden()
      const banner = page.locator('.nds-banner').filter({ hasText: 'A label was already bought at the carrier for' })
      await expect(banner).toHaveCount(1)
      const ref = (await banner.textContent())?.includes(AMAZON) ? AMAZON : EBAY
      const heldBuy = async () => {
        const buy = (await actionOf(page, ref)).getByRole('button', { name: /^Buy label/ })
        await expect(buy).toHaveAttribute('aria-disabled', 'true')
        await expect(buy).toHaveAttribute('aria-description', NOT_RECORDED)
        await expect(banner.getByRole('link', { name: 'Open the order' })).toBeVisible()
      }
      await heldBuy()
      await page.getByRole('button', { name: 'Refresh' }).click()
      await expect(rows(page)).toHaveCount(2)
      await heldBuy()
      await page.reload()
      await labelToBuy(page)
      await heldBuy()
      expect(calls).toHaveLength(2)
    })

    test('bulk: tick both, Buy 1 label · €6.20 (the manual one has no label), confirm, the result', async ({ page }) => {
      await fakeRates(page)
      const calls = await fakeBuy(page, () => ({ status: 200, json: { id: 'x', status: 'LABEL_PRINTED', costCents: 620, trackingNumber: 'GLS1', labelUrl: null } }))
      await open(page)
      await labelToBuy(page)
      await expect((await actionOf(page, AMAZON)).getByRole('button', { name: 'Buy label · €6.20' })).toBeVisible()
      await page.locator('.nds-gridcard .ag-header-select-all').first().click()
      await expect(page.locator('.nds-toolbar .cnt')).toHaveText(/^Selected 2 of 2/)
      await page.getByRole('button', { name: 'Buy 1 label · €6.20' }).click()
      const ask = page.getByRole('dialog', { name: 'Buy 1 label for €6.20?' })
      await expect(ask).toBeVisible()
      await expect(ask.getByText(AMAZON)).toBeVisible()
      await ask.getByRole('button', { name: /^Buy 1 label/ }).click()
      const result = page.getByRole('dialog', { name: /1 of 1 label bought · €6\.20 spent/ })
      await expect(result).toBeVisible()
      await expect(result.getByRole('button', { name: 'Print all as one PDF' })).toHaveAttribute('aria-disabled', 'true')
      expect(calls).toHaveLength(1)
    })
  })

  test.describe('writes on the local database', () => {
    test.beforeEach(reseed)

    test('Enter tracking: held until typed, then saved', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await (await actionOf(page, EBAY)).getByRole('button', { name: 'Enter tracking' }).click()
      const dialog = page.getByRole('dialog', { name: `Enter tracking for ${EBAY}` })
      await expect(dialog).toBeVisible()
      const save = dialog.getByRole('button', { name: 'Save tracking' })
      await expect(save).toHaveAttribute('aria-disabled', 'true')
      await dialog.getByLabel('Tracking number').fill('RM123456789GB')
      const other = dialog.getByLabel('Carrier name')
      if (await other.isVisible()) await other.fill('Royal Mail')
      await expect(save).not.toHaveAttribute('aria-disabled', 'true')
      const answer = page.waitForResponse((r) => /\/tracking$/.test(new URL(r.url()).pathname) && r.request().method() === 'PATCH')
      await save.click()
      expect((await answer).status()).toBe(200)
      await expect(page.getByText(`Tracking saved for ${EBAY}`)).toBeVisible()
    })

    test('Hold: asks with the count and a reason, the parcel leaves the tab', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await rowOf(page, AMAZON).first().getByRole('checkbox').first().click()
      await page.getByRole('button', { name: 'Hold' }).click()
      const dialog = page.getByRole('dialog', { name: 'Hold 1 shipment?' })
      await dialog.getByLabel('Reason').fill('Buyer asked to wait')
      await dialog.getByRole('button', { name: 'Hold 1' }).click()
      await expect(page.getByText('1 shipment held')).toBeVisible()
      await expect(rows(page)).toHaveCount(1)
    })

    test('Move to trash: asks, moves, the row shows in Trash', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await rowOf(page, AMAZON).first().getByRole('checkbox').first().click()
      await page.getByRole('button', { name: 'Move to trash' }).click()
      const dialog = page.getByRole('dialog', { name: 'Move 1 shipment to the trash?' })
      await dialog.getByRole('button', { name: 'Move 1 to trash' }).click()
      await expect(page.getByText('1 shipment moved to the trash')).toBeVisible()
      await tab(page, 'Trash').click()
      await expect(rowOf(page, AMAZON).first()).toBeVisible()
    })
  })

  test.describe('looks', () => {
    test.beforeAll(reseed)

    test('dark at 1440: no horizontal scroll', async ({ page }) => {
      await fakeRates(page)
      await theme(page, 'dark')
      await open(page)
      await labelToBuy(page)
      await expectTheme(page, 'dark')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
    })

    test.describe('phone', () => {
      test.use({ viewport: PHONE })
      test('390: cards (no grid), the phone header, one Filters button, Buy label 44 px tall, no horizontal scroll', async ({ page }) => {
        await fakeRates(page)
        await open(page)
        const cards = page.locator('.nds-cardlist-card')
        await expect(cards).toHaveCount(2)
        await expect(page.locator('.ag-root')).toHaveCount(0)
        await expect(page.getByText('From label to delivery', { exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0)
        await expect(page.getByRole('button', { name: /^Filters/ })).toBeVisible()
        const buy = cards.filter({ hasText: AMAZON }).getByRole('button', { name: 'Buy label · €6.20' })
        await expect(buy).toBeVisible()
        expect((await buy.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await expect(cards.filter({ hasText: EBAY }).getByRole('button', { name: 'Enter tracking' })).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
      })
    })
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})
