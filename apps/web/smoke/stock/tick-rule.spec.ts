/**
 * The tick boxes of Reserved and of a count session: a row no ticked action takes has no box, and "select all" leaves it
 * out. An order's hold must never be released from the list. Nothing is written. How to run: ../_area/books.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { freshGateSeed, openRead, server } from '../_area/books'
import { expect, stock, test } from '../_area/test'

const boxes = (rows: Locator) => rows.getByRole('checkbox').and(rows.page().locator(':visible'))
const selectAll = (page: Page) => page.locator('.ag-header').getByRole('checkbox').first().click()

/** The seed's running count: 5 lines applied, 1 ignored, 6 still open (scripts/isr2/seed-stock.mts). */
const COUNT = 'isr2_st_count_in_progress'

test.describe('@stock a row without an action has no tick box', () => {
  test.beforeAll(async () => { await freshGateSeed('stock') })

  test('@stock Reserved: an order hold has no tick box, and select all takes only the holds made by hand', async ({ page }) => {
    await openRead(page, stock('/reserved'), /\/api\/stock\/reservations$/)
    const order = page.locator('.ag-row').filter({ hasText: 'ends by itself' })
    await expect(order.first()).toBeVisible()
    const open = (await server(page, '/api/stock/reservations?status=active&limit=200')).reservations as Array<{ orderId: string | null; source: unknown; reason: string; status: string }>
    const byHand = open.filter((r) => r.status === 'active' && !r.orderId && !r.source && ['MANUAL_HOLD', 'PROMOTION', 'DAMAGED', 'QUARANTINE'].includes(r.reason)).length
    expect(byHand, 'the seed has holds made by hand').toBeGreaterThan(1)
    expect(byHand, 'and order holds').toBeLessThan(open.length)

    // The grid draws the rows near the screen only: each drawn row with a Release has a box, no other row has one.
    const release = page.getByRole('button', { name: /^Release \d+ of / })
    await expect(release.first()).toBeVisible()
    await expect(boxes(page.locator('.ag-row'))).toHaveCount(await release.count())
    await expect(boxes(order)).toHaveCount(0)
    await selectAll(page)
    await expect(page.getByRole('button', { name: `Release ${byHand} reservations` })).toBeVisible()
    await expect(page.locator('.ag-row-selected').filter({ hasText: 'ends by itself' })).toHaveCount(0)
  })

  test('@stock Count session: an applied or ignored line has no tick box, and select all leaves it out', async ({ page }) => {
    await openRead(page, stock(`/counts/${COUNT}`), /\/cycle-counts\/[^/]+$/)
    const lines = (await server(page, `/api/fulfillment/cycle-counts/${COUNT}`)).count.items as Array<{ id: string; status: string }>
    const open = lines.filter((l) => l.status === 'PENDING' || l.status === 'COUNTED').map((l) => l.id)
    expect(open.length).toBeGreaterThan(0)
    expect(open.length, 'the seed has settled lines too').toBeLessThan(lines.length)

    await expect(page.locator('.ag-row').first()).toBeVisible()
    await expect(boxes(page.locator('.ag-row'))).toHaveCount(open.length)
    await selectAll(page)
    await expect(page.locator('.ag-row-selected[row-id]').first()).toBeVisible()
    const ticked = await page.locator('.ag-row-selected[row-id]').evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('row-id')!))])
    expect(ticked.sort()).toEqual(open.sort())
  })
})
