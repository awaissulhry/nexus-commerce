/**
 * D3 A — "Write off…" on Stock › Insights › Slow movers books for real: the units leave one own shelf once, the movement
 * says WRITE_OFF with the person's reason, Amazon's number never moves, Undo puts them back. How to run: ../_area/books.ts.
 * The seed has no slow mover, so the movements of three products are moved back 200 days and given their dates again after.
 */
import type { Page } from '@playwright/test'
import { agedMovements, books, expectNoWorker, freshGateSeed, gridRow, holding, openRead, productId, server, writesOf } from '../_area/books'
import { PHONE, expect, stock, test } from '../_area/test'

const ONE = 'XAVIA-BOOT-BLK-42' // IT-MAIN only, 1 unit reserved
const TWO = 'GALE-JKT-BLK-XL' // IT-MAIN, IT-RICCIONE and Amazon FBA
const THIRD = 'MOSS-PNT-GRN-32'
const LIST = stock('/insights?view=slow-movers')
const READ = /\/replenishment\/slow-movers$/
const ADJUST = /\/api\/stock\/adjust-locations$/

const lastMove = async (page: Page, sku: string) => (await server(page, `/api/stock/movements?productId=${productId(sku)}&limit=1`)).movements[0]
const bins = (page: Page, sku: string, code: string) => server(page, `/api/fulfillment/replenishment/slow-movers?bucket=ALL&limit=500`)
  .then((a) => a.rows.find((r: { sku: string }) => r.sku === sku).shelves.find((h: { code: string }) => h.code === code).bins as Array<{ code: string; units: number }>)

test.describe('@stock write off a slow mover', () => {
  let datesBack: (() => Promise<void>) | null = null
  test.beforeEach(async () => {
    await expectNoWorker()
    await freshGateSeed('stock')
    datesBack = await agedMovements([ONE, TWO, THIRD], 200)
  })
  test.afterEach(async () => { await datesBack?.(); datesBack = null })
  test.afterAll(() => freshGateSeed('stock'))

  test('@stock one row: nothing is filled in, the numbers are shown first, one booking, and Undo puts it back', async ({ page }) => {
    await openRead(page, LIST, READ)
    const before = await holding(page, ONE)
    const was = before.at('IT-MAIN')
    const [bin] = await bins(page, ONE, 'IT-MAIN')
    const writes = writesOf(page)
    await page.getByRole('button', { name: `Write off ${ONE}`, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `Write off ${ONE}` })
    const units = dialog.getByRole('textbox', { name: 'Units to write off' })
    await expect(units).toHaveValue('')
    await expect(dialog.getByRole('button', { name: 'Write off', exact: true })).toHaveAttribute('aria-disabled', 'true')
    const row = dialog.getByRole('row').filter({ hasText: ONE })
    await expect(row).toContainText('IT-MAIN')
    await expect(row).toContainText(`bin ${bin.code} (${bin.units})`)

    // Down into the reserved units: the same rule as on Overview, the row is not sent.
    await units.fill(String(was.onHand))
    await expect(row).toContainText('Under reserved · skipped')
    await expect(dialog.getByRole('button', { name: 'Write off', exact: true })).toHaveAttribute('aria-disabled', 'true')

    await units.fill('1')
    await dialog.getByRole('combobox', { name: 'Reason' }).selectOption({ label: 'Scrap · write-off' })
    await expect(row).toContainText(`${was.onHand} → ${was.onHand - 1}`)
    await expect(row).toContainText('€98.00')
    const answer = await books(page, 'POST', ADJUST, () => dialog.getByRole('button', { name: 'Write off 1 unit', exact: true }).click())
    expect(answer).toMatchObject({ ok: true, results: [{ ok: true, quantity: was.onHand - 1 }] })
    expect(writes, 'one press, one booking').toHaveLength(1)
    const result = page.getByRole('dialog', { name: 'Write-off: the row saved' })
    await expect(result).toBeVisible()
    expect(await lastMove(page, ONE)).toMatchObject({ reason: 'WRITE_OFF', change: -1, notes: '[SCRAP]' })
    const after = await holding(page, ONE)
    expect(after.at('IT-MAIN')).toEqual({ onHand: was.onHand - 1, reserved: was.reserved, available: was.available - 1 })
    expect(after.ownTotal).toBe(before.ownTotal - 1)

    await books(page, 'POST', ADJUST, () => result.getByRole('button', { name: 'Undo the 1 saved' }).click())
    await expect(page.getByRole('dialog', { name: 'Undo: the row put back' })).toBeVisible()
    expect((await holding(page, ONE)).at('IT-MAIN')).toEqual(was)
  })

  test('@stock ticked rows: a product in two warehouses waits for the pick; each product is booked once, on that shelf', async ({ page }) => {
    await openRead(page, LIST, READ)
    const two = await holding(page, TWO)
    const one = await holding(page, ONE)
    for (const sku of [TWO, ONE]) await (await gridRow(page, sku)).getByRole('checkbox').click()
    await page.getByRole('button', { name: 'Write off…', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Write off units of 2 products' })
    await dialog.getByRole('textbox', { name: 'Units to write off per row' }).fill('1')
    await expect(dialog.getByRole('button', { name: 'Write off 1 unit', exact: true }), 'the pick is missing').toHaveAttribute('aria-disabled', 'true')
    await dialog.getByRole('combobox', { name: `Warehouse for ${TWO}` }).selectOption({ label: `IT-RICCIONE · ${two.at('IT-RICCIONE').onHand} on hand` })
    const answer = await books(page, 'POST', ADJUST, () => dialog.getByRole('button', { name: 'Write off 2 units', exact: true }).click())
    expect(answer.results).toHaveLength(2)
    const after = await holding(page, TWO)
    expect(after.at('IT-RICCIONE').onHand).toBe(two.at('IT-RICCIONE').onHand - 1)
    expect(after.at('IT-MAIN')).toEqual(two.at('IT-MAIN'))
    expect(after.ownTotal).toBe(two.ownTotal - 1)
    expect(after.fba, 'Amazon holds what it held').toBe(two.fba)
    expect((await holding(page, ONE)).ownTotal).toBe(one.ownTotal - 1)
    expect(await lastMove(page, TWO)).toMatchObject({ reason: 'WRITE_OFF', change: -1, notes: '[DAMAGE]' })
  })

  test('@stock Amazon FBA: a row only Amazon holds has no action and says why; the server refuses the write too', async ({ page }) => {
    // The list holds own stock only, so the seed has no such row: this one answer is changed on its way to the page.
    await page.route((url) => READ.test(url.pathname), async (route) => {
      const answer = await route.fetch()
      const body = await answer.json()
      body.rows = body.rows.map((r: { sku: string }) => (r.sku === THIRD ? { ...r, shelves: [], fbaUnits: 12 } : r))
      await route.fulfill({ response: answer, json: body })
    })
    await openRead(page, LIST, READ)
    const row = await gridRow(page, THIRD)
    await expect(row.getByText('Amazon FBA only')).toBeVisible()
    await expect(page.getByRole('button', { name: `Write off ${THIRD}` })).toHaveCount(0)
    await expect(row.getByRole('checkbox').and(page.locator(':visible')), 'it cannot be ticked').toHaveCount(0)

    const before = await holding(page, TWO)
    const levels = (await server(page, `/api/stock/product/${productId(TWO)}?family=true`)).stockLevels as Array<{ quantity: number; location: { id: string; type: string } }>
    const fba = levels.find((l) => l.location.type === 'AMAZON_FBA')!
    const refused = await page.evaluate(async ({ productId: id, locationId, value }) => {
      const app = performance.getEntriesByType('resource').map((e) => /^(.*?)\/api\/(stock|fulfillment)\//.exec(e.name)?.[1]).find(Boolean)
      const r = await fetch(`${app}/api/stock/adjust-locations`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ reason: 'WRITE_OFF', notes: '[DAMAGE]', changes: [{ productId: id, locationId, value: value - 1, expected: value }] }),
      })
      return { status: r.status, body: await r.json() }
    }, { productId: productId(TWO), locationId: fba.location.id, value: fba.quantity })
    expect(refused).toMatchObject({ status: 200, body: { ok: false, results: [{ ok: false, code: 'FBA_READ_ONLY' }] } })
    expect((await holding(page, TWO)).fba).toBe(before.fba)
  })

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE })
    test('@stock at 390: tick the card, type the units, one booking', async ({ page }) => {
      await openRead(page, LIST, READ)
      const before = await holding(page, ONE)
      await page.getByRole('button', { name: 'Select', exact: true }).click()
      await page.getByRole('listitem').filter({ hasText: ONE }).getByRole('checkbox').click()
      await page.getByRole('button', { name: 'Write off…', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: `Write off ${ONE}` })
      await dialog.getByRole('textbox', { name: 'Units to write off' }).fill('2')
      await books(page, 'POST', ADJUST, () => dialog.getByRole('button', { name: 'Write off 2 units', exact: true }).click())
      const after = await holding(page, ONE)
      expect(after.ownTotal).toBe(before.ownTotal - 2)
      expect(after.at('IT-MAIN').reserved).toBe(before.at('IT-MAIN').reserved)
    })
  })
})
