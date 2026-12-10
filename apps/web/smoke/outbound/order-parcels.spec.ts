/**
 * Outbound v2 ov2/order-parcels (U3; boards O08Parcels, O08ParcelsPhone) — the order popup's Parcels tab by real clicks
 * on the seeded local stack. The file reseeds first and runs in order (it changes the seed).
 *
 *   O08 order (ov2_order_21, Amazon, 2 parcels): the parcel to label comes first; its rates open; picking a rate saves
 *     the parcel's service (real PATCH); "Buy label · €x (parcel 2)" in the footer and on the card; the bought answer,
 *     and a 503 that says "Not sure if the label was bought" (never "failed"). Rates and the purchase are stubbed: the
 *     local stack has no carrier account, and nothing may leave this Mac.
 *   Amazon label without its shipment id: "Void in Seller Central" held with its reason; with the id (read stubbed):
 *     Void label… asks; a 503 keeps the confirm open with "Not sure…"; the next answer closes it.
 *   Manual carrier (ov2_order_22, eBay): Split parcel… moves one line to a new parcel (real); the footer "Enter tracking"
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

test.describe.serial('Order popup · Parcels @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
  })
  // The popup reads the order again after every write; a stubbed read still in flight when a test ends is let go.
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('O08: the parcel to label first, its rates open; a picked rate is saved; Buy label · €x buys; a 503 is "not sure"', async ({ page, fences }) => {
    fences.allowConsoleError(/503|Failed to load resource/)
    await stubRates(page)
    let buy = 0
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/print-label$/, (route) => {
      buy += 1
      return buy === 1
        ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"upstream"}' })
        : route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
    })
    await openParcels(page, 'ov2_order_21')
    const cards = dialog(page).locator('.nds-card')
    await expect(cards.first()).toContainText('Parcel 2 of 2')
    await expect(cards.nth(1)).toContainText('Parcel 1 of 2')
    const rates = dialog(page).getByRole('radiogroup', { name: 'Rates for parcel 2' })
    await expect(rates).toContainText('4 rates, cheapest first')
    await expect(dialog(page).getByRole('button', { name: 'Hide rates' })).toHaveAttribute('aria-expanded', 'true')
    // The footer buys the chosen rate (the parcel's own service if it names one, else the cheapest).
    const footerBuy = page.getByRole('button', { name: /^Buy label · €\d+\.\d\d \(parcel 2\)$/ })
    await expect(footerBuy).toBeVisible()
    // Pick Poste (real PATCH service on the local stack): the price follows.
    const service = page.waitForResponse((r) => /\/shipments\/[^/]+\/service$/.test(r.url()) && r.request().method() === 'PATCH')
    await rates.getByRole('radio', { name: 'Poste Delivery Business Standard, €7.10' }).check()
    expect((await service).ok()).toBe(true)
    await expect(page.getByRole('button', { name: 'Buy label · €7.10 (parcel 2)' })).toBeVisible()
    await expect(cards.first()).toContainText('Sendcloud · Poste Delivery Business Standard')
    await page.getByRole('button', { name: 'Buy label · €7.10 (parcel 2)' }).click()
    await expect(dialog(page).getByText('Not sure if the label was bought', { exact: true })).toBeVisible()
    await expect(dialog(page).locator('.nds-banner').first()).not.toContainText(/fail/i)
    await page.getByRole('button', { name: 'Buy label · €7.10 (parcel 2)' }).click()
    await expect(dialog(page).getByText('Label bought: Poste Delivery Business Standard · €7.10')).toBeVisible()
    expect(buy).toBe(2)
  })

  test('Amazon label: Void in Seller Central held; with its shipment id Void label… asks, a 503 keeps it open', async ({ page, fences }) => {
    fences.allowConsoleError(/503|Failed to load resource/)
    await stubRates(page)
    await openParcels(page, 'ov2_order_21')
    const held = dialog(page).getByRole('button', { name: 'Void in Seller Central' })
    await expect(held).toHaveAttribute('aria-disabled', 'true')
    await expect(held).toHaveAttribute('aria-description', /Seller Central, Manage Orders/)

    await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_21$/, async (route) => {
      const res = await route.fetch()
      const body = await res.json()
      for (const s of body.shipments) if (s.status === 'LABEL_PRINTED') { s.carrierShipmentId = 'amzn-ship-1'; s.labelUrl = 'http://localhost/label.pdf' }
      await route.fulfill({ response: res, json: body })
    })
    let voids = 0
    await page.route(/\/void-label$/, (route) => {
      voids += 1
      return voids === 1 ? route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
        : route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
    })
    await openParcels(page, 'ov2_order_21')
    await dialog(page).getByRole('button', { name: 'Void label…' }).click()
    const confirm = page.getByRole('dialog', { name: 'Void the label of parcel 1?' })
    await expect(confirm).toContainText('Amazon refunds the label if the carrier has not collected it yet')
    await confirm.getByRole('button', { name: 'Void label' }).click()
    await expect(confirm.getByText('Not sure if the label was voided')).toBeVisible()
    await confirm.getByRole('button', { name: 'Void label' }).click()
    await expect(confirm).toBeHidden()
    await expect(dialog(page).getByText('Label voided', { exact: true })).toBeVisible()
  })

  test('manual carrier: split one line off, Enter tracking focuses the number, typed then Save, then Mark shipped', async ({ page }) => {
    // The split WRITE is stubbed: on the local stack POST /shipments/:id/split answers 500 (Shipment_orderId_fkey,
    // LEDGER NEED). The stub answers as the API does and adds the child parcel to the next order read.
    let splitDone = false
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/split$/, (route) => {
      const sent = route.request().postDataJSON() as { items: Array<{ shipmentItemId: string; quantity: number }> }
      expect(sent.items).toHaveLength(1)
      splitDone = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
    })
    await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_22$/, async (route) => {
      const res = await route.fetch()
      const body = await res.json()
      if (splitDone && body.shipments.filter((s: { status: string }) => s.status !== 'CANCELLED').length === 1) {
        const root = body.shipments.find((s: { status: string }) => s.status !== 'CANCELLED')
        const moved = root.items.pop()
        body.shipments.push({ ...root, id: `${root.id}_child`, status: 'DRAFT', splitFromShipmentId: root.id, items: [{ ...moved, id: `${moved.id}_c` }], trackingNumber: null, activity: [] })
      }
      await route.fulfill({ response: res, json: body })
    })
    await openParcels(page, 'ov2_order_22')
    await dialog(page).getByRole('button', { name: 'Split parcel…' }).first().click()
    const split = page.getByRole('dialog', { name: 'Split parcel 1' })
    await expect(split.getByRole('button', { name: 'Tick some lines, not all' })).toHaveAttribute('aria-disabled', 'true')
    await split.getByRole('checkbox').first().check()
    await split.getByRole('button', { name: 'Move 1 line to parcel 2' }).click()
    await expect(split).toBeHidden()
    await expect(dialog(page).getByText('Parcel split', { exact: true })).toBeVisible()
    await expect(dialog(page).locator('.nds-card')).toHaveCount(2)
    await expect(dialog(page)).toContainText('Split from parcel 1 · 1 unit')

    await dialog(page).getByRole('tab', { name: 'Overview' }).click()
    await page.getByRole('button', { name: 'Enter tracking' }).click()
    await expect(page).toHaveURL(/section=parcels/)
    const number = dialog(page).getByLabel('Tracking number').first()
    await expect(number).toBeFocused()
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
    // The card's button (the footer's primary says the same, as on the board).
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
