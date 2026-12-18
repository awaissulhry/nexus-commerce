import { AMOUNT_LIMITS } from '@nexus/factory-domain/sales/returns/amounts'
import { CASE_LIMITS } from '@nexus/factory-domain/sales/portal-returns/rules'
import { RETURN_LIMITS } from '@nexus/factory-domain/sales/returns/rules'
import type { Door, ReasonOption, Wish, Words } from '../model'

/**
 * s4 (N29) — "New return or claim", the pure part, both doors: the draft (one row = one item and size, or a FREE row in the person's own
 * words), what a cell may hold, what is sent and what still follows Send (the amounts, the photos). The draft stays in this browser until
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

/** Why a row does not take this, or null. One row per item and size (the server's rule): the other row is named. */
export function refusalOfChange(rows: readonly DraftRow[], rowKey: string, change: CellChange): Refusal | null {
  const row = rows.find((entry) => entry.key === rowKey)
  if (change.column === 'item') {
    if (change.item === null) return null
    if (change.item.kind === 'FREE') return change.item.words.trim().length > NEW_LIMITS.words ? no('refused.long', { max: NEW_LIMITS.words }) : null
    const { item } = change.item
    const twin = rows.findIndex((entry) => entry.key !== rowKey && entry.item?.kind === 'SOLD' && entry.item.item.key === item.key)
    if (twin >= 0) return no('refused.twin', { row: twin + 1 })
    return item.canReturn < 1 ? no('refused.asked') : null
  }
  if (change.column === 'note') return change.text.trim().length > NEW_LIMITS.note ? no('refused.long', { max: NEW_LIMITS.note }) : null
  if (change.column === 'pieces') {
    if (change.pieces === null) return null
    if (!Number.isInteger(change.pieces) || change.pieces < 1) return no('refused.pieces')
    const most = row?.item?.kind === 'SOLD' ? row.item.item.canReturn : null
    return most !== null && change.pieces > most ? no('refused.most', { count: most }) : null
  }
  if (change.column === 'amount') return change.amount !== null && (change.amount < 0 || change.amount > NEW_LIMITS.amount) ? no('refused.amount') : null
  return null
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
  return { ...draft, rows: before ? draft.rows.map((row) => (row.key === rowKey ? after : row)) : [...draft.rows, after] }
}

/** "Copy row": a free row's copy is a whole row; a sold item stands once in a draft, so its copy asks for its own item. The photos stay. */
export function copiedRow(row: DraftRow, key: string): DraftRow {
  return { ...row, key, item: row.item?.kind === 'FREE' ? row.item : null, photos: [], amount: row.item?.kind === 'FREE' ? row.amount : null }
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

/** The delivered items by order, the read's order kept; `taken`: the row of the draft that holds an item already. */
export interface OrderGroup {
  readonly key: string
  readonly label: Words | null
  readonly items: readonly { readonly item: DeliveredItem; readonly takenBy: number | null; readonly free: boolean }[]
}

export function orderGroupsOf(items: readonly DeliveredItem[], rows: readonly DraftRow[], q: string): OrderGroup[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (item: DeliveredItem) => {
    const text = [item.description, item.size, item.order?.label.en, item.order?.label.it].filter(Boolean).join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  }
  const rowOf = new Map(rows.flatMap((row, index) => (row.item?.kind === 'SOLD' ? [[row.item.item.key, index + 1] as const] : [])))
  const groups = new Map<string, { label: Words | null; items: { item: DeliveredItem; takenBy: number | null; free: boolean }[] }>()
  for (const item of items) {
    if (!matches(item)) continue
    const key = item.order?.id ?? ''
    const group = groups.get(key) ?? { label: item.order?.label ?? null, items: [] }
    const takenBy = rowOf.get(item.key) ?? null
    group.items.push({ item, takenBy, free: takenBy === null && item.canReturn > 0 })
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

/** The ticked items as rows at the end, all their pieces that may come back; an item in the draft already and one with nothing left stay out. */
export function withItems(draft: ReturnDraft, picked: readonly DeliveredItem[], mint: () => string): ReturnDraft {
  const held = new Set(draft.rows.flatMap((row) => (row.item?.kind === 'SOLD' ? [row.item.item.key] : [])))
  const fresh = picked.filter((item) => item.canReturn > 0 && !held.has(item.key)).slice(0, Math.max(0, NEW_LIMITS.rows - draft.rows.length))
  return { ...draft, rows: [...draft.rows, ...fresh.map((item): DraftRow => ({ ...blankRow(mint()), item: { kind: 'SOLD', item }, pieces: item.canReturn }))] }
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

/** What a row still needs before it can go, by its cell; none: it goes. */
export function rowNeeds(row: DraftRow, reasons: readonly ReasonOption[] | null): readonly { readonly column: NewColumn; readonly refusal: Refusal }[] {
  const needs: { column: NewColumn; refusal: Refusal }[] = []
  if (row.item === null || (row.item.kind === 'FREE' && row.item.words.trim() === '')) needs.push({ column: 'item', refusal: no('needs.item') })
  if (row.item?.kind === 'SOLD' && row.item.item.canReturn < 1) needs.push({ column: 'item', refusal: no('refused.asked') })
  if (row.pieces === null) needs.push({ column: 'pieces', refusal: no('needs.pieces') })
  else if (row.item?.kind === 'SOLD' && row.item.item.canReturn > 0 && row.pieces > row.item.item.canReturn) needs.push({ column: 'pieces', refusal: no('refused.most', { count: row.item.item.canReturn }) })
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
  const open = draft.rows.flatMap((row, index) => (rowNeeds(row, reasons).length > 0 ? [index + 1] : []))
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
