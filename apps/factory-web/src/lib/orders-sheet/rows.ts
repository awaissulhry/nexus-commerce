import type { ProductType } from '@nexus/factory-domain/product/styles/rules'
import type { OrdersSheetLine, OrdersSheetOrder, SheetAsk, SheetColumnId, SheetCommit, SheetCommitAnswer, SheetKind, SheetOwnValue, SheetPair } from './model'

/**
 * owb-of3 — the ONE orders sheet's rules, pure (no React, no fetch): which rows it draws, which cell a person may type in, what a
 * typed value is, the asked values beside the official ones, the totals, the groups of the coloured strip and the doors a row
 * opens. The part (`view/OrdersSheet.tsx`) draws them; each door (the office, S1's portal) maps its own read into
 * `OrdersSheetOrder` and answers the typing (L2).
 */

/** The part's own words (`messages/<locale>/orders-sheet.json`, under `part.*`). */
export const SHEET_NS = 'orders-sheet'

export const NEW_ROW_KEY = 'new'
export const TOTALS_ROW_KEY = 'totals'

/** N = the "New order" row · P = an order · C = one of its lines · T = the totals row. */
export type SheetRowKind = 'N' | 'P' | 'C' | 'T'

export interface SheetRow {
  readonly key: string
  readonly kind: SheetRowKind
  readonly order: OrdersSheetOrder | null
  readonly line: OrdersSheetLine | null
  /** C: the line's place in its order (0-based); else -1. */
  readonly index: number
}

export const TOTALS_ROW: SheetRow = Object.freeze({ key: TOTALS_ROW_KEY, kind: 'T', order: null, line: null, index: -1 })

/**
 * The rows: "New order" first (when the door offers a new order), then each order (P) and, unless the person shut it, its lines (C)
 * right under it. The orders keep the door's order (the read's: newest change first).
 */
export function sheetRowsOf(orders: readonly OrdersSheetOrder[], shut: ReadonlySet<string>, withNew: boolean): SheetRow[] {
  const rows: SheetRow[] = withNew ? [{ key: NEW_ROW_KEY, kind: 'N', order: null, line: null, index: -1 }] : []
  for (const order of orders) {
    rows.push({ key: order.key, kind: 'P', order, line: null, index: -1 })
    if (shut.has(order.key)) continue
    order.lines.forEach((line, index) => rows.push({ key: line.key, kind: 'C', order, line, index }))
  }
  return rows
}

// ---- typing (L2) ------------------------------------------------------------------------------------------------------------

export type TypingMode = NonNullable<OrdersSheetOrder['may']['editLines']>

/**
 * What each way of typing reaches: DRAFT saves in place (the subject and the wanted day of the order; a line's product words,
 * material, sizes and pieces) · ASK (the customer after Confirm) asks a change of a line · AMEND (the office after Confirm) stages ONE
 * change of a line's sizes and opens the door's Review and save window — never a silent write. Every other cell reads only.
 */
export const TYPEABLE: Readonly<Record<TypingMode, { readonly P: readonly SheetColumnId[]; readonly C: readonly SheetColumnId[] }>> = Object.freeze({
  DRAFT: { P: ['what', 'wanted'], C: ['what', 'material', 'sizes', 'pieces'] },
  // owr-s2-3 (P14): after Confirm the customer's typed cell is a CHANGE ask, and a change ask takes the pieces per size only (the
  // server's ask body: cells of line · size · pieces). Another product or material is asked in the order's own Ask window.
  ASK: { P: [], C: ['sizes', 'pieces'] },
  AMEND: { P: [], C: ['sizes'] },
})

/**
 * The "New order" row: the customer starts a draft from any of these cells. owb-of-wf2 (walk fix W4, prototype sheet.js sheetCell: the
 * office's N row is "Pick a customer…" only): the office types nothing there — its customer cell opens the pick (a door, not typing).
 */
export const NEW_ROW_TYPEABLE: Readonly<Record<SheetKind, readonly SheetColumnId[]>> = Object.freeze({
  office: [],
  portal: ['what', 'wanted', 'material', 'sizes', 'pieces'],
})

/** Whether a person may type in this cell. A cell that may not be typed in takes nothing. */
export function mayType(row: SheetRow, column: SheetColumnId, kind: SheetKind, withNew: boolean): boolean {
  if (row.kind === 'N') return withNew && NEW_ROW_TYPEABLE[kind].includes(column)
  if ((row.kind !== 'P' && row.kind !== 'C') || !row.order) return false
  const mode = row.order.may.editLines
  if (!mode || row.order.life === 'WITHDRAWN') return false
  // owr-s5-f1011 (row 38; prototype sheet.js:98): a CATALOGUE line whose door says it has no leather to pick (`leather: null`) reads its
  // material only; any other line without a list keeps its free words (its colour words, as before).
  if (row.kind === 'C' && column === 'material' && row.line?.leather === null && row.line.kind === 'CATALOGUE') return false
  return TYPEABLE[mode][row.kind].includes(column)
}

/**
 * Why a cell that a draft would take reads only now: the order is past typing, or the reader may not type it. owb-of-wf5 (the Owner
 * 2026-11-30 "Follow the design": canEditOrder): 'confirmFirst' is gone — the office types a Sent order's cells with the right.
 */
export type HeldWhy = 'readOnly'

export function heldWhyOf(row: SheetRow, column: SheetColumnId, kind: SheetKind): HeldWhy | null {
  if ((row.kind !== 'P' && row.kind !== 'C') || !row.order) return null
  if (mayType(row, column, kind, false)) return null
  if (!TYPEABLE.DRAFT[row.kind].includes(column)) return null
  return 'readOnly'
}

/** The official value a cell's editor starts with. */
export function cellValueOf(row: SheetRow, column: SheetColumnId): string {
  const { order, line } = row
  if (!order) return ''
  if (row.kind === 'P') {
    if (column === 'what') return order.subject ?? ''
    if (column === 'wanted') return order.wantedFor ?? ''
    return ''
  }
  if (!line) return ''
  if (column === 'what') return line.text ?? (line.product ? `${line.product.code} ${line.product.name}`.trim() : '')
  // owr-s5-f1011 (row 38): a leather select holds the picked leather ('' = not decided yet), not the material's words — but a line that
  // takes words too (not a catalogue line) and has none picked holds its words, so its select reads true (the words as its current value).
  if (column === 'material') return line.leather ? (line.leather.picked ?? (takesWords(line) ? (line.material ?? '') : '')) : (line.material ?? '')
  if (column === 'sizes') return line.sizes ?? ''
  if (column === 'pieces') return String(line.pieces)
  return ''
}

/**
 * The orders as they are once the saves that are on their way have landed: what a person typed stands in its cell at once, also while it waits for the save
 * before it. So the value that stood there first, typed back at that moment, is a change too.
 */
export function withOnTheWay(orders: readonly OrdersSheetOrder[], way: Iterable<SheetCommit>): readonly OrdersSheetOrder[] {
  const commits = [...way]
  if (commits.length === 0) return orders
  return orders.map((order) => {
    const own = commits.filter((commit) => commit.orderKey === order.key)
    return own.length === 0 ? order : own.reduce<OrdersSheetOrder>((now, commit) => landed(now, commit), order)
  })
}
function landed(order: OrdersSheetOrder, { lineKey, column, value }: SheetCommit): OrdersSheetOrder {
  const words = value === '' ? null : value
  if (lineKey === null) return column === 'what' ? { ...order, subject: words } : column === 'wanted' ? { ...order, wantedFor: words } : order
  return { ...order, lines: order.lines.map((line) => (line.key === lineKey ? landedLine(line, column, value, words) : line)) }
}
function landedLine(line: OrdersSheetLine, column: SheetColumnId, value: string, words: string | null): OrdersSheetLine {
  if (column === 'what') return { ...line, text: words }
  if (column === 'sizes') return { ...line, sizes: words }
  if (column === 'pieces') return { ...line, pieces: Number(value) }
  if (column !== 'material') return line
  const { leather } = line
  return leather && (words === null || leather.options.includes(words)) ? { ...line, leather: { ...leather, picked: words } } : { ...line, material: words }
}

/** Where a text waits: the order by its number, else by its subject, else by its customer; the line; the column. */
export function placeWords(row: SheetRow, column: string, lineWords: (n: number) => string): string {
  const { order } = row
  return [order?.number ?? (order?.subject ? `“${order.subject}”` : order?.customer?.name), row.kind === 'C' ? lineWords(row.index + 1) : null, column].filter(Boolean).join(', ')
}

/** What the cell of a typed value says in these orders; null: the order or its line is not there any more. */
export function saysOf(orders: readonly OrdersSheetOrder[], commit: Pick<SheetCommit, 'orderKey' | 'lineKey' | 'column'>): string | null {
  const row = sheetRowsOf(orders, new Set(), false).find((entry) => entry.key === (commit.lineKey ?? commit.orderKey))
  return row ? cellValueOf(row, commit.column) : null
}

/** A number cell takes a sum: `=500+20`, `3*150`, brackets. Digits, + − × ÷ and brackets only; anything else is not a number. */
export function sumOf(text: string): number | null {
  const source = text.trim().replace(/^=/, '').replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/')
  if (source === '' || !/^[\d.+\-*/()\s]+$/.test(source)) return null
  let at = 0
  const peek = (): string => {
    while (source[at] === ' ') at++
    return source[at] ?? ''
  }
  const number = (): number | null => {
    const char = peek()
    if (char === '(') {
      at++
      const inside = sum()
      if (inside === null || peek() !== ')') return null
      at++
      return inside
    }
    if (char === '-') {
      at++
      const value = number()
      return value === null ? null : -value
    }
    const found = /^\d+(\.\d+)?/.exec(source.slice(at))
    if (!found) return null
    at += found[0].length
    return Number(found[0])
  }
  const product = (): number | null => {
    let value = number()
    while (value !== null && (peek() === '*' || peek() === '/')) {
      const op = source[at++]
      const next = number()
      if (next === null || (op === '/' && next === 0)) return null
      value = op === '*' ? value * next : value / next
    }
    return value
  }
  function sum(): number | null {
    let value = product()
    while (value !== null && (peek() === '+' || peek() === '-')) {
      const op = source[at++]
      const next = product()
      if (next === null) return null
      value = op === '+' ? value + next : value - next
    }
    return value
  }
  const value = sum()
  return value !== null && peek() === '' && Number.isFinite(value) ? value : null
}

/** Pieces: a whole number of 1 or more (a sum may make it). */
export function piecesOf(text: string): number | null {
  const value = sumOf(text)
  return value !== null && Number.isInteger(value) && value >= 1 ? value : null
}

/** A day as typed → `YYYY-MM-DD` (also `D/M/YYYY`, `D.M.YYYY`, `D-M-YYYY`); '' = no day; null = not a day. */
export function dayOf(text: string): string | null {
  const value = text.trim()
  if (value === '') return ''
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value)
  const [year, month, day] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : local ? [Number(local[3]), Number(local[2]), Number(local[1])] : [0, 0, 0]
  if (!year) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** A typed value as the door receives it, or why the part refuses it before asking anybody (`part.refused.<why>`). */
export function typedValueOf(column: SheetColumnId, raw: string): { readonly value: string } | { readonly refused: 'pieces' | 'day' } {
  if (column === 'pieces') {
    const pieces = piecesOf(raw)
    return pieces === null ? { refused: 'pieces' } : { value: String(pieces) }
  }
  if (column === 'wanted') {
    const day = dayOf(raw)
    return day === null ? { refused: 'day' } : { value: day }
  }
  return { value: raw.trim() }
}

/**
 * What a typed cell becomes: nothing (a cell a person may not type in takes nothing; the same value again), a refusal in the part's
 * words before anybody is asked, a new draft from the "New order" row (its seed), or ONE commit the door answers.
 */
export type CommitPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'refused'; readonly why: 'pieces' | 'day' }
  | { readonly kind: 'new'; readonly seed: { readonly column: SheetColumnId; readonly value: string } }
  | { readonly kind: 'commit'; readonly commit: SheetCommit }

export function commitOf(row: SheetRow, column: SheetColumnId, raw: string, kind: SheetKind, withNew: boolean): CommitPlan {
  if (!mayType(row, column, kind, withNew)) return { kind: 'none' }
  if (row.kind === 'N') {
    const value = raw.trim()
    return value === '' ? { kind: 'none' } : { kind: 'new', seed: { column, value } }
  }
  if (!row.order) return { kind: 'none' }
  const typed = typedValueOf(column, raw)
  if ('refused' in typed) return { kind: 'refused', why: typed.refused }
  if (typed.value === cellValueOf(row, column).trim()) return { kind: 'none' }
  return { kind: 'commit', commit: { orderKey: row.order.key, lineKey: row.kind === 'C' ? row.key : null, column, value: typed.value } }
}

// ---- the customer's asks: amber beside the official value -------------------------------------------------------------------

const ASK_COLUMN: Readonly<Record<SheetAsk['column'], SheetColumnId>> = Object.freeze({ product: 'what', material: 'material', sizes: 'sizes', pieces: 'pieces', cancel: 'what' })

/** The open ask a line holds in this column (the asked value is drawn beside the official one). */
export function askOf(row: SheetRow, column: SheetColumnId): SheetAsk | null {
  if (row.kind !== 'C' || !row.line) return null
  return row.line.asks.find((ask) => ASK_COLUMN[ask.column] === column) ?? null
}

/** Every open ask of an order, line by line. */
export const openAsksOf = (order: Pick<OrdersSheetOrder, 'lines'>): SheetAsk[] => order.lines.flatMap((line) => line.asks)

// ---- totals, details, groups -------------------------------------------------------------------------------------------------

/** owb-of-lm26 — a P row has its tick box unless its door says no bulk act can take it (`may.pick === false`). */
export const pickable = (row: SheetRow | undefined): boolean => row?.kind === 'P' && row.order?.may.pick !== false

/** The totals row: the selected orders' when some are selected, else every order on screen (the official record only). */
export function totalsOf(orders: readonly OrdersSheetOrder[], selected: ReadonlySet<string>): { readonly orders: number; readonly lines: number; readonly pieces: number; readonly selected: boolean } {
  const picked = orders.filter((order) => selected.has(order.key))
  const base = picked.length > 0 ? picked : orders
  return { orders: base.length, lines: base.reduce((sum, order) => sum + order.lines.length, 0), pieces: base.reduce((sum, order) => sum + order.pieces, 0), selected: picked.length > 0 }
}

/** An own value in words (a Yes / No in the person's words); null: nothing given. */
export function ownWordsOf(own: SheetOwnValue, yesNo: { readonly yes: string; readonly no: string }): string | null {
  if (own.value === null || own.value === '') return null
  if (own.kind === 'YES_NO') return own.value === true || own.value === 'true' ? yesNo.yes : yesNo.no
  return String(own.value)
}

/** The Details cell: the customer's own columns as chips — two, then "+ n" (the rest in the tip). */
export function detailsOf(own: readonly SheetOwnValue[]): { readonly shown: readonly SheetOwnValue[]; readonly more: readonly SheetOwnValue[] } {
  const given = own.filter((value) => value.value !== null && value.value !== '')
  return { shown: given.slice(0, 2), more: given.slice(2) }
}

/** An order's own values over its lines (each column and value once). */
export function orderOwnOf(order: Pick<OrdersSheetOrder, 'lines'>): SheetOwnValue[] {
  const seen = new Set<string>()
  const out: SheetOwnValue[] = []
  for (const line of order.lines) {
    for (const own of line.own) {
      const key = `${own.columnId}:${String(own.value)}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(own)
    }
  }
  return out
}

/**
 * Session 2 PR 2 (N13): an order's products for its row — each line's product name, else the customer's words (first seen first), and
 * a picture for each (at most three) — "Race suit No. 27 +2 more" (lib/product-cell); before: its materials, "Not decided · Cowhide leather".
 */
export function productsOf(order: Pick<OrdersSheetOrder, 'lines'>): { readonly names: string[]; readonly pictures: Array<{ readonly url: string | null; readonly type: ProductType | null }> } {
  const named = order.lines.map((line) => ({ name: (line.product?.name ?? line.text ?? '').trim(), url: line.pair?.front ?? line.picture?.url ?? null, type: line.product?.productType ?? null }))
  const products = named.filter((product, at) => product.name !== '' && named.findIndex((other) => other.name === product.name) === at)
  return { names: products.map((product) => product.name), pictures: products.slice(0, 3).map(({ url, type }) => ({ url, type })) }
}

export type SheetGroup = 'order' | 'production' | 'news' | 'product'

/**
 * N12 (the Owner 2026-12-17: "the buttons are cropped … pinned to the right, with proper width"): the sheet's data columns — every column
 * but `act`. The act column is no data column and no band's: the design system's actionsColumn, last, pinned right (view/SheetCells
 * `actColumnOf`); the door's column list still names it, so Customise shows or hides it.
 */
export type DataColumnId = Exclude<SheetColumnId, 'act'>

export const COLUMN_GROUP: Readonly<Record<DataColumnId, SheetGroup>> = Object.freeze({
  what: 'order',
  customer: 'order',
  wanted: 'order',
  promised: 'order',
  where: 'production',
  news: 'news',
  material: 'product',
  sizes: 'product',
  pieces: 'product',
  details: 'product',
})

/** The strip's tone of each group (the grid's group tones: slate, blue, orange, pink). */
export const GROUP_TONE: Readonly<Record<SheetGroup, string | null>> = Object.freeze({ order: 'slate', product: 'blue', production: 'orange', news: 'pink' })

/** The coloured strip: each run of neighbouring data columns of one group is one band (N12: the act column is in none). */
export function groupsOf(columns: readonly SheetColumnId[]): Array<{ readonly group: SheetGroup; readonly columns: DataColumnId[] }> {
  const out: Array<{ group: SheetGroup; columns: DataColumnId[] }> = []
  for (const column of columns) {
    if (column === 'act') continue
    const group = COLUMN_GROUP[column]
    const last = out[out.length - 1]
    if (last && last.group === group) last.columns.push(column)
    else out.push({ group, columns: [column] })
  }
  return out
}

/**
 * Each column's first width (px); a person pulls the edge of its head to change it.
 * N14 (Session 3, the look at 1440): the two days and "Where it is" take what their words need, so the first chip of Waits · news
 * ("3 for you") is in sight on the office's sheet without a scroll.
 */
export const COLUMN_WIDTH: Readonly<Record<DataColumnId, number>> = Object.freeze({ what: 196, customer: 150, wanted: 100, promised: 100, where: 160, news: 250, material: 216, sizes: 170, pieces: 92, details: 196 })

/** The pinned first column (the chevron, P / C, the picture, the number, the department, + a piece, the bin). */
export const IDENTITY_WIDTH: Readonly<Record<SheetKind, number>> = Object.freeze({ office: 312, portal: 276 })

/** Columns whose value is a number (right aligned). */
export const NUMBER_COLUMNS: ReadonlySet<SheetColumnId> = new Set<SheetColumnId>(['pieces'])

// ---- doors -------------------------------------------------------------------------------------------------------------------

/** What a row's own buttons ask the door to do. A chip carries its own door (the door's target). */
export type SheetAct = 'open' | 'confirm' | 'send' | 'withdraw' | 'askCancel' | 'picture' | 'addLine' | 'deleteDraft' | 'step' /* N16 (Session 3): Move to a step… */ | 'mark' /* N15 (Session 3 PR 2): Mark as not read / as read */ | 'production' /* owr-s5-f1011 (row 40): the order's Production */

export const targetOf = (act: SheetAct, orderKey: string): string => `${act}:${orderKey}`

/**
 * owr-s5-f1011 (rows 39, 41): what a line's own buttons ask the door — open its mockup (the picture), open its size file (the chip), take
 * the size file out (×). The key is the line's (`<orderKey>/<lineId>`).
 */
export type SheetLineAct = 'mockup' | 'sizeFile' | 'removeSize'

export const lineTargetOf = (act: SheetLineAct, lineKey: string, fileId?: string): string => `${act}:${lineKey}${fileId ? `#${fileId}` : ''}`

/** A line's own target: its line, and the one file of several it names (none: the line's first). */
export function lineFileOf(key: string): { readonly lineKey: string; readonly fileId: string | null } {
  const [lineKey = '', fileId] = key.split('#')
  return { lineKey, fileId: fileId ?? null }
}

/** The size files a line shows: each with the person it is of. */
export const sizeFilesOf = (line: Pick<OrdersSheetLine, 'sizeFile' | 'sizeFiles'>): NonNullable<OrdersSheetLine['sizeFiles']> => (line.sizeFiles?.length ? line.sizeFiles : line.sizeFile ? [{ ...line.sizeFile, of: null }] : [])

/**
 * owr-s5-f1011 (row 38, the lead's addition to P's select): a line that is not a catalogue line may also take words that are not in its
 * leather list — the select's last option "Other…" opens the cell for typing them (the door writes them as the line's colour words).
 */
export const takesWords = (line: Pick<OrdersSheetLine, 'kind'>): boolean => line.kind !== 'CATALOGUE'

/** The value of the leather select's "Other…" option (never a leather's name): the part opens the cell for words instead of writing it. */
export const OTHER_WORDS = '__other_words__'

/** A target as `act` + the order's key (split at the first colon: a key may hold more). */
export function parseTarget(target: string): { readonly act: string; readonly key: string } {
  const at = target.indexOf(':')
  return at < 0 ? { act: target, key: '' } : { act: target.slice(0, at), key: target.slice(at + 1) }
}

/**
 * The act column's main button: Confirm (office; "Fill the lines" on an empty one of ours) / Send… (customer) on a draft the person may, else Open. owr-s2-15 (prototype
 * sheet.js:91 `main = o.life === 'draft' ? … : Open›`): a Sent order's main button is Open, also in the office — its Confirm is the blue
 * "Confirm" chip in Waits · news (and the bulk band's Confirm).
 */
export function mainActOf(order: OrdersSheetOrder, kind: SheetKind): { readonly act: SheetAct; readonly primary: boolean } {
  if (kind === 'office' && order.life === 'DRAFT' && order.may.confirm) {
    if (order.lines.some((line) => line.product !== null || !!line.text?.trim())) return { act: 'confirm', primary: true }
    // Nothing is ordered on it yet, so there is nothing to confirm: ours waits for its lines, the customer's for the customer.
    return order.ours ? { act: 'addLine', primary: true } : { act: 'open', primary: false }
  }
  if (kind === 'portal' && order.life === 'DRAFT' && order.may.send) return { act: 'send', primary: true }
  return { act: 'open', primary: false }
}

/**
 * owb-of-wf2 (walk fix W5; prototype sheet.js sheetIdentity + core.js canEditOrder): the P row's "+" (Add a piece). The customer: on
 * its draft (as before; its server takes no line on a sent order). The office: on a draft and on a confirmed order it may change
 * (`editLines` DRAFT / AMEND: its Lines tab). owb-of-wf3 (the Owner 2026-11-30 "Follow the design": core.js:496
 * canEditOrder, the office adds to a draft, a sent or a confirmed order): and on a Sent order it may confirm — the same right
 * (orders.manage over it) the server's add-a-line on a sent order asks; the door is its Lines tab. Else none.
 */
export function addLineOf(order: Pick<OrdersSheetOrder, 'life' | 'may'>, kind: SheetKind): 'go' | null {
  if (order.life === 'WITHDRAWN') return null
  if (kind === 'portal') return order.may.editLines === 'DRAFT' ? 'go' : null
  if (order.may.editLines === 'DRAFT' || order.may.editLines === 'AMEND') return 'go'
  return order.life === 'SENT' && order.may.confirm ? 'go' : null
}

/** The order cell holds a whole number and two buttons beside it: "+" and the bin (an order the office is still writing). */
export const hasTwoButtons = (order: Pick<OrdersSheetOrder, 'number' | 'life' | 'may'>, kind: SheetKind): boolean =>
  order.number !== null && order.life === 'DRAFT' && order.may.deleteDraft && addLineOf(order, kind) === 'go'

/**
 * The customer's second button, the act cell's "x" (prototype sheet.js:91-92): a draft or a sent order — Withdraw (kept under
 * "Withdrawn") where the door may; after Confirm — ask the factory to cancel (once). The office has none. owr-s2-3 (P5, the S2 lead's
 * fix): the portal withdraws only a SENT request (the server has no Withdraw for a draft), so a draft's "x" stays away — its bin in the
 * order cell deletes it.
 */
export function sideActOf(order: OrdersSheetOrder, kind: SheetKind): SheetAct | null {
  if (kind !== 'portal') return null
  if ((order.life === 'DRAFT' || order.life === 'SENT') && order.may.withdraw) return 'withdraw'
  const cancelAsked = openAsksOf(order).some((ask) => ask.column === 'cancel')
  if ((order.life === 'CONFIRMED' || order.life === 'IN_PRODUCTION' || order.life === 'READY_TO_SHIP') && order.may.askCancel && !cancelAsked) return 'askCancel'
  return null
}

/** N16 (owner round 2026-12-17, Session 3): "Move to a step…" in the row's ⋯ — the office's sheet, an order its door says may move. */
export const stepOfferedOf = (order: Pick<OrdersSheetOrder, 'may'>, kind: SheetKind): boolean => kind === 'office' && order.may.step === true

/** N15 (Session 3 PR 2; picture 10): the mark in the row's ⋯ — "Mark as read" on a bold row, "Mark as not read" on any other; null: none here. */
export const markOfferedOf = (order: Pick<OrdersSheetOrder, 'may' | 'unread'>): 'read' | 'unread' | null => (order.may.mark !== true ? null : order.unread ? 'read' : 'unread')

/** N15: the rows drawn bold — the order's own row, never its pieces. */
export const isUnreadRow = (row: Pick<SheetRow, 'kind' | 'order'> | undefined): boolean => row?.kind === 'P' && row.order?.unread === true

/**
 * N15: the bulk band's two marks over the ticked rows — "Mark as read · 1" takes the bold ones, "Mark as not read · 2" the rest; a row with
 * no mark (a draft nobody sent) is in neither.
 */
export const markPlanOf = (orders: readonly Pick<OrdersSheetOrder, 'key' | 'may' | 'unread'>[], keys: readonly string[], unread: boolean): string[] =>
  orders.filter((order) => keys.includes(order.key) && markOfferedOf(order) === (unread ? 'unread' : 'read')).map((order) => order.key)

/** N16: the order as its FACTS say it (its pieces read this: a step set by hand moves the order's shown step only). */
export const factsOrderOf = (order: OrdersSheetOrder): OrdersSheetOrder => (order.byHand ? { ...order, life: order.byHand.factsLife, byHand: null } : order)

/**
 * owr-s2-3 (step 4; prototype ui.js lifeChip): the department an order in production works in now — its route's `now` step (the door's
 * departments); null: not in production, or no step is now (the life word says it). owr-s2-15 (look round 2, S2-2; prototype ui.js
 * lifeChip0 for both doors): the customer reads it too ("3 Patch & print") — the portal read sends the departments the customer may
 * read; a share level of "Status" sends none (shared-ask to the S2 server), and the life word stays.
 */
export function workNowOf(order: Pick<OrdersSheetOrder, 'life' | 'departments'>): number | null {
  if (order.life !== 'IN_PRODUCTION') return null
  return order.departments?.find((step) => step.state === 'now')?.no ?? null
}

/**
 * owr-s2-15 (look round 2, S2-4 "Where it is" on piece rows; prototype sheet.js:105): a piece row says where its work is while the order
 * has baskets in the work — in production and ready to ship (the order's chip: the department now, or "Ready to ship"); before the
 * print and after it left: "—".
 */
export const pieceShowsWhere = (order: Pick<OrdersSheetOrder, 'life'>): boolean => order.life === 'IN_PRODUCTION' || order.life === 'READY_TO_SHIP'

/**
 * owr-s2-15 (look round 2, S2-4 foot; prototype sheet.js:162 `S.log.reduce(max)` → "Live · last change 26/11 07:40"): the newest of the
 * rows' own last changes (an instant each, or none); null: none known (the foot then says "Live" only).
 */
export function lastChangeOf(times: ReadonlyArray<string | null | undefined>): string | null {
  let newest: string | null = null
  for (const at of times) if (at && !Number.isNaN(Date.parse(at)) && (newest === null || Date.parse(at) > Date.parse(newest))) newest = at
  return newest
}

/**
 * owr-s2-15 (look round 2, S2-4 / S2-3 phone cards; prototype office.js `card` has no date line, portal.js `due`): the line under a phone
 * card's department bar — the office: none; the customer: "Promised <day>", else "Wanted for <day>", else "No date yet" (a draft has
 * no promise yet: the date that IS there).
 */
export function cardDueOf(order: Pick<OrdersSheetOrder, 'life' | 'promised' | 'wantedFor'>, kind: SheetKind): { readonly kind: 'promised' | 'wanted'; readonly day: string } | { readonly kind: 'none' } | null {
  if (kind !== 'portal') return null
  if (order.promised && order.life !== 'DRAFT' && order.life !== 'SENT') return { kind: 'promised', day: order.promised }
  if (order.wantedFor) return { kind: 'wanted', day: order.wantedFor }
  return { kind: 'none' }
}

// ---- the department of an order in production (its stage): Today's pieces by department (areas/home/today/orders-now) -------------

/** Today's production stages (the order read's `where.stage`) and the fixed department each one is in. */
const STAGE_DEPARTMENT: Readonly<Record<string, number>> = Object.freeze({ PREPARING: 1, CUTTING: 2, SEWING: 4, QUALITY: 5, READY: 6 })

/** The fixed department number an order is in now (its stage), or null: not started, done, or a stage this map does not know. */
export function departmentNoOf(order: Pick<OrdersSheetOrder, 'life' | 'where'>): number | null {
  if (order.life !== 'IN_PRODUCTION' || !order.where?.stage) return null
  return STAGE_DEPARTMENT[order.where.stage] ?? null
}

// ---- autosave ------------------------------------------------------------------------------------------------------------------

/** The autosave's state in the toolbar: "Autosave on" · "Saving…" · "Saved" · "Asked" · the refusal's words. */
export type SaveState = { readonly kind: 'idle' } | { readonly kind: 'saving' } | { readonly kind: 'saved' } | { readonly kind: 'asked' } | { readonly kind: 'refused'; readonly words: string }

export function saveStateOf(answer: SheetCommitAnswer): SaveState {
  if (answer.kind === 'SAVED') return { kind: 'saved' }
  if (answer.kind === 'ASKED') return { kind: 'asked' }
  if (answer.kind === 'REFUSED') return { kind: 'refused', words: answer.words }
  return { kind: 'idle' }
}

/** The keys of the sheet (their words are `part.keys.<id>`): in the footer's ONE information icon, nowhere else. */
export const SHEET_KEYS: ReadonlyArray<{ readonly keys: readonly string[]; readonly id: string }> = Object.freeze([
  { keys: ['↑', '↓', '←', '→'], id: 'arrows' },
  { keys: ['↵'], id: 'enter' },
  { keys: ['Tab'], id: 'tab' },
  { keys: ['Esc'], id: 'esc' },
  { keys: ['Space'], id: 'select' },
  { keys: ['⇧', 'click'], id: 'range' },
])

/** The part's phone form below this width (its own room, never the window): cards, never the grid. */
export const PHONE_BELOW_PX = 640
export const isPhoneRoom = (width: number): boolean => width > 0 && width < PHONE_BELOW_PX

// ---- owr-s2-3 (P13, P14): the Sizes cell as typed ------------------------------------------------------------------------------

/** One size and its pieces ("50 × 2"). */
export interface SizeCell {
  readonly size: string
  readonly quantity: number
}

/**
 * Sizes as typed ("48:2 50:3", "48 × 2 · 50 × 3", "XL x 1") → pieces by size; null: it does not read as sizes. owr-s2-3: moved here
 * from the office's door (areas/sales/orders/list/office-sheet/map.ts, which re-exports it): ONE reading of the Sizes cell, both doors.
 */
export function sizesFromText(text: string): SizeCell[] | null {
  const source = text.trim()
  if (source === '') return []
  const parts = source
    .replace(/\s*[×:]\s*/g, ':')
    .replace(/\s+x\s+/gi, ':')
    .split(/[\s·,;]+/)
    .filter(Boolean)
  const out = new Map<string, number>()
  for (const part of parts) {
    const found = /^(.+):(\d+)$/.exec(part)
    if (!found) return null
    const quantity = Number(found[2])
    if (quantity > 0) out.set(found[1]!, (out.get(found[1]!) ?? 0) + quantity)
  }
  return out.size > 0 ? [...out].map(([size, quantity]) => ({ size, quantity })) : null
}

/**
 * A change ask's cells (the server's body: the pieces wanted per size; 0 drops a size): the sizes typed, and every size the line had
 * that the typing left out at 0. null: the line's sizes now are not readable as sizes (the ask goes through the order's Ask window).
 */
export function askCellsOf(now: string | null, typed: readonly SizeCell[]): SizeCell[] | null {
  const before = sizesFromText(now ?? '')
  if (before === null) return null
  return [...typed, ...before.filter((cell) => !typed.some((entry) => entry.size === cell.size)).map((cell) => ({ size: cell.size, quantity: 0 }))]
}

/** Pieces typed on a line of ONE size → that size's new pieces; several sizes (or none readable): null (type the sizes instead). */
export function onePieceCellOf(now: string | null, pieces: number): SizeCell | null {
  const before = sizesFromText(now ?? '')
  return before !== null && before.length === 1 ? { size: before[0]!.size, quantity: pieces } : null
}

// ---- owr-s2-40 (plan.md § 3 D3 a): a read's front + back pair as the part's -------------------------------------------------------
/** One side as both doors' reads answer it (the server's `{ small }`; its address already through `browserAddress`); null: none. */
type ReadPairSide = { readonly small: { readonly url: string } | null } | null | undefined

/**
 * A read's pair (office GET /sales/orders/sheet `pictures`, portal GET /portal/sales-orders/sheet `pictures` — a line's and a row's) as
 * the part's: each side's small address (a side with no preview yet: null). Neither side: null — the one picture as before.
 */
export function sheetPairOf(pictures: { readonly front?: ReadPairSide; readonly back?: ReadPairSide } | null | undefined): SheetPair | null {
  const front = pictures?.front?.small?.url ?? null
  const back = pictures?.back?.small?.url ?? null
  return front || back ? { front, back } : null
}
