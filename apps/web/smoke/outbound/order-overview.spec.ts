/**
 * Outbound v2 ov2/order-overview (U3; boards O07OrderOverview, O07OrderOverviewPhone) — the order popup's Overview tab by
 * real clicks on the seeded local stack. The file reseeds first and runs in order (the address edit changes the seed).
 *
 *   ov2_order_21 (Amazon IT): the hero, Where it is, Items, Buyer and ship-to, Money; Edit address held
 *     with Amazon's reason as visible text.
 *   ov2_order_11 (eBay, no parcel): Edit address (real PUT) → "Edited in Nexus" → Use the channel address (real DELETE);
 *     Copy address → "Copied".
 *   ov2_order_11 + a stubbed PACKED parcel: address IT → DE (real PUT) → the rates are read again for DE, Buy holds until
 *     then (lead FIX 1); a 503 on save says "Not sure if the address was saved" and reads the order again (lead FIX 2).
 *   Looks: 1440 and 390, light and dark (~/nexus-archive/outbound-v2/order-overview/).
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

const STACK = resolve(__dirname, '../../../../scripts/ov2/stack.sh')
const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'order-overview')
const dialog = (page: Page) => page.getByRole('dialog').first()

async function openOverview(page: Page, orderId: string) {
  await page.goto(outbound(`?order=${orderId}`))
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByText('Reading the order…')).toBeHidden()
  await expect(dialog(page).getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
}

test.describe.serial('Order popup · Overview @outbound', () => {
  test.beforeAll(() => {
    if (!existsSync(STACK)) throw new Error(`${STACK} is missing: the spec reseeds through stack.sh`)
    execFileSync('zsh', [STACK, 'reseed'], { stdio: 'pipe', timeout: 180_000 })
  })
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('O07 Layout B: the hero on top, Where it is, Items, Buyer and ship-to, Money; Amazon cannot edit the address and says why', async ({ page }) => {
    await openOverview(page, 'ov2_order_21')
    await expect(dialog(page).getByRole('region', { name: 'Next step' })).toContainText('Parcel 2 needs a label')
    for (const heading of ['Where it is', 'Items', 'Buyer and ship-to', 'Money']) {
      await expect(dialog(page).getByRole('heading', { name: heading, exact: true })).toBeVisible()
    }
    await expect(dialog(page)).toContainText('2 lines · 2 units')
    await expect(dialog(page)).toContainText('Amazon sends no buyer note')
    const edit = dialog(page).getByRole('button', { name: 'Edit address' })
    await expect(edit).toHaveAttribute('aria-disabled', 'true')
    await expect(dialog(page).getByText('Amazon orders ship to the address on the Amazon order. The buyer changes it on Amazon.')).toBeVisible()
    await expect(dialog(page).getByRole('list', { name: 'Where it is' }).first()).toContainText('Label')
  })

  test('eBay: Edit address saves (typed then clicked), Use the channel address restores; Copy address', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openOverview(page, 'ov2_order_11')
    await dialog(page).getByRole('button', { name: 'Copy address' }).click()
    await expect(dialog(page).getByRole('button', { name: 'Copied' })).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Edit address' }).click()
    const form = page.getByRole('dialog', { name: 'Edit ship-to address' })
    await form.getByLabel('Address line 2').fill('Scala B, interno 4')
    await form.getByRole('button', { name: 'Save address' }).click()
    await expect(form).toBeHidden()
    await expect(dialog(page).getByText('Address saved', { exact: true })).toBeVisible()
    await expect(dialog(page)).toContainText('Scala B, interno 4')
    await expect(dialog(page).getByText('Edited in Nexus', { exact: true })).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Use the channel address' }).click()
    await expect(dialog(page).getByText('Labels use the channel address again', { exact: true })).toBeVisible()
    await expect(dialog(page)).not.toContainText('Scala B, interno 4')
  })

  test('address edit IT → DE: the rates are read again; Buy holds until the new price is known', async ({ page }) => {
    // ov2_order_11 has no parcel in the seed: its read gets one PACKED Sendcloud parcel (stubbed), the rest is real.
    // The PUT is real; the rates are stubbed (no carrier account locally) and priced by the destination of the last read.
    let dest = 'IT'
    await page.route(/\/api\/fulfillment\/outbound\/orders\/ov2_order_11$/, async (route) => {
      const res = await route.fetch()
      const body = await res.json()
      dest = body.shipTo?.countryCode ?? dest
      if (!body.shipments.some((s: { status: string }) => s.status !== 'CANCELLED')) {
        body.shipments.push({ id: 'ov2_fake_parcel', status: 'PACKED', carrierCode: 'SENDCLOUD', trackingNumber: null, costCents: null, currencyCode: 'EUR',
          weightGrams: 800, items: body.items.map((it: { id: string; sku: string; quantity: number }) => ({ id: `${it.id}_s`, sku: it.sku, quantity: it.quantity })),
          warehouse: { code: 'IT-MAIN', name: 'Main' }, activity: [] })
      }
      await route.fulfill({ response: res, json: body })
    })
    const asked: string[] = []
    let gate: Promise<void> | null = null
    let open = () => {}
    await page.route(/\/api\/fulfillment\/shipments\/[^/]+\/rates$/, async (route) => {
      asked.push(dest)
      if (gate) await gate
      const price = dest === 'DE' ? 12.4 : 5.9
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rates: [
        { source: 'SENDCLOUD', carrier: 'GLS', serviceName: `GLS to ${dest}`, serviceCode: '201', priceEur: price }] }) })
    })
    await openOverview(page, 'ov2_order_11')
    const buy = page.getByRole('button', { name: /^Buy label/ })
    await expect(buy).toHaveText(/€5\.90/)
    await dialog(page).getByRole('button', { name: 'Edit address' }).click()
    const form = page.getByRole('dialog', { name: 'Edit ship-to address' })
    await form.getByLabel('Street address').fill('Invalidenstraße 117')
    await form.getByLabel('Postal code').fill('10115')
    await form.getByLabel('City').fill('Berlin')
    await form.getByLabel('Province or state').fill('')
    await form.getByLabel('Country code').fill('DE')
    gate = new Promise<void>((r) => { open = () => { gate = null; r() } })
    await form.getByRole('button', { name: 'Save address' }).click()
    await expect(form).toBeHidden()
    await expect(dialog(page).getByText('Address saved', { exact: true })).toBeVisible()
    // The old price is gone at once; Buy holds while the new rates are read.
    await expect(buy).toHaveAttribute('aria-disabled', 'true')
    await expect(buy).not.toHaveText(/€5\.90/)
    open()
    await expect(buy).toHaveText(/€12\.40/)
    await expect(buy).not.toHaveAttribute('aria-disabled', 'true')
    expect(asked.at(-1)).toBe('DE')
    // Back to the channel's address (real DELETE): the rates follow again.
    await dialog(page).getByRole('button', { name: 'Use the channel address' }).click()
    await expect(dialog(page).getByText('Labels use the channel address again', { exact: true })).toBeVisible()
  })

  test('address save with no clear answer: "Not sure if the address was saved", the order is read again', async ({ page, fences }) => {
    fences.allowConsoleError(/503|Failed to load resource/)
    await page.route(/\/api\/orders\/ov2_order_11\/ship-to$/, (route) => route.fulfill({ status: 503, contentType: 'text/plain', body: 'upstream' }))
    await openOverview(page, 'ov2_order_11')
    await dialog(page).getByRole('button', { name: 'Edit address' }).click()
    const form = page.getByRole('dialog', { name: 'Edit ship-to address' })
    await form.getByLabel('Address line 2').fill('Scala C')
    const reread = page.waitForResponse((r) => /\/outbound\/orders\/ov2_order_11$/.test(r.url()))
    await form.getByRole('button', { name: 'Save address' }).click()
    await expect(form).toBeHidden()
    await expect(dialog(page).getByText('Not sure if the address was saved', { exact: true })).toBeVisible()
    await expect(dialog(page)).not.toContainText(/could not be saved/)
    expect((await reread).ok()).toBe(true)
  })

  test('looks: 1440 and 390, light and dark', async ({ page }) => {
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      for (const mode of ['light', 'dark'] as const) {
        await page.setViewportSize(viewport)
        await theme(page, mode)
        await openOverview(page, 'ov2_order_21')
        await expectTheme(page, mode)
        await page.screenshot({ path: join(SHOTS, `overview-${size}-${mode}.png`) })
      }
    }
  })
})
