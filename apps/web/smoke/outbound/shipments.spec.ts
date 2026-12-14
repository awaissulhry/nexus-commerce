/**
 * Outbound v2 — Shipments sheet (ov2/shipments-sheet; boards O18LabelToBuy, O18bStates). Real clicks on the local stack.
 * The base seed puts 2 parcels on Label to buy: 402-6630112-7781045 (Sendcloud, GLS Business Parcel 0-2 kg) and
 * 23-11905-20417 (eBay UK, manual carrier). Every describe reseeds (stack.sh reseed: the local nexus_ov2_test only).
 *
 * Buying a label must never reach a carrier, not even a sandbox: POST bulk-rates and POST print-label are answered here
 * by page.route (the request never leaves the browser). Hold, Move to trash and Enter tracking write the local database.
 * Label printed (PR 2): void-label, bulk-mark-shipped and reprint-label are answered here too (a void reaches a carrier;
 * the label files are fake loopback addresses). One row Mark shipped writes the local database (no worker or scheduler
 * runs on the stack, so no tracking upload leaves).
 * Exceptions (PR 3): the tab's rows are made here from the seeded Label printed parcel; retry, void, mark-shipped are
 * answered here. Trash: Move to trash, Restore and Delete permanently write the local database; the held delete and the
 * 409 answers use rows and answers made here.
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

/** The toolbar's "Trash n" chip (board O21: Trash left the tabs). */
const trashChip = (page: Page) => page.getByRole('button', { name: /^Trash/ })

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

    test('the band, five tabs with server counts and the Trash chip, the columns of Label to buy, the key hint', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await expect(page.getByText('Parcels from our own warehouses, from label to delivery')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible()
      for (const name of ['Label to buy', 'Label printed', 'In transit', 'Delivered', 'Exceptions']) await expect(tab(page, name)).toBeVisible()
      await expect(page.getByRole('tab')).toHaveCount(5)
      await expect(trashChip(page)).toBeVisible()
      await expect(tab(page, 'Label to buy').locator('.nds-tab-count')).toHaveText('2')
      await expect(tab(page, 'Label to buy')).toHaveAttribute('aria-selected', 'true')
      expect(await heads(page)).toEqual(['Order', 'Items', 'Where it is', 'Carrier · tracking', 'Action'])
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

    test('tabs switch by click and by key; the tab is in the address; Delivered rows: Open', async ({ page }) => {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await tab(page, 'Delivered').click()
      await expect(page).toHaveURL(/tab=delivered/)
      await expect(rows(page).first(), 'Delivered is empty: the base seed has 2').toBeVisible()
      await expect.poll(() => heads(page)).toEqual(['Order', 'Items', 'Where it is', 'Carrier · tracking', 'Label cost', 'To channel', 'Action'])
      const firstRef = (await rows(page).first().locator('.nds-cell-title-link').textContent()) ?? ''
      const openLink = (await actionOf(page, firstRef)).getByRole('link', { name: 'Open' })
      await expect(openLink).toHaveAttribute('href', /[?&]order=/)
      await page.keyboard.press('6')
      await expect(trashChip(page)).toHaveAttribute('aria-pressed', 'true')
      await expect(page).toHaveURL(/tab=trash/)
      await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveCount(0)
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

    test('a failed read (R-V1): "Could not read the shipments", the server words, Try again; filters kept', async ({ page, fences }) => {
      fences.allowConsoleError(/500/)
      let fail = true
      await page.route('**/api/fulfillment/shipments?*', async (route) => {
        if (fail && route.request().method() === 'GET') await route.fulfill({ status: 500, json: { error: 'boom' } })
        else await route.continue()
      })
      await fakeRates(page)
      await open(page, '?carrier=SENDCLOUD')
      await expect(page.getByText('Could not read the shipments')).toBeVisible()
      await expect(page.getByText('boom', { exact: true })).toBeVisible()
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

  test.describe('Label printed, In transit (carrier calls answered here)', () => {
    test.beforeAll(reseed)

    /** Label printed with its seeded rows; the first row's order number. */
    async function labelPrinted(page: Page): Promise<string> {
      await open(page, '?tab=label_printed')
      await expect(rows(page).first(), 'Label printed is empty: the base seed has 3').toBeVisible()
      return (await rows(page).first().locator('.nds-cell-title-link').textContent())?.trim() ?? ''
    }
    /**
     * The fixture's printed parcel: 402-6630112-7781045, one printed parcel (its other one still waits for a label). The
     * base seed also prints the two parcels of an order-window hero (B6), so "the first row" may be an order with two
     * printed parcels; the void tests name this one.
     */
    async function fixturePrinted(page: Page): Promise<string> {
      await open(page, '?tab=label_printed')
      await expect(rowOf(page, AMAZON).first(), 'Label printed has no 402-6630112-7781045: the base seed did not land (stack.sh reseed)').toBeVisible()
      await expect(rowOf(page, AMAZON)).toHaveCount(1)
      return AMAZON
    }
    /** The label files: a loopback stub (HTML, so headless Chromium shows it instead of downloading a PDF). */
    async function fakeLabelFiles(page: Page) {
      await page.context().route('**/ov2-labels/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>label stub</title>' }))
    }
    interface Call { key: string | undefined; path: string }
    async function fakeVoid(page: Page, answer: (n: number) => { status: number; json: unknown }) {
      const calls: Call[] = []
      await page.route('**/api/fulfillment/shipments/*/void-label', async (route: Route) => {
        calls.push({ key: route.request().headers()['idempotency-key'], path: new URL(route.request().url()).pathname })
        const a = answer(calls.length)
        await route.fulfill({ status: a.status, json: a.json })
      })
      return calls
    }

    test('the row: Mark shipped, Reprint, no ⋯ (board O19); ticked: Mark 1 shipped, Reprint, PDF Coming later, Void, Hold and Trash held', async ({ page }) => {
      const ref = await labelPrinted(page)
      expect(await heads(page)).toEqual(['Order', 'Items', 'Where it is', 'Carrier · tracking', 'Label cost', 'Action'])
      const action = await actionOf(page, ref)
      await expect(action.getByRole('button', { name: 'Mark shipped' })).toBeVisible()
      await expect(action.getByRole('button', { name: `Reprint the label for ${ref}` })).toBeVisible()
      await expect(action.getByRole('button', { name: `More actions for ${ref}` })).toHaveCount(0)
      await rowOf(page, ref).first().getByRole('checkbox').first().click()
      await expect(page.getByRole('button', { name: 'Mark 1 shipped' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Reprint (1 tab)' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Print all as one PDF' })).toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByRole('button', { name: 'Hold' })).toHaveAttribute('aria-description', 'A parcel with a label cannot be held. Void the label first.')
      await expect(page.getByRole('button', { name: 'Move to trash' })).toHaveAttribute('aria-description', 'A parcel with a label never goes to the trash. Void the label first.')
    })

    test('Reprint: the stored label opens in a new tab; nothing is bought', async ({ page }) => {
      await fakeLabelFiles(page)
      const reprints: string[] = []
      await page.route('**/api/fulfillment/shipments/*/reprint-label', async (route) => {
        reprints.push(route.request().url())
        await route.fulfill({ json: { labelUrl: 'http://localhost/ov2-labels/reprint.pdf', status: 'LABEL_PRINTED' } })
      })
      const ref = await labelPrinted(page)
      const popup = page.waitForEvent('popup')
      await (await actionOf(page, ref)).getByRole('button', { name: `Reprint the label for ${ref}` }).click()
      const tabPage = await popup
      await expect.poll(() => tabPage.url()).toContain('/ov2-labels/reprint.pdf')
      await expect(page.getByText(`Label opened for ${ref}`)).toBeVisible()
      await expect(page.getByText('It opens in a new tab to print. No new label is bought.')).toBeVisible()
      expect(reprints).toHaveLength(1)
    })

    /**
     * The void as the real server answers it: a keyed call's stored answer (a success, a 409 VOIDED_STATE_CHANGED, a 502
     * with outcomeUnknown) is replayed for the same Idempotency-Key and never runs again (command-idempotency
     * storesResponse); every other answer releases the key.
     */
    async function fakeKeyedVoid(page: Page, answer: (n: number) => { status: number; json: Record<string, unknown> }) {
      const calls: Call[] = []
      const stored = new Map<string, { status: number; json: Record<string, unknown> }>()
      let ran = 0
      await page.route('**/api/fulfillment/shipments/*/void-label', async (route: Route) => {
        const key = route.request().headers()['idempotency-key']
        calls.push({ key, path: new URL(route.request().url()).pathname })
        const replay = key ? stored.get(key) : undefined
        if (replay) return route.fulfill({ status: replay.status, json: replay.json })
        const a = answer(++ran)
        const keeps = (a.status >= 200 && a.status < 300) || (a.status === 502 && a.json.outcomeUnknown === true) || (a.status === 409 && a.json.code === 'VOIDED_STATE_CHANGED')
        if (key && keeps) stored.set(key, a)
        await route.fulfill({ status: a.status, json: a.json })
      })
      return { calls, ran: () => ran }
    }

    test('Void label…: VOID_STATE_UNKNOWN → the API holds the parcel (voidUnconfirmed) across reads and a reload, in the order popup too; "It was not voided" frees it', async ({ page, fences }) => {
      fences.allowConsoleError(/502/)
      const UNSURE = 'Nexus is not sure the label was voided at the carrier. Check it at the carrier, then confirm what you found.'
      // The API as it answers after an unknown void (void-unconfirmed.ts): its reads flag the parcel until void-checked.
      let flagged = false
      let orderId = ''
      const ref = await fixturePrinted(page)
      await page.route(/\/api\/fulfillment\/shipments\?/, async (route) => {
        try {
          const response = await route.fetch()
          const json = await response.json() as { items?: Array<Record<string, unknown> & { order?: { channelOrderId?: string } | null }> }
          for (const item of json.items ?? []) {
            if (item.order?.channelOrderId === ref) { item.voidUnconfirmed = flagged; orderId = String(item.orderId ?? '') }
          }
          await route.fulfill({ response, json })
        } catch {
          // The page aborted this read (a newer read replaced it): nothing to answer.
        }
      })
      await page.route(/\/api\/fulfillment\/outbound\/orders\/[^/?]+(\?.*)?$/, async (route) => {
        try {
          const response = await route.fetch()
          const json = await response.json() as { shipments?: Array<Record<string, unknown>> }
          for (const sh of json.shipments ?? []) if (sh.status === 'LABEL_PRINTED') sh.voidUnconfirmed = flagged
          await route.fulfill({ response, json })
        } catch {
          // Aborted read.
        }
      })
      const checked: unknown[] = []
      await page.route('**/api/fulfillment/shipments/*/void-checked', async (route) => {
        checked.push(route.request().postDataJSON())
        flagged = false
        await route.fulfill({ json: { id: 'x', status: 'LABEL_PRINTED' } })
      })
      const carrier = await fakeKeyedVoid(page, (n) => {
        if (n === 1) flagged = true
        return n === 1
          ? { status: 502, json: { code: 'VOID_STATE_UNKNOWN', carrier: 'SENDCLOUD', error: 'Sendcloud did not answer', outcomeUnknown: true } }
          : { status: 409, json: { code: 'VOID_UNCONFIRMED', error: UNSURE } }
      })
      await page.reload()
      await expect(rowOf(page, ref).first()).toBeVisible()
      // Void is tick + bulk bar (board O19 draws no row menu).
      await rowOf(page, ref).first().getByRole('checkbox').first().click()
      await page.getByRole('button', { name: 'Void labels' }).click()
      const ask = page.getByRole('dialog', { name: 'Void 1 label?' })
      await expect(ask.getByText('The carrier cancels each label. Refunds follow the carrier’s own rules.')).toBeVisible()
      await expect(ask.getByRole('button', { name: 'Keep the label', exact: true })).toBeVisible()
      await ask.getByRole('button', { name: 'Void 1 label' }).click()
      const banner = () => page.locator('.nds-banner').filter({ hasText: `Not sure the label for ${ref} was voided` }).first()
      const held = async () => {
        await expect(banner()).toBeVisible()
        await expect(banner().getByText(UNSURE)).toBeVisible()
        await expect(banner().getByRole('button', { name: 'It was voided' })).toBeVisible()
        await expect(banner().getByRole('link', { name: 'Open the order' })).toBeVisible()
        const a = await actionOf(page, ref)
        await expect(a.getByRole('button', { name: 'Mark shipped' })).toHaveAttribute('aria-description', UNSURE)
        await expect(a.getByRole('button', { name: `Reprint the label for ${ref}` })).toHaveAttribute('aria-description', UNSURE)
        await rowOf(page, ref).first().getByRole('checkbox').first().click()
        await expect(page.getByRole('button', { name: 'Mark 1 shipped' })).toHaveAttribute('aria-description', UNSURE)
        await expect(page.getByRole('button', { name: 'Void labels' })).toHaveAttribute('aria-description', UNSURE)
        await rowOf(page, ref).first().getByRole('checkbox').first().click()
      }
      await held()
      // A list read shows the label still there: the API flag keeps it held (Refresh, then a reload: a new tab's view).
      await page.getByRole('button', { name: 'Refresh', exact: true }).click()
      await held()
      await page.evaluate(() => window.sessionStorage.clear())
      await page.reload()
      await expect(rows(page).first()).toBeVisible()
      await held()
      // The order popup reads the same flag: its Parcels card holds Void and Mark shipped and asks what the carrier shows.
      await page.goto(`${PAGE}?tab=label_printed&order=${orderId}&section=parcels`)
      const popup = page.getByRole('dialog').first()
      await expect(popup.getByText(UNSURE).first()).toBeVisible()
      await expect(popup.getByRole('button', { name: 'Mark shipped' })).toHaveAttribute('aria-description', UNSURE)
      await expect(popup.getByRole('button', { name: 'It was not voided' })).toBeVisible()
      await page.goto(`${PAGE}?tab=label_printed`)
      await expect(rows(page).first()).toBeVisible()
      // "It was not voided" → asked → the label stands: the row is free again.
      await banner().getByRole('button', { name: 'It was not voided' }).click()
      const confirm = page.getByRole('dialog', { name: 'The label was not voided at the carrier?' })
      await confirm.getByRole('button', { name: 'It was not voided' }).click()
      await expect(page.getByText(`Label kept for ${ref}`)).toBeVisible()
      await expect((await actionOf(page, ref)).getByRole('button', { name: 'Mark shipped' })).not.toHaveAttribute('aria-disabled', 'true')
      expect(checked).toEqual([{ found: 'not-voided' }])
      expect(carrier.calls).toHaveLength(1)
    })

    test('bulk Void with two labels: one voided, one VOIDED_STATE_CHANGED → honest words, no Retry for it', async ({ page, fences }) => {
      fences.allowConsoleError(/409/)
      // Exactly two printed parcels on the list read: the fixture's one and a copy of it under another id (the seed prints
      // 3; the hero's two are left out of this read). The void never leaves the browser.
      await page.route('**/api/fulfillment/shipments?*', async (route) => {
        try {
          const response = await route.fetch()
          const json = await response.json() as { items?: Array<Record<string, unknown> & { id: string; order?: { channelOrderId?: string } | null }>; total?: number }
          const own = json.items?.find((item) => item.order?.channelOrderId === AMAZON)
          if (new URL(route.request().url()).searchParams.get('tab') === 'label_printed' && own) {
            const copy = { ...own, id: 'ov2-copy', trackingNumber: 'COPY1', order: { ...own.order, channelOrderId: 'COPY-ORDER' } }
            json.items = [own, copy]
            json.total = 2
          }
          await route.fulfill({ response, json })
        } catch {
          // The page aborted this read (a newer read replaced it): nothing to answer.
        }
      })
      const calls = await fakeVoid(page, (n) => (n === 1
        ? { status: 200, json: { id: 'x', status: 'PACKED' } }
        : { status: 409, json: { code: 'VOIDED_STATE_CHANGED', error: 'The label was voided at Sendcloud, but the shipment moved meanwhile.' } }))
      await fixturePrinted(page)
      await expect(rows(page)).toHaveCount(2)
      await page.locator('.nds-gridcard .ag-header-select-all').first().click()
      await page.getByRole('button', { name: 'Void labels' }).click()
      await page.getByRole('dialog', { name: 'Void 2 labels?' }).getByRole('button', { name: 'Void 2 labels' }).click()
      const result = page.getByRole('dialog', { name: '1 of 2 labels voided' })
      await expect(result).toBeVisible()
      await expect(result.getByText('Voided, not recorded')).toBeVisible()
      await expect(result.getByText(/voided at the carrier but not recorded on its parcel/)).toBeVisible()
      await expect(result.getByRole('button', { name: /^Retry failed/ })).toHaveCount(0)
      expect(calls).toHaveLength(2)
      expect(calls[0].key).not.toBe(calls[1].key)
    })

    test('bulk Mark shipped: asks (where the tracking goes, per carrier), one call; a refused parcel → Failed, Retry failed (1) asks again', async ({ page }) => {
      const sent: string[][] = []
      await page.route('**/api/fulfillment/shipments/bulk-mark-shipped', async (route) => {
        const ids = (route.request().postDataJSON() as { shipmentIds: string[] }).shipmentIds
        sent.push(ids)
        await route.fulfill({ json: { shipped: 0, skipped: 0, refused: ids.map((id) => ({ id, error: 'This shipment is on hold: release it first.' })) } })
      })
      const ref = await labelPrinted(page)
      await rowOf(page, ref).first().getByRole('checkbox').first().click()
      await page.getByRole('button', { name: 'Mark 1 shipped' }).click()
      const ask = page.getByRole('dialog', { name: 'Mark 1 parcel shipped?' })
      // The seeded parcel is an Amazon Buy Shipping label: Amazon got its tracking when the label was bought.
      await expect(ask.getByText('They move to In transit. Buy Shipping labels gave Amazon their tracking already.')).toBeVisible()
      await expect(ask.getByText('Only parcels with a printed label move. Up to 200 at a time.')).toBeVisible()
      await ask.getByRole('button', { name: 'Mark 1 shipped' }).click()
      const result = page.getByRole('dialog', { name: '0 of 1 parcel marked shipped' })
      await expect(result.getByText('Failed', { exact: true })).toBeVisible()
      await expect(result.getByText(/release it first/)).toBeVisible()
      await result.getByRole('button', { name: 'Retry failed (1)' }).click()
      await expect(page.getByRole('dialog', { name: 'Mark 1 parcel shipped?' })).toBeVisible()
      expect(sent).toHaveLength(1)
    })

    test('In transit: Mark delivered is held, Coming later', async ({ page }) => {
      await open(page, '?tab=in_transit')
      await expect(rows(page).first(), 'In transit is empty: the base seed has some').toBeVisible()
      const ref = (await rows(page).first().locator('.nds-cell-title-link').textContent())?.trim() ?? ''
      const deliver = (await actionOf(page, ref)).getByRole('button', { name: 'Mark delivered' })
      await expect(deliver).toHaveAttribute('aria-disabled', 'true')
      await expect(deliver).toHaveAttribute('aria-description', 'Coming later: a parcel-level delivered route. Today the carrier scan moves it; the order page can mark the order delivered.')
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

    test('Label printed, row Mark shipped: at once, the notice names the channel, the parcel moves to In transit', async ({ page }) => {
      await open(page, '?tab=label_printed')
      await expect(rows(page).first()).toBeVisible()
      const ref = (await rows(page).first().locator('.nds-cell-title-link').textContent())?.trim() ?? ''
      const answer = page.waitForResponse((r) => /\/mark-shipped$/.test(new URL(r.url()).pathname))
      await (await actionOf(page, ref)).getByRole('button', { name: 'Mark shipped' }).click()
      expect((await answer).status()).toBe(200)
      await expect(page.getByText(`${ref} marked shipped`)).toBeVisible()
      // A Buy Shipping label (the seed): Amazon already has the tracking; Nexus never says it sends it now.
      await expect(page.getByText('Amazon already has its tracking from the Buy Shipping label.')).toBeVisible()
      await tab(page, 'In transit').click()
      await expect(rowOf(page, ref).first()).toBeVisible()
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
      await trashChip(page).click()
      await expect(rowOf(page, AMAZON).first()).toBeVisible()
    })
  })

  test.describe('Exceptions (O20; every write answered here)', () => {
    test.beforeAll(reseed)

    type Row = Record<string, unknown> & { id: string; orderId?: string | null; order?: Record<string, unknown> | null }
    const NOPICKUP = 'EXC-NOPICKUP'
    const UPLOAD = 'EXC-UPLOAD'
    const NOSCAN = 'EXC-NOSCAN'
    const RETURNED = 'EXC-RETURNED'
    /**
     * Exceptions answered here: four rows of the board's kinds, made from the seeded Label printed parcel (its real order,
     * so Open the order opens a real popup) under other ids and order numbers. Every other tab reads the database.
     */
    async function fakeExceptions(page: Page) {
      await page.context().route('**/ov2-track/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>tracking stub</title>' }))
      await page.route('**/api/fulfillment/shipments?*', async (route) => {
        const url = new URL(route.request().url())
        if (url.searchParams.get('tab') !== 'exceptions') { await route.fallback(); return }
        try {
          url.searchParams.set('tab', 'label_printed')
          const response = await route.fetch({ url: url.toString() })
          const json = await response.json() as { items: Row[]; total: number; counts: { tabs: Record<string, number> } }
          const base = json.items[0]
          const make = (id: string, ref: string, over: Record<string, unknown>): Row => ({ ...base, id, order: { ...base.order, channelOrderId: ref }, ...over })
          const items = [
            make('exc-nopickup', NOPICKUP, { status: 'LABEL_PRINTED', exceptionReason: 'NO_PICKUP_48H', trackingUpload: null }),
            make('exc-upload', UPLOAD, { status: 'SHIPPED', labelUrl: null, shippedAt: new Date().toISOString(), exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 'exc-up-1', status: 'FAILED', lastError: 'eBay refused carrier “BRT Express”' } }),
            make('exc-noscan', NOSCAN, { status: 'SHIPPED', labelUrl: null, shippedAt: new Date(Date.now() - 80 * 3_600_000).toISOString(), exceptionReason: 'NO_SCAN_72H', trackingUrl: 'http://localhost/ov2-track/GLS1', trackingUpload: null }),
            make('exc-returned', RETURNED, { status: 'RETURNED', labelUrl: null, exceptionReason: 'RETURNED', trackingUpload: null }),
          ]
          await route.fulfill({ json: { ...json, tab: 'exceptions', items, total: items.length, counts: { tabs: { ...json.counts.tabs, exceptions: items.length } } } })
        } catch {
          // The page aborted this read (a newer read replaced it): nothing to answer.
        }
      })
    }
    async function exceptions(page: Page) {
      await fakeExceptions(page)
      await open(page, '?tab=exceptions')
      await expect(rowOf(page, NOPICKUP).first(), 'Label printed is empty: the base seed has 1 (the Exceptions rows are made from it)').toBeVisible()
      await expect(rows(page)).toHaveCount(4)
    }
    const menuOf = async (page: Page, ref: string) => {
      const trigger = (await actionOf(page, ref)).getByRole('button', { name: `More actions for ${ref}` })
      await trigger.click()
      await expect(page.getByRole('menu')).toBeVisible()
      return trigger
    }
    interface Call { body: unknown; key: string | undefined }
    async function fakeRetry(page: Page, answer: (n: number, ids: string[]) => { status: number; json: unknown }) {
      const calls: Call[] = []
      await page.route('**/api/fulfillment/outbound/tracking-uploads/retry', async (route: Route) => {
        const body = route.request().postDataJSON() as { ids: string[] }
        calls.push({ body, key: route.request().headers()['idempotency-key'] })
        const a = answer(calls.length, body.ids)
        await route.fulfill({ status: a.status, json: a.json })
      })
      return calls
    }

    test('the problem column, the board’s buttons per row, and ⋯ with every item in the board’s order', async ({ page }) => {
      await exceptions(page)
      expect(await heads(page)).toEqual(['Order', 'Items', 'Problem', 'Where it is', 'Carrier · tracking', 'Label cost', 'Action'])
      // Visual pass (O20): the reason as a dot Pill, its whole sentence in the tip; Upload failed links to the detail.
      const upload = rowOf(page, UPLOAD).first()
      await expect(upload.locator('.nds-pill.has-dot')).toHaveText('Upload failed')
      await expect(upload.locator('.nds-pill.has-dot')).toHaveAttribute('title', /^Tracking upload failed · eBay refused carrier/)
      await expect(upload.getByRole('link', { name: 'Tracking detail' })).toHaveAttribute('href', /\/fulfillment\/outbound\/tracking\?tab=failed&upload=exc-up-1/)
      const noscan = rowOf(page, NOSCAN).first()
      await expect(noscan.locator('.nds-pill.has-dot')).toHaveText('No carrier scan')
      await expect(noscan.locator('.nds-duecell[data-variant="bar"]')).toHaveText(/^Late 3 d$/)
      await expect(noscan.locator('.nds-duecell-bar')).toHaveClass(/is-capped/)
      await expect((await actionOf(page, NOPICKUP)).getByRole('button', { name: 'Mark shipped' })).toBeVisible()
      await expect((await actionOf(page, UPLOAD)).getByRole('button', { name: 'Retry tracking' })).toBeVisible()
      await expect((await actionOf(page, NOSCAN)).getByRole('button', { name: 'Track' })).toBeVisible()
      await expect((await actionOf(page, RETURNED)).getByRole('link', { name: 'Open order' })).toHaveAttribute('href', /[?&]order=/)

      // The board's O-20b: a label-printed parcel's menu.
      const trigger = await menuOf(page, NOPICKUP)
      await expect(page.getByRole('menuitem')).toHaveText(['Void label…', /^Release/, 'Contact customer…', 'Open the order'])
      const release = page.getByRole('menuitem', { name: /^Release/ })
      await expect(release).toHaveAttribute('aria-disabled', 'true')
      await expect(release).toContainText('Only for held parcels (Ship queue, On hold tab)')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(trigger).toBeFocused()

      await menuOf(page, UPLOAD)
      await expect(page.getByRole('menuitem')).toHaveText(['Retry tracking', /^Release/, 'Contact customer…', 'Open the order'])
      await page.keyboard.press('Escape')

      await menuOf(page, RETURNED)
      await expect(page.getByRole('menuitem')).toHaveText([/^Release/, 'Contact customer…', 'Open the order', 'Open the return (opens Returns in Nexus)'])
      await expect(page.getByRole('menuitem', { name: 'Open the return (opens Returns in Nexus)' })).toHaveAttribute('href', /\/fulfillment\/returns$/)
      await page.getByRole('menuitem', { name: 'Open the order' }).click()
      await expect(page).toHaveURL(/[?&]order=/)
      await expect(page.getByRole('dialog').first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page).not.toHaveURL(/[?&]order=/)
    })

    test('Open the return: the Returns page in Nexus', async ({ page }) => {
      await exceptions(page)
      await menuOf(page, RETURNED)
      await page.getByRole('menuitem', { name: 'Open the return (opens Returns in Nexus)' }).click()
      await expect(page).toHaveURL(/\/fulfillment\/returns$/)
    })

    test('Retry tracking (row button and ⋯): one keyed call with the failed upload, the board’s notice', async ({ page }) => {
      const calls = await fakeRetry(page, (_, ids) => ({ status: 200, json: { requeued: ids.length, skipped: [] } }))
      await exceptions(page)
      await (await actionOf(page, UPLOAD)).getByRole('button', { name: 'Retry tracking' }).click()
      await expect(page.getByText(`Retry queued for ${UPLOAD}`)).toBeVisible()
      await expect(page.getByText('The paced upload job sends it in the next minutes.')).toBeVisible()
      await menuOf(page, UPLOAD)
      await page.getByRole('menuitem', { name: 'Retry tracking' }).click()
      await expect(page.getByText(`Retry queued for ${UPLOAD}`)).toBeVisible()
      expect(calls.map((c) => c.body)).toEqual([{ ids: ['exc-up-1'] }, { ids: ['exc-up-1'] }])
      expect(calls[0].key).toBeTruthy()
      // A done answer drops the key: the next deliberate press is a new command.
      expect(calls[1].key).not.toBe(calls[0].key)
    })

    test('Retry tracking with no answer: Not sure, the row waits for a read; the next press sends the SAME key', async ({ page, fences }) => {
      fences.allowConsoleError(/Failed to load resource|net::ERR_FAILED/)
      let n = 0
      const keys: Array<string | undefined> = []
      await page.route('**/api/fulfillment/outbound/tracking-uploads/retry', async (route: Route) => {
        n += 1
        keys.push(route.request().headers()['idempotency-key'])
        if (n === 1) await route.abort('failed')
        else await route.fulfill({ json: { requeued: 1, skipped: [] } })
      })
      await exceptions(page)
      await (await actionOf(page, UPLOAD)).getByRole('button', { name: 'Retry tracking' }).click()
      await expect(page.getByText(`Not sure the retry for ${UPLOAD} was queued`)).toBeVisible()
      const again = (await actionOf(page, UPLOAD)).getByRole('button', { name: 'Retry tracking' })
      await expect(again).not.toHaveAttribute('aria-disabled', 'true')
      await again.click()
      await expect(page.getByText(`Retry queued for ${UPLOAD}`)).toBeVisible()
      expect(keys).toHaveLength(2)
      expect(keys[1]).toBe(keys[0])
    })

    test('ticked: Retry tracking (n) and Void labels (n) count only the rows each takes; both run', async ({ page }) => {
      const calls = await fakeRetry(page, (_, ids) => ({ status: 200, json: { requeued: ids.length, skipped: [] } }))
      const voids: string[] = []
      await page.route('**/api/fulfillment/shipments/*/void-label', async (route: Route) => {
        voids.push(new URL(route.request().url()).pathname)
        await route.fulfill({ json: { id: 'exc-nopickup', status: 'PACKED' } })
      })
      await exceptions(page)
      for (const ref of [NOPICKUP, UPLOAD, NOSCAN]) await rowOf(page, ref).first().getByRole('checkbox').first().click()
      await expect(page.locator('.nds-toolbar .cnt')).toHaveText('Selected 3 of 4')
      const retry = page.getByRole('button', { name: 'Retry tracking (1)' })
      const voidLabels = page.getByRole('button', { name: 'Void labels (1)' })
      await expect(retry).toBeVisible()
      await expect(voidLabels).toBeVisible()
      await rowOf(page, NOPICKUP).first().getByRole('checkbox').first().click()
      await expect(page.getByRole('button', { name: 'Void labels (0)' })).toHaveAttribute('aria-description', 'No ticked parcel has a printed label')
      await rowOf(page, NOPICKUP).first().getByRole('checkbox').first().click()
      await retry.click()
      // One parcel taken: the board's one-parcel words.
      await expect(page.getByText(`Retry queued for ${UPLOAD}`)).toBeVisible()
      expect(calls.map((c) => c.body)).toEqual([{ ids: ['exc-up-1'] }])
      // The ticks are cleared after a ticked step: tick the label-printed row again for Void.
      await rowOf(page, NOPICKUP).first().getByRole('checkbox').first().click()
      await page.getByRole('button', { name: 'Void labels (1)' }).click()
      const dialog = page.getByRole('dialog', { name: 'Void 1 label?' })
      await expect(dialog.getByRole('button', { name: 'Keep the label', exact: true })).toBeVisible()
      await dialog.getByRole('button', { name: 'Void 1 label' }).click()
      await expect(page.getByText(`Label voided for ${NOPICKUP}`)).toBeVisible()
      expect(voids).toEqual([expect.stringMatching(/\/api\/fulfillment\/shipments\/exc-nopickup\/void-label$/)])
    })

    test('Void label… from ⋯ asks; Esc gives the focus back to the row’s ⋯; Mark shipped and Track run', async ({ page, fences }) => {
      fences.allowConsoleError(/409/)
      const voids: string[] = []
      await page.route('**/api/fulfillment/shipments/*/void-label', async (route: Route) => {
        voids.push(new URL(route.request().url()).pathname)
        await route.fulfill({ status: 409, json: { code: 'CARRIER_REFUSED', error: 'Sendcloud refused', reason: 'already collected', carrier: 'SENDCLOUD' } })
      })
      await page.route('**/api/fulfillment/shipments/exc-nopickup/mark-shipped', async (route: Route) => { await route.fulfill({ json: { id: 'exc-nopickup', status: 'SHIPPED' } }) })
      await exceptions(page)
      const trigger = await menuOf(page, NOPICKUP)
      await page.getByRole('menuitem', { name: 'Void label…' }).click()
      const dialog = page.getByRole('dialog', { name: 'Void 1 label?' })
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(trigger).toBeFocused()
      await menuOf(page, NOPICKUP)
      await page.getByRole('menuitem', { name: 'Void label…' }).click()
      await dialog.getByRole('button', { name: 'Void 1 label' }).click()
      await expect(page.getByText('Sendcloud refused: already collected')).toBeVisible()
      expect(voids).toHaveLength(1)

      await (await actionOf(page, NOPICKUP)).getByRole('button', { name: 'Mark shipped' }).click()
      await expect(page.getByText(`${NOPICKUP} marked shipped`)).toBeVisible()

      const popup = page.waitForEvent('popup')
      await (await actionOf(page, NOSCAN)).getByRole('button', { name: 'Track' }).click()
      await (await popup).waitForURL('http://localhost/ov2-track/GLS1')
      await expect(page.getByText('Opened the tracking page')).toBeVisible()
    })

    test('Contact customer…: the order page’s draft modal (R8), Cancel · Save draft, one keyed draft (answered here)', async ({ page }) => {
      const drafts: Array<{ key: string | undefined; body: unknown }> = []
      await page.route('**/api/orders/*/buyer-messages/draft', async (route: Route) => {
        drafts.push({ key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() })
        await route.fulfill({ status: 200, json: { id: 'bm_1', status: 'DRAFT' } })
      })
      await exceptions(page)
      await menuOf(page, UPLOAD)
      await page.getByRole('menuitem', { name: 'Contact customer…' }).click()
      const dialog = page.getByRole('dialog', { name: /^Message to / })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible()
      const save = dialog.getByRole('button', { name: 'Save draft' })
      await expect(save).toHaveAttribute('aria-disabled', 'true')
      await dialog.getByLabel('Message', { exact: true }).fill('Hello, a short note.')
      if (await dialog.getByText('Pick one…').count()) await dialog.getByLabel('Kind of message').selectOption('delay-apology')
      await save.click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
      expect(drafts).toHaveLength(1)
      expect(drafts[0].key).toBeTruthy()
    })
  })

  test.describe('Trash (O21) on the local database', () => {
    test.beforeEach(reseed)

    /** Moves the seeded Amazon parcel to the trash (a real write), then opens Trash. */
    async function trashOne(page: Page) {
      await fakeRates(page)
      await open(page)
      await labelToBuy(page)
      await rowOf(page, AMAZON).first().getByRole('checkbox').first().click()
      await page.getByRole('button', { name: 'Move to trash' }).click()
      await page.getByRole('dialog', { name: 'Move 1 shipment to the trash?' }).getByRole('button', { name: 'Move 1 to trash' }).click()
      await expect(page.getByText('1 shipment moved to the trash')).toBeVisible()
      await trashChip(page).click()
      await expect(rowOf(page, AMAZON).first()).toBeVisible()
    }

    test('row Restore: at once, the board’s notice, the parcel is back in Label to buy', async ({ page }) => {
      await trashOne(page)
      expect(await heads(page)).toEqual(['Order', 'Items', 'Status', 'Carrier · tracking', 'Moved to trash', 'Action'])
      const answer = page.waitForResponse((r) => /\/bulk-restore$/.test(new URL(r.url()).pathname))
      await (await actionOf(page, AMAZON)).getByRole('button', { name: 'Restore' }).click()
      expect((await answer).status()).toBe(200)
      await expect(page.getByText(`${AMAZON} restored`)).toBeVisible()
      await expect(page.getByText('It is back in Label to buy.')).toBeVisible()
      await expect(rowOf(page, AMAZON)).toHaveCount(0)
      await tab(page, 'Label to buy').click()
      await expect(rowOf(page, AMAZON).first()).toBeVisible()
    })

    test('ticked: Restore 1 and Delete permanently; Delete asks with typed DELETE, then erases it', async ({ page }) => {
      await trashOne(page)
      await rowOf(page, AMAZON).first().getByRole('checkbox').first().click()
      await expect(page.getByRole('button', { name: 'Restore 1' })).toBeVisible()
      await page.getByRole('button', { name: 'Delete permanently' }).click()
      const dialog = page.getByRole('dialog', { name: 'Delete 1 shipment permanently?' })
      await expect(dialog.getByText('This cannot be undone. Their audit history stays.')).toBeVisible()
      const confirm = dialog.getByRole('button', { name: 'Delete permanently' })
      await expect(confirm).toHaveAttribute('aria-disabled', 'true')
      await confirm.click({ force: true })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('textbox').fill('DELETE')
      await expect(confirm).not.toHaveAttribute('aria-disabled', 'true')
      const answer = page.waitForResponse((r) => /\/bulk-hard-delete$/.test(new URL(r.url()).pathname))
      await confirm.click()
      expect((await answer).status()).toBe(200)
      await expect(page.getByText('1 shipment deleted permanently')).toBeVisible()
      await expect(page.getByText('Their audit history stays.')).toBeVisible()
      await expect(rowOf(page, AMAZON)).toHaveCount(0)
    })
  })

  test.describe('Trash: held where a label exists, 409 answers (answered here)', () => {
    test.beforeAll(reseed)

    const FREE = 'TRASH-FREE'
    const LABELLED = 'TRASH-LABEL'
    /** Trash answered here: two binned copies of the seeded Label to buy parcel, one of them with a label. */
    async function fakeTrash(page: Page) {
      await page.route('**/api/fulfillment/shipments?*', async (route) => {
        const url = new URL(route.request().url())
        if (url.searchParams.get('tab') !== 'bin') { await route.fallback(); return }
        try {
          url.searchParams.set('tab', 'label_to_buy')
          const response = await route.fetch({ url: url.toString() })
          const json = await response.json() as { items: Array<Record<string, unknown> & { order?: Record<string, unknown> | null }>; counts: { tabs: Record<string, number> } }
          const base = json.items.find((r) => r.carrierCode !== 'MANUAL') ?? json.items[0]
          const at = new Date().toISOString()
          const items = [
            { ...base, id: 'trash-free', deletedAt: at, order: { ...base.order, channelOrderId: FREE } },
            { ...base, id: 'trash-label', deletedAt: at, status: 'LABEL_PRINTED', labelUrl: 'http://localhost/ov2-labels/x.pdf', trackingNumber: 'GLS9', order: { ...base.order, channelOrderId: LABELLED } },
          ]
          await route.fulfill({ json: { ...json, tab: 'bin', items, total: 2, counts: { tabs: { ...json.counts.tabs, bin: 2 } } } })
        } catch {
          // The page aborted this read: nothing to answer.
        }
      })
      await open(page, '?tab=trash')
      await expect(rows(page)).toHaveCount(2)
    }

    test('Delete permanently is held while a ticked shipment has a label (the board’s reason); untick it to delete the others', async ({ page }) => {
      await fakeTrash(page)
      await page.locator('.nds-gridcard .ag-header-select-all').first().click()
      await expect(page.getByRole('button', { name: 'Restore 2' })).toBeVisible()
      const del = page.getByRole('button', { name: 'Delete permanently' })
      await expect(del).toHaveAttribute('aria-disabled', 'true')
      await expect(del).toHaveAttribute('aria-description', 'Not for shipments with a bought label: restore it and void the label first. Untick it to delete the others.')
      await del.click({ force: true })
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await rowOf(page, LABELLED).first().getByRole('checkbox').first().click()
      await expect(page.getByRole('button', { name: 'Restore 1' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Delete permanently' })).not.toHaveAttribute('aria-disabled', 'true')
    })

    test('409 answers in the O22 words: Delete SHIPMENT_LABELLED, Restore SHIPMENT_SECOND_ROOT; nothing changes', async ({ page, fences }) => {
      fences.allowConsoleError(/409/)
      await page.route('**/api/fulfillment/shipments/bulk-hard-delete', async (route) => {
        await route.fulfill({ status: 409, json: { code: 'SHIPMENT_LABELLED', error: 'This shipment has a label or a label purchase in progress: void the label first; a moving parcel never goes to the bin.', shipments: [{ id: 'trash-free', reason: 'LABEL_IN_PROGRESS' }] } })
      })
      await page.route('**/api/fulfillment/shipments/bulk-restore', async (route) => {
        await route.fulfill({ status: 409, json: { code: 'SHIPMENT_SECOND_ROOT', error: 'This order already has another live shipment: cancel or bin that one first.', shipments: [{ id: 'trash-free' }] } })
      })
      await fakeTrash(page)
      await rowOf(page, FREE).first().getByRole('checkbox').first().click()
      await page.getByRole('button', { name: 'Delete permanently' }).click()
      const dialog = page.getByRole('dialog', { name: 'Delete 1 shipment permanently?' })
      await dialog.getByRole('textbox').fill('DELETE')
      await dialog.getByRole('button', { name: 'Delete permanently' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('1 shipment has a label: void the label first')).toBeVisible()
      await expect(page.getByText('409 SHIPMENT_LABELLED: a moving parcel never goes to the trash. Nothing moved.')).toBeVisible()
      await expect(rows(page)).toHaveCount(2)
      // "Show them" (O22) ticks the shipment the 409 named.
      await page.getByRole('button', { name: 'Show them' }).click()
      await expect(page.getByText('1 shipment has a label: void the label first')).toHaveCount(0)
      await expect(rowOf(page, FREE).first().getByRole('checkbox').first()).toBeChecked()
      await rowOf(page, FREE).first().getByRole('checkbox').first().click()

      await (await actionOf(page, FREE)).getByRole('button', { name: 'Restore' }).click()
      await expect(page.getByText('This order already has another live shipment')).toBeVisible()
      await expect(page.getByText(`409 SHIPMENT_SECOND_ROOT · order ${FREE}: cancel that one or move it to the trash, then restore this one.`)).toBeVisible()
      await expect(page.getByRole('link', { name: 'Open the order' })).toHaveAttribute('href', /[?&]order=/)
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

    test.describe('phone (board O18LabelToBuyPhone)', () => {
      test.use({ viewport: PHONE })
      const cards = (page: Page) => page.locator('.nds-cardlist-card')
      const cardOf = (page: Page, ref: string) => cards(page).filter({ hasText: ref })

      for (const mode of ['light', 'dark'] as const) {
        test(`390 ${mode}: cards inside the band’s 16 px edge, the board’s bar and card, 44 px targets, no horizontal scroll`, async ({ page }) => {
          await fakeRates(page)
          await theme(page, mode)
          await open(page)
          await expectTheme(page, mode)
          await expect(cards(page)).toHaveCount(2)
          await expect(page.locator('.ag-root')).toHaveCount(0)
          // Fix batch V (F9, lead): the pinned phone header is the title and one actions row; the subtitle is not drawn.
          await expect(page.getByText('Parcels from our own warehouses, from label to delivery', { exact: true })).toBeHidden()
          await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0)
          await expect(page.getByRole('searchbox', { name: 'Search tracking, order number, customer or SKU' })).toHaveAttribute('placeholder', 'Search or scan')
          await expect(page.getByRole('button', { name: /^Filters/ })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeVisible()
          await expect(page.locator('.nds-cardlist-count')).toHaveText('2 shipments')
          // The card: the grey carrier line with the rate, one button the card's width, 44 px for a thumb.
          await expect(cardOf(page, AMAZON)).toContainText('Sendcloud · GLS Business Parcel 0-2 kg · rate €6.20')
          const buy = cardOf(page, AMAZON).getByRole('button', { name: 'Buy label · €6.20' })
          await expect(buy).toBeVisible()
          const card = (await cardOf(page, AMAZON).boundingBox())!
          const button = (await buy.boundingBox())!
          expect(button.height).toBeGreaterThanOrEqual(44)
          expect(button.width).toBeGreaterThan(card.width * 0.8)
          await expect(cardOf(page, EBAY).getByRole('button', { name: 'Enter tracking' })).toBeVisible()
          // The tabs are touch size too.
          expect((await tab(page, 'Label to buy').boundingBox())!.height).toBeGreaterThanOrEqual(44)
          // The tabs and the cards share the band's 16 px inner edge on both sides (the board's padded column).
          const frame = (await page.locator('.nds-area-frame-sheet').boundingBox())!
          const list = (await page.locator('.nds-cardlist').boundingBox())!
          const strip = (await page.locator('.nds-tabs-scroller').boundingBox())!
          expect(Math.round(list.x - frame.x)).toBe(16)
          expect(Math.round(frame.x + frame.width - (list.x + list.width))).toBe(16)
          expect(Math.round(strip.x)).toBe(Math.round(list.x))
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
        })
      }

      test('a card’s Buy label · €6.20: one keyed call with the rate shown, the notice', async ({ page }) => {
        await fakeRates(page)
        const calls = await fakeBuy(page, () => ({ status: 200, json: { id: 'x', status: 'LABEL_PRINTED', costCents: 640, currencyCode: 'EUR', trackingNumber: 'GLS123', labelUrl: null } }))
        await open(page)
        await cardOf(page, AMAZON).getByRole('button', { name: 'Buy label · €6.20' }).click()
        await expect(page.getByText(`Label bought for ${AMAZON}`)).toBeVisible()
        expect(calls).toHaveLength(1)
        expect(calls[0].body).toEqual({ source: 'SENDCLOUD', carrier: 'gls', serviceName: 'GLS Business Parcel 0-2 kg', priceCents: 620, currencyCode: 'EUR' })
        expect(calls[0].key).toBeTruthy()
      })

      test('dark, by keyboard: Select hides the cards’ buttons, Space ticks, Buy 1 label · €6.20 asks once (nothing bought), Done ends it; x ticks the focused card', async ({ page }) => {
        await fakeRates(page)
        const calls = await fakeBuy(page, () => ({ status: 500, json: {} }))
        await theme(page, 'dark')
        await open(page)
        await expectTheme(page, 'dark')
        await expect(cardOf(page, AMAZON).getByRole('button', { name: 'Buy label · €6.20' })).toBeVisible()
        await page.getByRole('button', { name: 'Select', exact: true }).focus()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('checkbox', { name: 'Select all shown' })).toBeVisible()
        // While Select is on, the cards' buttons step aside (board showAct).
        await expect(cards(page).getByRole('button', { name: /^(Buy label|Enter tracking)/ })).toHaveCount(0)
        const box = page.getByRole('checkbox', { name: `Select ${AMAZON}` })
        await box.focus()
        await page.keyboard.press('Space')
        await expect(box).toBeChecked()
        const bulk = page.getByRole('button', { name: 'Buy 1 label · €6.20' })
        expect((await bulk.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await bulk.focus()
        await page.keyboard.press('Enter')
        const dialog = page.getByRole('dialog')
        await expect(dialog).toContainText('Buy 1 label for €6.20?')
        await expectTheme(page, 'dark')
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await page.getByRole('button', { name: 'Done' }).click()
        await expect(page.getByRole('checkbox', { name: 'Select all shown' })).toHaveCount(0)
        await expect(cardOf(page, AMAZON).getByRole('button', { name: 'Buy label · €6.20' })).toBeVisible()
        // x on a focused card ticks it (and turns Select on).
        await cardOf(page, EBAY).getByRole('link', { name: EBAY }).focus()
        await page.keyboard.press('x')
        await expect(page.getByRole('checkbox', { name: `Select ${EBAY}` })).toBeChecked()
        expect(calls).toHaveLength(0)
      })

      test('Label printed: the card’s Mark shipped (44 px); Select → Mark 1 shipped asks; Delivered: Open, no Select', async ({ page }) => {
        await open(page, '?tab=label_printed')
        const card = cards(page).first()
        await expect(card, 'Label printed is empty: the base seed has 1').toBeVisible()
        const ship = card.getByRole('button', { name: 'Mark shipped' })
        await expect(ship).toBeVisible()
        expect((await ship.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await expect(card.getByRole('button', { name: /^Reprint/ })).toHaveCount(0)
        await page.getByRole('button', { name: 'Select', exact: true }).click()
        await card.getByRole('checkbox').check()
        await page.getByRole('button', { name: 'Mark 1 shipped' }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toContainText('Mark 1 parcel shipped?')
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(dialog).toHaveCount(0)
        await tab(page, 'Delivered').click()
        await expect(page).toHaveURL(/tab=delivered/)
        await expect(cards(page).first(), 'Delivered is empty: the base seed has 2').toBeVisible()
        await expect(cards(page).first().getByRole('link', { name: /^Open \S/ })).toHaveAttribute('href', /[?&]order=/)
        await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width)
        // Select with nothing ticked, then another tab: it opens out of select mode, its card buttons back.
        await tab(page, 'Label printed').click()
        await page.getByRole('button', { name: 'Select', exact: true }).click()
        await expect(page.getByRole('checkbox', { name: 'Select all shown' })).toBeVisible()
        await tab(page, 'Label to buy').click()
        await expect(page.getByRole('checkbox', { name: 'Select all shown' })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeVisible()
        await expect(cards(page).getByRole('button', { name: /^(Buy label|Enter tracking)/ }).first()).toBeVisible()
      })

      test('390: the cards’ sort is exactly Newest first / Oldest first, switching it re-orders the cards; no Sort in the Filters sheet', async ({ page }) => {
        await fakeRates(page)
        await open(page)
        await expect(cards(page)).toHaveCount(2)
        const sort = page.locator('.nds-cardlist-sort').getByRole('combobox', { name: 'Sort by' })
        await expect(sort.locator('option')).toHaveText(['Newest first', 'Oldest first'])
        await expect(sort.locator('option:checked')).toHaveText('Newest first')
        const titles = async () => (await cards(page).getByRole('link').filter({ hasText: /^(402-|23-)/ }).allTextContents()).map((t) => t.trim())
        const newest = await titles()
        expect(newest).toHaveLength(2)
        await sort.selectOption({ label: 'Oldest first' })
        await expect(page).toHaveURL(/[?&]sort=oldest/)
        await expect.poll(titles).toEqual([...newest].reverse())
        await sort.selectOption({ label: 'Newest first' })
        await expect(page).not.toHaveURL(/[?&]sort=/)
        await expect.poll(titles).toEqual(newest)
        // The phone has one sort control: the Filters sheet leaves it out.
        await page.getByRole('button', { name: /^Filters/ }).click()
        const sheet = page.getByRole('dialog', { name: 'Filters' })
        await expect(sheet.getByText('Carrier', { exact: true })).toBeVisible()
        await expect(sheet.getByText('Sort', { exact: true })).toHaveCount(0)
      })

      test('five cards, then "Show 2 more"; the press shows all seven', async ({ page }) => {
        await fakeRates(page)
        // Label to buy answered with seven parcels made from the first seeded one (the read only; nothing is written).
        await page.route('**/api/fulfillment/shipments?*', async (route) => {
          const url = new URL(route.request().url())
          if ((url.searchParams.get('tab') ?? 'label_to_buy') !== 'label_to_buy' || url.searchParams.get('pageSize') === '1') { await route.fallback(); return }
          try {
            const response = await route.fetch()
            const json = await response.json() as { items: Array<Record<string, unknown> & { order?: Record<string, unknown> | null }>; total: number; counts: { tabs: Record<string, number> } }
            const base = json.items.find((r) => r.carrierCode !== 'MANUAL') ?? json.items[0]
            const items = Array.from({ length: 7 }, (_, i) => ({ ...base, id: `more-${i}`, order: { ...base.order, channelOrderId: `MORE-${i + 1}` } }))
            await route.fulfill({ json: { ...json, items, total: 7, counts: { tabs: { ...json.counts.tabs, labelToBuy: 7 } } } })
          } catch {
            // The page aborted this read (a newer one replaced it).
          }
        })
        await open(page)
        await expect(cards(page)).toHaveCount(5)
        await expect(page.locator('.nds-cardlist-count')).toHaveText('7 shipments')
        // Select all shown reaches the two cards behind "Show 2 more" too (board toggleAll), and unticks all seven.
        await page.getByRole('button', { name: 'Select', exact: true }).click()
        await page.getByRole('checkbox', { name: 'Select all shown' }).check()
        await expect(page.getByText('7 selected', { exact: true })).toBeVisible()
        await page.getByRole('checkbox', { name: 'Select all shown' }).uncheck()
        await expect(page.getByText('0 selected', { exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Done' }).click()
        await page.getByRole('button', { name: 'Show 2 more' }).click()
        await expect(cards(page)).toHaveCount(7)
        await expect(page.getByRole('button', { name: /^Show \d+ more$/ })).toHaveCount(0)
      })
    })
  })

  test('no permission: the page is refused', async ({ noPermission }) => {
    await noPermission.goto(PAGE)
    await expect(noPermission.getByText("You don't have permission to view this page.")).toBeVisible()
  })
})
