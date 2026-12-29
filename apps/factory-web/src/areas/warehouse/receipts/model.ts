import { HIDE_AREA_UNITS, lineDifference, type LineDifference } from '@nexus/factory-domain/inventory/receipts/rules'
import { fixedRatio } from '@nexus/factory-domain/product/units/units'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { phrase, type BuyingCan, type Loaded, type Part, type Phrase } from '../../_shared/buying/model'
import type { LiveState } from '../../_shared/buying/hooks'
import type { ReceiptDailyActions, ReceiptDailyModel, HideListActions, HideListModel } from './daily-state'
import type { ExpectedLine, LineBody, LotWithHides, Receipt, ReceiptBody, ReceiptCounts, ReceiptRow, ReceiptStatus, Recorded, Uom } from './api'
import type { HeldActions, HeldModel } from './held/use-held-receipt'
// N33: the filter bars above the two lists.
import { RECEIPT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { addressBar, termOfAddress } from '../../../list-frame/filters/model'
import { instantOfInput } from '../../../lib/i18n/moment'
import { quantityInField, readQuantity, readTwoWays } from '../../../lib/typed-quantity'

/**
 * Receipts (SCR-063) and receiving against a purchase order with its lots and hides one by one (SCR-061/062) — the
 * screens' rules, pure: the saved views (the tiles are some of them), the receiving form (a line per open PO line;
 * leather in lots of hides, each hide's measured area in m², dm² or ft²; a lot-tracked material in lots with a quantity;
 * anything else a quantity), its running totals against what the line expects and its tolerance (factory-domain's
 * `lineDifference`, the API's own rule), the checks that hold "Post receipt" in words, the body the API takes, a column
 * pasted from a spreadsheet, and what a reversal does.
 */

// ---- the list ---------------------------------------------------------------------------------------------------------------

export const RECEIPT_TONE = Object.freeze({ OPEN: 'neutral', POSTED: 'success', REVERSED: 'danger', CANCELLED: 'neutral' } as const)

/** B-W2a-63: `discrepancies` = receipts with a discrepancy not closed yet (the API's `?discrepancies=open`). */
export const RECEIPT_VIEWS = ['expected', 'posted', 'today', 'waiting', 'discrepancies', 'reversed', 'all'] as const
/** The views whose words are the `warehouse-receipts` catalogue's (W2a), not `buying`'s. */
export const DAILY_VIEWS: readonly ReceiptView[] = Object.freeze(['discrepancies'])
export type ReceiptView = (typeof RECEIPT_VIEWS)[number]

export function receiptViewOf(params: { get(name: string): string | null } | null, canReceive: boolean): ReceiptView {
  const view = params?.get('view') ?? ''
  if ((RECEIPT_VIEWS as readonly string[]).includes(view)) return view as ReceiptView
  const status = params?.get('status')
  if (status === 'POSTED') return 'posted'
  if (status === 'REVERSED') return 'reversed'
  if (params?.get('waiting') === 'true') return 'waiting'
  if (params?.get('discrepancies') === 'open') return 'discrepancies'
  return canReceive ? 'expected' : 'all'
}

/** N33: the page's address: the view, the search (one box for both lists) and the filter bars, `f` of the receipts and `f2` of the expected lines. */
export interface ReceiptsAddress {
  readonly view: ReceiptView
  readonly q: string
  readonly f: string
  readonly f2: string
}
export const addressOf = (params: { get(name: string): string | null } | null, canReceive: boolean): ReceiptsAddress => ({ view: receiptViewOf(params, canReceive), q: params?.get('q') ?? '', f: termOfAddress(params), f2: termOfAddress(params, 'f2') })
export function addressText(path: string, address: ReceiptsAddress): string {
  const query = new URLSearchParams({ view: address.view })
  if (address.q.trim()) query.set('q', address.q.trim())
  if (address.f) query.set('f', address.f)
  if (address.f2) query.set('f2', address.f2)
  return `${path}?${query.toString()}`
}
/** Posted today and Waiting for inspection hold posted receipts only. */
const NOT_POSTED = ['OPEN', 'REVERSED', 'CANCELLED'] as const satisfies readonly ReceiptStatus[]
/** The receipts' bar beside Rows ▾: one state with a view of its own is that view (its tile is pressed). */
export const RECEIPT_BAR = addressBar<typeof RECEIPT_FILTERS, ReceiptsAddress>(RECEIPT_FILTERS, {
  views: { key: 'view', field: 'status', states: { posted: 'POSTED', reversed: 'REVERSED' }, all: 'all', base: 'all', excludes: { today: NOT_POSTED, waiting: NOT_POSTED } },
})

export function receiptQuery(view: ReceiptView, q: string, postedFrom: string, cursor: string | null = null, f = '') {
  return {
    f,
    status: view === 'posted' || view === 'today' ? ('POSTED' as ReceiptStatus) : view === 'reversed' ? ('REVERSED' as ReceiptStatus) : null,
    waiting: view === 'waiting',
    discrepancies: view === 'discrepancies',
    postedFrom: view === 'today' ? postedFrom : null,
    q,
    cursor,
  }
}

/** The tiles: saved views with their counts (Expected counts the open order lines; the others the counts route). */
export const RECEIPT_TILES: readonly { id: string; view: ReceiptView; count: (counts: ReceiptCounts | null, expected: number | string | null) => number | string | null; needs?: keyof BuyingCan; daily?: boolean }[] = Object.freeze([
  { id: 'expected', view: 'expected', count: (_counts, expected) => expected, needs: 'receive' },
  { id: 'today', view: 'today', count: (counts) => counts?.postedSince ?? null },
  { id: 'waiting', view: 'waiting', count: (counts) => counts?.waiting ?? null },
  // B-W2a-63 (design rc-metrics "Discrepancies open (W2a)"): not closed yet; an API without the count draws '—'.
  { id: 'discrepancies', view: 'discrepancies', count: (counts) => counts?.discrepanciesOpen ?? null, daily: true },
  { id: 'reversed', view: 'reversed', count: (counts) => counts?.reversed ?? null },
])

/** The expected lines of one order, in its order (the Expected view groups them by order). */
export function expectedByOrder(lines: readonly ExpectedLine[]): { purchaseOrderId: string; number: string; supplier: string; lines: ExpectedLine[] }[] {
  const orders = new Map<string, { purchaseOrderId: string; number: string; supplier: string; lines: ExpectedLine[] }>()
  for (const line of lines) {
    const order = orders.get(line.purchaseOrderId) ?? { purchaseOrderId: line.purchaseOrderId, number: line.number, supplier: line.supplier.name, lines: [] }
    order.lines.push(line)
    orders.set(line.purchaseOrderId, order)
  }
  return [...orders.values()].map((order) => ({ ...order, lines: order.lines.sort((a, b) => a.seq - b.seq) }))
}

/** "Receive n lines" reaches lines of ONE order (a receipt is against one purchase order). */
export function receiveSelection(lines: readonly ExpectedLine[]): { orderId: string | null; held: 'none' | 'several' | null } {
  const orders = [...new Set(lines.map((line) => line.purchaseOrderId))]
  if (orders.length === 0) return { orderId: null, held: 'none' }
  if (orders.length > 1) return { orderId: null, held: 'several' }
  return { orderId: orders[0]!, held: null }
}

// ---- the receiving form -----------------------------------------------------------------------------------------------------

export interface HideDraft {
  key: string
  supplierCode: string
  area: string
  areaUom: Uom
  grade: string
  thicknessMm: string
  shade: string
  defects: string
}

export interface LotDraft {
  key: string
  supplierLotRef: string
  dyeBatch: string
  shade: string
  /** A lot-tracked material: how much came in this lot, in the order line's unit. */
  quantity: string
  hold: boolean
  holdReason: string
  hides: HideDraft[]
}

export interface ReceiveLineDraft {
  line: ExpectedLine
  include: boolean
  /** An untracked material: how much came, in the order line's unit. */
  quantity: string
  lots: LotDraft[]
  differenceReason: string
  note: string
}

export interface ReceiveDraft {
  orderId: string
  /** B-W2b-182: the supplier's ship notice the form was filled from (Post names it: the notice becomes received). */
  shipNoticeId?: string | null
  lines: ReceiveLineDraft[]
  ddtNumber: string
  ddtDate: string
  /** Local date and time (yyyy-mm-ddThh:mm) in the site's zone; empty = now. */
  receivedAt: string
  note: string
}

let counter = 0
export const draftKey = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(++counter).toString(36)}`

/** The unit a new hide is measured in: the order line's when it is an area, else the base unit's, else m². */
export function hideUnitFor(line: ExpectedLine): Uom {
  if (HIDE_AREA_UNITS.includes(line.uom)) return line.uom
  if (HIDE_AREA_UNITS.includes(line.item.baseUom)) return line.item.baseUom
  return 'M2'
}

export const blankHide = (line: ExpectedLine, unit?: Uom): HideDraft => ({ key: draftKey('h'), supplierCode: '', area: '', areaUom: unit ?? hideUnitFor(line), grade: '', thicknessMm: '', shade: '', defects: '' })
export const blankLot = (line: ExpectedLine): LotDraft => ({ key: draftKey('l'), supplierLotRef: '', dyeBatch: '', shade: '', quantity: '', hold: false, holdReason: '', hides: line.item.tracking === 'HIDE' ? [blankHide(line)] : [] })

/** The form for the order's open lines (all of them, or the lines asked for), each with one empty lot where it needs lots. */
export function receiveDraft(orderId: string, lines: readonly ExpectedLine[], only: readonly string[] | null = null): ReceiveDraft {
  return {
    orderId,
    lines: lines
      .filter((line) => line.purchaseOrderId === orderId)
      .sort((a, b) => a.seq - b.seq)
      .map((line) => ({ line, include: only === null || only.length === 0 || only.includes(line.purchaseOrderLineId), quantity: '', lots: line.item.tracking === 'HIDE' || line.item.tracking === 'LOT' ? [blankLot(line)] : [], differenceReason: '', note: '' })),
    ddtNumber: '',
    ddtDate: '',
    receivedAt: '',
    note: '',
  }
}

/** A decimal typed by a person; null when it is no number above 0, or could be two (lib/typed-quantity). */
export function typedDecimal(text: string): string | null {
  const read = readQuantity(text)
  return read !== null && new Dec(read).greaterThan(0) ? read : null
}

/** The first typed number that could be two: how to write each. */
const doubtIn = (texts: readonly string[]) => texts.map(readTwoWays).find((two) => two !== null) ?? null

/** One base unit per unit of the order line (the line's own ratio: base quantity ÷ quantity). */
const lineRatio = (line: ExpectedLine) => {
  const quantity = new Dec(line.quantity)
  return quantity.isZero() ? new Dec(1) : new Dec(line.baseQuantity).dividedBy(quantity)
}

/** A hide's area in the material's base unit (null: no area yet, or a unit that does not turn into the base unit). */
export function hideBaseArea(hide: Pick<HideDraft, 'area' | 'areaUom'>, baseUom: Uom): Decimal | null {
  const area = typedDecimal(hide.area)
  if (area === null) return null
  const ratio = fixedRatio(hide.areaUom, baseUom)
  return ratio === null ? null : new Dec(area).times(ratio.toString())
}

/** What a line brings, in the base unit, as the form stands (four decimals; leather: the hides' areas summed). */
export function lineBase(draft: ReceiveLineDraft): Decimal {
  const { line } = draft
  if (line.item.tracking === 'HIDE') {
    return draft.lots.reduce<Decimal>((sum, lot) => lot.hides.reduce<Decimal>((inner, hide) => inner.plus(hideBaseArea(hide, line.item.baseUom) ?? 0), sum), new Dec(0)).toDecimalPlaces(4)
  }
  if (line.item.tracking === 'LOT') {
    return draft.lots.reduce<Decimal>((sum, lot) => sum.plus(new Dec(typedDecimal(lot.quantity) ?? 0).times(lineRatio(line))), new Dec(0)).toDecimalPlaces(4)
  }
  return new Dec(typedDecimal(draft.quantity) ?? 0).times(lineRatio(line)).toDecimalPlaces(4)
}

/** The line against what it expects, with its tolerance (the API's own rule: factory-domain lineDifference). */
export function lineDiff(draft: ReceiveLineDraft): LineDifference {
  // B-W2b-GF5 (G140): the tolerance under too, as the receipt decides (a delivery tolerance of +10 % / −5 %).
  return lineDifference({ expected: draft.line.expected, receivedBefore: draft.line.received, receiving: lineBase(draft).toFixed(4), tolerancePct: draft.line.tolerancePct, underPct: draft.line.underPct })
}

/** Hides of a line (all its lots), the ones with an area, and the line's hide estimate still open. */
export function hideCounts(draft: ReceiveLineDraft): { rows: number; measured: number } {
  const hides = draft.lots.flatMap((lot) => lot.hides)
  return { rows: hides.length, measured: hides.filter((hide) => typedDecimal(hide.area) !== null).length }
}

export type ReceiveCheck = { id: string; state: 'ok' | 'blocked' | 'warning'; words: Phrase }

/**
 * What holds "Post receipt", in words, beside the lines (design rc-post ReadinessChecklist): something to receive; every
 * included line has a quantity — leather lines a measured area on every hide row, lot lines a quantity in every lot; a
 * held lot has its reason; more than the tolerance allows has the reason it is taken. The supplier's DDT is a warning
 * only (the API notes it, never refuses it).
 */
export function receiveChecks(draft: ReceiveDraft): ReceiveCheck[] {
  const included = draft.lines.filter((line) => line.include)
  const checks: ReceiveCheck[] = []
  checks.push(included.length > 0 ? { id: 'something', state: 'ok', words: phrase('rc.check.lines', { count: included.length }) } : { id: 'something', state: 'blocked', words: phrase('rc.check.noLine') })
  for (const entry of included) {
    const seq = entry.line.seq
    const tracking = entry.line.item.tracking
    if (tracking === 'HIDE') {
      const counts = hideCounts(entry)
      if (counts.rows === 0) checks.push({ id: `hides-${seq}`, state: 'blocked', words: phrase('rc.check.noHide', { seq }) })
      else if (doubtIn(entry.lots.flatMap((lot) => lot.hides.map((hide) => hide.area)))) checks.push({ id: `hides-${seq}`, state: 'blocked', words: phrase('rc.check.twoWays', { seq, ...doubtIn(entry.lots.flatMap((lot) => lot.hides.map((hide) => hide.area)))! }) })
      else if (counts.measured < counts.rows) checks.push({ id: `hides-${seq}`, state: 'blocked', words: phrase('rc.check.hideArea', { seq, count: counts.rows - counts.measured }) })
      else checks.push({ id: `hides-${seq}`, state: 'ok', words: phrase('rc.check.hidesOk', { seq, count: counts.rows }) })
      if (entry.lots.some((lot) => lot.hides.length === 0)) checks.push({ id: `emptyLot-${seq}`, state: 'blocked', words: phrase('rc.check.emptyLot', { seq }) })
      if (entry.lots.some((lot) => lot.hides.some((hide) => hide.thicknessMm.trim() && typedDecimal(hide.thicknessMm) === null))) checks.push({ id: `thickness-${seq}`, state: 'blocked', words: phrase('rc.check.thickness', { seq }) })
      if (entry.line.oneDyeBatch) {
        // owr-gh-s2-walk2-receipt (E23, S5's walk 2): the receipt's note counts the batches of earlier receipts too (API dyeBatchNote) —
        // the form said nothing, then "one dye batch was asked, several came" after the post. It warns now, naming the earlier batch.
        const here = new Set(entry.lots.map((lot) => lot.dyeBatch.trim()).filter(Boolean))
        const before = entry.line.receivedDyeBatches ?? []
        if (here.size > 1) checks.push({ id: `dye-${seq}`, state: 'warning', words: phrase('rc.check.dyeBatches', { seq }) })
        else if (new Set([...before, ...here]).size > 1) checks.push({ id: `dye-${seq}`, state: 'warning', words: phrase('rc.check.dyeBatchEarlier', { seq, batches: before.join(', ') }) })
      }
    } else if (tracking === 'LOT') {
      if (entry.lots.length === 0) checks.push({ id: `lots-${seq}`, state: 'blocked', words: phrase('rc.check.noLot', { seq }) })
      else if (doubtIn(entry.lots.map((lot) => lot.quantity))) checks.push({ id: `lots-${seq}`, state: 'blocked', words: phrase('rc.check.twoWays', { seq, ...doubtIn(entry.lots.map((lot) => lot.quantity))! }) })
      else if (entry.lots.some((lot) => typedDecimal(lot.quantity) === null)) checks.push({ id: `lots-${seq}`, state: 'blocked', words: phrase('rc.check.lotQuantity', { seq }) })
      else checks.push({ id: `lots-${seq}`, state: 'ok', words: phrase('rc.check.lotsOk', { seq, count: entry.lots.length }) })
    } else if (typedDecimal(entry.quantity) === null) {
      const two = doubtIn([entry.quantity])
      checks.push({ id: `quantity-${seq}`, state: 'blocked', words: two ? phrase('rc.check.twoWays', { seq, ...two }) : phrase('rc.check.quantity', { seq }) })
    }
    if (entry.lots.some((lot) => lot.hold && !lot.holdReason.trim())) checks.push({ id: `hold-${seq}`, state: 'blocked', words: phrase('rc.check.holdReason', { seq }) })
    const diff = lineDiff(entry)
    if (diff.kind === 'OVER' && new Dec(diff.receiving).greaterThan(0)) {
      checks.push(entry.differenceReason.trim() ? { id: `over-${seq}`, state: 'warning', words: phrase('rc.check.overReason', { seq }) } : { id: `over-${seq}`, state: 'blocked', words: phrase('rc.check.over', { seq }) })
    }
  }
  // owr-gh-s2-walk2-receipt (E21, S5's walk 2): the number typed and the date left empty said "No supplier DDT number and date (it posts,
  // with a note)" — the receipt notes only a missing NUMBER (NO_SUPPLIER_DDT); a missing date posts without one. Each part in its words.
  const ddtNumber = draft.ddtNumber.trim() !== ''
  const ddtDate = draft.ddtDate !== ''
  checks.push(ddtNumber && ddtDate ? { id: 'ddt', state: 'ok', words: phrase('rc.check.ddt') } : { id: 'ddt', state: 'warning', words: phrase(ddtNumber ? 'rc.check.noDdtDate' : ddtDate ? 'rc.check.noDdtNumber' : 'rc.check.noDdt') })
  return checks
}

export const postHeld = (checks: readonly ReceiveCheck[]): Phrase | null => checks.find((check) => check.state === 'blocked')?.words ?? null

const text = (value: string): string | undefined => (value.trim() ? value.trim() : undefined)

/** Local "yyyy-mm-ddThh:mm" in a zone → the instant (the API takes UTC); empty → none (the API takes now). */
export function instantOf(local: string, timeZone: string): string | undefined {
  return instantOfInput(local, timeZone) ?? undefined
}

/** The body the API takes for the form as it stands (included lines only; empty fields left out). */
export function receiptBody(draft: ReceiveDraft, timeZone: string): ReceiptBody {
  const lines: LineBody[] = draft.lines
    .filter((entry) => entry.include)
    .map((entry) => {
      const { line } = entry
      const base: LineBody = { purchaseOrderLineId: line.purchaseOrderLineId, ...(text(entry.differenceReason) ? { differenceReason: text(entry.differenceReason) } : {}), ...(text(entry.note) ? { note: text(entry.note) } : {}) }
      if (line.item.tracking === 'HIDE' || line.item.tracking === 'LOT') {
        base.lots = entry.lots.map((lot) => ({
          ...(text(lot.supplierLotRef) ? { supplierLotRef: text(lot.supplierLotRef) } : {}),
          ...(text(lot.dyeBatch) ? { dyeBatch: text(lot.dyeBatch) } : {}),
          ...(text(lot.shade) ? { shade: text(lot.shade) } : {}),
          ...(lot.hold && text(lot.holdReason) ? { holdReason: text(lot.holdReason) } : {}),
          ...(line.item.tracking === 'LOT' ? { quantity: typedDecimal(lot.quantity) ?? lot.quantity.trim() } : {}),
          ...(line.item.tracking === 'HIDE'
            ? {
                hides: lot.hides.map((hide) => ({
                  area: typedDecimal(hide.area) ?? hide.area.trim(),
                  areaUom: hide.areaUom,
                  ...(text(hide.supplierCode) ? { supplierCode: text(hide.supplierCode) } : {}),
                  ...(text(hide.grade) ? { grade: text(hide.grade) } : {}),
                  ...(text(hide.shade) ? { shade: text(hide.shade) } : {}),
                  ...(text(hide.thicknessMm) ? { thicknessMm: typedDecimal(hide.thicknessMm) ?? hide.thicknessMm.trim() } : {}),
                  ...(text(hide.defects) ? { defects: text(hide.defects) } : {}),
                })),
              }
            : {}),
        }))
      } else {
        base.quantity = typedDecimal(entry.quantity) ?? entry.quantity.trim()
      }
      return base
    })
  const receivedAt = instantOf(draft.receivedAt, timeZone)
  return {
    purchaseOrderId: draft.orderId,
    ...(text(draft.ddtNumber) ? { supplierDdtNumber: text(draft.ddtNumber) } : {}),
    ...(draft.ddtDate ? { supplierDdtDate: draft.ddtDate } : {}),
    ...(receivedAt ? { receivedAt } : {}),
    ...(text(draft.note) ? { note: text(draft.note) } : {}),
    ...(draft.shipNoticeId ? { shipNoticeId: draft.shipNoticeId } : {}),
    lines,
  }
}

/** The hide fields a pasted column can fill, in the sheet's order. */
export const HIDE_COLUMNS = ['supplierCode', 'area', 'grade', 'thicknessMm', 'shade', 'defects'] as const
export type HideColumn = (typeof HIDE_COLUMNS)[number]

/**
 * A paste into a hide cell: one value per line of the clipboard (a column from a spreadsheet; a tab-separated row fills
 * the columns to the right). The hides from `row` down take the values; new rows are added as needed.
 */
/** A measure out of a list of hides: no hide has a thousand of it, so its one mark is always the decimal one, and stands in the field so that it is read so. */
const measureIn = (text: string): string => {
  const plain = text.trim().replace(',', '.')
  return /^\d{1,6}\.\d{1,4}$/.test(plain) ? quantityInField(plain, 'en') : text.trim()
}

export function pasteHides(hides: readonly HideDraft[], row: number, column: HideColumn, clipboard: string, make: () => HideDraft): HideDraft[] {
  const rows = clipboard.replace(/\r/g, '').split('\n').filter((line, index, all) => line.trim() !== '' || index < all.length - 1)
  if (rows.length <= 1 && !clipboard.includes('\t')) return [...hides]
  const next = [...hides]
  const start = HIDE_COLUMNS.indexOf(column)
  rows.forEach((line, offset) => {
    const at = row + offset
    while (next.length <= at) next.push(make())
    const values = line.split('\t')
    const hide = { ...next[at]! }
    values.forEach((value, index) => {
      const field = HIDE_COLUMNS[start + index]
      if (field) hide[field] = field === 'area' || field === 'thicknessMm' ? measureIn(value) : value.trim()
    })
    next[at] = hide
  })
  return next
}

/** How many moves a reversal posts (one per hide, per lot, or per untracked line: the receipt's own moves). */
export function reversalMoves(receipt: Pick<Receipt, 'lines'>): number {
  return receipt.lines.reduce((sum, line) => sum + (line.item.tracking === 'HIDE' ? line.lots.reduce((inner, lot) => inner + lot.hideCount, 0) : line.item.tracking === 'LOT' ? line.lots.length : 1), 0)
}

// ---- the page models --------------------------------------------------------------------------------------------------------

export interface ReceiptsListModel {
  prefix: string
  can: BuyingCan
  view: ReceiptView
  q: string
  rows: { items: ReceiptRow[] | null; more: boolean; problem: string | null }
  /** N33 `more`: more orders wait behind "Show more". */
  expected: { items: ExpectedLine[] | null; more?: boolean; problem: string | null }
  /** N33: what the filter bar of the list on screen shows. */
  term?: string
  counts: ReceiptCounts | null
  asOf: string | null
  live: LiveState
  updates: number
  notice: { tone: 'success' | 'danger' | 'info'; words: Phrase } | null
  selected?: readonly string[]
  focusRow?: number
  helpOpen?: boolean
  timeZone?: string
  /** B-W2a-63: the tannery hide list (Import hide list on the band, its totals after). */
  hideList?: HideListModel
}

export interface ReceiptsListActions {
  onView?: (view: ReceiptView) => void
  /** N33: the filter bar of the list on screen changed; everything that narrows it taken off. */
  onFilter?: (term: string) => void
  onClear?: () => void
  onSearch?: (q: string) => void
  onMore?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onOpen?: (id: string) => void
  onReceive?: (orderId: string | null, lineIds?: string[]) => void
  onExport?: (ids: string[]) => void
  onDismissNotice?: () => void
  hideList?: HideListActions
}

export interface ReceiveModel {
  prefix: string
  can: BuyingCan
  /** The orders that take goods (no `?order=` yet: pick one). */
  orders: Loaded<ExpectedLine[]>
  draft: ReceiveDraft | null
  posting: boolean
  problem: Phrase | null
  result: Recorded | null
  timeZone?: string
  today?: string
  /** B-W2b-382: the recorded receipt while it waits for a yes (202), or once it was cancelled here. */
  held?: HeldModel | null
}

export interface ReceiveActions {
  onPickOrder?: (orderId: string) => void
  onChange?: (draft: ReceiveDraft) => void
  onPost?: () => void
  onRetry?: () => void
  onAnother?: () => void
  /** B-W2b-382: Cancel and Post of a receipt that waits for a yes. */
  held?: HeldActions
}

/**
 * B-W2a-63 adds Documents check (the DDT photo, Request from supplier) and Discrepancies, in the design's order. B-TH-264 (threads plan
 * O-WH-REC, the tabs of picture 39): tabs 5 → 4 — Activity goes; the receipt's thread is docked beside every tab (RecordFrame), its
 * tools in the thread's "⋯" (R-ACT); "Request from supplier" (Documents check) writes in that thread.
 */
export type ReceiptTab = 'lines' | 'lots' | 'documents' | 'discrepancies'
export const RECEIPT_TABS: readonly ReceiptTab[] = Object.freeze(['lines', 'lots', 'documents', 'discrepancies'])
/** The tabs whose words are the `warehouse-receipts` catalogue's (W2a). */
export const DAILY_TABS: readonly ReceiptTab[] = Object.freeze(['documents', 'discrepancies'])
/** B-TH-264: every old `?tab=` keeps working (R-8): Activity lands on Lines with the docked thread opened (RecordFrame reads it). */
export const MERGED_TABS: Readonly<Record<string, ReceiptTab>> = Object.freeze({ activity: 'lines' })
export const receiptTabOf = (value: string | null | undefined): ReceiptTab => {
  const asked = value ?? ''
  if ((RECEIPT_TABS as readonly string[]).includes(asked)) return asked as ReceiptTab
  return Object.hasOwn(MERGED_TABS, asked) ? MERGED_TABS[asked]! : 'lines'
}
/** B-TH-264: a tab whose body is a wide grid (the lines, the hides one by one): the docked thread takes one third under 1600 px. */
export const isWideReceiptTab = (tab: ReceiptTab): boolean => tab === 'lines' || tab === 'lots'

export interface ReceiptRecordModel {
  prefix: string
  can: BuyingCan
  tab: ReceiptTab
  receipt: Loaded<Receipt>
  lots: Part<LotWithHides[]>
  live: LiveState
  /** B-TH-264: who reads the page (the docked thread's width is remembered per person and record type). */
  personId?: string | null
  changed: { at: string } | null
  notice: { tone: 'success' | 'danger' | 'info'; words: Phrase } | null
  /** The notes the post answered (the receiving page hands them over once). */
  notes: Recorded['notes'] | null
  busy: boolean
  dialog: { kind: 'reverse'; reason: string } | null
  dialogProblem: Phrase | null
  selected?: readonly string[]
  timeZone?: string
  /** B-W2a-63: discrepancies, the report, the DDT photo, Request from supplier (absent: the W1 tabs only). */
  daily?: ReceiptDailyModel
}

export interface ReceiptRecordActions {
  onRetry?: () => void
  onReload?: () => void
  onDialog?: (dialog: ReceiptRecordModel['dialog']) => void
  onReverse?: () => void
  onDismissNotice?: () => void
  onRetryLots?: () => void
  onExportHides?: (ids: string[]) => void
  daily?: ReceiptDailyActions
}

/**
 * owr-ov-fweb (design/finish-audit-2026-12-03 BLOCKS F14, F16, F39; the override kit): the receipt's stops the person may pass
 * with "Do it anyway…" — the order's state (its proposal, declined, received in full, closed), a line ended, a PPE line not
 * received by lot and the quarantine place it goes to — in this app's words (`rc.override.<CODE>`).
 */
export const RECEIPT_OVERRIDE_CODES: readonly string[] = Object.freeze([
  'RECEIVE_ORDER_CHANGES_PROPOSED',
  'RECEIVE_ORDER_DECLINED',
  'RECEIVE_ORDER_RECEIVED',
  'RECEIVE_ORDER_CLOSED',
  'RECEIVE_LINE_ENDED',
  'PPE_CERTIFICATE_NOT_BY_LOT',
  'LOCATION_BLOCKED',
])

/** Each code once (two lines ended are one warning: the same code is passed), in this app's words; another code keeps the API's. */
export function receiptWarningsInWords<Warning extends { readonly code: string; readonly words: string }>(warnings: readonly Warning[], words: (key: string) => string): Warning[] {
  const seen = new Set<string>()
  return warnings
    .filter((warning) => !seen.has(warning.code) && Boolean(seen.add(warning.code)))
    .map((warning) => (RECEIPT_OVERRIDE_CODES.includes(warning.code) ? { ...warning, words: words(`rc.override.${warning.code}`) } : warning))
}
