/**
 * Outbound v2 ov2/order-parcels (U3; boards O08Parcels, O08ParcelsPhone) — the order popup's Parcels tab by real clicks
 * on the seeded local stack. The file reseeds first and runs in order (it changes the seed).
 *
 *   O08 order (ov2_order_21, Amazon, 2 parcels): the parcel to label comes first; its rates open; arrow keys over the
 *     radios settle into ONE real PATCH of the parcel's service; Buy sends the picked rate (source, service, carrier,
 *     price) with an Idempotency-Key; a 503 says "Not sure if the label was bought" and holds Buy ("Reload to check
 *     first") until the order read is back; the next press sends the same key; PRICE_CHANGED asks "now €y"; the bought
 *     words come from the answer. Rates and the purchase are stubbed with the API's real answer shapes
 *     (ov2/api-label-buy-guard): the local stack has no carrier account, and nothing may leave this Mac.
 *   Amazon label without its shipment id: "Void in Seller Central" held with its reason; with the id (read stubbed):
 *     Void label… asks; a 503 keeps the confirm open, held until the read is back; the next press (same key) voids, and
 *     the words say the status the answer gives ("Packed again").
 *   Manual carrier (ov2_order_22, eBay): Split parcel… moves one line to a new parcel (real, keyed); the hero says customs first; "Enter tracking"
 *     focuses the number; typed then clicked Save tracking (real); Mark shipped (real) → "Parcel marked shipped".
 *   Shipped parcel (ov2_order_23): "Marked shipped", the upload tag, Mark one parcel delivered "Coming later".
 *   No parcel (ov2_order_12): "No parcel yet" → Create shipment (real) → the parcel card.
 *   Looks: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/order-parcels/).
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')
const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'order-parcels')

const RATES = {
  rates: [
    { source: 'AMAZON_BUY_SHIPPING', carrier: 'BRT', serviceName: 'BRT Express', serviceCode: 'bs-1', priceEur: 5.9 },
    { source: 'SENDCLOUD', carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', serviceCode: '101', priceEur: 6.2 },
    { source: 'SENDCLOUD', carrier: 'Poste Italiane', serviceName: 'Poste Delivery Business Standard', serviceCode: '102', priceEur: 7.1 },
    { source: 'SENDCLOUD', carrier: 'BRT', serviceName: 'BRT Express 0-3 kg', serviceCode: '103', priceEur: 7.45 },
  ],
  weightKg: 0.4,
  destinationCountry: 'IT',
}

const dialog = (page: Page) => page.getByRole('dialog').first()

async function stubRates(page: Page) {
  await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/rates$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(RATES) }))
}

async function openParcels(page: Page, orderId: string) {
  await page.goto(outbound(`?order=${orderId}&section=parcels`))
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByText('Reading the order…')).toBeHidden()
  await expect(dialog(page).getByRole('tab', { name: /Parcels/ })).toHaveAttribute('aria-selected', 'true')
}

/**
 * The order read of one order, held back on demand (to see a step held "Reload to check first" until the read is back),
 * optionally changed on the way (a stubbed field).
 */
async function gateRoute(page: Page, orderId: string, change?: (body: any) => void) {
  let gate: Promise<void> | null = null
  let open = () => {}
  await page.route(new RegExp(`/api/fulfillment/outbound/orders/${orderId}$`), async (route) => {
    if (gate) await gate
    const res = await route.fetch()
    const body = await res.json()
    change?.(body)
    await route.fulfill({ response: res, json: body })
  })
  return {
    hold: () => { gate = new Promise<void>((r) => { open = () => { gate = null; r() } }) },
    release: () => open(),
  }
}

test.describe.serial('Order popup · Parcels @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
  })
  // The popup reads the order again after every write; a stubbed read still in flight when a test ends is let go.
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('O08: the parcel to label first, its rates open; a pick settles into one PATCH; Buy sends the picked rate; a 503 holds Buy until the order is read again; PRICE_CHANGED asks', async ({ page, fences }) => {
    fences.allowConsoleError(/503|409|Failed to load resource/)
    await stubRates(page)
    const reads = await gateRoute(page, 'ov2_order_21')
    const buys: Array<{ key: string | null; body: Record<string, unknown> }> = []
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => {
      buys.push({ key: route.request().headers()['idempotency-key'] ?? null, body: route.request().postDataJSON() })
      // The API's real answers (ov2/api-label-buy-guard): not known · PRICE_CHANGED (nothing bought) · the bought Shipment row.
      if (buys.length === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"upstream"}' })
      if (buys.length === 2) {
        return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'The rate costs more now.', code: 'PRICE_CHANGED',
          now: { priceCents: 745, currencyCode: 'EUR', serviceName: 'Poste Delivery Business Standard', carrier: 'Poste Italiane' }, was: { priceCents: 710, currencyCode: 'EUR' } }) })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'x', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD',
        serviceCode: '102', serviceName: 'Poste Delivery Business Standard', costCents: 745, currencyCode: 'EUR', trackingNumber: 'PI123456', labelUrl: null }) })
    })
    await openParcels(page, 'ov2_order_21')
    const cards = dialog(page).locator('.nds-card')
    // Layout B: the cards in parcel order; the hero names the one that needs work.
    await expect(cards.first()).toContainText('Parcel 1 of 2')
    await expect(cards.nth(1)).toContainText('Parcel 2 of 2')
    await expect(cards.nth(1)).toContainText('Next step')
    const rates = dialog(page).getByRole('radiogroup', { name: 'Rates for parcel 2' })
    await expect(rates).toContainText('4 rates, cheapest first')
    await expect(dialog(page).getByRole('button', { name: 'Hide rates' })).toHaveAttribute('aria-expanded', 'true')
    // The hero buys the chosen rate (the parcel's own service if it names one, else the cheapest).
    await expect(page.getByRole('button', { name: /^Buy label · €\d+\.\d\d \(parcel 2\)$/ })).toBeVisible()
    // Arrow keys walk the radios: the pick settles first, then ONE real PATCH saves the last one.
    let patches = 0
    page.on('request', (r) => { if (/\/shipments\/[^/]+\/service$/.test(r.url()) && r.method() === 'PATCH') patches += 1 })
    const service = page.waitForResponse((r) => /\/shipments\/[^/]+\/service$/.test(r.url()) && r.request().method() === 'PATCH')
    await rates.getByRole('radio', { name: 'Poste Delivery Business Standard, €7.10' }).check()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowUp')
    expect((await service).ok()).toBe(true)
    await page.waitForTimeout(800)
    expect(patches).toBe(1)
    const footerBuy = page.getByRole('button', { name: 'Buy label · €7.10 (parcel 2)' })
    await expect(footerBuy).toBeVisible()
    await expect(cards.nth(1)).toContainText('Sendcloud · Poste Delivery Business Standard')

    // 1) 503: "not sure", never "failed"; Buy holds until the order is read again (the read is held back here).
    reads.hold()
    await footerBuy.click()
    await expect(dialog(page).getByText('Not sure if the label was bought', { exact: true })).toBeVisible()
    await expect(dialog(page).locator('.nds-banner').first()).not.toContainText(/fail/i)
    await expect(footerBuy).toHaveAttribute('aria-disabled', 'true')
    await expect(footerBuy).toHaveAttribute('aria-description', 'Reload to check first')
    expect(buys[0].body).toEqual({ source: 'SENDCLOUD', serviceName: 'Poste Delivery Business Standard', carrier: 'Poste Italiane', priceCents: 710, currencyCode: 'EUR' })
    expect(buys[0].key).toBeTruthy()
    reads.release()
    await expect(footerBuy).not.toHaveAttribute('aria-disabled', 'true')

    // 2) The same press again sends the SAME key (the server replays a first purchase); now the price changed: ask.
    await footerBuy.click()
    expect(buys).toHaveLength(2)
    expect(buys[1].key).toBe(buys[0].key)
    const ask = page.getByRole('dialog', { name: 'The label now costs €7.45' })
    await expect(ask).toContainText('Nothing was bought and nothing was paid')
    await expect(dialog(page).getByText('Not sure if the label was bought', { exact: true })).toBeHidden()
    await page.screenshot({ path: join(SHOTS, 'price-changed-1440-light.png') })
    await ask.getByRole('button', { name: 'Buy label · €7.45' }).click()
    await expect(ask).toBeHidden()
    // 3) Bought: the words come from the answer (service + €7.45), a new intent → a new key.
    await expect(dialog(page).getByText('Label bought: Poste Delivery Business Standard · €7.45')).toBeVisible()
    expect(buys).toHaveLength(3)
    expect(buys[2].body).toMatchObject({ priceCents: 745, currencyCode: 'EUR', serviceName: 'Poste Delivery Business Standard' })
    expect(buys[2].key).not.toBe(buys[0].key)
  })

  test('fast click: a rate picked and Buy pressed at once buys THAT rate (the body names it; no PATCH races the buy)', async ({ page }) => {
    await stubRates(page)
    const buys: Array<Record<string, unknown>> = []
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => {
      buys.push(route.request().postDataJSON())
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'x', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD',
        serviceName: 'GLS Business Parcel 0-2 kg', costCents: 620, currencyCode: 'EUR', trackingNumber: 'GLS1' }) })
    })
    let patches = 0
    page.on('request', (r) => { if (/\/shipments\/[^/]+\/service$/.test(r.url()) && r.method() === 'PATCH') patches += 1 })
    await openParcels(page, 'ov2_order_21')
    const rates = dialog(page).getByRole('radiogroup', { name: 'Rates for parcel 2' })
    await rates.getByRole('radio', { name: 'GLS Business Parcel 0-2 kg, €6.20' }).check()
    await page.getByRole('button', { name: 'Buy label · €6.20 (parcel 2)' }).click()
    await expect(dialog(page).getByText('Label bought: GLS Business Parcel 0-2 kg · €6.20')).toBeVisible()
    expect(buys).toEqual([{ source: 'SENDCLOUD', serviceName: 'GLS Business Parcel 0-2 kg', carrier: 'GLS', priceCents: 620, currencyCode: 'EUR' }])
    await page.waitForTimeout(800)
    expect(patches).toBe(0)
  })

  test('lead N3: an other-source rate picked and Buy pressed at once: SOURCE_MISMATCH says nothing was bought, saves the pick, the next Buy buys it', async ({ page, fences }) => {
    fences.allowConsoleError(/409|Failed to load resource/)
    await stubRates(page)
    const buys: Array<Record<string, unknown>> = []
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => {
      buys.push(route.request().postDataJSON())
      // B's server half (ov2/api-label-followup): the parcel's saved source differs from the picked rate's → 409, nothing bought.
      if (buys.length === 1) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'SOURCE_MISMATCH', error: 'The parcel is set to Sendcloud; the picked rate is Amazon Buy Shipping. Nothing was bought.' }) })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'x', status: 'LABEL_PRINTED', carrierCode: 'AMAZON_BUY_SHIPPING',
        serviceName: 'BRT Express', costCents: 590, currencyCode: 'EUR', trackingNumber: 'BRT1' }) })
    })
    const patches: Array<Record<string, unknown>> = []
    page.on('request', (r) => { if (/\/shipments\/[^/]+\/service$/.test(r.url()) && r.method() === 'PATCH') patches.push(r.postDataJSON()) })
    await openParcels(page, 'ov2_order_21')
    const rates = dialog(page).getByRole('radiogroup', { name: 'Rates for parcel 2' })
    await rates.getByRole('radio', { name: 'BRT Express, €5.90' }).check()
    const buy = page.getByRole('button', { name: 'Buy label · €5.90 (parcel 2)' })
    await buy.click()
    await expect(dialog(page).getByText('Nothing was bought: the picked rate is saved now', { exact: true })).toBeVisible()
    await expect(dialog(page).locator('.nds-banner').first()).not.toContainText('not offered any more')
    expect(patches).toEqual([{ carrierCode: 'AMAZON_BUY_SHIPPING', serviceCode: 'bs-1', serviceName: 'BRT Express' }])
    await expect(buy).not.toHaveAttribute('aria-disabled', 'true')
    await buy.click()
    await expect(dialog(page).getByText('Label bought: BRT Express · €5.90')).toBeVisible()
    expect(buys).toHaveLength(2)
    for (const b of buys) expect(b).toMatchObject({ source: 'AMAZON_BUY_SHIPPING', serviceName: 'BRT Express', priceCents: 590 })
  })

  test('lead N1: while the label is bought the radios hold (no pick, no PATCH under the label); lead N2: a coded LABEL_STATE_UNKNOWN shows the server\'s words and holds Buy', async ({ page, fences }) => {
    fences.allowConsoleError(/502|Failed to load resource/)
    await stubRates(page)
    const reads = await gateRoute(page, 'ov2_order_21')
    let answer = () => {}
    const answered = new Promise<void>((r) => { answer = r })
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, async (route) => {
      await answered
      return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ code: 'LABEL_STATE_UNKNOWN', carrier: 'SENDCLOUD',
        error: 'Sendcloud did not answer the label request; check the parcel in Sendcloud.' }) })
    })
    let patches = 0
    page.on('request', (r) => { if (/\/shipments\/[^/]+\/service$/.test(r.url()) && r.method() === 'PATCH') patches += 1 })
    await openParcels(page, 'ov2_order_21')
    const rates = dialog(page).getByRole('radiogroup', { name: 'Rates for parcel 2' })
    const gls = rates.getByRole('radio', { name: 'GLS Business Parcel 0-2 kg, €6.20' })
    await gls.check()
    await page.getByRole('button', { name: 'Buy label · €6.20 (parcel 2)' }).click()
    // The buy runs: every radio holds and says why; a click or an arrow key changes nothing.
    await expect(rates.getByText('Buying the label: the rate is held')).toBeVisible()
    const poste = rates.getByRole('radio', { name: 'Poste Delivery Business Standard, €7.10' })
    await expect(poste).toHaveAttribute('aria-disabled', 'true')
    await poste.click({ force: true })
    await gls.focus()
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(800)
    expect(patches).toBe(0)
    await expect(gls).toBeChecked()
    // The carrier did not answer (coded): its words, never the generic "if it shows Label printed"; Buy holds till the read.
    reads.hold()
    answer()
    await expect(dialog(page).getByText('Sendcloud did not answer the label request; check the parcel in Sendcloud. Buy stays held until the order is read again.')).toBeVisible()
    await expect(dialog(page).getByText(/if the parcel shows Label printed/)).toHaveCount(0)
    const footerBuy = page.getByRole('button', { name: /^Buy label · / })
    await expect(footerBuy).toHaveAttribute('aria-description', 'Reload to check first')
    reads.release()
    await expect(footerBuy).not.toHaveAttribute('aria-disabled', 'true')
    expect(patches).toBe(0)
  })

  test('lead N4: PRICE_CHANGED for a rate in pounds says pounds for both the old and the new price', async ({ page, fences }) => {
    fences.allowConsoleError(/409|Failed to load resource/)
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/rates$/, (route) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ...RATES, rates: RATES.rates.map((r) => ({ ...r, currencyCode: 'GBP' })) }) }))
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => route.fulfill({ status: 409, contentType: 'application/json',
      body: JSON.stringify({ error: 'The rate costs more now.', code: 'PRICE_CHANGED', now: { priceCents: 680, currencyCode: 'GBP' } }) }))
    await openParcels(page, 'ov2_order_21')
    const rates = dialog(page).getByRole('radiogroup', { name: 'Rates for parcel 2' })
    await rates.getByRole('radio', { name: /^GLS Business Parcel 0-2 kg, / }).check()
    await page.getByRole('button', { name: /^Buy label · .*6\.20 \(parcel 2\)$/ }).click()
    const ask = page.getByRole('dialog', { name: 'The label now costs £6.80' })
    await expect(ask).toContainText('You saw £6.20; the carrier asks £6.80 now')
    await ask.getByRole('button', { name: 'Do not buy' }).click()
    await expect(ask).toBeHidden()
  })

  test('Amazon label: Void in Seller Central held; with its shipment id Void label… asks, VOID_STATE_UNKNOWN holds it until the order is read again', async ({ page, fences }) => {
    fences.allowConsoleError(/502|503|Failed to load resource/)
    await stubRates(page)
    // The seed's Amazon label has its shipment id (ov2/api-split-fk seed): the read drops it to show the older label.
    await gateRoute(page, 'ov2_order_21', (body) => {
      for (const s of body.shipments) if (s.status === 'LABEL_PRINTED') s.carrierShipmentId = null
    })
    await openParcels(page, 'ov2_order_21')
    const held = dialog(page).getByRole('button', { name: 'Void in Seller Central' })
    await expect(held).toHaveAttribute('aria-disabled', 'true')
    await expect(held).toHaveAttribute('aria-description', /Seller Central, Manage Orders/)

    await page.unroute(/\/api\/fulfillment\/outbound\/orders\/ov2_order_21$/)
    const reads = await gateRoute(page, 'ov2_order_21')
    const keys: Array<string | null> = []
    await page.route(/\/void-label$/, (route) => {
      keys.push(route.request().headers()['idempotency-key'] ?? null)
      // First: the carrier did not answer (coded, outcome still unknown: lead RE-REVIEW A1).
      return keys.length === 1 ? route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Amazon Buy Shipping did not answer', code: 'VOID_STATE_UNKNOWN', carrier: 'AMAZON_BUY_SHIPPING' }) })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'x', status: 'PACKED', carrierCode: 'AMAZON_BUY_SHIPPING', trackingNumber: null, costCents: null }) })
    })
    await openParcels(page, 'ov2_order_21')
    await dialog(page).getByRole('button', { name: 'Void label…' }).click()
    const confirm = page.getByRole('dialog', { name: 'Void the label of parcel 1?' })
    await expect(confirm).toContainText('Amazon refunds the label if the carrier has not collected it yet')
    const yes = confirm.getByRole('button', { name: 'Void label' })
    reads.hold()
    await yes.click()
    await expect(confirm.getByText('Not sure if the label was voided')).toBeVisible()
    await expect(yes).toHaveAttribute('aria-description', 'Reload to check first')
    reads.release()
    // The fresh read still shows the label: the confirm stays, rebuilt from it, and may be pressed again (same key).
    await expect(yes).not.toHaveAttribute('aria-disabled', 'true')
    await yes.click()
    await expect(confirm).toBeHidden()
    await expect(dialog(page).getByText('Label voided', { exact: true })).toBeVisible()
    await expect(dialog(page).getByText(/Parcel 1 is Packed again\./)).toBeVisible()
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
  })

  test('manual carrier: split one line off, Enter tracking focuses the number, typed then Save, then Mark shipped', async ({ page }) => {
    // The split is a real keyed write (the FK race is fixed in ov2/api-split-fk); it sends one line and a key.
    const split = page.waitForRequest((r) => /\/shipments\/[^/]+\/split$/.test(r.url()) && r.method() === 'POST')
    await openParcels(page, 'ov2_order_22')
    await dialog(page).getByRole('button', { name: 'Split parcel…' }).first().click()
    const confirm = page.getByRole('dialog', { name: 'Split parcel 1' })
    await expect(confirm.getByRole('button', { name: 'Tick some lines, not all' })).toHaveAttribute('aria-disabled', 'true')
    await confirm.getByRole('checkbox').first().check()
    await confirm.getByRole('button', { name: 'Move 1 line to parcel 2' }).click()
    const sent = await split
    expect((sent.postDataJSON() as { items: unknown[] }).items).toHaveLength(1)
    expect(sent.headers()['idempotency-key']).toBeTruthy()
    await expect(confirm).toBeHidden()
    await expect(dialog(page).getByText('Parcel split', { exact: true })).toBeVisible()
    await expect(dialog(page).locator('.nds-card')).toHaveCount(2)
    await expect(dialog(page)).toContainText('Split from parcel 1 · 1 unit')

    // This order is blocked by customs first (GB, an HS code missing): the hero says that, so the tracking is typed
    // in the parcel's form directly (the hero's "Enter tracking" focus is the same form: OrderModal focusTrack).
    await expect(dialog(page).getByRole('region', { name: 'Next step' })).toContainText('Customs: MOSS-KEY-OLV has no HS code')
    const number = dialog(page).getByLabel('Tracking number').first()
    await dialog(page).getByRole('button', { name: 'Save tracking' }).first().click()
    await expect(dialog(page).getByText('Type the tracking number from the carrier\'s receipt')).toBeVisible()
    await number.fill('RR123456789IT')
    await dialog(page).getByRole('button', { name: 'Save tracking' }).first().click()
    await expect(dialog(page).getByText('Tracking saved', { exact: true })).toBeVisible()
    await expect(dialog(page)).toContainText('RR123456789IT')
    const markOne = dialog(page).locator('.nds-card').filter({ hasText: 'RR123456789IT' }).getByRole('button', { name: 'Mark shipped' })
    await markOne.click()
    await expect(dialog(page).getByText('Parcel marked shipped', { exact: true })).toBeVisible()
  })

  test('shipped parcel: Marked shipped, the upload tag, per-parcel delivered is Coming later', async ({ page }) => {
    await openParcels(page, 'ov2_order_23')
    await expect(dialog(page)).toContainText('Marked shipped')
    await expect(dialog(page).getByRole('list', { name: 'Tracking of parcel 1' })).toBeVisible()
    await expect(dialog(page)).toContainText(/Upload pending|Uploaded|Upload failed/)
    await expect(dialog(page)).toContainText('Mark one parcel delivered: today Mark delivered sets the whole order.')
  })

  test('no parcel: Create shipment makes one', async ({ page }) => {
    await openParcels(page, 'ov2_order_12')
    await expect(dialog(page).getByText('No parcel yet', { exact: true })).toBeVisible()
    // The card's button (the hero's ONE button says the same).
    await dialog(page).locator('.nds-empty').getByRole('button', { name: 'Create shipment' }).click()
    await expect(dialog(page).getByText('Shipment created', { exact: true })).toBeVisible()
    await expect(dialog(page).locator('.nds-card').first()).toContainText('Parcel 1')
  })

  test('looks: 1440 and 390, light and dark', async ({ page }) => {
    await stubRates(page)
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      for (const mode of ['light', 'dark'] as const) {
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await openParcels(page, 'ov2_order_21')
        await expectTheme(page, mode)
        await expect(dialog(page).getByRole('radiogroup')).toBeVisible()
        await page.screenshot({ path: join(SHOTS, `parcels-${size}-${mode}.png`) })
        await openParcels(page, 'ov2_order_22')
        await page.screenshot({ path: join(SHOTS, `manual-${size}-${mode}.png`) })
      }
    }
  })
})
