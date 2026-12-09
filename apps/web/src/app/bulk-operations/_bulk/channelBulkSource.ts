/**
 * The bulk sheet's Edit… source on a channel × market view (BULK-1b; lead rulings 12-09): the studio's bulk Edit window
 * (the SAME component), fed the ticked rows of one channel and market.
 *
 *   - Price: Set to · Raise · Lower (then round to), and "Use base price". Sale (Amazon only): Set a sale · Remove the sale.
 *     No "Copy from" (one market per view). Never fulfilment, B2B, stock, case size or stock source.
 *   - The grid's own doors (D1): a price or a sale goes through `run` — the find-and-replace road, ONE operation, one
 *     bulk-save, one ⌘Z; "Use base price" is the cell's own reset (`runReset`, the sheet control's one-save reset).
 *   - Each cell's answer comes back from the save: a cell another writer moved since the page read it is refused by the
 *     field stamps and listed as changed since you opened this.
 *   - The words follow the cells: an Amazon offer cell waits for Publish ("Saved. Sends with Publish."); an eBay or Shopify
 *     price is sent in about 30 seconds.
 *
 * Pure: no React, no fetch. The page hands in its rows, columns, rights, `run` and `runReset`.
 */
import { roundCents } from '@nexus/shared/listing-price'
import type { SheetCellChange } from '@/design-system/grid/sheet/sheetUndo'
import type { ChannelSheetRow, SheetColumn as ChannelColumn, StudioCellValue } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import { channelResetOffer, type ResetTarget } from '@/app/products/[id]/edit/_studio/sheet/sheetReset'
import { isCellEditable } from '@/app/products/[id]/edit/_studio/sheet/channel/rows'
import { BULK_EDIT_PERMISSION, BULK_PRICE_ABOVE_0, BULK_PRICE_PERMISSION, BULK_SAME, bulkModes, bulkNoun } from '@/app/products/[id]/edit/_studio/matrix/bulk/fields'
import { ROUNDS } from '@/app/products/[id]/edit/_studio/matrix/bulk/dialogModel'
import type { BulkEditSource, BulkFieldId, BulkFieldSpec, BulkLine, BulkPreview, BulkRequest, BulkResult } from '@/app/products/[id]/edit/_studio/matrix/bulk/types'
import { AMAZON_SALE_KEYS, priceKeyOf } from '../_sheet/catalogueChannelColumns'
import {
  ABOVE_MAX, BELOW_MIN, FORMULA_LINE, NOTHING_TICKED, NOT_CONFIRMED, NO_COLUMN, UNDO_IN_SHEET, answerKey, answerReason, nextBasePrice,
  variantName, type RunReport,
} from './catalogueBulkSource'

/* ── words ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export const PRICE_DESCRIPTION = 'The price this market shows'
export const SALE_DESCRIPTION = 'A sale price for a set time'
export const NOT_LISTED = 'Not listed on this market'
export const ALREADY_FOLLOWS = 'Already follows the base price'
export const CANNOT_FOLLOW = 'This price cannot follow the base price'
export const FOLLOWS_BASE_WORDS = 'Base price'
export const NO_SALE = 'No sale to remove'
export const SALE_NOT_BELOW = (price: string) => `The sale price must be below the price, ${price}`
export const NO_PRICE = 'No price to change'
/** Amazon offer cells are saved in Nexus and sent by Publish (`offerDrafts.ts`). */
export const SENDS_WITH_PUBLISH = 'Sends with Publish.'
export const AMAZON_WAITING = (n: number) => `${n.toLocaleString('en')} Amazon ${n === 1 ? 'listing waits' : 'listings wait'} for Publish.`

const AMAZON_MIN = 'purchasable_offer__minimum_seller_allowed_price'
const AMAZON_MAX = 'purchasable_offer__maximum_seller_allowed_price'
const [SALE_VALUE, SALE_START, SALE_END] = AMAZON_SALE_KEYS

/** A market's currency, for the window's money entry (the channel read carries none; the sheet shows plain numbers). */
const OTHER_CURRENCY: Readonly<Record<string, string>> = { UK: 'GBP', GB: 'GBP', SE: 'SEK', PL: 'PLN', TR: 'TRY', US: 'USD' }
export const marketCurrency = (market: string) => OTHER_CURRENCY[market.toUpperCase()] ?? 'EUR'

/* ── the context ────────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface ChannelBulkContext {
  channel: string
  market: string
  /** `Amazon · IT` — where each line goes. */
  where: string
  ticked: readonly ChannelSheetRow[]
  pageRows: readonly ChannelSheetRow[]
  columns: readonly ChannelColumn[]
  canEdit: boolean
  canPrice: boolean
  /** Writes values as ONE operation and answers each cell (Price, Sale). */
  run: (changes: SheetCellChange[]) => Promise<RunReport>
  /** Resets cells as ONE save (the sheet control's reset) and answers each cell ("Use base price"). */
  runReset: (targets: ResetTarget[]) => Promise<RunReport>
  /** Asked once at Apply, before the write: counts the reach and asks first when the cells push (see `BulkActions`). */
  gate?: (field: BulkFieldId, changes: SheetCellChange[], resets: boolean) => Promise<void>
  live?: () => Pick<ChannelBulkContext, 'pageRows' | 'columns'>
}

function fresh(ctx: ChannelBulkContext): ChannelBulkContext {
  const now = ctx.live?.()
  if (!now) return ctx
  const byId = new Map(now.pageRows.map((r) => [r.rowId, r]))
  return { ...ctx, pageRows: now.pageRows, columns: now.columns, ticked: ctx.ticked.map((r) => byId.get(r.rowId) ?? r) }
}

const isAmazon = (ctx: Pick<ChannelBulkContext, 'channel'>) => ctx.channel.toUpperCase() === 'AMAZON'
const keyOf = (ctx: ChannelBulkContext, field: BulkFieldId) => (field === 'price' ? priceKeyOf(ctx.channel.toUpperCase()) : SALE_VALUE)
const columnOf = (ctx: ChannelBulkContext, key: string) => ctx.columns.find((c) => c.key === key) ?? null
const cellOf = (row: ChannelSheetRow, key: string): StudioCellValue | undefined => row.values?.[key]
const formulaOf = (cell: unknown): boolean => typeof (cell as { formula?: unknown } | undefined)?.formula === 'string'
const asNumber = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
const asPrice = (v: unknown): number | null => { const n = asNumber(v); return n != null && n > 0 ? n : null }
/** A price as the channel sheet shows it: a plain number to the cent. */
export const priceWords = (n: number | null) => (n == null ? '—' : n.toFixed(2))
const follows = (cell: StudioCellValue | undefined) => cell?.follows === true

/** The ticked rows and, for a ticked product, every variant of it on this page — once each, in the page's order. */
export function channelEditRows(ticked: readonly ChannelSheetRow[], pageRows: readonly ChannelSheetRow[]): ChannelSheetRow[] {
  const ids = new Set(ticked.map((r) => r.rowId))
  const roots = new Set(ticked.filter((r) => r.isParent).map((r) => r.id))
  const inPage = pageRows.filter((r) => ids.has(r.rowId) || (r.parentId !== null && roots.has(r.parentId)))
  const seen = new Set(inPage.map((r) => r.rowId))
  return [...inPage, ...ticked.filter((r) => !seen.has(r.rowId))]
}

/* ── the fields ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

function fieldHeld(ctx: ChannelBulkContext, field: BulkFieldId): string | null {
  if (!ctx.canEdit) return BULK_EDIT_PERMISSION
  if (!ctx.canPrice) return BULK_PRICE_PERMISSION
  if (ctx.ticked.length === 0) return NOTHING_TICKED
  if (!columnOf(ctx, keyOf(ctx, field))) return NO_COLUMN(field === 'price' ? 'Price' : 'Sale price')
  return null
}

export function channelFields(ctx: ChannelBulkContext): BulkFieldSpec[] {
  const price = bulkModes('price').filter((m) => m.id !== 'copy').map((m) => (m.id === 'follow-base' ? m : { ...m, rounds: ROUNDS }))
  const fields: BulkFieldSpec[] = [
    { id: 'price', label: 'Price', description: PRICE_DESCRIPTION, group: 'Prices', perMarket: false, modes: price, held: fieldHeld(ctx, 'price') },
    ...(isAmazon(ctx) ? [{ id: 'salePrice' as const, label: 'Sale', description: SALE_DESCRIPTION, group: 'Prices' as const, perMarket: false, modes: bulkModes('salePrice'), held: fieldHeld(ctx, 'salePrice') }] : []),
  ]
  return fields.map((f) => (f.held || rowsFor(ctx, f.id).length > 0 ? f : { ...f, held: `None of these rows has a ${f.label.toLowerCase()} here` }))
}

/** The rows a field has a line for: a row with that cell (a family row with no listing of its own has none). */
function rowsFor(ctx: ChannelBulkContext, field: BulkFieldId): ChannelSheetRow[] {
  const key = keyOf(ctx, field)
  return channelEditRows(ctx.ticked, ctx.pageRows).filter((row) => cellOf(row, key) !== undefined && !(row.isParent && !row.listing))
}

function nowWords(ctx: ChannelBulkContext, field: BulkFieldId, row: ChannelSheetRow): string {
  if (field === 'salePrice') {
    const sale = asPrice(cellOf(row, SALE_VALUE)?.value)
    return sale == null ? '—' : priceWords(sale)
  }
  const cell = cellOf(row, keyOf(ctx, field))
  const words = priceWords(asPrice(cell?.value))
  return follows(cell) && words !== '—' ? `${words} (${FOLLOWS_BASE_WORDS.toLowerCase()})` : words
}

const line = (ctx: ChannelBulkContext, field: BulkFieldId, row: ChannelSheetRow, now: string, extra: Partial<BulkLine> = {}): BulkLine => ({
  id: `${field}|${row.rowId}`, rowId: row.rowId, sku: row.sku, name: variantName(row), where: ctx.where, now, next: null, note: null, skipped: null, ...extra,
})

/* ── the preview ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** One planned line: the values it writes, or the cell it resets (neither when skipped). */
interface PlannedLine { line: BulkLine; changes: SheetCellChange[]; reset: ResetTarget | null }

function refusal(cell: StudioCellValue | undefined, row: ChannelSheetRow): string | null {
  if (!row.listing) return NOT_LISTED
  if (formulaOf(cell)) return FORMULA_LINE
  if (cell && !isCellEditable(cell)) return cell.writeBlockedReason ?? 'This cell cannot be changed here'
  return null
}

function planPrice(ctx: ChannelBulkContext, request: BulkRequest, row: ChannelSheetRow): PlannedLine {
  const key = keyOf(ctx, 'price')
  const cell = cellOf(row, key)
  const now = nowWords(ctx, 'price', row)
  const skip = (why: string): PlannedLine => ({ line: line(ctx, 'price', row, now, { skipped: why }), changes: [], reset: null })
  const why = refusal(cell, row)
  if (why) return skip(why)
  if (request.mode === 'follow-base') {
    if (follows(cell)) return skip(ALREADY_FOLLOWS)
    const offer = channelResetOffer(row, key, false, columnOf(ctx, key) ?? undefined)
    if (!offer) return skip(CANNOT_FOLLOW)
    return { line: line(ctx, 'price', row, now, { id: `price|follow-base|${row.rowId}`, next: FOLLOWS_BASE_WORDS }), changes: [], reset: { rowId: row.rowId, colId: key, intent: offer.intent, formula: false } }
  }
  const before = asPrice(cell?.value)
  if ((request.mode === 'raise' || request.mode === 'lower') && before == null) return skip(NO_PRICE)
  const next = nextBasePrice(before, request.mode, request.input)
  if (next == null) return skip('No new value')
  if (next <= 0) return skip(BULK_PRICE_ABOVE_0)
  if (isAmazon(ctx)) {
    const min = asPrice(cellOf(row, AMAZON_MIN)?.value), max = asPrice(cellOf(row, AMAZON_MAX)?.value)
    if (min != null && next < min) return skip(BELOW_MIN(priceWords(min)))
    if (max != null && next > max) return skip(ABOVE_MAX(priceWords(max)))
  }
  // The same number on a cell that follows the base price would only pin it: nothing to change.
  if (before != null && roundCents(before) === next) return skip(BULK_SAME(priceWords(next)))
  return { line: line(ctx, 'price', row, now, { id: `price|${request.mode}|${row.rowId}`, next: priceWords(next) }), changes: [{ rowId: row.rowId, colId: key, before: cell?.value, after: next }], reset: null }
}

function planSale(ctx: ChannelBulkContext, request: BulkRequest, row: ChannelSheetRow): PlannedLine {
  const cell = cellOf(row, SALE_VALUE)
  const now = nowWords(ctx, 'salePrice', row)
  const skip = (why: string): PlannedLine => ({ line: line(ctx, 'salePrice', row, now, { skipped: why }), changes: [], reset: null })
  const why = refusal(cell, row)
  if (why) return skip(why)
  if (request.mode === 'sale-remove') {
    if (asPrice(cell?.value) == null) return skip(NO_SALE)
    return { line: line(ctx, 'salePrice', row, now, { id: `salePrice|sale-remove|${row.rowId}`, next: '—' }), changes: [{ rowId: row.rowId, colId: SALE_VALUE, before: cell?.value, after: null }], reset: null }
  }
  const sale = request.input.sale
  if (!sale) return skip('No new value')
  const price = asPrice(cellOf(row, keyOf(ctx, 'price'))?.value)
  if (price != null && sale.value >= price) return skip(SALE_NOT_BELOW(priceWords(price)))
  const value = roundCents(sale.value)
  const parts: Array<[string, unknown]> = [[SALE_VALUE, value], [SALE_START, sale.start], [SALE_END, sale.end]]
  const changes = parts.filter(([key, after]) => cellOf(row, key)?.value !== after).map(([key, after]): SheetCellChange => ({ rowId: row.rowId, colId: key, before: cellOf(row, key)?.value, after }))
  if (changes.length === 0) return skip(BULK_SAME(priceWords(value)))
  return { line: line(ctx, 'salePrice', row, now, { id: `salePrice|sale-set|${row.rowId}`, next: `${priceWords(value)} · ${sale.start} – ${sale.end}` }), changes, reset: null }
}

function plan(ctx: ChannelBulkContext, request: BulkRequest): PlannedLine[] {
  return rowsFor(ctx, request.field).map((row) => (request.field === 'salePrice' ? planSale(ctx, request, row) : planPrice(ctx, request, row)))
}

/* ── the answers ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** `Saved 12 prices · 1 skipped. Sends with Publish.` (Amazon) or `… Sends to 12 live listings in about 30 seconds.` */
/** `undoable` false for a reset run ("Use base price"): the sheet's ⌘Z does not put a reset back yet. */
export function channelResultSentence(channel: string, field: BulkFieldId, saved: number, skipped: number, sends: RunReport['sends'], undoable = true): string {
  const head = saved === 0 ? 'Nothing was saved' : `Saved ${bulkNoun(field, saved)}`
  const tail = skipped > 0 ? ` · ${skipped.toLocaleString('en')} skipped` : ''
  let send = ''
  if (saved > 0 && channel.toUpperCase() === 'AMAZON') send = ` ${SENDS_WITH_PUBLISH}`
  else if (sends && sends.listings > 0) {
    send = ` Sends to ${sends.listings.toLocaleString('en')} live ${sends.listings === 1 ? 'listing' : 'listings'} in about 30 seconds.`
    if (sends.held > 0 || sends.refused > 0) send += ` ${sends.held.toLocaleString('en')} held · ${sends.refused.toLocaleString('en')} refused.`
  }
  return `${head}${tail}.${send}${saved > 0 && undoable ? ` ${UNDO_IN_SHEET}` : ''}`
}

/* ── the source ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function channelBulkSource(ctx: ChannelBulkContext): BulkEditSource {
  const rows = channelEditRows(ctx.ticked, ctx.pageRows)
  const variants = rows.filter((r) => !r.isParent).length
  const currency = marketCurrency(ctx.market)
  const plural = (n: number, one: string) => `${n.toLocaleString('en')} ${n === 1 ? one : `${one}s`}`
  return {
    title: variants > 0 ? `Edit ${plural(variants, 'variant')}` : `Edit ${plural(rows.length, 'product')}`,
    subtitle: `${plural(ctx.ticked.length, 'row')} ticked on this page · ${ctx.where}`,
    fields: channelFields(ctx),
    marketsFor: () => [],
    marketsNote: () => null,
    defaultMarkets: () => [],
    defaultMode: () => null,
    current: (field) => (field === 'price' || field === 'salePrice' ? rowsFor(fresh(ctx), field).map((row) => line(ctx, field, row, nowWords(ctx, field, row))) : []),
    choicesFor: () => [],
    currencyFor: () => currency,
    locations: [],
    preview: async (request): Promise<BulkPreview> => {
      const planned = plan(fresh(ctx), request)
      const lines = planned.map((p) => p.line)
      const changes = lines.filter((l) => l.skipped === null).length
      const notices = isAmazon(ctx) && changes > 0 ? [{ text: AMAZON_WAITING(changes), tone: 'info' as const }] : []
      return { request, lines, changes, skipped: lines.length - changes, notices, confirmWord: null, undoable: request.mode !== 'follow-base', payload: planned }
    },
    apply: async (preview): Promise<BulkResult> => {
      const planned = (preview.payload as PlannedLine[]).filter((p) => p.line.skipped === null)
      const values = planned.flatMap((p) => p.changes)
      const resets = planned.flatMap((p) => (p.reset ? [p.reset] : []))
      // The reach counts the cells the save sends; a reset sends no value (the cell follows the base price again).
      await ctx.gate?.(preview.request.field, values.length ? values : resets.map((r) => ({ rowId: r.rowId, colId: r.colId, before: null, after: null })), values.length === 0)
      const report = resets.length ? await ctx.runReset(resets) : await ctx.run(values)
      const byLine = new Map(planned.map((p) => [p.line.id, p]))
      const lines = preview.lines.map((l): BulkLine => {
        const p = byLine.get(l.id)
        if (!p) return l
        const keys = p.reset ? [p.reset.colId] : p.changes.map((c) => c.colId)
        const answers = keys.map((colId) => report.cells.get(answerKey(l.rowId, colId)))
        if (answers.every((a) => a?.state === 'saved')) return l
        const bad = answers.find((a) => a?.state === 'refused') ?? answers.find((a) => a?.state !== 'saved')
        return { ...l, next: null, skipped: bad?.state === 'unknown' || !bad ? NOT_CONFIRMED : answerReason(bad.reason) }
      })
      const saved = lines.filter((l) => l.skipped === null).length
      const skipped = lines.length - saved
      return {
        applied: saved,
        skipped,
        sentence: channelResultSentence(ctx.channel, preview.request.field, saved, skipped, report.sends, preview.undoable),
        tone: saved === 0 ? 'danger' : lines.some((l, i) => l.skipped !== null && preview.lines[i]!.skipped === null) ? 'warning' : 'success',
        undo: null,
        lines,
      }
    },
  }
}
