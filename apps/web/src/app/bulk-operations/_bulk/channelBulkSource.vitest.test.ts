/**
 * BULK-1b — the Edit… window on a channel × market view: Price (Set to · Raise · Lower, then round to; Use base price) and
 * Amazon's Sale; the grid's own doors (values through `run`, "Use base price" through the cells' reset); the words per
 * channel ("Sends with Publish" on Amazon, "in about 30 seconds" elsewhere).
 */
import { describe, expect, it, vi } from 'vitest'
import type { ChannelSheetRow, SheetColumn, StudioCellValue } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import type { BulkRequest } from '@/app/products/[id]/edit/_studio/matrix/bulk/types'
import { BULK_EDIT_PERMISSION } from '@/app/products/[id]/edit/_studio/matrix/bulk/fields'
import { CHANGED_SINCE, answerKey, type RunReport } from './catalogueBulkSource'
import {
  ALREADY_FOLLOWS, AMAZON_WAITING, NOT_LISTED, NO_SALE, SALE_NOT_BELOW, SENDS_WITH_PUBLISH, channelBulkSource, channelFields, channelResultSentence,
  marketCurrency, type ChannelBulkContext,
} from './channelBulkSource'

const AMAZON_PRICE = 'purchasable_offer__our_price'
const SALE = ['purchasable_offer__discounted_price__value_with_tax', 'purchasable_offer__discounted_price__start_at', 'purchasable_offer__discounted_price__end_at']

const cell = (value: unknown, over: Partial<StudioCellValue> = {}): StudioCellValue => ({
  value, source: 'channelExplicit', inheritedFrom: null, inherited: false, layer: 'channel', pinned: true, follows: false, editable: true,
  linkGroupId: null, mapped: null, writeField: 'price', writeTarget: 'channelListing', writeVerb: 'channel', affectsAllChannels: false, writable: true, ...over,
}) as unknown as StudioCellValue

const row = (id: string, values: Record<string, StudioCellValue>, over: Partial<ChannelSheetRow> = {}): ChannelSheetRow => ({
  id, rowId: `primary:${id}`, sku: id.toUpperCase(), rowKind: 'variant', isParent: false, parentId: 'fam', aliasId: null, aliasPosition: 1, version: 3,
  axisValues: { Size: id }, listing: { id: `l-${id}`, version: 40 }, values, ...over,
}) as unknown as ChannelSheetRow

const column = (key: string): SheetColumn => ({ key, label: key, writeField: key } as unknown as SheetColumn)
const amazonColumns = [column(AMAZON_PRICE), ...SALE.map(column)]

const report = (cells: Array<[string, string, RunReport['cells'] extends ReadonlyMap<string, infer A> ? A : never]>): RunReport =>
  ({ cells: new Map(cells.map(([r, c, a]) => [answerKey(r, c), a])), sends: { queued: 0, held: 0, refused: 0, listings: 0, markets: null } })

const ctx = (over: Partial<ChannelBulkContext> = {}): ChannelBulkContext => ({
  channel: 'AMAZON', market: 'IT', where: 'Amazon · IT', ticked: [], pageRows: [], columns: amazonColumns, canEdit: true, canPrice: true,
  run: vi.fn(async () => report([])), runReset: vi.fn(async () => report([])), ...over,
})

const ask = (over: Partial<BulkRequest>): BulkRequest => ({ field: 'price', mode: 'raise', input: { percent: 5 }, coordinateKeys: [], ...over } as BulkRequest)

describe('the fields', () => {
  it('Amazon: Price and Sale; Price has no "Copy from", and rounds on Set to · Raise · Lower only', () => {
    const a = row('m', { [AMAZON_PRICE]: cell(39.95) })
    const fields = channelFields(ctx({ ticked: [a], pageRows: [a] }))
    expect(fields.map((f) => f.id)).toEqual(['price', 'salePrice'])
    const price = fields[0]!
    expect(price.modes.map((m) => m.label)).toEqual(['Set to', 'Raise', 'Lower', 'Use base price'])
    expect(price.modes.map((m) => !!m.rounds)).toEqual([true, true, true, false])
  })
  it('eBay: Price only, on its `price` column', () => {
    const e = row('m', { price: cell(39.95) })
    expect(channelFields(ctx({ channel: 'EBAY', columns: [column('price')], ticked: [e], pageRows: [e] })).map((f) => f.id)).toEqual(['price'])
  })
  it('held in the Inbox order: no right → nothing ticked → none can take it', () => {
    expect(channelFields(ctx({ canEdit: false }))[0]!.held).toBe(BULK_EDIT_PERMISSION)
    expect(channelFields(ctx())[0]!.held).toBe('Tick rows first')
    const bare = row('m', {})
    expect(channelFields(ctx({ ticked: [bare], pageRows: [bare] }))[0]!.held).toMatch(/None of these rows/)
  })
  it('a market outside the euro gets its own currency', () => {
    expect([marketCurrency('IT'), marketCurrency('uk'), marketCurrency('SE')]).toEqual(['EUR', 'GBP', 'SEK'])
  })
})

describe('the preview', () => {
  it('raises 5 % and rounds to .99, skips a row with no listing and one on the same price', async () => {
    const rows = [row('a', { [AMAZON_PRICE]: cell(39.95) }), row('b', { [AMAZON_PRICE]: cell(10) }, { listing: null }), row('c', { [AMAZON_PRICE]: cell(41.99) })]
    const preview = await channelBulkSource(ctx({ ticked: rows, pageRows: rows })).preview(ask({ input: { percent: 0, round: '99' } }))
    expect(preview.lines.map((l) => [l.sku, l.next, l.skipped])).toEqual([['A', '39.99', null], ['B', null, NOT_LISTED], ['C', null, expect.stringMatching(/Already/)]])
    const raised = await channelBulkSource(ctx({ ticked: rows, pageRows: rows })).preview(ask({ input: { percent: 5, round: '99' } }))
    expect(raised.lines[0]!.next).toBe('41.99')
    expect(raised.notices).toEqual([{ text: AMAZON_WAITING(2), tone: 'info' }])
  })
  it('keeps Amazon\'s minimum and maximum seller price', async () => {
    const r = row('a', { [AMAZON_PRICE]: cell(40), purchasable_offer__maximum_seller_allowed_price: cell(41) })
    const preview = await channelBulkSource(ctx({ ticked: [r], pageRows: [r] })).preview(ask({}))
    expect(preview.lines[0]!.skipped).toBe('Outside the max price, 41.00')
  })
  it('"Use base price" resets a price of its own; a price that follows already is skipped', async () => {
    const own = row('a', { [AMAZON_PRICE]: cell(45, { pendingPublish: { savedAt: '2026-12-09T00:00:00Z' } } as never) })
    const following = row('b', { [AMAZON_PRICE]: cell(39.95, { follows: true }) })
    const preview = await channelBulkSource(ctx({ ticked: [own, following], pageRows: [own, following] })).preview(ask({ mode: 'follow-base', input: {} }))
    expect(preview.lines.map((l) => [l.next, l.skipped])).toEqual([['Base price', null], [null, ALREADY_FOLLOWS]])
    expect((preview.payload as Array<{ reset: unknown }>)[0]!.reset).toEqual({ rowId: 'primary:a', colId: AMAZON_PRICE, intent: 'reset', formula: false })
  })
  it('a sale writes its price and both days; one at or above the price, or a removal with no sale, is skipped', async () => {
    const r = row('a', { [AMAZON_PRICE]: cell(40), [SALE[0]!]: cell(null), [SALE[1]!]: cell(null), [SALE[2]!]: cell(null) })
    const src = channelBulkSource(ctx({ ticked: [r], pageRows: [r] }))
    const set = await src.preview(ask({ field: 'salePrice', mode: 'sale-set', input: { sale: { value: 34.9, start: '2026-12-10', end: '2026-12-20' } } }))
    expect((set.payload as Array<{ changes: Array<{ colId: string; after: unknown }> }>)[0]!.changes.map((c) => [c.colId, c.after]))
      .toEqual([[SALE[0], 34.9], [SALE[1], '2026-12-10'], [SALE[2], '2026-12-20']])
    const high = await src.preview(ask({ field: 'salePrice', mode: 'sale-set', input: { sale: { value: 40, start: '2026-12-10', end: '2026-12-20' } } }))
    expect(high.lines[0]!.skipped).toBe(SALE_NOT_BELOW('40.00'))
    const remove = await src.preview(ask({ field: 'salePrice', mode: 'sale-remove', input: {} }))
    expect(remove.lines[0]!.skipped).toBe(NO_SALE)
  })
})

describe('apply: the grid\'s own doors, one operation', () => {
  it('a price goes through run once; a refused cell says changed since you opened this', async () => {
    const rows = [row('a', { [AMAZON_PRICE]: cell(40) }), row('b', { [AMAZON_PRICE]: cell(50) })]
    const run = vi.fn(async () => report([['primary:a', AMAZON_PRICE, { state: 'saved' }], ['primary:b', AMAZON_PRICE, { state: 'refused', reason: 'Changed elsewhere: now 55. Try again to replace it.' }]]))
    const gate = vi.fn(async () => undefined)
    const src = channelBulkSource(ctx({ ticked: rows, pageRows: rows, run, gate }))
    const preview = await src.preview(ask({ mode: 'set', input: { amount: 44 } }))
    expect(preview.undoable).toBe(true)
    const result = await src.apply(preview)
    expect(run).toHaveBeenCalledTimes(1)
    expect(gate).toHaveBeenCalledWith('price', expect.any(Array), false)
    expect(result.lines!.map((l) => l.skipped)).toEqual([null, `${CHANGED_SINCE}: now 55`])
    expect(result.sentence).toBe(`Saved 1 price · 1 skipped. ${SENDS_WITH_PUBLISH} Press ⌘Z in the sheet to put it back.`)
  })
  it('"Use base price" goes through the reset, never through run', async () => {
    // eBay's price column is `price`; a price of its own offers the reset.
    const e = row('a', { price: cell(45, { pendingPublish: { savedAt: '2026-12-09T00:00:00Z' } } as never) })
    const run = vi.fn(async () => report([]))
    const runReset = vi.fn(async () => report([['primary:a', 'price', { state: 'saved' }]]))
    const gate = vi.fn(async () => undefined)
    const src = channelBulkSource(ctx({ channel: 'EBAY', columns: [column('price')], ticked: [e], pageRows: [e], run, runReset, gate }))
    const preview = await src.preview(ask({ mode: 'follow-base', input: {} }))
    // The sheet's ⌘Z does not put a reset back yet: no undo promise, before or after.
    expect(preview.undoable).toBe(false)
    const result = await src.apply(preview)
    expect(result.sentence).toBe('Saved 1 price.')
    expect(run).not.toHaveBeenCalled()
    expect(runReset).toHaveBeenCalledWith([{ rowId: 'primary:a', colId: 'price', intent: 'reset', formula: false }])
    expect(gate).toHaveBeenCalledWith('price', [{ rowId: 'primary:a', colId: 'price', before: null, after: null }], true)
    expect(result.applied).toBe(1)
  })
  it('the words follow the cells: Amazon waits for Publish, eBay sends in about 30 seconds', () => {
    const sends = { queued: 3, held: 0, refused: 0, listings: 3, markets: 1 }
    expect(channelResultSentence('AMAZON', 'price', 3, 0, sends)).toBe(`Saved 3 prices. ${SENDS_WITH_PUBLISH} Press ⌘Z in the sheet to put it back.`)
    expect(channelResultSentence('EBAY', 'price', 3, 0, sends)).toBe('Saved 3 prices. Sends to 3 live listings in about 30 seconds. Press ⌘Z in the sheet to put it back.')
    expect(channelResultSentence('EBAY', 'price', 3, 0, sends, false)).toBe('Saved 3 prices. Sends to 3 live listings in about 30 seconds.')
  })
})
