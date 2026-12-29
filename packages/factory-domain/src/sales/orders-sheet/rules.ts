import type { SalesOrderStatus } from '../orders/orders'
import { isMaterialTopic } from '../portal-ordering/line-moves' // owr-s5-f1011 (row 38): a line's leather is its material-topic pick
import type { RequestStatus } from '../portal-ordering/rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * owb-of1 (order workflow, plan.md § 5b "the orders sheet", § 5c "no loophole"; design prototype sheet.js sheetRows, newsChips,
 * office.js O_FILTERS, officeKpis): the office's ONE orders sheet lists the Draft and Sent orders (PortalOrderRequest) beside the
 * confirmed ones (SalesOrder). These are its pure rules: which records each filter keeps, how a line says its sizes and its
 * material, the line kind it shows, and the customer's open asks per line and column. No price, ever (the design: prices are
 * Finance's page). The API's `GET /sales/orders/sheet` (apps/factory-api modules/sales/orders/sheet.ts) reads the rows.
 */

/** The sheet's filters (the design's O_FILTERS, + withdrawn on ask). `all` keeps every order but drafts and withdrawn ones. */
export const SHEET_LIVES = ['all', 'drafts', 'incoming', 'confirmed', 'production', 'ready', 'shipped', 'delivered', 'withdrawn'] as const
export type SheetLife = (typeof SHEET_LIVES)[number]
/** N33: the filters that are ONE state each (every one but `all`), for the filter bar, where several may be picked at once. */
export const SHEET_STATES = ['drafts', 'incoming', 'confirmed', 'production', 'ready', 'shipped', 'delivered', 'withdrawn'] as const satisfies readonly Exclude<SheetLife, 'all'>[]

/**
 * What each filter keeps of the two records, by their status codes. `shipped` and `delivered` split SHIPPED and CLOSED orders by
 * their shipments (`split`): delivered once every shipment that left was delivered (factory-domain portal-orders customerStatusOf)
 * and none waits at our warehouse; the API writes that split in SQL.
 */
export interface SheetLifeKeeps {
  readonly requests: readonly RequestStatus[]
  readonly orders: readonly SalesOrderStatus[]
  /** SHIPPED and CLOSED orders kept only while not delivered (`shipped`), or only once delivered (`delivered`). */
  readonly split: 'NOT_DELIVERED' | 'DELIVERED' | null
}

const NOT_WITHDRAWN: readonly SalesOrderStatus[] = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'CLOSED', 'DELIVERED']

export const SHEET_LIFE_KEEPS: Readonly<Record<SheetLife, SheetLifeKeeps>> = Object.freeze({
  // All is all: a draft too (it stood only under its own tab, and a new list said "All 0" beside "Drafts 1"); what was withdrawn only on ask.
  all: { requests: ['DRAFT', 'SENT'], orders: NOT_WITHDRAWN, split: null },
  drafts: { requests: ['DRAFT'], orders: [], split: null },
  // Incoming = the life word SENT: a Sent request, and an order that waits for the office's yes (orderLifeOf WAITS_FOR_APPROVAL).
  incoming: { requests: ['SENT'], orders: ['PENDING_APPROVAL'], split: null },
  confirmed: { requests: [], orders: ['CONFIRMED'], split: null },
  production: { requests: [], orders: ['IN_PRODUCTION'], split: null },
  ready: { requests: [], orders: ['READY'], split: null },
  shipped: { requests: [], orders: ['PARTLY_SHIPPED', 'SHIPPED', 'CLOSED'], split: 'NOT_DELIVERED' },
  delivered: { requests: [], orders: ['DELIVERED', 'SHIPPED', 'CLOSED'], split: 'DELIVERED' },
  withdrawn: { requests: ['WITHDRAWN', 'REFUSED'], orders: ['CANCELLED'], split: null },
})

/** The line kinds the sheet shows: a catalogue product, a product described in words, a made-to-measure piece. */
export const SHEET_LINE_KINDS = ['CATALOGUE', 'DESCRIBED', 'CUSTOM'] as const
export type SheetLineKind = (typeof SHEET_LINE_KINDS)[number]

/** A request line's kind (CATALOGUE · DESCRIBED · MADE_TO_MEASURE) or an order line's (SIZE_GRID · MADE_TO_MEASURE; FEE is no product). */
export function sheetLineKindOf(kind: string): SheetLineKind | null {
  switch (kind) {
    case 'CATALOGUE':
    case 'SIZE_GRID':
      return 'CATALOGUE'
    case 'DESCRIBED':
      return 'DESCRIBED'
    case 'MADE_TO_MEASURE':
      return 'CUSTOM'
    default:
      return null
  }
}

/** The sizes of a line in the sheet's few words — "48×2 · 50×1" in the stored order; none: null (a total or people say pieces). */
export function sizesWords(sizes: readonly { readonly size: string; readonly quantity: number }[]): string | null {
  const shown = sizes.filter((entry) => entry.quantity > 0)
  return shown.length === 0 ? null : shown.map((entry) => `${sizeShown(entry.size)}×${entry.quantity}`).join(' · ')
}

/** A line's material in words: its colour (ours by name, else the customer's words), then each picked choice "Topic: picked". */
export function materialWords(colour: string | null, choices: readonly { readonly topic: string; readonly picked: string | null }[] | null): string | null {
  const parts = [...(colour && colour.trim() !== '' ? [colour.trim()] : []), ...(choices ?? []).flatMap((choice) => (choice.picked ? [`${choice.topic}: ${choice.picked}`] : []))]
  return parts.length === 0 ? null : parts.join(' · ')
}

// ---- owr-s5-f1011 (plan-S2 F10 row 38 + F11 row 40; plan-S5-s2f10f11.md PR S) -------------------------------------------------

/**
 * owr-s5-f1011 (row 38, the lead's Q1b; prototype sheet.js:98 — the C row says the leather, "Kangaroo"): the office sheet's words of a
 * described or made-to-measure line — as materialWords (its colour, then each picked choice), but its LEATHER (a material-topic pick,
 * portal-ordering/line-moves isMaterialTopic) by its bare name: "Red · Kangaroo", never "Red · Material: Kangaroo". Every other pick
 * keeps its topic ("Lining: Mesh"). The draft page's own words (materialWords) stay as they are.
 */
export function sheetMaterialWords(colour: string | null, choices: readonly { readonly topic: string; readonly picked: string | null }[] | null): string | null {
  const parts = [...(colour && colour.trim() !== '' ? [colour.trim()] : []), ...(choices ?? []).flatMap((choice) => (choice.picked ? [isMaterialTopic(choice.topic) ? choice.picked : `${choice.topic}: ${choice.picked}`] : []))]
  return parts.length === 0 ? null : parts.join(' · ')
}

/** A request line's leather select on the office sheet (row 38): the leathers it may pick, and the one picked (null: not decided yet). */
export interface SheetLeather {
  readonly options: string[]
  readonly picked: string | null
}

/**
 * owr-s5-f1011 (row 38, the lead's Q1; prototype sheet.js:98 + :117 — a select of "Not decided yet" and the leathers): the leathers a
 * line the office types as a draft's may pick — its own Material choice's options when it has one (a material-topic choice), else
 * `offered` (the API's list: the style's leathers, or for a "New: <kind>" line the leathers the order may name), each once, trimmed,
 * in their order. Fewer than two: null — a text line, or a product with one leather or none (the cell reads "—" or that leather).
 * `picked`: the choice's pick; with no choice, `written` (a catalogue line's leather as Confirm reads it) when it is one of them,
 * in the list's spelling; else null. Names only, never a price.
 */
export function sheetLeatherOf(input: {
  readonly choices: readonly { readonly topic: string; readonly options: readonly string[]; readonly picked: string | null }[] | null
  readonly offered: readonly string[]
  readonly written: string | null
}): SheetLeather | null {
  const choice = (input.choices ?? []).find((entry) => isMaterialTopic(entry.topic)) ?? null
  const options = [...new Set((choice ? choice.options : input.offered).map((name) => name.trim()).filter((name) => name !== ''))]
  if (options.length < 2) return null
  if (choice) return { options, picked: choice.picked !== null && choice.picked.trim() !== '' ? choice.picked.trim() : null }
  const written = input.written?.trim().toLocaleLowerCase('en') ?? ''
  return { options, picked: written === '' ? null : (options.find((name) => name.toLocaleLowerCase('en') === written) ?? null) }
}

/** One basket of a line as its place reads it (row 40): its department's number (null: none — Ready to ship), its steps done, an open floor problem. */
export interface LinePlaceBasket {
  readonly departmentNo: number | null
  readonly done: number
  readonly problem: boolean
}

/** Where a line's pieces are (row 40): the department's number (null: every basket Ready to ship) and an open floor problem on one. */
export interface LinePlace {
  readonly departmentNo: number | null
  readonly problem: boolean
}

/**
 * owr-s5-f1011 (row 40, the lead's Q4; prototype sheet.js:105 — the stage of the line's least-far basket, `problemFlag` when one has a
 * problem): where a line's pieces are — the department of its basket furthest behind (the fewest steps done among its baskets at a
 * department; the first on a tie), the web's own rule (factory-web record/overview/lines-progress.ts lineWhereOf); null when none is at
 * a department (every one Ready to ship). `problem`: any basket of the line has an open floor problem (the board's BasketFact.problem).
 * No basket: null. Numbers and a yes / no only — never a worker, a team or a basket.
 */
export function linePlaceOf(baskets: readonly LinePlaceBasket[]): LinePlace | null {
  if (baskets.length === 0) return null
  const open = baskets.filter((basket) => basket.departmentNo !== null)
  const lead = open.length === 0 ? null : open.reduce((a, b) => (b.done < a.done ? b : a))
  return { departmentNo: lead?.departmentNo ?? null, problem: baskets.some((basket) => basket.problem) }
}
// ---- end owr-s5-f1011

// ---- the customer's open asks, per line and column (§ 5c: the official value stays; the asked one shows beside it) ----------

export const SHEET_ASK_COLUMNS = ['product', 'material', 'sizes', 'pieces', 'cancel'] as const
export type SheetAskColumn = (typeof SHEET_ASK_COLUMNS)[number]

export interface SheetAsk {
  readonly requestId: string
  readonly column: SheetAskColumn
  readonly from: string
  readonly to: string
}

/** An order line as the asks compare it: its product code, its colour by name, its pieces and sizes. */
export interface AskedLine {
  readonly id: string
  readonly styleId: string
  readonly styleCode: string
  readonly colourwayId: string
  readonly colourName: string
  readonly pieces: number
}

/** An OPEN change request of the order (CHANGE or CANCEL), with its lines and the names of what they ask. */
export interface OpenChange {
  readonly id: string
  readonly kind: 'CHANGE' | 'CANCEL'
  readonly lines: readonly {
    readonly orderLineId: string
    readonly size: string | null
    readonly quantityBefore: number
    readonly quantity: number
    readonly styleId: string | null
    readonly styleCode: string | null
    readonly colourwayId: string | null
    readonly colourName: string | null
  }[]
}

/**
 * Each line's open asks: a CANCEL asks "cancel" on the lines it names (none named: every line), from its pieces to 0; a CHANGE
 * asks the product when it names another style, the material when another colour, the sizes per size whose pieces move, the
 * pieces when no size is named. Oldest change first, as given.
 */
export function asksOfLines(lines: readonly AskedLine[], changes: readonly OpenChange[]): Map<string, SheetAsk[]> {
  const out = new Map<string, SheetAsk[]>(lines.map((line) => [line.id, []]))
  const lineOf = new Map(lines.map((line) => [line.id, line]))
  const add = (lineId: string, ask: SheetAsk): void => {
    const list = out.get(lineId)
    if (list && !list.some((entry) => entry.requestId === ask.requestId && entry.column === ask.column && entry.from === ask.from && entry.to === ask.to)) list.push(ask)
  }
  for (const change of changes) {
    if (change.kind === 'CANCEL') {
      const named = change.lines.length > 0 ? [...new Set(change.lines.map((entry) => entry.orderLineId))] : lines.map((line) => line.id)
      for (const lineId of named) {
        const line = lineOf.get(lineId)
        if (line) add(lineId, { requestId: change.id, column: 'cancel', from: String(line.pieces), to: '0' })
      }
      continue
    }
    for (const entry of change.lines) {
      const line = lineOf.get(entry.orderLineId)
      if (!line) continue
      if (entry.styleId !== null && entry.styleId !== line.styleId) add(line.id, { requestId: change.id, column: 'product', from: line.styleCode, to: entry.styleCode ?? '' })
      if (entry.colourwayId !== null && entry.colourwayId !== line.colourwayId) add(line.id, { requestId: change.id, column: 'material', from: line.colourName, to: entry.colourName ?? '' })
      if (entry.quantity !== entry.quantityBefore) {
        if (entry.size !== null) add(line.id, { requestId: change.id, column: 'sizes', from: `${sizeShown(entry.size)}×${entry.quantityBefore}`, to: `${sizeShown(entry.size)}×${entry.quantity}` })
        else add(line.id, { requestId: change.id, column: 'pieces', from: String(entry.quantityBefore), to: String(entry.quantity) })
      }
    }
  }
  return out
}

/** The sheet's cursor: newest change first across both records (the change time, then the id, both descending). */
export interface SheetCursor {
  /** The row's change time, in milliseconds (the columns keep milliseconds). */
  readonly at: number
  readonly id: string
}

/** The cursor of a page's last row, as the log's (factory-domain sales/order-log encodeLogCursor): `<ms>_<id>`. */
export const encodeSheetCursor = (cursor: SheetCursor): string => `${cursor.at}_${cursor.id}`

/** The cursor read back, or null when it is not one of ours. */
export function decodeSheetCursor(text: string | null | undefined): SheetCursor | null {
  const match = /^(\d{1,15})_([0-9a-f-]{36})$/i.exec(text ?? '')
  if (!match) return null
  const at = Number(match[1])
  return Number.isFinite(at) ? { at, id: match[2]!.toLowerCase() } : null
}

/** Two rows in the sheet's order: the newer change first, then the greater id. */
export const sheetOrder = (a: SheetCursor, b: SheetCursor): number => (a.at === b.at ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : b.at - a.at)
