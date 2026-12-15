/**
 * Stock sync books for real: "Hold stock sync…" on two ticked listings of one family. It changes only our own setting, so
 * nothing is sent to a channel. Only the ticked rows change, and an Amazon FBA row cannot even be ticked.
 * How to run: ../_area/books.ts.
 */
import { books, freshGateSeed, gridRow, server, writesOf, type Json } from '../_area/books'
import { expect, stock, test } from '../_area/test'

const FAMILY = 'GALE-JKT-BLK'
const TICKED = [`${FAMILY}-M`, `${FAMILY}-XL`]
const FBA = `${FAMILY}-L`
const url = stock(`/sync-control?view=listings&q=${FAMILY}&pageSize=200`)

const key = (r: Json) => [r.lane, r.channel, r.marketplace, r.sku, r.itemId, r.channelConnectionId, r.aliasKey].map((v) => v ?? '').join('|')
const isTicked = (r: Json) => r.channel === 'SHOPIFY' && TICKED.includes(r.sku)
const setting = (r: Json) => ({ mode: r.mode, intendedQty: r.intendedQty, buffer: r.buffer, endsAt: r.endsAt })

test.describe('@stock sync books for real', () => {
  test.beforeEach(() => freshGateSeed('stock'))
  test.afterAll(() => freshGateSeed('stock'))

  test('@stock hold on two ticked rows of a family: those two change, every other row and the FBA row do not', async ({ page }) => {
    const read = async () => new Map(((await server(page, `/api/stock/sync-control/listings?q=${FAMILY}&page=1&pageSize=500`)).rows as Json[]).map((r) => [key(r), r]))
    await page.goto(url)
    const ticks: { sku: string }[] = []
    const before = await (async () => { await gridRow(page, TICKED[0], 'Shopify'); return read() })()
    const wanted = [...before.values()].filter(isTicked)
    expect(wanted.map((r) => [r.sku, r.mode]).sort()).toEqual(TICKED.map((sku) => [sku, 'FOLLOW']))
    const fbaRows = [...before.values()].filter((r) => r.mode === 'FBA')
    expect(fbaRows.some((r) => r.sku === FBA && r.marketplace === 'DE'), 'the seed has an FBA row in this family').toBe(true)

    for (const sku of TICKED) {
      await (await gridRow(page, sku, 'Shopify')).getByRole('checkbox').first().click()
      ticks.push({ sku })
      await expect(page.getByText(new RegExp(`^${ticks.length} listings? ticked`)).first()).toBeVisible()
    }
    await expect((await gridRow(page, FBA, 'Amazon-managed')).getByRole('checkbox').first(), 'an FBA row cannot be ticked').toBeDisabled()

    const writes = writesOf(page)
    await page.getByRole('button', { name: 'Hold stock sync…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Hold stock sync — 2 row(s)' })
    const answer = await books(page, 'POST', /\/api\/stock\/sync-control\/actions$/, () => dialog.getByRole('button', { name: 'Apply', exact: true }).click())
    expect(answer).toMatchObject({ updated: 2, unchanged: 0, skippedFba: 0 })
    await expect(page.getByText('Hold stock sync: updated 2, unchanged 0, FBA skipped 0')).toBeVisible()
    expect(writes, 'one press, one booking').toHaveLength(1)

    await page.goto(url)
    for (const sku of TICKED) await expect((await gridRow(page, sku, 'Shopify')).getByText('Sync held').first()).toBeVisible()
    const after = await read()
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort())
    for (const [id, row] of after) {
      if (isTicked(row)) expect(setting(row), id).toMatchObject({ mode: 'PAUSED', intendedQty: null })
      else expect(setting(row), `${id} was not ticked`).toEqual(setting(before.get(id)!))
    }
  })
})
