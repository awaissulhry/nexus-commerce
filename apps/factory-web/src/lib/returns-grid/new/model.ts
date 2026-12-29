import { AMOUNT_LIMITS } from '@nexus/factory-domain/sales/returns/amounts'
import { CASE_LIMITS } from '@nexus/factory-domain/sales/portal-returns/rules'
import { RETURN_LIMITS } from '@nexus/factory-domain/sales/returns/rules'
import type { Door, ReasonOption, Wish, Words } from '../model'
import { sized } from '../../size'

/**
 * s4 (N29) — "New return or claim", the pure part, both doors: the draft (one row = one item and size with its own reason, words and
 * photos, or a FREE row in the person's own words; two garments of one size with two faults are two rows), what a cell may hold, what is sent and what still follows Send (the amounts, the photos). The draft stays in this browser until
 * Send or Discard (Q1 = A, ./keeper.ts); an empty row is never in it, so it is never sent. Pure: no fetch, no React.
 *
 * MONEY: an amount is an integer in minor units and only there with the price right. BRAND WALL: the portal's items are its own party's,
 * named by the customer's own order number ("Your order 13").
 */

/** One delivered item that may come back, the same shape for both doors. */
export interface DeliveredItem {
  readonly key: string
  readonly invoiceLineId: string | null
  readonly salesOrderLineId: string | null
  readonly size: string | null
  /** "Touring jacket, black". */
  readonly description: string
  readonly order: { readonly id: string; readonly label: Words } | null
  /** Pieces that may still come back; 0: all of them are asked already (grey, not picked). */
  readonly canReturn: number
  readonly deliveredOn: string | null
  /** Delivered outside the return window (the policy's words, English): the window says so in its own words, never a stop. */
  readonly warning: string | null
}

/** A photo or a file picked for the draft; its bytes live in the keeper under `id`. */
export interface DraftFile {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly size: number
}

export type DraftItem =
  | { readonly kind: 'SOLD'; readonly item: DeliveredItem }
  | { readonly kind: 'FREE'; readonly words: string }

export interface DraftRow {
  readonly key: string
  /** null: something else was typed first; the row asks for its item before Send. */
  readonly item: DraftItem | null
  readonly pieces: number | null
  readonly reason: string | null
  readonly note: string
  /** null = "Let us decide". */
  readonly wish: Wish | null
  readonly amount: number | null
  readonly photos: readonly DraftFile[]
}

/** What already happened after a press on Send: a page closed half way goes on from here, and nothing is sent twice. */
export interface SentSoFar {
  readonly id: string
  readonly number: string
  /** The new row of each draft row (`DraftRow.key` → line id). */
  readonly lineOf: Readonly<Record<string, string>>
  /** The rows whose amount arrived, the files that arrived (`DraftFile.id`). */
  readonly amounts: readonly string[]
  readonly files: readonly string[]
}

export interface ReturnDraft {
  /** The office picks the customer first; null on the portal (it is the customer). */
  readonly customer: { readonly id: string; readonly name: string } | null
  readonly yourRef: string
  readonly message: string
  readonly files: readonly DraftFile[]
  readonly rows: readonly DraftRow[]
  /**
   * A Send on its way: its body and its one Idempotency-Key, kept before the call and gone with the first answer. Still here: the answer never
   * came, and the case may be made. Then nothing in the draft changes (`unanswered`) and Send sends this body with this key again.
   */
  readonly sendKey: { readonly body: string; readonly key: string } | null
  readonly sent: SentSoFar | null
}

export const BLANK_DRAFT: ReturnDraft = Object.freeze({ customer: null, yourRef: '', message: '', files: [], rows: [], sendKey: null, sent: null })
export const blankRow = (key: string): DraftRow => ({ key, item: null, pieces: null, reason: null, note: '', wish: null, amount: null, photos: [] })

export const NEW_LIMITS = Object.freeze({
  rows: RETURN_LIMITS.lines,
  words: RETURN_LIMITS.description,
  note: RETURN_LIMITS.reasonNote,
  ref: RETURN_LIMITS.customerRef,
  message: CASE_LIMITS.note,
  /** The office's message goes to the return's internal note. */
  internal: RETURN_LIMITS.internalNote,
  photos: CASE_LIMITS.photos,
  photoBytes: 15 * 1024 * 1024,
  amount: AMOUNT_LIMITS.amount,
})

/** The last Send had no answer: the case may be made, so a changed draft could make a second one. */
export const unanswered = (draft: ReturnDraft): boolean => draft.sent === null && draft.sendKey !== null
/** "Change the draft": an unanswered Send's key goes, so the next Send is a new one. A case that is made stays as it is. */
export const reopened = (draft: ReturnDraft): ReturnDraft => (unanswered(draft) ? { ...draft, sendKey: null } : draft)
/** The draft changes no more here: a Send without its answer, or a case that is made. */
export const draftStands = (draft: ReturnDraft): boolean => draft.sent !== null || draft.sendKey !== null

/** The draft holds work: Close keeps it, Discard asks once. */
export const draftHasWork = (draft: ReturnDraft): boolean => draft.rows.some(rowHasWork) || draft.yourRef.trim() !== '' || draft.message.trim() !== '' || draft.files.length > 0
export const rowHasWork = (row: DraftRow): boolean => row.item !== null || row.pieces !== null || row.reason !== null || row.note.trim() !== '' || row.wish !== null || row.amount !== null || row.photos.length > 0

// ---- one cell --------------------------------------------------------------------------------------------------------------------------

export type NewColumn = 'item' | 'reason' | 'wish' | 'note' | 'pieces' | 'amount'

/** What a cell holds next; `item: null` empties it. */
export type CellChange =
  | { readonly column: 'item'; readonly item: DraftItem | null }
  | { readonly column: 'reason'; readonly code: string | null }
  | { readonly column: 'wish'; readonly wish: Wish | null }
  | { readonly column: 'note'; readonly text: string }
  | { readonly column: 'pieces'; readonly pieces: number | null }
  | { readonly column: 'amount'; readonly amount: number | null }

/** A refusal as a key of the sheet's words (`returns-grid.json` `new.refused.*`) with its values. */
export interface Refusal {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}
const no = (key: string, params?: Refusal['params']): Refusal => (params ? { key, params } : { key })

const holds = (row: DraftRow, itemKey: string): boolean => row.item?.kind === 'SOLD' && row.item.item.key === itemKey
/** The pieces the OTHER rows of the draft take of an item. */
export const piecesElsewhere = (rows: readonly DraftRow[], rowKey: string | null, itemKey: string): number =>
  rows.reduce((sum, row) => sum + (row.key !== rowKey && holds(row, itemKey) ? (row.pieces ?? 0) : 0), 0)
/** The row that can give a piece of an item to another row: the last other one with more than one. */
const giverOf = (rows: readonly DraftRow[], rowKey: string, itemKey: string): DraftRow | undefined => rows.filter((row) => row.key !== rowKey && holds(row, itemKey) && (row.pieces ?? 0) > 1).at(-1)

/** Every piece of an item is in other rows, and one of them has more than one: a piece comes over to the row that picks it. */
export const comesOver = (rows: readonly DraftRow[], rowKey: string, item: DeliveredItem): boolean => item.canReturn <= piecesElsewhere(rows, rowKey, item.key) && !!giverOf(rows, rowKey, item.key)

/** Why a row does not take this, or null. An item may stand in several rows, together never above what may come back (the server's rule). */
export function refusalOfChange(rows: readonly DraftRow[], rowKey: string, change: CellChange): Refusal | null {
  const row = rows.find((entry) => entry.key === rowKey)
  if (change.column === 'item') {
    if (change.item === null) return null
    if (change.item.kind === 'FREE') return change.item.words.trim().length > NEW_LIMITS.words ? no('refused.long', { max: NEW_LIMITS.words }) : null
    const { item } = change.item
    if (item.canReturn < 1) return no('refused.asked')
    if (item.canReturn > piecesElsewhere(rows, rowKey, item.key) || giverOf(rows, rowKey, item.key)) return null
    return no('refused.twin', { row: rows.findIndex((entry) => entry.key !== rowKey && holds(entry, item.key)) + 1 })
  }
  if (change.column === 'note') return change.text.trim().length > NEW_LIMITS.note ? no('refused.long', { max: NEW_LIMITS.note }) : null
  if (change.column === 'pieces') {
    if (change.pieces === null) return null
    if (!Number.isInteger(change.pieces) || change.pieces < 1) return no('refused.pieces')
    return row ? abovePieces(rows, { ...row, pieces: change.pieces }) : null
  }
  if (change.column === 'amount') return change.amount !== null && (change.amount < 0 || change.amount > NEW_LIMITS.amount) ? no('refused.amount') : null
  return null
}

/** More pieces than may come back, counted with the other rows of the same item. */
function abovePieces(rows: readonly DraftRow[], row: DraftRow): Refusal | null {
  if (row.item?.kind !== 'SOLD' || row.pieces === null) return null
  const { key, canReturn } = row.item.item
  const elsewhere = piecesElsewhere(rows, row.key, key)
  if (row.pieces + elsewhere <= canReturn) return null
  return elsewhere === 0 ? no('refused.most', { count: canReturn }) : no('refused.mostHere', { count: canReturn, others: elsewhere })
}

/** The row with the change. An item picked or named starts with one piece; an item with fewer pieces left cuts what was typed. */
export function changedRow(row: DraftRow, change: CellChange): DraftRow {
  switch (change.column) {
    case 'item': {
      if (change.item === null) return { ...row, item: null }
      const pieces = row.pieces ?? 1
      if (change.item.kind === 'FREE') return { ...row, item: { kind: 'FREE', words: change.item.words.trim() }, pieces }
      return { ...row, item: change.item, pieces: Math.min(pieces, Math.max(1, change.item.item.canReturn)) }
    }
    case 'reason':
      return { ...row, reason: change.code }
    case 'wish':
      return { ...row, wish: change.wish }
    case 'note':
      return { ...row, note: change.text }
    case 'pieces':
      return { ...row, pieces: change.pieces }
    case 'amount':
      return { ...row, amount: change.amount }
  }
}

/** One row written (an empty row of the grid: `rowKey` is new and it joins at the end); a row left with nothing in it goes. */
export function withRow(draft: ReturnDraft, rowKey: string, changes: readonly CellChange[]): ReturnDraft {
  const before = draft.rows.find((row) => row.key === rowKey)
  const after = changes.reduce(changedRow, before ?? blankRow(rowKey))
  if (!rowHasWork(after)) return { ...draft, rows: draft.rows.filter((row) => row.key !== rowKey) }
  const rows = before ? draft.rows.map((row) => (row.key === rowKey ? after : row)) : [...draft.rows, after]
  return { ...draft, rows: changes.some((change) => change.column === 'item') ? shared(rows, rowKey) : rows }
}

/**
 * An item that stands in another row already: this row takes what is left of its pieces; with none left, one piece comes over from the row
 * that has more than one ("two jackets" becomes one and one, each with its own reason, words and photos).
 */
function shared(rows: readonly DraftRow[], rowKey: string): DraftRow[] {
  const row = rows.find((entry) => entry.key === rowKey)
  if (row?.item?.kind !== 'SOLD') return [...rows]
  const { key, canReturn } = row.item.item
  const elsewhere = piecesElsewhere(rows, rowKey, key)
  if (elsewhere === 0) return [...rows]
  const left = canReturn - elsewhere
  const giver = left < 1 ? giverOf(rows, rowKey, key) : undefined
  const pieces = Math.max(1, Math.min(row.pieces ?? 1, left))
  return rows.map((entry) => (entry.key === rowKey ? { ...entry, pieces } : entry.key === giver?.key ? { ...entry, pieces: entry.pieces! - 1 } : entry))
}

/**
 * "Copy row", put right under it: a free row's copy is a whole row; a sold item's copy is one more garment of it (a piece still left, else
 * one of the row's own pieces), and asks for its own item only when there is no second piece. The photos stay with the first.
 */
export function withCopy(draft: ReturnDraft, rowKey: string, key: string): ReturnDraft {
  const row = draft.rows.find((entry) => entry.key === rowKey)
  if (!row || draft.rows.length >= NEW_LIMITS.rows) return draft
  if (row.item?.kind !== 'SOLD') return withRowAfter(draft, rowKey, { ...row, key, photos: [] })
  const next = { ...row, key, photos: [], amount: null, pieces: 1 }
  if (standsIn(row.item.item, draft.rows, null).left > 0) return withRowAfter(draft, rowKey, next)
  if ((row.pieces ?? 0) < 2) return withRowAfter(draft, rowKey, { ...next, item: null })
  return withRowAfter({ ...draft, rows: draft.rows.map((entry) => (entry.key === rowKey ? { ...entry, pieces: entry.pieces! - 1 } : entry)) }, rowKey, next)
}

export const withRowAfter = (draft: ReturnDraft, afterKey: string, row: DraftRow): ReturnDraft => {
  const at = draft.rows.findIndex((entry) => entry.key === afterKey)
  return { ...draft, rows: at < 0 ? [...draft.rows, row] : [...draft.rows.slice(0, at + 1), row, ...draft.rows.slice(at + 1)] }
}
export const withoutRow = (draft: ReturnDraft, key: string): ReturnDraft => ({ ...draft, rows: draft.rows.filter((row) => row.key !== key) })

/**
 * The office picks another customer: a sold item is the first customer's, so every sold row loses it (brand wall) and asks for a new one;
 * its reason, note, wish and photos stay. Free rows stay whole, but an amount was the first customer's: it goes.
 */
export function withCustomer(draft: ReturnDraft, customer: ReturnDraft['customer']): ReturnDraft {
  if (draft.customer?.id === customer?.id) return draft
  return { ...draft, customer, rows: draft.rows.map((row) => ({ ...row, item: row.item?.kind === 'SOLD' ? null : row.item, amount: null })).filter(rowHasWork) }
}

/** Every file of the draft (the case's own, then the rows'): whose bytes the keeper holds. */
export const filesOf = (draft: ReturnDraft): readonly DraftFile[] => [...draft.files, ...draft.rows.flatMap((row) => row.photos)]

/** A photo on a row, or on the whole case (`rowKey` null). */
export function withFiles(draft: ReturnDraft, rowKey: string | null, files: readonly DraftFile[]): ReturnDraft {
  if (files.length === 0) return draft
  if (rowKey === null) return { ...draft, files: [...draft.files, ...files] }
  const row = draft.rows.find((entry) => entry.key === rowKey) ?? blankRow(rowKey)
  const after = { ...row, photos: [...row.photos, ...files] }
  return { ...draft, rows: draft.rows.some((entry) => entry.key === rowKey) ? draft.rows.map((entry) => (entry.key === rowKey ? after : entry)) : [...draft.rows, after] }
}
export const withoutFile = (draft: ReturnDraft, fileId: string): ReturnDraft => ({
  ...draft,
  files: draft.files.filter((file) => file.id !== fileId),
  rows: draft.rows.map((row) => (row.photos.some((file) => file.id === fileId) ? { ...row, photos: row.photos.filter((file) => file.id !== fileId) } : row)).filter(rowHasWork),
})

// ---- "Add from orders…" ------------------------------------------------------------------------------------------------------------------

/** The delivered items by order, the read's order kept: `takenBy` the first row of the draft that holds it, `left` the pieces no row has. */
export interface OrderGroup {
  readonly key: string
  readonly label: Words | null
  readonly items: readonly { readonly item: DeliveredItem; readonly takenBy: number | null; readonly left: number; readonly free: boolean }[]
}

/** Where an item stands among the other rows: the first of them (1, 2, …), and the pieces none of them has. */
export function standsIn(item: DeliveredItem, rows: readonly DraftRow[], rowKey: string | null): { readonly takenBy: number | null; readonly left: number } {
  const at = rows.findIndex((row) => row.key !== rowKey && holds(row, item.key))
  return { takenBy: at < 0 ? null : at + 1, left: Math.max(0, item.canReturn - piecesElsewhere(rows, rowKey, item.key)) }
}

export function orderGroupsOf(items: readonly DeliveredItem[], rows: readonly DraftRow[], q: string): OrderGroup[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (item: DeliveredItem) => {
    const text = [item.description, item.size, sized(item.size), item.order?.label.en, item.order?.label.it].filter(Boolean).join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  }
  const groups = new Map<string, { label: Words | null; items: { item: DeliveredItem; takenBy: number | null; left: number; free: boolean }[] }>()
  for (const item of items) {
    if (!matches(item)) continue
    const key = item.order?.id ?? ''
    const group = groups.get(key) ?? { label: item.order?.label ?? null, items: [] }
    const { takenBy, left } = standsIn(item, rows, null)
    group.items.push({ item, takenBy, left, free: left > 0 })
    groups.set(key, group)
  }
  return [...groups].map(([key, group]) => ({ key, ...group }))
}

/**
 * Opened from an order (`?start=…&order=…`): does "Add from orders" open by itself, once what was delivered is read? `items` null:
 * the read failed. The order has delivered items: yes, its search holds the order's name. Nothing of that order delivered: no,
 * the window opens alone and its first row is ready for the person's own words (fewer taps, no picker on nothing). A failed read:
 * yes, with an empty search: the picker says it could not read and reads again.
 */
export function seededPickOf(items: readonly DeliveredItem[] | null, orderId: string): { readonly label: Words | null } | null {
  if (items === null) return { label: null }
  const label = items.find((item) => item.order?.id === orderId)?.order?.label
  return label ? { label } : null
}

/** The ticked items as rows at the end, all their pieces that no row has yet; one with nothing left stays out. */
export function withItems(draft: ReturnDraft, picked: readonly DeliveredItem[], mint: () => string): ReturnDraft {
  const leftOf = (item: DeliveredItem): number => standsIn(item, draft.rows, null).left
  const fresh = picked.filter((item) => leftOf(item) > 0).slice(0, Math.max(0, NEW_LIMITS.rows - draft.rows.length))
  return { ...draft, rows: [...draft.rows, ...fresh.map((item): DraftRow => ({ ...blankRow(mint()), item: { kind: 'SOLD', item }, pieces: leftOf(item) }))] }
}

/** A draft opened again: each sold row takes its item as it is delivered now (fewer pieces may be left); one no longer offered keeps its words. */
export const refreshed = (draft: ReturnDraft, items: readonly DeliveredItem[]): ReturnDraft => {
  const byKey = new Map(items.map((item) => [item.key, item]))
  return {
    ...draft,
    rows: draft.rows.map((row) => {
      const now = row.item?.kind === 'SOLD' ? byKey.get(row.item.item.key) : undefined
      return now ? { ...row, item: { kind: 'SOLD', item: now } } : row
    }),
  }
}

// ---- Send ------------------------------------------------------------------------------------------------------------------------------------

/** What a row still needs before it can go, by its cell; none: it goes. `rows`: the draft's, so rows of one item are counted together. */
export function rowNeeds(row: DraftRow, reasons: readonly ReasonOption[] | null, rows: readonly DraftRow[] = [row]): readonly { readonly column: NewColumn; readonly refusal: Refusal }[] {
  const needs: { column: NewColumn; refusal: Refusal }[] = []
  if (row.item === null || (row.item.kind === 'FREE' && row.item.words.trim() === '')) needs.push({ column: 'item', refusal: no('needs.item') })
  if (row.item?.kind === 'SOLD' && row.item.item.canReturn < 1) needs.push({ column: 'item', refusal: no('refused.asked') })
  if (row.pieces === null) needs.push({ column: 'pieces', refusal: no('needs.pieces') })
  else if (row.item?.kind !== 'SOLD' || row.item.item.canReturn > 0) needs.push(...[abovePieces(rows, row)].flatMap((refusal) => (refusal ? [{ column: 'pieces' as const, refusal }] : [])))
  if (row.reason === null) needs.push({ column: 'reason', refusal: no('needs.reason') })
  else if (row.note.trim() === '' && reasons?.find((reason) => reason.code === row.reason)?.needsNote) needs.push({ column: 'note', refusal: no('needs.note') })
  return needs
}

/** Why Send waits, or null: no row, a row that needs something, the office's customer, words too long. */
export function sendHeld(door: Door, draft: ReturnDraft, reasons: readonly ReasonOption[] | null): Refusal | null {
  if (door === 'office' && draft.customer === null) return no('needs.customer')
  if (draft.rows.length === 0) return no('needs.row')
  if (draft.yourRef.trim().length > NEW_LIMITS.ref) return no('refused.longRef', { max: NEW_LIMITS.ref })
  const most = door === 'office' ? NEW_LIMITS.internal : NEW_LIMITS.message
  if (draft.message.trim().length > most) return no('refused.longMessage', { max: most })
  const open = draft.rows.flatMap((row, index) => (rowNeeds(row, reasons, draft.rows).length > 0 ? [index + 1] : []))
  if (open.length > 0) return no('needs.rows', { count: open.length, rows: open.slice(0, 5).join(', ') })
  return null
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim())

/** One row as the server takes it: a sold item by its line, a free row by its words. */
export function lineBodyOf(row: DraftRow): Readonly<Record<string, unknown>> {
  const common = { quantity: row.pieces ?? 1, reasonCode: row.reason ?? '', reasonNote: orNull(row.note), wish: row.wish }
  if (row.item?.kind === 'SOLD') {
    const { invoiceLineId, salesOrderLineId, size } = row.item.item
    return { kind: 'SOLD', ...(invoiceLineId ? { invoiceLineId } : { salesOrderLineId, size }), ...common }
  }
  return { kind: 'FREE', description: row.item?.words.trim() ?? '', ...common }
}

/** POST /portal/returns, or the office's POST /sales/returns: the draft's rows in their order. */
export function createBodyOf(door: Door, draft: ReturnDraft, companyId: string | null): Readonly<Record<string, unknown>> {
  const lines = draft.rows.map(lineBodyOf)
  if (door === 'portal') return { lines, customerRef: orNull(draft.yourRef), note: orNull(draft.message) }
  return { companyId, partyId: draft.customer?.id ?? null, customerRef: orNull(draft.yourRef), internalNote: orNull(draft.message), lines }
}

/** What follows the new case: each amount and each file not there yet, in the rows' order. */
export type Step = { readonly kind: 'amount'; readonly row: DraftRow; readonly lineId: string; readonly amount: number } | { readonly kind: 'file'; readonly file: DraftFile; readonly lineId: string | null }

export function stepsAfter(draft: ReturnDraft): Step[] {
  const { sent } = draft
  if (sent === null) return []
  const files = (given: readonly DraftFile[], lineId: string | null): Step[] => given.filter((file) => !sent.files.includes(file.id)).map((file) => ({ kind: 'file', file, lineId }))
  return [
    ...files(draft.files, null),
    ...draft.rows.flatMap((row): Step[] => {
      const lineId = sent.lineOf[row.key]
      if (lineId === undefined) return []
      return [...(row.amount !== null && !sent.amounts.includes(row.key) ? [{ kind: 'amount', row, lineId, amount: row.amount } satisfies Step] : []), ...files(row.photos, lineId)]
    }),
  ]
}

// ---- the files -----------------------------------------------------------------------------------------------------------------------------

/** What a photo picker offers: the ends of the names, because the window's "accepts …" line reads them out (as the portal's own photo window). */
export const PHOTO_ACCEPT = '.jpg,.jpeg,.png,.webp,.heic'
const PHOTO = /^image\/(jpe?g|png|webp|heic)$/i
const PHOTO_NAME = /\.(jpe?g|png|webp|heic)$/i
/** The photo's type as the store takes it (a phone may send none for a HEIC). */
export const photoTypeOf = (file: { readonly name: string; readonly type: string }): string | null => {
  if (PHOTO.test(file.type)) return file.type.toLowerCase().replace('image/jpg', 'image/jpeg')
  if (file.type !== '' || !PHOTO_NAME.test(file.name)) return null
  const end = file.name.split('.').pop()!.toLowerCase()
  return `image/${end === 'jpg' ? 'jpeg' : end}`
}
/** Why a picked photo does not go on a row, or null. */
export function photoRefusal(file: { readonly name: string; readonly type: string; readonly size: number }, held: number): Refusal | null {
  if (held >= NEW_LIMITS.photos) return no('refused.photosFull', { max: NEW_LIMITS.photos })
  if (photoTypeOf(file) === null) return no('refused.photoKind', { name: file.name })
  return file.size > NEW_LIMITS.photoBytes ? no('refused.photoBig', { name: file.name }) : null
}

// ---- a refused Send --------------------------------------------------------------------------------------------------------------------------

const CELL_OF: Readonly<Record<string, NewColumn>> = { quantity: 'pieces', reasonCode: 'reason', reasonNote: 'note', description: 'item', invoiceLineId: 'item', salesOrderLineId: 'item', size: 'item', wish: 'wish' }

/** The rows a refused create names (`body/lines/2/quantity`), by row key with their first cell: the window marks them. */
export function refusedRows(issues: readonly { readonly path: string }[], rows: readonly DraftRow[]): ReadonlyMap<string, NewColumn> {
  const out = new Map<string, NewColumn>()
  for (const issue of issues) {
    const found = /^\/?body\/lines\/(\d+)(?:\/(\w+))?/.exec(issue.path)
    const row = found ? rows[Number(found[1])] : undefined
    if (row && !out.has(row.key)) out.set(row.key, CELL_OF[found![2] ?? ''] ?? 'item')
  }
  return out
}
