/**
 * Stock sync books for real on the channels with their own rules: an eBay listing (eBay ends a listing at 0 unless the
 * account's out-of-stock option is on), one variant of a shared eBay listing (its own fixed number), and an Amazon FBM
 * listing (Amazon keeps ONE number for all EU markets, so the page asks first and then changes every open EU market).
 * Each test proves first that no worker runs, so a queued number stays in the queue. How to run: ../_area/books.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { books, expectNoWorker, freshGateSeed, gateRows, gridRow, server, writesOf, type Json } from '../_area/books'
import { expect, stock, test } from '../_area/test'

const ACTIONS = /\/api\/stock\/sync-control\/actions$/
const EU_TITLE = 'This covers ALL Amazon EU markets'

/** One row of the Listings view: the filters leave the SKU once. */
interface Target { family: string; sku: string; channel: 'EBAY' | 'AMAZON'; market: string; lane: 'LISTING' | 'SHARED' }
const url = (t: Target) => stock(`/sync-control?view=listings&q=${t.family}&channel=${t.channel}&market=${t.market}&lane=${t.lane}&pageSize=200`)
const nameOf = (r: Json) => [r.lane, r.channel, r.marketplace, r.sku].join(' ')
const setting = (r: Json) => ({ mode: r.mode, intendedQty: r.intendedQty, buffer: r.buffer, endsAt: r.endsAt })

/** Every sync row of the family (all channels, markets and lanes), by name. */
async function readRows(page: Page, family: string) {
  const { rows } = await server(page, `/api/stock/sync-control/listings?q=${family}&page=1&pageSize=500`)
  const map = new Map((rows as Json[]).map((r) => [nameOf(r), setting(r)]))
  expect(map.size, 'each name is one row').toBe(rows.length)
  return map
}

/** The whole outbound queue. A shared eBay entry names the item and carries its variants in `updates`. */
const readQueue = () => gateRows(`SELECT q.id, q."syncStatus" AS status, q."syncType" AS type, q."targetChannel" AS channel, q."targetRegion" AS market,
  (q.payload->>'quantity')::int AS quantity, q.payload->>'itemId' AS item, q.payload->'updates' AS updates, p.sku
  FROM "OutboundSyncQueue" q LEFT JOIN "Product" p ON p.id = q."productId"`)
const entry = (q: Json) => q.updates
  ? `${q.channel} ${q.market} item ${q.item}: ${(q.updates as Json[]).map((u) => `${u.sku} = ${u.quantity}`).join(', ')} (${q.status})`
  : `${q.channel} ${q.market} ${q.sku} = ${q.quantity} (${q.status})`

/** Open the target's page, tick its row; then `changed()` and `queued()` tell what happened since, in the whole family and the whole queue. */
async function ticked(page: Page, t: Target) {
  await page.goto(url(t))
  await gridRow(page, t.sku)
  const before = await readRows(page, t.family)
  const known = new Map((await readQueue()).map((q) => [q.id, q.status]))
  await (await gridRow(page, t.sku)).getByRole('checkbox').first().click()
  await expect(page.getByText(/^1 listing ticked/).first()).toBeVisible()
  const bar = page.getByRole('region', { name: 'Bulk actions' })
  return {
    writes: writesOf(page),
    press: (name: string) => bar.getByRole('button', { name, exact: true }).click(),
    buffer: async (n: number) => {
      await bar.getByRole('textbox', { name: 'Buffer' }).fill(String(n))
      await bar.getByRole('button', { name: 'Apply', exact: true }).click()
    },
    /** The rows that differ now, after a reload. */
    changed: async () => {
      await page.goto(url(t))
      await gridRow(page, t.sku)
      const after = await readRows(page, t.family)
      expect([...after.keys()].sort()).toEqual([...before.keys()].sort())
      return Object.fromEntries([...after].filter(([name, s]) => JSON.stringify(s) !== JSON.stringify(before.get(name))))
    },
    queued: async () => (await readQueue()).filter((q) => !known.has(q.id)).map(entry).sort(),
  }
}

const confirmOf = (page: Page): Locator => page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ hasText: '— 1 row(s)' }).last()
const apply = (page: Page) => books(page, 'POST', ACTIONS, () => confirmOf(page).getByRole('button', { name: 'Apply', exact: true }).click())

/** The browser itself logs a 409 answer as an error: in these tests the 409 is the wanted answer. */
const ASKED = /status of 409 \(Conflict\)/

test.describe('@stock sync books for real, per channel', () => {
  test.beforeEach(async () => { freshGateSeed('stock'); await expectNoWorker() })
  test.afterAll(() => freshGateSeed('stock'))

  test.describe('an eBay listing', () => {
    const GLOVE: Target = { family: 'GALE-GLV-BLK', sku: 'GALE-GLV-BLK-L', channel: 'EBAY', market: 'IT', lane: 'LISTING' }
    const ROW = 'LISTING EBAY IT GALE-GLV-BLK-L'

    test('@stock eBay: pin keeps the number, follow gives it back, one entry each', async ({ page }) => {
      const pin = await ticked(page, GLOVE)
      await pin.press('Pin…')
      expect(await apply(page)).toMatchObject({ updated: 1 })
      expect(await pin.changed()).toEqual({ [ROW]: { mode: 'PINNED', intendedQty: 6, buffer: 0, endsAt: null } })
      expect(await pin.queued()).toEqual(['EBAY IT GALE-GLV-BLK-L = 6 (PENDING)'])

      const follow = await ticked(page, GLOVE)
      await follow.press('Set Follow')
      expect(await apply(page)).toMatchObject({ updated: 1 })
      expect(await follow.changed()).toEqual({ [ROW]: { mode: 'FOLLOW', intendedQty: 6, buffer: 0, endsAt: null } })
      expect(await follow.queued()).toEqual(['EBAY IT GALE-GLV-BLK-L = 6 (PENDING)'])
    })

    test('@stock eBay: buffer 2 shows and queues two units less', async ({ page }) => {
      const row = await ticked(page, GLOVE)
      await row.buffer(2)
      expect(await apply(page)).toMatchObject({ updated: 1 })
      expect(await row.changed()).toEqual({ [ROW]: { mode: 'FOLLOW', intendedQty: 4, buffer: 2, endsAt: null } })
      expect(await row.queued()).toEqual(['EBAY IT GALE-GLV-BLK-L = 4 (PENDING)'])
    })

    // 6 free in IT-MAIN, which eBay IT sells from, and 1 in IT-RICCIONE, which it does not: a queued 7 (or 6 with buffer 1) counts both.
    const VEST: Target = { family: 'MOSS-VEST-GRN', sku: 'MOSS-VEST-GRN-M', channel: 'EBAY', market: 'IT', lane: 'LISTING' }
    const VEST_ROW = 'LISTING EBAY IT MOSS-VEST-GRN-M'

    test('@stock eBay: follow queues only the units of the warehouse that eBay IT sells from', async ({ page }) => {
      const pin = await ticked(page, VEST)
      await pin.press('Pin…')
      expect(await apply(page)).toMatchObject({ updated: 1 })
      expect(await pin.queued()).toEqual(['EBAY IT MOSS-VEST-GRN-M = 6 (PENDING)'])
      const follow = await ticked(page, VEST)
      await follow.press('Set Follow')
      expect(await apply(page)).toMatchObject({ updated: 1 })
      expect(await follow.changed()).toEqual({ [VEST_ROW]: { mode: 'FOLLOW', intendedQty: 6, buffer: 0, endsAt: null } })
      expect(await follow.queued(), 'the queued number is the one the page shows').toEqual(['EBAY IT MOSS-VEST-GRN-M = 6 (PENDING)'])
    })

    test('@stock eBay: buffer 1 counts from the units of the warehouse that eBay IT sells from', async ({ page }) => {
      const row = await ticked(page, VEST)
      await row.buffer(1)
      expect(await apply(page)).toMatchObject({ updated: 1 })
      expect(await row.changed()).toEqual({ [VEST_ROW]: { mode: 'FOLLOW', intendedQty: 5, buffer: 1, endsAt: null } })
      expect(await row.queued(), 'the queued number is the one the page shows').toEqual(['EBAY IT MOSS-VEST-GRN-M = 5 (PENDING)'])
    })

    test('@stock eBay: zero is refused while the out-of-stock option is not known to be on; nothing changes', async ({ page, fences }) => {
      fences.allowConsoleError(ASKED)
      const row = await ticked(page, GLOVE)
      await row.press('Zero & Pin…')
      const [answer] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === 'POST' && ACTIONS.test(new URL(r.url()).pathname)),
        confirmOf(page).getByRole('button', { name: 'Apply', exact: true }).click(),
      ])
      expect(answer.status()).toBe(409)
      await expect(page.getByText('Not changed — eBay would end these listings')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Hold stock sync instead…' })).toBeVisible()
      expect(await row.changed()).toEqual({})
      expect(await row.queued()).toEqual([])
    })
  })

  test.describe('one variant of a shared eBay listing', () => {
    const JACKET: Target = { family: 'GALE-JKT-BLK', sku: 'GALE-JKT-BLK-XL', channel: 'EBAY', market: 'IT', lane: 'SHARED' }
    const ROW = 'SHARED EBAY IT GALE-JKT-BLK-XL'
    const sent = (n: number) => [`EBAY IT item 256391744410: GALE-JKT-BLK-XL = ${n} (PENDING)`]

    test('@stock shared eBay: a fixed number of 1 for one variant, then follow takes it back', async ({ page }) => {
      const pin = await ticked(page, JACKET)
      await pin.press('Pin…')
      await confirmOf(page).getByRole('textbox', { name: 'Fixed number' }).fill('1')
      expect(await apply(page)).toMatchObject({ updated: 1 })
      // The other listings of the variant are worked out again in the background: wait for the entry, then look at all of them.
      await expect.poll(pin.queued).toEqual(sent(1))
      expect(await pin.changed()).toEqual({ [ROW]: { mode: 'PINNED', intendedQty: 1, buffer: 0, endsAt: null } })

      const follow = await ticked(page, JACKET)
      await follow.press('Set Follow')
      expect(await apply(page)).toMatchObject({ updated: 1 })
      expect(await follow.changed()).toEqual({ [ROW]: { mode: 'FOLLOW', intendedQty: 2, buffer: 0, endsAt: null } })
      // eBay still shows 2, so no new entry is made. The entry with the 1 stays in the queue, but the sender works the number
      // out again and sends nothing (outbound-sync.service.ts syncSharedTradingQuantity, RT.4); that part has no worker here.
      expect(await follow.queued()).toEqual([])
    })

    test('@stock shared eBay: buffer 1 queues one unit less for this variant only', async ({ page }) => {
      const row = await ticked(page, JACKET)
      await row.buffer(1)
      expect(await apply(page)).toMatchObject({ updated: 1 })
      await expect.poll(row.queued).toEqual(sent(1))
      expect(await row.changed()).toEqual({ [ROW]: { mode: 'FOLLOW', intendedQty: 1, buffer: 1, endsAt: null } })
    })

    test('@stock shared eBay: zero and pin does not act on a shared variant, and says so', async ({ page }) => {
      const row = await ticked(page, JACKET)
      await row.press('Zero & Pin…')
      await expect(page.getByText('No eligible rows for Zero & Pin.')).toBeVisible()
      expect(row.writes).toEqual([])
      expect(await row.changed()).toEqual({})
      expect(await row.queued()).toEqual([])
    })
  })

  test.describe('an Amazon FBM listing', () => {
    // IT and DE are FBM and follow 12 free units; the offer in ES is closed.
    const VEST: Target = { family: 'AIREON-VEST-YEL', sku: 'AIREON-VEST-YEL-M', channel: 'AMAZON', market: 'IT', lane: 'LISTING' }
    const both = (s: Json) => ({ 'LISTING AMAZON IT AIREON-VEST-YEL-M': s, 'LISTING AMAZON DE AIREON-VEST-YEL-M': s })
    const sent = (n: number) => ['DE', 'IT'].map((m) => `AMAZON ${m} AIREON-VEST-YEL-M = ${n} (PENDING)`)

    /** Apply on IT: the page must ask for all EU markets first, with nothing written yet. Returns that window. */
    async function asksForEu(page: Page) {
      const [answer] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === 'POST' && ACTIONS.test(new URL(r.url()).pathname)),
        confirmOf(page).getByRole('button', { name: 'Apply', exact: true }).click(),
      ])
      expect(answer.status(), 'the first answer asks, it does not write').toBe(409)
      const eu = page.getByRole('dialog', { name: EU_TITLE })
      await expect(eu).toContainText('1 SKU · 1 more row')
      const line = await gridRowIn(eu, VEST.sku)
      // The whole line: the product, its SKU, and DE alone. The closed offer in ES is never added.
      await expect(line).toHaveText(/AIREON-VEST-YEL-M\s*DE$/)
      return eu
    }
    async function gridRowIn(scope: Locator, words: string) {
      const row = scope.getByRole('row').filter({ hasText: words }).first()
      await expect(row).toBeVisible()
      return row
    }
    const STEPS: Array<{ name: string; label: string; press: (r: Awaited<ReturnType<typeof ticked>>) => Promise<void>; is: Json; n: number }> = [
      { name: 'pin', label: 'Pin', press: (r) => r.press('Pin…'), is: { mode: 'PINNED', intendedQty: 12, buffer: 0, endsAt: null }, n: 12 },
      { name: 'buffer 2', label: 'Buffer', press: (r) => r.buffer(2), is: { mode: 'FOLLOW', intendedQty: 10, buffer: 2, endsAt: null }, n: 10 },
      { name: 'zero and pin', label: 'Zero & Pin', press: (r) => r.press('Zero & Pin…'), is: { mode: 'PINNED', intendedQty: 0, buffer: 0, endsAt: null }, n: 0 },
    ]
    for (const step of STEPS) {
      test(`@stock Amazon EU: ${step.name} on IT asks first, then gives IT and DE one number`, async ({ page, fences }) => {
        fences.allowConsoleError(ASKED)
        const row = await ticked(page, VEST)
        await step.press(row)
        const eu = await asksForEu(page)
        expect(await row.queued(), 'nothing is queued while the page asks').toEqual([])
        expect(await books(page, 'POST', ACTIONS, () => eu.getByRole('button', { name: `${step.label} on all EU markets`, exact: true }).click())).toMatchObject({ updated: 2, euExpanded: 1 })
        expect(await row.changed()).toEqual(both(step.is))
        expect(await row.queued()).toEqual(sent(step.n))
      })
    }

    test('@stock Amazon EU: follow after zero gives both markets the free units again', async ({ page, fences }) => {
      fences.allowConsoleError(ASKED)
      const zero = await ticked(page, VEST)
      await zero.press('Zero & Pin…')
      const first = await asksForEu(page)
      await books(page, 'POST', ACTIONS, () => first.getByRole('button', { name: 'Zero & Pin on all EU markets', exact: true }).click())
      const follow = await ticked(page, VEST)
      await follow.press('Set Follow')
      const eu = await asksForEu(page)
      expect(await books(page, 'POST', ACTIONS, () => eu.getByRole('button', { name: 'Set Follow on all EU markets', exact: true }).click())).toMatchObject({ updated: 2, euExpanded: 1 })
      expect(await follow.changed()).toEqual(both({ mode: 'FOLLOW', intendedQty: 12, buffer: 0, endsAt: null }))
      expect(await follow.queued()).toEqual(sent(12))
    })

    test('@stock Amazon EU: Cancel in the EU window changes nothing', async ({ page, fences }) => {
      fences.allowConsoleError(ASKED)
      const row = await ticked(page, VEST)
      await row.press('Pin…')
      await (await asksForEu(page)).getByRole('button', { name: 'Cancel', exact: true }).click()
      expect(row.writes, 'only the question was sent').toHaveLength(1)
      expect(await row.changed()).toEqual({})
      expect(await row.queued()).toEqual([])
    })

    // This product has units at Amazon (FBA in IT and FR), so Follow, Pin and Buffer leave its FBM row in DE alone: any FBA signal
    // counts (follow-master.service.ts isAmazonManaged). Zero & Pin is sent by the same bar, so the same rule must hold.
    for (const [name, button] of [['pin', 'Pin…'], ['zero and pin', 'Zero & Pin…']] as const) {
      test(`@stock Amazon: ${name} on an FBM row of a product with FBA units writes nothing`, async ({ page }) => {
        const row = await ticked(page, { ...VEST, sku: 'AIREON-VEST-YEL-L', market: 'DE' })
        await row.press(button)
        const answer = await apply(page)
        expect.soft(answer).toMatchObject({ updated: 0, skippedFba: 1 })
        expect.soft(await row.changed()).toEqual({})
        expect.soft(await row.queued()).toEqual([])
      })
    }
  })
})
