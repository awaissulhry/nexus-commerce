/**
 * Outbound v2 — Pick lists and Pack, the audit fixes (audit/pick-pack.md; boards O11PickLists, O15aPackHome,
 * O15aPackHomePhone, O15PackStation). Reads only: it never reseeds (other sessions read the same data) and never writes.
 * Every request that is not a GET is answered here with a refusal and counted (the count must stay 0); bulk rates (a POST
 * read) are answered here, so no carrier is asked. Where the seed has too few rows, the page's own read is answered with
 * the real answer, grown (page.route): a walk row with three shipments, and the seed's to-pick parcels shown as picked.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts pick-pack-look.spec.ts --workers=1
 */
import type { Page, Route } from '@playwright/test'
import { PHONE, expect, outbound, test } from './_fixtures/test'

type Answer = { warehouses: { code: string; shipments: Record<string, unknown>[] }[] }

/** Every write is refused here and counted; bulk rates (a POST that only reads) get a carrier-free answer. */
async function readOnly(page: Page): Promise<string[]> {
  const writes: string[] = []
  await page.route(/\/api\//, async (route: Route) => {
    const req = route.request()
    if (req.method() === 'GET') return route.fallback()
    if (/\/shipments\/bulk-rates$/.test(req.url())) {
      const ids = (req.postDataJSON() as { ids: string[] }).ids
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: ids.map((id) => ({ id, error: 'No carrier offers a rate for this parcel.' })) }) })
    }
    writes.push(`${req.method()} ${new URL(req.url()).pathname}`)
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Read-only test' }) })
  })
  return writes
}

/** The To pick read, grown: the first shipment twice more (other ids and order numbers), so its rows carry 3 shipments. */
async function threeShipments(page: Page) {
  await page.route(/\/api\/fulfillment\/pick-list\?status=DRAFT/, async (route) => {
    const res = await route.fetch()
    const body = await res.json() as Answer
    const first = body.warehouses[0]?.shipments[0]
    if (first) {
      for (const n of [1, 2]) body.warehouses[0].shipments.push({ ...first, shipmentId: `${first.shipmentId}-copy${n}`, orderRef: `#44${70 + n}`, orderId: null })
    }
    await route.fulfill({ response: res, json: body })
  })
}

/** Pack home's Picked read answered with the seed's to-pick parcels, marked picked (nothing is written). */
async function pickedFromToPick(page: Page) {
  await page.route(/\/api\/fulfillment\/pick-list\?status=PICKED/, async (route) => {
    const res = await route.fetch({ url: route.request().url().replace('status=PICKED', 'status=DRAFT,READY_TO_PICK') })
    const body = await res.json() as Answer
    for (const w of body.warehouses) for (const s of w.shipments) s.status = 'PICKED'
    await route.fulfill({ response: res, json: body })
  })
}

const box = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const r = el.getBoundingClientRect()
  return { w: Math.round(r.width), h: Math.round(r.height) }
})

test.describe('Pick lists and Pack, audit fixes (reads only) @outbound', () => {
  test('pick list: 49 px rows with 32 px photos; Shipments is the wide column; the chevron opens a visible shipments row and never ticks; a tap on a cell still ticks', async ({ page }) => {
    const writes = await readOnly(page)
    await threeShipments(page)
    const response = await page.goto(outbound('/pick-list'))
    expect(response?.status()).toBe(200)
    const chevron = page.getByRole('button', { name: /^Show the shipments for / }).first()
    await expect(chevron, 'To pick is empty: the seed has nothing to pick').toBeVisible()

    const row = page.locator('.ag-row:not(.ag-full-width-row)').first()
    expect(Math.abs((await row.evaluate((el) => el.getBoundingClientRect().height)) - 49)).toBeLessThanOrEqual(2)
    expect((await box(page, '.ag-row .nds-thumb-img, .ag-row .nds-thumb-empty')).w).toBe(32)
    const width = (col: string) => page.locator(`.ag-header-cell[col-id="${col}"]`).evaluate((el) => el.getBoundingClientRect().width)
    expect(await width('shipments')).toBeGreaterThan(await width('item'))
    expect(await width('open')).toBe(68)

    const count = page.locator('.nds-toolbar .cnt')
    const sku = (await chevron.getAttribute('aria-label'))!.replace('Show the shipments for ', '')
    await chevron.click()
    const list = page.getByRole('list', { name: `Shipments for ${sku}` })
    await expect(list).toBeVisible()
    expect((await list.evaluate((el) => el.closest('.ag-full-width-row')!.getBoundingClientRect().height))).toBeGreaterThan(30)
    await expect(list.getByRole('listitem')).toHaveCount(3)
    await expect(list.getByRole('link', { name: /^Pack / }).first()).toBeVisible()
    await expect(list.getByText('#4471')).toBeVisible()
    await expect(count).not.toHaveText(/^Ticked/)
    await expect(page.locator('.ag-row-selected')).toHaveCount(0)

    // The chevron closes it again, still without a tick.
    await page.getByRole('button', { name: `Hide the shipments for ${sku}` }).click()
    await expect(list).toBeHidden()
    await expect(count).not.toHaveText(/^Ticked/)

    // A tap on the row elsewhere ticks it (a real click on its Qty cell).
    await page.locator('.ag-cell[col-id="quantity"]').first().click()
    await expect(count).toHaveText(/^Ticked 1 of /)
    expect(writes).toEqual([])
  })

  test('pick list keys print lower case, the tabs as one "1–3 Tabs"', async ({ page }) => {
    await readOnly(page)
    await page.goto(outbound('/pick-list'))
    await expect(page.getByRole('button', { name: /^Show the shipments for / }).first()).toBeVisible()
    const hint = page.locator('.nds-grid-pager [aria-label^="Keys: "]').first()
    await expect(hint).toHaveAttribute('aria-label', /^Keys: j Next row · k Previous row · x Tick the row · .*1–3 Tabs · Esc Clear the ticks/)
  })

  test('pack home desktop: the floor-size scan field; Items SKU first in 49 px rows with 32 px photos', async ({ page }) => {
    const writes = await readOnly(page)
    await pickedFromToPick(page)
    const response = await page.goto(outbound('/pack'))
    expect(response?.status()).toBe(200)
    const field = page.locator('.nds-floor-scan-field').first()
    await expect(field).toBeVisible()
    expect((await box(page, '.nds-floor-scan-field')).h).toBeGreaterThanOrEqual(60)
    expect((await box(page, '.nds-floor-scan-icon svg')).w).toBeGreaterThanOrEqual(24)

    const row = page.locator('.ag-row:not(.ag-full-width-row)').first()
    await expect(row).toBeVisible()
    expect(Math.abs((await row.evaluate((el) => el.getBoundingClientRect().height)) - 49)).toBeLessThanOrEqual(2)
    expect((await box(page, '.ag-row .nds-thumb-img, .ag-row .nds-thumb-empty')).w).toBe(32)
    // SKU on the title row, title · variant under it.
    const items = page.locator('.ag-cell[col-id="items"]').first()
    await expect(items.locator('.nds-cell-title-row .nds-cell-sku')).toHaveText(/^[A-Z0-9-]+$/)
    expect(writes).toEqual([])
  })

  test('pack station: 49 px item rows with 32 px photos; Mark packed only carries its icon; Pack home goes back', async ({ page }) => {
    const writes = await readOnly(page)
    await page.goto(outbound('/pick-list'))
    const href = await page.getByRole('link', { name: /^Pack / }).first().getAttribute('href')
    expect(href).toMatch(/\/fulfillment\/outbound\/pack\/[^/?]+$/)
    await page.goto(href!)
    await expect(page.getByRole('heading', { name: /^Pack / }).first()).toBeVisible()
    const row = page.locator('.ag-row:not(.ag-full-width-row)').first()
    await expect(row).toBeVisible()
    expect(Math.abs((await row.evaluate((el) => el.getBoundingClientRect().height)) - 49)).toBeLessThanOrEqual(2)
    expect((await box(page, '.ag-row .nds-thumb-img, .ag-row .nds-thumb-empty')).w).toBe(32)
    await expect(page.getByRole('button', { name: 'Mark packed only' }).locator('svg')).toHaveCount(1)
    await page.getByRole('link', { name: 'Pack home' }).first().click()
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pack$/)
    expect(writes).toEqual([])
  })

  test('pack station for a parcel not picked yet: "Not picked yet" with a Pick lists link; a picked one says nothing', async ({ page }) => {
    const writes = await readOnly(page)
    await page.goto(outbound('/pick-list'))
    const href = await page.getByRole('link', { name: /^Pack / }).first().getAttribute('href')
    const id = href!.split('/').pop()!
    // The shipment read answered as the parcel really is, its status pinned per run (READY_TO_PICK, then PICKED).
    let status = 'READY_TO_PICK'
    await page.route(new RegExp(`/api/fulfillment/shipments/${id}$`), async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const res = await route.fetch()
      const body = await res.json() as Record<string, unknown>
      await route.fulfill({ response: res, json: { ...body, status } })
    })
    await page.goto(href!)
    const notice = page.locator('.nds-banner', { hasText: 'Not picked yet' })
    await expect(notice).toBeVisible()
    await expect(notice).toContainText('This parcel is still on the pick list. You can pack it now; it leaves the pick list when it is packed.')
    await notice.getByRole('link', { name: 'Pick lists' }).click()
    await expect(page).toHaveURL(/\/fulfillment\/outbound\/pick-list$/)
    status = 'PICKED'
    await page.goto(href!)
    await expect(page.getByRole('heading', { name: /^Pack / }).first()).toBeVisible()
    await expect(page.locator('.ag-row').first()).toBeVisible()
    await expect(page.getByText('Not picked yet')).toHaveCount(0)
    expect(writes).toEqual([])
  })

  test.describe('phone', () => {
    test.use({ viewport: PHONE })

    test('pack home phone: word + number tiles without icons; the No match banner\'s Clear is 44 px', async ({ page }) => {
      const writes = await readOnly(page)
      await pickedFromToPick(page)
      await page.goto(outbound('/pack'))
      const tiles = page.locator('.nds-floor-tile')
      await expect(tiles.first()).toBeVisible()
      await expect(tiles).toHaveCount(2)
      await expect(page.locator('.nds-floor-tile-icon')).toHaveCount(0)
      // A code nobody has: the No match banner, its Clear at thumb size.
      const scan = page.locator('#pack-home-scan')
      await scan.fill('ZZ-NO-SUCH-CODE-1')
      await scan.press('Enter')
      const clear = page.locator('.nds-banner', { hasText: 'No match' }).getByRole('button', { name: 'Clear' })
      await expect(clear).toBeVisible()
      expect((await clear.evaluate((el) => el.getBoundingClientRect().height))).toBeGreaterThanOrEqual(44)
      expect(writes).toEqual([])
    })

    test('pack home: the header names the warehouse; the page inset is 16 px; no sideways scroll', async ({ page }) => {
      const writes = await readOnly(page)
      await pickedFromToPick(page)
      await page.goto(outbound('/pack'))
      await expect(page.locator('.nds-floor-header')).toHaveText(/^Pack · [A-Z0-9-]+$/)
      const frame = await page.locator('.nds-floor-frame-main').first().evaluate((el) => el.getBoundingClientRect().left)
      const scan = await page.locator('.nds-floor-scan').first().evaluate((el) => el.getBoundingClientRect().left)
      expect(Math.round(scan - frame)).toBe(16)
      await expect(page.getByRole('list', { name: 'Next to pack' }).getByRole('listitem').first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      expect(writes).toEqual([])
    })
  })
})
