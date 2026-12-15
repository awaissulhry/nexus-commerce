/**
 * Stock sync books for real, on two ticked listings of one family: Hold changes only our own setting; Pin, Follow, Buffer
 * and Zero & Pin also queue the number for the channel. The gate stack has no worker and no channel, and each test proves
 * that first, so a queued number stays in the queue and is read there. Only the ticked rows change, one press queues one
 * entry per ticked listing, and an Amazon FBA row cannot even be ticked.
 * How to run: ../_area/books.ts.
 */
import type { Page } from '@playwright/test'
import { books, expectNoWorker, freshGateSeed, gateRows, gridRow, server, writesOf, type Json } from '../_area/books'
import { expect, stock, test } from '../_area/test'

const FAMILY = 'GALE-JKT-BLK'
const TICKED = [`${FAMILY}-M`, `${FAMILY}-XL`]
const FBA = `${FAMILY}-L`
/**
 * The rows whose number is queued, with the units Shopify may sell, which is also what the page shows: IT-MAIN's free units
 * (9 − 3 and 2 − 0). IT-RICCIONE (4 and 1 free) feeds Amazon and eBay, not Shopify: a queued 10 or 3 counts it too.
 */
const FREE: Record<string, number> = { [`${FAMILY}-L`]: 6, [`${FAMILY}-XL`]: 2 }
const PUSHED = Object.keys(FREE)
const url = stock(`/sync-control?view=listings&q=${FAMILY}&pageSize=200`)

const key = (r: Json) => [r.lane, r.channel, r.marketplace, r.sku, r.itemId, r.channelConnectionId, r.aliasKey].map((v) => v ?? '').join('|')
const isTicked = (r: Json) => r.channel === 'SHOPIFY' && TICKED.includes(r.sku)
const isPushed = (r: Json) => r.channel === 'SHOPIFY' && PUSHED.includes(r.sku)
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

  const readRows = async (page: Page) => new Map(((await server(page, `/api/stock/sync-control/listings?q=${FAMILY}&page=1&pageSize=500`)).rows as Json[]).map((r) => [key(r), r]))
  const queue = () => gateRows(`SELECT q.id, q."syncStatus", q."syncType", q."targetChannel", (q.payload->>'quantity')::int AS quantity, p.sku
    FROM "OutboundSyncQueue" q LEFT JOIN "Product" p ON p.id = q."productId"`)

  /** Tick the two rows, press one action, load again: what changed on the rows, and what the press queued. */
  async function act(page: Page, label: string, press: () => Promise<void>) {
    await page.goto(url)
    await gridRow(page, PUSHED[0], 'Shopify')
    const before = await readRows(page)
    const queuedBefore = new Map((await queue()).map((q) => [q.id, q]))
    for (const [i, sku] of PUSHED.entries()) {
      await (await gridRow(page, sku, 'Shopify')).getByRole('checkbox').first().click()
      await expect(page.getByText(new RegExp(`^${i + 1} listings? ticked`)).first()).toBeVisible()
    }
    const writes = writesOf(page)
    await press()
    const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ hasText: '— 2 row(s)' }).last()
    const answer = await books(page, 'POST', /\/api\/stock\/sync-control\/actions$/, () => dialog.getByRole('button', { name: 'Apply', exact: true }).click())
    expect(answer, label).toMatchObject({ updated: 2, skippedFba: 0 })
    await expect(page.getByText(/: updated 2, unchanged 0, FBA skipped 0/)).toBeVisible()
    expect(writes, `${label}: one press, one booking`).toHaveLength(1)

    await page.goto(url)
    await gridRow(page, PUSHED[0], 'Shopify')
    const after = await readRows(page)
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort())
    for (const [id, row] of after) if (!isPushed(row)) expect(setting(row), `${label}: ${id} was not ticked`).toEqual(setting(before.get(id)!))
    const now = await queue()
    return {
      was: (sku: string) => setting([...before.values()].find((r) => isPushed(r) && r.sku === sku)!),
      is: (sku: string) => setting([...after.values()].find((r) => isPushed(r) && r.sku === sku)!),
      /** Every entry the press made, in the whole queue: an entry for an FBA row or a row nobody ticked shows here too. */
      queued: now.filter((q) => !queuedBefore.has(q.id)).map((q) => [q.sku, q.targetChannel, q.syncType, q.syncStatus, q.quantity]).sort(),
    }
  }
  const entries = (number: (sku: string) => number) => PUSHED.map((sku) => [sku, 'SHOPIFY', 'QUANTITY_UPDATE', 'PENDING', number(sku)])
  const button = (page: Page, name: string) => () => page.getByRole('region', { name: 'Bulk actions' }).getByRole('button', { name, exact: true }).click()

  test('@stock pin: the two ticked rows keep their number, and that number is queued once per listing', async ({ page }) => {
    await expectNoWorker()
    const pin = await act(page, 'Pin', button(page, 'Pin…'))
    for (const sku of PUSHED) expect(pin.is(sku), sku).toMatchObject({ mode: 'PINNED', intendedQty: FREE[sku] })
    expect(pin.queued).toEqual(entries((sku) => FREE[sku]))
  })

  test('@stock zero and pin, then follow: 0 is queued, then the free units again', async ({ page }) => {
    await expectNoWorker()
    const zero = await act(page, 'Zero & Pin', button(page, 'Zero & Pin…'))
    for (const sku of PUSHED) expect(zero.is(sku), sku).toMatchObject({ mode: 'PINNED', intendedQty: 0 })
    expect(zero.queued).toEqual(entries(() => 0))

    const follow = await act(page, 'Set Follow', button(page, 'Set Follow'))
    for (const sku of PUSHED) expect(follow.is(sku), sku).toMatchObject({ mode: 'FOLLOW', intendedQty: FREE[sku] })
    expect.soft(follow.queued, 'the queued number is the one the page shows').toEqual(entries((sku) => FREE[sku]))
    const waiting = (await queue()).filter((q) => PUSHED.includes(q.sku) && q.targetChannel === 'SHOPIFY' && q.syncStatus === 'PENDING')
    expect(waiting.map((q) => q.sku).sort(), 'one entry waits per listing: the 0 that was not sent yet is withdrawn').toEqual(PUSHED)
    expect(waiting.filter((q) => q.quantity === 0)).toEqual([])
  })

  test('@stock buffer 1: each ticked row shows one unit less, and that number is queued once per listing', async ({ page }) => {
    await expectNoWorker()
    const buffer = await act(page, 'Buffer', async () => {
      const bar = page.getByRole('region', { name: 'Bulk actions' })
      await bar.getByRole('textbox', { name: 'Buffer' }).fill('1')
      await bar.getByRole('button', { name: 'Apply', exact: true }).click()
    })
    for (const sku of PUSHED) expect(buffer.is(sku), sku).toMatchObject({ mode: 'FOLLOW', buffer: 1, intendedQty: FREE[sku] - 1 })
    expect(buffer.queued, 'the queued number is the one the page shows').toEqual(entries((sku) => FREE[sku] - 1))
  })
})
