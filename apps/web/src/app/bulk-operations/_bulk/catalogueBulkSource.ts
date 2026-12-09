/**
 * The bulk sheet's Edit… source (contract C8, BULK-1): the studio's bulk Edit window (`matrix/bulk/BulkEditDialog.tsx`,
 * the SAME component the Matrix opens), fed the ticked rows of this page on the Shared product scope.
 *
 *   - `current()` reads the cells the page holds — nothing is asked of the server.
 *   - `preview()` works the new values out here, on the loaded cells: the shared cents rounding (`roundCents`), "Then
 *     round to" (`roundPrice`), the row's own min and max price, and the sheet's own refusals (`editRefusalReason`, a cell
 *     that follows a formula). The numbers are the ones the cells will be given; the server checks each one again.
 *   - `apply()` writes the changes through `run` — the page's find-and-replace road: ONE operation, one bulk-save (cut
 *     into whole families by the page's sender), one ⌘Z. Each cell's own answer comes back: a cell another writer moved
 *     since the page read it is refused by the field stamps (`sheet-stamp-door.ts`) and is listed as changed since you
 *     opened this.
 *
 * Fields (plan §5; board Win-edit): Prices › Base price (Set to · Raise · Lower, then round to) · Product › Status
 * (Nexus only), Brand. Never fulfilment, B2B, stock sync, case size or stock source. The channel fields come with the
 * channel view.
 *
 * Pure: no React, no fetch. The page hands in its rows, columns, rights and `run`.
 */
import { roundCents } from '@nexus/shared/listing-price'
import { matrixMoney } from '@/design-system/grid/renderers/matrixCells'
import type { SheetCellChange } from '@/design-system/grid/sheet/sheetUndo'
import { editRefusalReason } from '@/app/products/[id]/edit/_studio/sheet/master/columnRules'
import type { SheetColumn, StudioRow } from '@/app/products/[id]/edit/_studio/sheet/master/types'
import {
  BULK_EDIT_PERMISSION, BULK_NO_BASE_PRICE, BULK_PRICE_ABOVE_0, BULK_PRICE_PERMISSION, BULK_SAME, BULK_SENT, BULK_SHARED, bulkModes, bulkNoun,
  dropsBy30, roundPrice,
} from '@/app/products/[id]/edit/_studio/matrix/bulk/fields'
import { ROUNDS } from '@/app/products/[id]/edit/_studio/matrix/bulk/dialogModel'
import type {
  BulkEditSource, BulkFieldId, BulkFieldSpec, BulkInput, BulkLine, BulkModeId, BulkPreview, BulkRequest, BulkResult,
} from '@/app/products/[id]/edit/_studio/matrix/bulk/types'

/* ── words ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export const FORMULA_LINE = 'A formula sets this value'
export const STATUS_DESCRIPTION = 'Nexus only — does not stop selling'
export const BRAND_DESCRIPTION = 'The brand these products show'
export const NO_COLUMN = (label: string) => `This sheet has no ${label} column`
export const NOTHING_TICKED = 'Tick rows first'
/** A variant whose value comes from its product, when the product changes in the same edit. */
export const FOLLOWS_PRODUCT = (label: string) => `Follows its product's ${label.toLowerCase()}`
export const BELOW_MIN = (min: string) => `Outside the min price, ${min}`
export const ABOVE_MAX = (max: string) => `Outside the max price, ${max}`
/** The field stamps refused it: another writer changed the cell after the page read it (P3 P2-3). */
export const CHANGED_SINCE = 'Changed since you opened this'
export const NOT_CONFIRMED = 'No answer from the server yet. Reload to see what was saved.'
export const NOT_SENT = 'Not saved'
/** The window's change is ONE step of the sheet's undo: ⌘Z there puts it back (and, within 30 seconds, stops the send). */
export const UNDO_IN_SHEET = 'Press ⌘Z in the sheet to put it back.'

/** The columns the window edits, by their Shared product keys. */
const KEYS: Record<'basePrice' | 'status' | 'brand', string> = { basePrice: 'basePrice', status: 'status', brand: 'brand' }
type CatalogueField = keyof typeof KEYS

/* ── the context ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** One cell's answer after `run`: saved, refused (with the reason the cell shows), or no answer. */
export interface CellAnswer { state: 'saved' | 'refused' | 'unknown'; reason?: string }

/** What one operation answered: each cell by `rowId::colId`, and what the save sent to the channels (SAFE-2/3). */
export interface RunReport {
  cells: ReadonlyMap<string, CellAnswer>
  sends: { queued: number; held: number; refused: number; listings: number; markets: number | null } | null
}

export interface CatalogueBulkContext {
  /** The ticked rows, in the grid's order. */
  ticked: readonly StudioRow[]
  /** Every row on this page (a ticked product's variants come from here). */
  pageRows: readonly StudioRow[]
  columns: readonly SheetColumn[]
  /** The Shared product's market currency (its prices). */
  currency: string
  /** `products.edit`. */
  canEdit: boolean
  /** `products.edit` + `products.price.edit` (the server refuses a price write without both). */
  canPrice: boolean
  /** Writes the changes as ONE operation and answers each cell. */
  run: (changes: SheetCellChange[]) => Promise<RunReport>
  /**
   * Asked once, at Apply, before `run`: counts what the change reaches and asks first when it is big (SAFE-3, board
   * Win-confirm). Throws with the words to show when it may not go (over the cap, not counted, cancelled).
   */
  gate?: (field: BulkFieldId, changes: SheetCellChange[]) => Promise<void>
  /**
   * The page's rows and columns as they are NOW (a save and its quiet re-read land while the window is open): the window
   * keeps the rows it opened on, by id, and reads their cells fresh at every preview. Absent = the ones above.
   */
  live?: () => Pick<CatalogueBulkContext, 'pageRows' | 'columns'>
}

/** The context with the rows' cells as they are now: the ticked rows by id from the live page (a row gone keeps its old cells). */
function fresh(ctx: CatalogueBulkContext): CatalogueBulkContext {
  const now = ctx.live?.()
  if (!now) return ctx
  const byId = new Map(now.pageRows.map((r) => [r.id, r]))
  return { ...ctx, pageRows: now.pageRows, columns: now.columns, ticked: ctx.ticked.map((r) => byId.get(r.id) ?? r) }
}

export const answerKey = (rowId: string, colId: string) => `${rowId}::${colId}`

const columnOf = (ctx: Pick<CatalogueBulkContext, 'columns'>, field: CatalogueField) => ctx.columns.find((c) => c.key === KEYS[field]) ?? null
const formulaOf = (row: StudioRow, colId: string): string | null => {
  const formula = (row.values?.[colId] as { formula?: unknown } | undefined)?.formula
  return typeof formula === 'string' ? formula : null
}
const cellValue = (row: StudioRow, colId: string): unknown => row.values?.[colId]?.value
const asNumber = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
/** A base price: `Product.basePrice` is stored as 0 when none was set (the read says so), so 0 or less is none. */
const asPrice = (v: unknown): number | null => { const n = asNumber(v); return n != null && n > 0 ? n : null }
const asText = (v: unknown): string => (v == null ? '' : String(v))

/** `Black · M` — the variant's axis values, as the grid's Product cell says them under the SKU; null for none. */
export function variantName(row: { axisValues?: Readonly<Record<string, unknown>> | null }): string | null {
  const words = Object.values(row.axisValues ?? {}).filter((v) => typeof v === 'string' && v.trim() !== '')
  return words.length ? words.join(' · ') : null
}

/** The ticked rows and, for a ticked product, every variant of it on this page — once each, in the page's order. */
export function editRows(ticked: readonly StudioRow[], pageRows: readonly StudioRow[]): StudioRow[] {
  const ids = new Set(ticked.map((r) => r.id))
  const roots = new Set(ticked.filter((r) => r.isParent).map((r) => r.id))
  const inPage = pageRows.filter((r) => ids.has(r.id) || (r.parentId !== null && roots.has(r.parentId)))
  const seen = new Set(inPage.map((r) => r.id))
  // A ticked row the page no longer lists (a read in between) still counts, after the page's rows.
  return [...inPage, ...ticked.filter((r) => !seen.has(r.id))]
}

/* ── the fields ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Why this field cannot be edited for these rows (the Inbox order: no right → nothing ticked → no column); null = it can. */
function fieldHeld(ctx: CatalogueBulkContext, field: CatalogueField): string | null {
  if (!ctx.canEdit) return BULK_EDIT_PERMISSION
  if (field === 'basePrice' && !ctx.canPrice) return BULK_PRICE_PERMISSION
  if (ctx.ticked.length === 0) return NOTHING_TICKED
  const column = columnOf(ctx, field)
  if (!column) return NO_COLUMN(field === 'basePrice' ? 'Base price' : field === 'status' ? 'Status' : 'Brand')
  return null
}

export function catalogueFields(ctx: CatalogueBulkContext): BulkFieldSpec[] {
  const base = bulkModes('basePrice').map((m) => ({ ...m, rounds: ROUNDS }))
  const fields: BulkFieldSpec[] = [
    { id: 'basePrice', label: 'Base price', description: 'The price every market uses by default', group: 'Prices', perMarket: false, modes: base, held: fieldHeld(ctx, 'basePrice') },
    { id: 'status', label: 'Status', description: STATUS_DESCRIPTION, group: 'Product', perMarket: false, modes: bulkModes('status'), held: fieldHeld(ctx, 'status') },
    { id: 'brand', label: 'Brand', description: BRAND_DESCRIPTION, group: 'Product', perMarket: false, modes: bulkModes('brand'), held: fieldHeld(ctx, 'brand') },
  ]
  // None of the rows can take a field the sheet holds: the field says the first reason, with the SKU.
  return fields.map((f) => {
    if (f.held) return f
    const lines = currentLines(ctx, f.id as CatalogueField)
    if (lines.length === 0) return { ...f, held: `None of these rows has ${f.label.toLowerCase()}` }
    return f
  })
}

/* ── the rows as they are now ───────────────────────────────────────────────────────────────────────────────────────── */

function nowWords(ctx: CatalogueBulkContext, field: CatalogueField, row: StudioRow): string {
  const column = columnOf(ctx, field)!
  const value = cellValue(row, column.key)
  if (field === 'basePrice') return matrixMoney(asPrice(value), ctx.currency)
  if (field === 'status') { const code = asText(value); return code ? (column.optionLabels?.[code] ?? code) : '—' }
  return asText(value).trim() || '—'
}

/**
 * The rows a field has a line for: a row whose cell the sheet shows. A product row whose cell holds nothing for it (a
 * per-variant price on the family row) has no line; its variants do.
 */
function rowsFor(ctx: CatalogueBulkContext, field: CatalogueField): StudioRow[] {
  const column = columnOf(ctx, field)
  if (!column) return []
  // A family row the column does not apply to (a per-variant price) has no line: its variants carry them.
  return editRows(ctx.ticked, ctx.pageRows).filter((row) => row.values?.[column.key] !== undefined && !(row.isParent && editRefusalReason(column, row) !== null && !formulaOf(row, column.key)))
}

const line = (field: BulkFieldId, row: StudioRow, now: string, extra: Partial<BulkLine> = {}): BulkLine => ({
  id: `${field}|${row.id}`, rowId: row.id, sku: row.sku, name: variantName(row), where: BULK_SHARED, now, next: null, note: null, skipped: null, ...extra,
})

function currentLines(ctx: CatalogueBulkContext, field: CatalogueField): BulkLine[] {
  return rowsFor(ctx, field).map((row) => line(field, row, nowWords(ctx, field, row)))
}

/* ── the preview ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** One line of a preview, with the change it writes (null when skipped). */
interface PlannedLine { line: BulkLine; change: SheetCellChange | null; before: number | null; value: number | null }

const signed = (mode: BulkModeId, n: number) => (mode === 'lower' ? -Math.abs(n) : Math.abs(n))

/** The new base price for a row, before the checks: Set to, or Raise · Lower by a percentage or an amount, then rounded. */
export function nextBasePrice(before: number | null, mode: BulkModeId, input: BulkInput): number | null {
  let next: number | null = null
  if (mode === 'set') next = input.amount ?? null
  else if ((mode === 'raise' || mode === 'lower') && before != null) {
    if (input.percent != null) next = roundCents(before * (1 + signed(mode, input.percent) / 100))
    else if (input.delta != null) next = roundCents(before + signed(mode, input.delta))
  }
  return next == null ? null : roundCents(roundPrice(next, input.round))
}

function refusalOf(column: SheetColumn, row: StudioRow): string | null {
  if (formulaOf(row, column.key)) return FORMULA_LINE
  return editRefusalReason(column, row)
}

function plan(ctx: CatalogueBulkContext, request: BulkRequest): PlannedLine[] {
  const field = request.field as CatalogueField
  const column = columnOf(ctx, field)
  if (!column) return []
  const rows = rowsFor(ctx, field)
  const changing = new Set<string>()
  const out: PlannedLine[] = []
  for (const row of rows) {
    const now = nowWords(ctx, field, row)
    const skip = (why: string, before: number | null = null): PlannedLine => ({ line: line(field, row, now, { skipped: why }), change: null, before, value: null })
    const cell = row.values?.[column.key]
    const refusal = refusalOf(column, row)
    if (refusal) { out.push(skip(refusal)); continue }
    // A variant that takes this value from its product, when the product changes in this same edit: it follows it.
    if (cell?.inherited && row.parentId && changing.has(row.parentId)) { out.push(skip(FOLLOWS_PRODUCT(column.label))); continue }
    const beforeValue = cellValue(row, column.key)
    if (field === 'basePrice') {
      const before = asPrice(beforeValue)
      if ((request.mode === 'raise' || request.mode === 'lower') && before == null) { out.push(skip(BULK_NO_BASE_PRICE)); continue }
      const next = nextBasePrice(before, request.mode, request.input)
      if (next == null) { out.push(skip('No new value', before)); continue }
      if (next <= 0) { out.push(skip(BULK_PRICE_ABOVE_0, before)); continue }
      const min = asPrice(cellValue(row, 'minPrice')), max = asPrice(cellValue(row, 'maxPrice'))
      if (min != null && next < min) { out.push(skip(BELOW_MIN(matrixMoney(min, ctx.currency)), before)); continue }
      if (max != null && next > max) { out.push(skip(ABOVE_MAX(matrixMoney(max, ctx.currency)), before)); continue }
      if (before != null && roundCents(before) === next) { out.push(skip(BULK_SAME(now), before)); continue }
      changing.add(row.id)
      out.push({ line: line(field, row, now, { id: `${field}|${request.mode}|${row.id}`, next: matrixMoney(next, ctx.currency) }), change: { rowId: row.id, colId: column.key, before: beforeValue, after: next }, before, value: next })
      continue
    }
    const after = field === 'status' ? request.input.choice ?? '' : request.input.text ?? ''
    if (!after) { out.push(skip('No new value')); continue }
    const nextWords = field === 'status' ? (column.optionLabels?.[after] ?? after) : after
    if (asText(beforeValue).trim() === after) { out.push(skip(BULK_SAME(nextWords))); continue }
    changing.add(row.id)
    out.push({ line: line(field, row, now, { id: `${field}|${request.mode}|${row.id}`, next: nextWords }), change: { rowId: row.id, colId: column.key, before: beforeValue, after }, before: null, value: null })
  }
  return out
}

/* ── the answers ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** A refused cell's reason, as the window says it: the stamp refusal in this window's words, else the cell's own. */
export function answerReason(reason: string | undefined): string {
  if (!reason) return NOT_SENT
  const moved = /^Changed elsewhere(?::\s*(now .*?))?\.(?:\s.*)?$/.exec(reason.trim())
  if (moved) return moved[1] ? `${CHANGED_SINCE}: ${moved[1]}` : CHANGED_SINCE
  return reason
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

/** `Saved 46 base prices · 2 skipped. Sends 46 live listings on 3 markets in about 30 seconds — ⌘Z stops it.` */
export function resultSentence(field: BulkFieldId, saved: number, skipped: number, sends: RunReport['sends']): string {
  const head = saved === 0 ? 'Nothing was saved' : `Saved ${bulkNoun(field, saved)}`
  const tail = skipped > 0 ? ` · ${skipped.toLocaleString('en')} skipped` : ''
  let send = ''
  if (sends && sends.listings > 0) {
    const where = sends.markets ? ` on ${plural(sends.markets, 'market')}` : ''
    send = ` Sends to ${plural(sends.listings, 'live listing')}${where} in about 30 seconds.`
    if (sends.held > 0 || sends.refused > 0) send += ` ${sends.held.toLocaleString('en')} held · ${sends.refused.toLocaleString('en')} refused.`
  }
  return `${head}${tail}.${send}${saved > 0 ? ` ${UNDO_IN_SHEET}` : ''}`
}

/* ── the source ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function catalogueBulkSource(ctx: CatalogueBulkContext): BulkEditSource {
  const rows = editRows(ctx.ticked, ctx.pageRows)
  const variants = rows.filter((r) => !r.isParent).length
  const allProducts = ctx.ticked.every((r) => r.isParent || r.parentId === null)
  const fields = catalogueFields(ctx)
  return {
    title: variants > 0 ? `Edit ${plural(variants, 'variant')}` : `Edit ${plural(rows.length, 'product')}`,
    subtitle: `${plural(ctx.ticked.length, allProducts ? 'product' : 'row')} ticked on this page · Shared product`,
    fields,
    marketsFor: () => [],
    marketsNote: () => null,
    defaultMarkets: () => [],
    defaultMode: () => null,
    current: (field) => (field in KEYS ? currentLines(fresh(ctx), field as CatalogueField) : []),
    choicesFor: (field) => {
      if (field !== 'status') return []
      const column = columnOf(ctx, 'status')
      return (column?.options ?? []).map((value) => ({ value, label: column?.optionLabels?.[value] ?? value }))
    },
    currencyFor: () => ctx.currency,
    locations: [],
    preview: async (request): Promise<BulkPreview> => {
      const planned = plan(fresh(ctx), request)
      const lines = planned.map((p) => p.line)
      const changes = lines.filter((l) => l.skipped === null).length
      const notices = request.field === 'basePrice' && changes > 0 ? [{ text: BULK_SENT.followers, tone: 'info' as const }] : []
      // A drop of 30 % or more asks for the typed word (the studio's own large-change rule); size is the reach confirm's.
      const confirmWord = request.field === 'basePrice' && dropsBy30(planned.map((p) => ({ skipped: p.line.skipped, value: p.value, before: p.before }))) ? 'APPLY' : null
      return { request, lines, changes, skipped: lines.length - changes, notices, confirmWord, undoable: true, payload: planned.flatMap((p) => (p.change ? [p.change] : [])) }
    },
    apply: async (preview): Promise<BulkResult> => {
      const changes = preview.payload as SheetCellChange[]
      await ctx.gate?.(preview.request.field, changes)
      const report = await ctx.run(changes)
      const lines = preview.lines.map((l): BulkLine => {
        if (l.skipped !== null) return l
        const change = changes.find((c) => c.rowId === l.rowId)
        const answer = change ? report.cells.get(answerKey(change.rowId, change.colId)) : undefined
        if (answer?.state === 'saved') return l
        return { ...l, next: null, skipped: answer?.state === 'unknown' ? NOT_CONFIRMED : answerReason(answer?.reason) }
      })
      const saved = lines.filter((l) => l.skipped === null).length
      const skipped = lines.length - saved
      return {
        applied: saved,
        skipped,
        sentence: resultSentence(preview.request.field, saved, skipped, report.sends),
        tone: saved === 0 ? 'danger' : lines.some((l, i) => l.skipped !== null && preview.lines[i]!.skipped === null) ? 'warning' : 'success',
        // ⌘Z in the sheet puts it back (one operation, one step); the window offers no second undo road.
        undo: null,
        lines,
      }
    },
  }
}
