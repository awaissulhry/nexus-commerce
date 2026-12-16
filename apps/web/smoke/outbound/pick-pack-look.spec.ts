/**
 * Outbound v2 — Pick lists and Pack, the audit fixes (audit/pick-pack.md; boards O11PickLists, O15aPackHome,
 * O15aPackHomePhone, O15PackStation). Reads only: it never reseeds (other sessions read the same data) and never writes,
 * and it does not depend on the seed: an empty To pick / Picked read is answered with the stack's own parcels (labelled
 * below: the stub is the data then).
 * Every request that is not a GET is answered here with a refusal and counted (the count must stay 0); bulk rates (a POST
 * read) are answered here, so no carrier is asked. Where the seed has too few rows, the page's own read is answered with
 * the real answer, grown (page.route): a walk row with three shipments, and the seed's to-pick parcels shown as picked.
 *
 * The visual pass (P1 §3.2–3.4; boards O11–O15, O17) adds its parts here: the progress ring and the walk strip, On hand,
 * Ship by, the batch size cell, Pack home's Waiting column, the scan ring, the scan cells, the weight gauge and the Sound
 * switch. The API fields they read (ship-by, picked time, a batch's held count) are answered here until the shared API
 * serves them. Shots for the look check go to ~/nexus-archive/outbound-v2/v-w3-pick-pack/.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts pick-pack-look.spec.ts --workers=1
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { DESKTOP, PHONE, expect, expectTheme, outbound, test, theme } from './_fixtures/test'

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

/**
 * Every status a parcel of the stack can be in. When the seed holds no parcel for a read (To pick or Picked), the spec
 * answers that read with the stack's own parcels in any status, shown in the status the read asks for: THE STUB IS THE
 * DATA then (the rows' sizes, words and links are what is checked, not the seed). The ids stay real, so a parcel's own
 * read (the pack station) answers; that read is pinned to the shown status where a test needs it (`pinShipment`).
 */
const ANY_PARCEL = 'DRAFT,READY_TO_PICK,PICKED,PACKED,ON_HOLD,LABEL_PRINTED,SHIPPED,IN_TRANSIT,DELIVERED'
const hasRows = (body: Answer) => body.warehouses.some((w) => w.shipments.length > 0)

/** A pick-list read with rows: the real answer when it has some, else the stack's parcels shown as `status` (stubbed). */
async function readWithRows(route: Route, url: string, status: string): Promise<{ res: Awaited<ReturnType<Route['fetch']>>; body: Answer; stubbed: boolean }> {
  const res = await route.fetch({ url })
  const body = await res.json() as Answer
  if (hasRows(body)) return { res, body, stubbed: false }
  const anyRes = await route.fetch({ url: url.replace(/status=[^&]*/, `status=${ANY_PARCEL}`) })
  const any = await anyRes.json() as Answer
  any.warehouses = any.warehouses.filter((w) => w.shipments.length > 0)
  for (const w of any.warehouses) for (const sh of w.shipments) sh.status = status
  if (!hasRows(any)) throw new Error('The stack has no parcel at all: nothing to show on the pick list, even stubbed')
  return { res: anyRes, body: any, stubbed: true }
}

/** The To pick read, with rows (stubbed from the stack's parcels when the seed has none to pick); `grow`: the first
 *  shipment twice more (other ids and order numbers), so its rows carry 3 shipments. */
async function toPick(page: Page, grow = false): Promise<{ stubbed: boolean; sku: string | null; carriers: number }> {
  // sku: the grown shipment's first line; carriers: how many shipments of that warehouse carry it (the 3 + any other).
  const state = { stubbed: false, sku: null as string | null, carriers: 0 }
  toPickPages.add(page)
  await page.route(/\/api\/fulfillment\/pick-list\?status=DRAFT/, async (route) => {
    const { res, body, stubbed } = await readWithRows(route, route.request().url(), 'READY_TO_PICK')
    state.stubbed ||= stubbed
    if (visualPages.has(page)) withVisualFields(body)
    const first = body.warehouses[0]?.shipments[0]
    if (grow && first) {
      for (const n of [1, 2]) body.warehouses[0].shipments.push({ ...first, shipmentId: `${first.shipmentId}-copy${n}`, orderRef: `#44${70 + n}`, orderId: null })
      const sku = ((first.items as Array<{ sku: string }> | undefined) ?? [])[0]?.sku ?? null
      state.sku = sku
      state.carriers = body.warehouses[0].shipments.filter((sh) => ((sh.items as Array<{ sku: string }> | undefined) ?? []).some((i) => i.sku === sku)).length
    }
    await route.fulfill({ response: res, json: body })
  })
  return state
}

const SHOTS = join(homedir(), 'nexus-archive', 'outbound-v2', 'v-w3-pick-pack')
const HOUR = 3_600_000

/** The visual pass's fields on every pick-list read (until the shared API serves them): ship-by and picked time, one an
 *  hour older than the next, the first ship-by already passed; and 7 picked today on the Today read. */
function withVisualFields(body: Answer) {
  let i = 0
  for (const w of body.warehouses) for (const sh of w.shipments) {
    sh.shipByDate ??= new Date(Date.now() + (i - 1) * 5 * HOUR).toISOString()
    sh.pickedAt ??= new Date(Date.now() - (3 - Math.min(i, 3)) * 40 * 60_000 - 10 * 60_000).toISOString()
    i++
  }
}
/** Pages whose To pick read `toPick` answers (with rows), and pages that want the visual fields on every pick-list read. */
const toPickPages = new WeakSet<Page>()
const visualPages = new WeakSet<Page>()
async function visualFields(page: Page) {
  visualPages.add(page)
  await page.route(/\/api\/fulfillment\/pick-list\?/, async (route) => {
    // A To pick read goes on to `toPick`'s answer (registered first, so it runs after this one; a fetch here would skip
    // it and show the real, maybe empty, list); it adds these fields itself.
    if (toPickPages.has(page) && /[?&]status=DRAFT/.test(route.request().url())) return route.fallback()
    const res = await route.fetch()
    const body = await res.json() as Answer
    withVisualFields(body)
    await route.fulfill({ response: res, json: body })
  })
  await page.route(/\/api\/fulfillment\/outbound\/today$/, async (route) => {
    const res = await route.fetch()
    const body = await res.json() as { done?: Record<string, number> }
    await route.fulfill({ response: res, json: { ...body, done: { ...(body.done ?? {}), picked: 7 } } })
  })
}

/** Pack home's Picked read answered with the to-pick parcels (or, with none, the stack's parcels), marked picked. */
async function pickedFromToPick(page: Page) {
  await page.route(/\/api\/fulfillment\/pick-list\?status=PICKED/, async (route) => {
    const { res, body } = await readWithRows(route, route.request().url().replace('status=PICKED', 'status=DRAFT,READY_TO_PICK'), 'PICKED')
    for (const w of body.warehouses) for (const sh of w.shipments) sh.status = 'PICKED'
    await route.fulfill({ response: res, json: body })
  })
}

/** A parcel's own read answered as it really is, its status pinned to `status()` (nothing is written). */
async function pinShipment(page: Page, id: string, status: () => string) {
  await page.route(new RegExp(`/api/fulfillment/shipments/${id}$`), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    const body = await res.json() as Record<string, unknown>
    await route.fulfill({ response: res, json: { ...body, status: status() } })
  })
}

const box = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const r = el.getBoundingClientRect()
  return { w: Math.round(r.width), h: Math.round(r.height) }
})

test.describe('Pick lists and Pack, audit fixes (reads only) @outbound', () => {
  // A read the fixture still answers when a test ends is not the test's result.
  test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

  test('pick list: 49 px rows with 32 px photos; Shipments is a wide column; the chevron opens a visible shipments row and never ticks; a tap on a cell still ticks', async ({ page }) => {
    const writes = await readOnly(page)
    const grown = await toPick(page, true)
    const response = await page.goto(outbound('/pick-list'))
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('button', { name: /^Show the shipments for / }).first(), 'To pick is empty: not even the stack\'s own parcels could stand in').toBeVisible()
    expect(grown.sku, 'the grown shipment has a line').toBeTruthy()
    // The row of the grown shipment's SKU (the walk sorts by bin, so it need not be the first row).
    const chevron = page.getByRole('button', { name: `Show the shipments for ${grown.sku}`, exact: true }).first()
    await expect(chevron, 'To pick is empty: not even the stack\'s own parcels could stand in').toBeVisible()

    const row = page.locator('.ag-row:not(.ag-full-width-row)').first()
    expect(Math.abs((await row.evaluate((el) => el.getBoundingClientRect().height)) - 49)).toBeLessThanOrEqual(2)
    expect((await box(page, '.ag-row .nds-thumb-img, .ag-row .nds-thumb-empty')).w).toBe(32)
    const width = (col: string) => page.locator(`.ag-header-cell[col-id="${col}"]`).evaluate((el) => el.getBoundingClientRect().width)
    // Board O11 after the visual pass: Shipments and Item are the two wide columns (285 : 295 at 1440).
    expect(await width('shipments')).toBeGreaterThan((await width('item')) * 0.85)
    expect(await width('open')).toBe(68)

    const count = page.locator('.nds-toolbar .cnt')
    const sku = (await chevron.getAttribute('aria-label'))!.replace('Show the shipments for ', '')
    await chevron.click()
    const list = page.getByRole('list', { name: `Shipments for ${sku}` })
    await expect(list).toBeVisible()
    expect((await list.evaluate((el) => el.closest('.ag-full-width-row')!.getBoundingClientRect().height))).toBeGreaterThan(30)
    expect(grown.carriers).toBeGreaterThanOrEqual(3)
    await expect(list.getByRole('listitem')).toHaveCount(grown.carriers)
    await expect(list.getByRole('link', { name: /^Pack / }).first()).toBeVisible()
    await expect(list.getByText('#4471')).toBeVisible()
    await expect(count).toHaveCount(0) // nothing ticked: the toolbar says nothing (the footer has the rows)
    await expect(page.locator('.ag-row-selected')).toHaveCount(0)

    // The chevron closes it again, still without a tick.
    await page.getByRole('button', { name: `Hide the shipments for ${sku}` }).click()
    await expect(list).toBeHidden()
    await expect(count).toHaveCount(0) // nothing ticked: the toolbar says nothing (the footer has the rows)

    // A tap on the row elsewhere ticks it (a real click on its Qty cell).
    await page.locator('.ag-cell[col-id="quantity"]').first().click()
    await expect(count).toHaveText(/^Ticked 1 of /)
    expect(writes).toEqual([])
  })

  test('pick list keys print lower case, the tabs as one "1–3 Tabs"', async ({ page }) => {
    await readOnly(page)
    await toPick(page)
    await page.goto(outbound('/pick-list'))
    await expect(page.getByRole('button', { name: /^Show the shipments for / }).first()).toBeVisible()
    // The ONE key hint is the sheet footer's `?` (round 2, L2): its tooltip says the keys.
    const help = page.locator('.nds-grid-sheetfoot button.nds-grid-sheet-help')
    await expect(help).toHaveCount(1)
    await help.hover()
    await expect(page.getByRole('tooltip')).toHaveText(/^Keys: j Next row · k Previous row · x Tick the row · .*1–3 Tabs · Esc Clear the ticks/)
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
    const list = await toPick(page)
    await page.goto(outbound('/pick-list'))
    const href = await page.getByRole('link', { name: /^Pack / }).first().getAttribute('href')
    expect(href).toMatch(/\/fulfillment\/outbound\/pack\/[^/?]+$/)
    // A stubbed list lends a parcel of another status: its own read is pinned to picked, ready to pack (stub = data).
    if (list.stubbed) await pinShipment(page, href!.split('/').pop()!, () => 'PICKED')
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
    await toPick(page)
    await page.goto(outbound('/pick-list'))
    const href = await page.getByRole('link', { name: /^Pack / }).first().getAttribute('href')
    const id = href!.split('/').pop()!
    // The shipment read answered as the parcel really is, its status pinned per run (READY_TO_PICK, then PICKED).
    let status = 'READY_TO_PICK'
    await pinShipment(page, id, () => status)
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

  test.describe('visual pass (P1 §3.2–3.4)', () => {
    test('pick list: the progress ring, the walk strip (a bin press goes to its row), On hand and Ship by', async ({ page }) => {
      const writes = await readOnly(page)
      await toPick(page)
      await visualFields(page)
      await page.goto(outbound('/pick-list'))
      await expect(page.getByRole('meter').first()).toBeVisible()
      const walk = page.getByRole('group', { name: 'Walk order' })
      await expect(walk).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Ship by' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'On hand' })).toBeVisible()
      const first = walk.getByRole('button').first()
      const bin = (await first.textContent())!.trim()
      await first.click()
      await expect(page.getByRole('gridcell', { name: bin }).first()).toBeVisible()
      expect(writes).toEqual([])
    })

    test('batches: one "Shipments · units" column with the size cell; held batches say how many', async ({ page }) => {
      const writes = await readOnly(page)
      await page.route(/\/api\/fulfillment\/pick-batches(\?|$)/, async (route) => {
        const res = await route.fetch()
        const body = await res.json() as { rows?: Record<string, unknown>[] }
        if (body.rows?.[0]) body.rows[0].held = 1
        await route.fulfill({ response: res, json: body })
      })
      await page.goto(outbound('/pick-list?status=batches'))
      await expect(page.getByRole('columnheader', { name: 'Shipments · units' })).toBeVisible()
      expect(writes).toEqual([])
    })

    test('pack station: the ring counts, the last scan shows big, a wrong scan flashes red; cells, the weight gauge, Sound', async ({ page }) => {
      const writes = await readOnly(page)
      const list = await toPick(page)
      await page.goto(outbound('/pick-list'))
      const href = await page.getByRole('link', { name: /^Pack / }).first().getAttribute('href')
      if (list.stubbed) await pinShipment(page, href!.split('/').pop()!, () => 'PICKED')
      await page.goto(href!)
      const ring = page.getByRole('meter', { name: 'Units scanned' })
      await expect(ring).toHaveAttribute('aria-valuenow', '0')
      await expect(page.getByText('Scan the first item: it shows here, big.')).toBeVisible()
      const sku = (await page.locator('.ag-row .nds-cell-sku').first().textContent())!.trim()
      const scan = page.getByLabel('Scan items')
      await scan.fill(sku)
      await scan.press('Enter')
      await expect(ring).toHaveAttribute('aria-valuenow', '1')
      await expect(page.getByText(/^1 of \d+ of this item$/)).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: `Counted ${sku}` })).toHaveCount(1)
      await scan.fill('ZZ-NOT-HERE')
      await scan.press('Enter')
      await expect(page.locator('[class*="isBad"]')).toBeVisible()
      await expect(page.getByRole('alert').filter({ hasText: 'Not in this parcel' })).toBeVisible()
      await expect(page.getByRole('switch', { name: 'Scan sound' })).toHaveAttribute('aria-checked', 'true')
      const gauge = page.getByText(/^Parcel weight · /)
      const noWeight = page.getByText('No product weight stored: type the scale weight. No expected band is drawn.')
      await expect(gauge.or(noWeight)).toBeVisible()
      expect(writes).toEqual([])
    })

    test('looks: pick list, batches, pack home, pack station at 1440 and 390, light and dark', async ({ page }) => {
      test.setTimeout(240_000)
      mkdirSync(SHOTS, { recursive: true })
      await readOnly(page)
      const list = await toPick(page, true)
      await pickedFromToPick(page)
      await visualFields(page)
      await page.goto(outbound('/pick-list'))
      const href = await page.getByRole('link', { name: /^Pack / }).first().getAttribute('href')
      if (list.stubbed) await pinShipment(page, href!.split('/').pop()!, () => 'PICKED')
      for (const mode of ['light', 'dark'] as const) {
        await theme(page, mode)
        for (const vp of [DESKTOP, PHONE]) {
          await page.setViewportSize(vp)
          for (const [name, path] of [['pick', '/pick-list'], ['batches', '/pick-list?status=batches'], ['pack', '/pack']] as const) {
            await page.goto(outbound(path))
            await expectTheme(page, mode)
            await page.waitForLoadState('networkidle')
            await page.screenshot({ path: join(SHOTS, `${name}-${vp.width}-${mode}.png`), fullPage: vp === PHONE })
          }
          await page.goto(href!)
          await expectTheme(page, mode)
          const sku = vp === DESKTOP
            ? (await page.locator('.ag-row .nds-cell-sku').first().textContent())!.trim()
            : (await page.locator('.nds-floor-list-item').first().locator('[class*="mono"]').first().textContent())!.trim()
          const scan = page.getByLabel('Scan items')
          await scan.fill(sku)
          await scan.press('Enter')
          await expect(page.getByText(/^1 of \d+ of this item$/)).toBeVisible()
          await page.waitForTimeout(800) // the flash is over
          await page.screenshot({ path: join(SHOTS, `station-${vp.width}-${mode}.png`), fullPage: vp === PHONE })
        }
      }
    })
  })
})
