/**
 * Outbound v2 ov2/fix-orders (audit tracking-analytics-orders, O33 / O35 / O99) — "Open in Outbound" opens the page of
 * the order's stage, by real clicks: Ship queue (popup) · Label to buy · In transit · Tracking failed · Tracking to
 * enter · MCF orders; FBA has none. The order page /orders/<id> sits in the Orders band (panel toggle, crumbs
 * "Orders › All orders › <no.>", no double gutter), and its controls are 44 px on a phone (R9).
 *
 * The stage comes from the API (`outboundStage`, order-outbound-stage.ts, unit-tested there). The seed has no order in
 * every stage, so the list's and the order's GET answers are the real reads with ONLY that one field bent per row
 * (page.route): the links, the clicks and the pages they land on are real.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3200 zsh scripts/ov2/stack.sh e2e -c smoke/outbound.config.ts smoke/outbound/orders-outbound-links.spec.ts --workers=1
 */
import type { Page } from '@playwright/test'
import { WORKSPACE } from './_fixtures/env'
import { DESKTOP, PHONE, expect, test } from './_fixtures/test'

const LIST = `/w/${WORKSPACE}/orders?status=ALL&fulfillment=FBM`
const ORDER = 'ov2_order_21'

/** The stage each of the first rows is given, with where its link must land (path, tab, and the page's own read of it). */
const STAGES = [
  { stage: 'shipQueue', where: 'Ship queue', path: '/fulfillment/outbound', tab: null },
  { stage: 'labelToBuy', where: 'Label to buy', path: '/fulfillment/outbound/shipments', tab: 'label_to_buy' },
  { stage: 'inTransit', where: 'In transit', path: '/fulfillment/outbound/shipments', tab: 'in_transit' },
  { stage: 'trackingFailed', where: 'Tracking failed', path: '/fulfillment/outbound/tracking', tab: 'failed' },
  { stage: 'trackingMissing', where: 'Tracking to enter', path: '/fulfillment/outbound/tracking', tab: 'missing' },
  { stage: 'mcf', where: 'Amazon MCF', path: '/fulfillment/outbound/mcf', tab: 'all' },
] as const

/** GET /api/orders with row i's `outboundStage` set to STAGES[i] (the rest of the answer is the real read). */
async function bendList(page: Page) {
  await page.route(/\/api\/orders\?/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    const body = await res.json()
    body.orders = (body.orders ?? []).map((o: Record<string, unknown>, i: number) => (i < STAGES.length ? { ...o, outboundStage: STAGES[i].stage } : o))
    return route.fulfill({ response: res, json: body })
  })
}

async function openList(page: Page) {
  await page.goto(LIST)
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  await expect(page.locator('.nds-gridcard .ag-row').first()).toBeVisible()
}

test.describe('Orders › Open in Outbound per stage @outbound', () => {
  test.use({ viewport: DESKTOP })

  test('1440: each stage opens its own Outbound page and tab, the order searched; the title names the page', async ({ page }) => {
    test.setTimeout(180_000)
    await bendList(page)
    await openList(page)
    const links = page.locator('.nds-gridcard [col-id="outbound"]').getByRole('link', { name: /Open in Outbound/ })
    const ids = await links.evaluateAll((els) => els.map((el) => el.getAttribute('data-outbound-link')))
    expect(ids.length).toBeGreaterThanOrEqual(STAGES.length)
    for (const [i, want] of STAGES.entries()) {
      if (i > 0) await openList(page)
      const link = page.locator(`[data-outbound-link="${ids[i]}"]`)
      await expect(link).toHaveAttribute('title', new RegExp(`in Outbound › ${want.where}$`))
      const no = (await link.getAttribute('title'))!.match(/^Open order (.+) in Outbound/)![1]
      await link.click()
      await expect(page).toHaveURL((url) => url.pathname.endsWith(want.path))
      const params = new URL(page.url()).searchParams
      if (want.stage === 'shipQueue' || want.stage === 'mcf') {
        // The order popup over the page (MCF: on its All tab).
        expect(params.get('order')).toBe(ids[i])
        if (want.tab) expect(params.get('tab')).toBe(want.tab)
        await expect(page.getByRole('dialog').first()).toBeVisible()
      } else {
        // The page's tab is the stage's, and its search box holds the order number (the row in view).
        expect(params.get('tab') ?? 'label_to_buy').toBe(want.tab)
        expect(params.get('q')).toBe(no)
        await expect(page.getByRole('tab', { selected: true }).first()).toBeVisible()
        await expect(page.getByRole('searchbox').first()).toHaveValue(no)
      }
    }
  })

  test('FBA: no link, "Amazon ships it"', async ({ page }) => {
    await page.goto(`/w/${WORKSPACE}/orders?status=ALL&fulfillment=FBA`)
    const cell = page.locator('.nds-gridcard [col-id="outbound"]').filter({ hasText: 'Amazon ships it' }).first()
    await expect(cell).toBeVisible()
    await expect(cell.getByRole('link')).toHaveCount(0)
  })

  test('the order page: header "Open in Outbound" opens the page of its stage (Tracking failed)', async ({ page }) => {
    await page.route(new RegExp(`/api/orders/${ORDER}$`), async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const res = await route.fetch()
      return route.fulfill({ response: res, json: { ...(await res.json()), outboundStage: 'trackingFailed' } })
    })
    await page.goto(`/w/${WORKSPACE}/orders/${ORDER}`)
    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toBeVisible()
    const link = page.locator('.nds-pagehdr-actions').getByRole('link', { name: 'Open in Outbound' })
    await expect(link).toHaveAttribute('title', 'Opens Outbound › Tracking failed')
    await link.click()
    const h1 = (await title.textContent())!
    await expect(page).toHaveURL((url) => url.pathname.endsWith('/fulfillment/outbound/tracking') && url.searchParams.get('tab') === 'failed'
      && !!url.searchParams.get('q') && h1.includes(url.searchParams.get('q')!))
  })

  test('the order page sits in the Orders band: panel toggle, crumbs Orders › All orders › <no.>, same left edge as the list', async ({ page }) => {
    await openList(page)
    const listTitle = (await page.getByRole('heading', { name: 'Orders', level: 1 }).boundingBox())!
    await page.goto(`/w/${WORKSPACE}/orders/${ORDER}`)
    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toBeVisible()
    await expect(page.locator('.nds-workspace-subheader-toggle')).toBeVisible()
    const crumbs = page.getByRole('navigation', { name: /breadcrumb/i })
    await expect(crumbs.getByRole('link', { name: 'Orders', exact: true })).toBeVisible()
    await expect(crumbs.getByRole('link', { name: 'All orders', exact: true })).toBeVisible()
    await expect(crumbs).toContainText((await title.textContent())!.trim())
    const box = (await title.boundingBox())!
    expect(Math.abs(box.x - listTitle.x)).toBeLessThanOrEqual(1)
  })
})

test.describe('Orders › 44 px on a phone (R9) @outbound', () => {
  test.use({ viewport: PHONE })

  test('390: the order cards\' Open in Outbound is 44 px; the ⋯ sits in the band, not on its own row', async ({ page }) => {
    await page.goto(LIST)
    const out = page.getByRole('link', { name: /Open in Outbound/ }).first()
    await expect(out).toBeVisible()
    expect((await out.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const more = page.getByRole('button', { name: 'More for the orders list' })
    await expect(more).toHaveCount(1)
    await expect(page.locator('.nds-pagehdr-actions').getByRole('button', { name: 'More for the orders list' })).toBeVisible()
    expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  })

  test('390: the order page\'s card controls are 44 px; cards sit at the 16 px page inset (no double gutter)', async ({ page }) => {
    await page.goto(`/w/${WORKSPACE}/orders/${ORDER}`)
    await expect(page.getByRole('heading', { name: 'Tags', exact: true })).toBeVisible()
    const controls = [
      page.getByRole('button', { name: /Contact buyer…/ }).first(),
      page.getByRole('button', { name: 'Save note' }),
      page.getByRole('button', { name: /Add tag/ }),
      page.locator('.nds-card').getByRole('link', { name: /in Outbound/ }).first(),
    ]
    for (const c of controls) {
      await c.scrollIntoViewIfNeeded()
      const box = (await c.boundingBox())!
      expect(box.height, await c.textContent() ?? '').toBeGreaterThanOrEqual(44)
    }
    // R9: page inset 16 px from the frame's edge (the old shell padding + the frame's own gave 33).
    const frame = (await page.locator('[data-area-frame]').boundingBox())!
    const card = (await page.locator('.nds-card').first().boundingBox())!
    expect(Math.round(card.x - frame.x)).toBe(16)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})
