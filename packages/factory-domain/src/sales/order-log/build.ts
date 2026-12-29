import { DRAWING_PAGES_ACTION } from '../../production/print-start/pages'
import { isDesignerShareWhat, type DesignerShareWhat } from '../../brand-privacy/rules'
import { orderLifeOf, type OrderLife } from '../order-life'
import { REFUSE_BACK_ACTION } from '../orders/end-back'
import type { SalesOrderStatus } from '../orders/orders'
import type { RequestStatus } from '../portal-ordering/rules'
import { ACTION_ICONS, actionFaceOf, customerMayRead, PICTURE_SET_ACTION, STEP_ACTIONS, whoFaceOf, type FaceGate, type LogAudience, type LogDoor, type OrderLogAction, type WhoOfRow } from './faces'
import { DESIGNERS_SHARE_ACTION, DESIGNERS_STOP_ACTION } from './faces' // N22
import { QUESTION_RECORD, questionActOf, questionIdOf, type LogQuestion } from './questions'
import type { FloorReaders } from './faces'
import { AMEND_ACTION, CHARGE_ADDED_ACTION, LINES_CLOSED_ACTION, LINES_REOPENED_ACTION } from './faces'
import { FILE_ASK_ACCEPT_ACTION, FILE_ASK_ACTION, FILE_ASK_AGAIN_ACTION, FILE_ASK_ANSWER_ACTION, FILE_ASK_WITHDRAW_ACTION, LINE_ASK_CHANGED_ACTION, LINE_ASK_CONFIRMED_ACTION, LINE_ASK_REFUSED_ACTION, LINE_ASK_WITHDRAWN_ACTION, LINE_ASKED_ACTION, LINE_DETAILS_CHANGED_ACTION, LINE_SHIP_TO_CHANGED_ACTION, SENT_LINE_PUT_BACK_ACTION, SENT_PEOPLE_CHANGED_ACTION } from './faces' // owr-s2-2 P10; owr-s2-9b: + accept, again
import { sizeShown } from '../../product/sizes/shown'

/**
 * The ONE order log's builder (owb- order workflow, b3.1; research R-base D): the AuditLog rows of ONE order's records (the
 * order, its lines, its request and the request's lines, its shipments, its files) → the rows a reader of one door sees, each
 * with its face (./faces whoFaceOf), ONE word and icon (actionFaceOf), its subject and a from → to in typed values. Pure: the
 * API reads the rows (tenant scope, ONE record's ids, after the brand wall), the names and the subjects' labels.
 *
 *   values   only typed values the reader may see: a life word (an order's or a request's status said as one of the nine),
 *            a date (a promise moved), a count (lines added), a picture (its file id), a department; never a raw `after`, a
 *            price, a cost or an office note — by construction no money reaches a log value, whatever the reader's grains
 *   reason   the office's only; always null for the portal and the floor
 *   portal   only the rows customerMayRead allows (the ALLOW-list; own-rows-only actions written by its own people), only the
 *            customer-facing record types, and a FILE subject only when the file is shared with the customer
 *   order    newest first (at, then id); the API pages with the cursor of the last row (encodeLogCursor)
 */

export const LOG_SUBJECT_KINDS = ['ORDER', 'LINE', 'SHIPMENT', 'FILE', 'BASKET', 'REQUEST', 'QUESTION'] as const
export type LogSubjectKind = (typeof LOG_SUBJECT_KINDS)[number]

/** The audit record type of each subject kind (what the API asks the per-record audit index for). */
export const SUBJECT_OF_RECORD_TYPE: Readonly<Record<string, LogSubjectKind>> = Object.freeze({
  SalesOrder: 'ORDER',
  SalesOrderLine: 'LINE',
  PortalOrderRequest: 'REQUEST',
  PortalOrderRequestLine: 'LINE',
  Shipment: 'SHIPMENT',
  StoredFile: 'FILE',
  Bundle: 'BASKET',
  [QUESTION_RECORD]: 'QUESTION',
})

/** The record types a customer's log may hold (never a basket: the floor's). */
export const CUSTOMER_RECORD_TYPES: ReadonlySet<string> = new Set(['SalesOrder', 'SalesOrderLine', 'PortalOrderRequest', 'PortalOrderRequestLine', 'Shipment', 'StoredFile'])

export type LogValue =
  | { readonly kind: 'LIFE'; readonly life: OrderLife }
  | { readonly kind: 'DEPT'; readonly no: number }
  | { readonly kind: 'DATE'; readonly date: string }
  | { readonly kind: 'TEXT'; readonly text: string }
  | { readonly kind: 'COUNT'; readonly n: number }
  | { readonly kind: 'PICTURE'; readonly fileId: string | null }
  /** N22: which of the three private things the designers see (the web says it in words). */
  | { readonly kind: 'PRIVATE'; readonly what: DesignerShareWhat }
  | { readonly kind: 'FLOOR'; readonly who: FloorReaders }

export interface SaidInBoth {
  readonly en: string
  readonly it: string
}
/** Two rows say more than their action: the print's names what a person went past (`after.passed`): which product started without a page, or with an older one; the window of the pages names which page went to which product (`after.said`). */
const passedOf = (row: Pick<LogAuditRow, 'action' | 'after'>): SaidInBoth | undefined => {
  if (row.action !== 'production.printAndStart' && row.action !== DRAWING_PAGES_ACTION) return undefined
  const after = record(row.after)
  const said = (row.action === DRAWING_PAGES_ACTION ? [after] : Array.isArray(after.passed) ? after.passed : []).flatMap((one: unknown) => {
    const { en, it } = record(record(one).said)
    return typeof en === 'string' && typeof it === 'string' ? [{ en, it }] : []
  })
  return said.length > 0 ? { en: said.map((one) => one.en).join(' '), it: said.map((one) => one.it).join(' ') } : undefined
}

export interface OrderLogRow {
  readonly id: string
  readonly at: string
  readonly who: WhoOfRow
  readonly action: OrderLogAction
  readonly icon: string
  readonly subject: { readonly kind: LogSubjectKind; readonly label: string | null }
  readonly from: LogValue | null
  readonly to: LogValue | null
  readonly reason: string | null
  /** What was gone past with a press, in both languages: the office's only, left out for everybody else. */
  readonly said?: SaidInBoth | undefined
  /** What we asked the customer, where the row is about a question (./questions): the office's only. */
  readonly question?: LogQuestion | undefined
}

export interface OrderLogAnswer {
  readonly rows: readonly OrderLogRow[]
  readonly nextCursor: string | null
}

/** One audit row as the API read it. */
export interface LogAuditRow {
  readonly id: string
  /** ISO time (UTC, toUtcIso). */
  readonly at: string
  readonly audience: LogAudience
  readonly actorId: string
  readonly action: string
  readonly recordType: string
  readonly recordId: string
  readonly before: unknown
  readonly after: unknown
  readonly reason: string | null
}

export interface LogContext {
  readonly door: LogDoor
  readonly gate: FaceGate
  /** Names by actor id: office users, customer people; a worker's only where the gate is open (else leave it out). */
  readonly names: ReadonlyMap<string, string>
  /** The party of each partner or link actor (the customer reads its own colleagues by name, and its own rows). */
  readonly actorParties: ReadonlyMap<string, string>
  /** The floor rows whose worker stays unnamed (the site's PERFORMANCE gate is not open): never a name, the department. */
  readonly hiddenWorkerRows?: ReadonlySet<string>
  /** The department number of a floor row, by audit row id (S5 fills it for basket rows); absent: none known. */
  readonly departments?: ReadonlyMap<string, number>
  /** The label of each subject record, by record id ("Line 2 · JK-100", "SH-0012", a file's name); absent: null. */
  readonly labels?: ReadonlyMap<string, string>
  /** portal: the files shared with the customer — a FILE subject (or a PICTURE value) outside it is dropped / blanked. */
  readonly visibleFileIds?: ReadonlySet<string>
  // ---- owr-s2-32 step 2 (Today › Last changes; prototype office.js:51 "Basket B-0408" + "6 Packing → Ready to ship"), each opt-in: absent,
  // every reader gets the answer it got before ----
  /** A label by audit ROW id, said before the record's own label (a basket's code on its order's row). */
  readonly rowLabels?: ReadonlyMap<string, string>
  /**
   * The department number of each route step, by its operation id: a basket moved by hand (`production.baskets.move` on its order) then
   * says from → to as those departments (to Ready to ship: that life). Absent: such a row has no from → to.
   */
  readonly stepDepartments?: ReadonlyMap<string, number>
  /** The name that one row carries itself, by its audit row id: who signed an answer that came by a link, which has no account to name them. */
  readonly rowNames?: ReadonlyMap<string, string>
  /** office: the questions of the order, by their id, as this person reads them. */
  readonly questions?: ReadonlyMap<string, LogQuestion>
}

/** owr-s2-32 step 2: the audit action of a basket moved by hand (its order's row carries `after.from` / `after.to`, the route steps). */
export const BASKET_MOVE_ACTION = 'production.baskets.move'

/** A basket moved back to be worked again: "Sent back", with the reason beside it, not one more move. */
/** A to-do made on the order. One press may give the same to-do to several people (whoever comes first does it): one row says it. */
const TASK_ACTION = 'tasks.create'
const sameTask = (before: LogAuditRow | undefined, row: LogAuditRow): boolean =>
  row.action === TASK_ACTION && before?.action === TASK_ACTION && before.actorId === row.actorId && before.at.slice(0, 19) === row.at.slice(0, 19)

/** A sent order answered with a quote (the accept's `as`): an offer was made; the order is confirmed by the customer's yes, a row of its own. */
const isOfferRow = (row: { readonly action: string; readonly after: unknown }): boolean =>
  (row.action === 'portalOrdering.accept' || row.action === 'portalOrdering.confirm') && record(row.after).as === 'QUOTE'

const isSentBackRow = (row: { readonly action: string; readonly after: unknown }): boolean => {
  const after = row.action === BASKET_MOVE_ACTION && typeof row.after === 'object' && row.after !== null ? (row.after as Record<string, unknown>) : null
  return after?.kind === 'BACK' && after.reason === 'REDO'
}

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)
const DAY = /^\d{4}-\d{2}-\d{2}/

const SALES_ORDER_STATUS_SET: ReadonlySet<string> = new Set(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'CLOSED', 'CANCELLED', 'PENDING_APPROVAL', 'DELIVERED'])
const REQUEST_STATUS_SET: ReadonlySet<string> = new Set(['DRAFT', 'SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN'])

/** A status written on an order's or a request's audit row, said as one of the nine. */
function lifeValue(recordType: string, status: unknown): LogValue | null {
  if (typeof status !== 'string') return null
  if (recordType === 'SalesOrder' && SALES_ORDER_STATUS_SET.has(status)) return { kind: 'LIFE', life: orderLifeOf({ order: { status: status as SalesOrderStatus } }).life }
  if (recordType === 'PortalOrderRequest' && REQUEST_STATUS_SET.has(status)) return { kind: 'LIFE', life: orderLifeOf({ request: { status: status as RequestStatus } }).life }
  if (recordType === 'Shipment' && status === 'SHIPPED') return { kind: 'LIFE', life: 'SHIPPED' }
  if (recordType === 'Shipment' && status === 'DELIVERED') return { kind: 'LIFE', life: 'DELIVERED' }
  return null
}

/** s2-sent-lines: a number of people, said as a count. */
const countValue = (value: unknown): LogValue | null => (typeof value === 'number' && Number.isInteger(value) ? { kind: 'COUNT', n: value } : null)

const dateValue = (value: unknown): LogValue | null => (typeof value === 'string' && DAY.test(value) ? { kind: 'DATE', date: value.slice(0, 10) } : null)
/** owr-s2-2: a named text field of a row (1 to 200 characters shown), else none. */
const textValue = (value: unknown): LogValue | null => (typeof value === 'string' && value.trim() !== '' ? { kind: 'TEXT', text: value.trim().slice(0, 200) } : null)

/** N22: one of the three private things, by its name only. */
const floorValue = (value: Record<string, unknown>): LogValue | null => (typeof value.floorRestricted === 'boolean' ? { kind: 'FLOOR', who: value.floorRestricted ? 'NAMED' : 'DEPARTMENT' } : null)
const privateValue = (value: Record<string, unknown>): LogValue | null => (isDesignerShareWhat(value.what) ? { kind: 'PRIVATE', what: value.what } : null)

/** s2-lines-tabs: a new line the customer asks for, short: its own words, its size and pieces ("Race suit · 52 × 3"; never a price). */
function askedLineValue(value: Record<string, unknown>): LogValue | null {
  const size = text(value.size)
  const pieces = typeof value.quantity === 'number' ? String(value.quantity) : null
  return textValue([text(value.description)?.trim().slice(0, 120) ?? null, size !== null && pieces !== null ? `${sizeShown(size)} × ${pieces}` : (sizeShown(size) ?? (pieces === null ? null : `× ${pieces}`))].filter((part) => part !== null).join(' · '))
}

/** s2-lines-tabs: a line's note and material as they read, the line's number first ("2 · Name on the back"). */
function lineDetailsValue(value: Record<string, unknown>): LogValue | null {
  const parts = [text(value.customerNote), text(value.materialText)].filter((part) => part !== null)
  return typeof value.seq === 'number' && parts.length > 0 ? textValue([String(value.seq), ...parts].join(' · ')) : null
}

/**
 * s2-lines-tabs: a line's own address changed names its line (its number), never the address; s2-sent-lines: so do a line of a SENT order
 * put back and a new number of its people. Every other row its record.
 */
const LINE_NAMED_ACTIONS: ReadonlySet<string> = new Set([LINE_SHIP_TO_CHANGED_ACTION, SENT_LINE_PUT_BACK_ACTION, SENT_PEOPLE_CHANGED_ACTION])
const lineNamed = (row: Pick<LogAuditRow, 'action' | 'after'>): { readonly kind: LogSubjectKind; readonly label: string } | null => {
  const seq = LINE_NAMED_ACTIONS.has(row.action) ? record(row.after).seq : null
  return typeof seq === 'number' ? { kind: 'LINE', label: String(seq) } : null
}

/** One line of an amendment as its audit row names it: what happened to it and its pieces before and after. */
interface AmendedLine {
  readonly change: string
  readonly seq: number
  readonly before: number
  readonly after: number
}
function amendedLines(value: unknown): AmendedLine[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const line = record(entry)
    return typeof line.change === 'string' && typeof line.seq === 'number' && typeof line.piecesBefore === 'number' && typeof line.piecesAfter === 'number' ? [{ change: line.change, seq: line.seq, before: line.piecesBefore, after: line.piecesAfter }] : []
  })
}
const piecesValue = (pieces: number): LogValue => ({ kind: 'TEXT', text: `× ${pieces}` })

/**
 * The office changed a confirmed order: which word says it, which line it names and its numbers.
 *
 *   one line     its pieces from → to; added or taken out with its pieces ("× 5"); else "Line changed" (its text, or its price: a price
 *                is never said here, nor that it is one)
 *   more lines   the order's pieces from → to when the row says them and they differ; all added or all taken out, how many; else
 *                "Line changed"
 *   no line      the order's own details (its reference, the date asked)
 */
export function amendedRow(row: Pick<LogAuditRow, 'after'>): { readonly action: OrderLogAction; readonly line: string | null; readonly from: LogValue | null; readonly to: LogValue | null } {
  const after = record(row.after)
  const lines = amendedLines(after.changes)
  if (lines.length === 0) return { action: 'ORDER_CHANGED', line: null, from: null, to: null }
  if (lines.length === 1) {
    const [only] = lines as [AmendedLine]
    const line = String(only.seq)
    if (only.change === 'ADDED') return { action: 'LINES_ADDED', line, from: null, to: piecesValue(only.after) }
    if (only.change === 'REMOVED' && only.after === 0) return { action: 'LINE_TAKEN_OUT', line, from: piecesValue(only.before), to: null }
    if (only.before !== only.after) return { action: 'PIECES_CHANGED', line, from: countValue(only.before), to: countValue(only.after) }
    return { action: 'LINE_CHANGED', line, from: null, to: null }
  }
  if (lines.every((line) => line.change === 'ADDED')) return { action: 'LINES_ADDED', line: null, from: null, to: countValue(lines.length) }
  const pieces = record(after.pieces)
  const [from, to] = [countValue(pieces.before), countValue(pieces.after)]
  if (from !== null && to !== null && pieces.before !== pieces.after) return { action: 'PIECES_CHANGED', line: null, from, to }
  return { action: 'LINE_CHANGED', line: null, from: null, to: null }
}

/** The pieces of closed lines that will not be made (`after.lines`: each its number still to make when it was closed). */
function closedPieces(value: unknown): LogValue | null {
  const closed = Array.isArray(value) ? value.map((entry) => record(entry).closedShortQuantity) : []
  return closed.length > 0 && closed.every((pieces) => typeof pieces === 'number') ? countValue((closed as number[]).reduce((sum, pieces) => sum + pieces, 0)) : null
}

/** The from → to of one row, in typed values only (never a raw value of the row). */
export function valuesOf(row: Pick<LogAuditRow, 'action' | 'recordType' | 'before' | 'after'>): { from: LogValue | null; to: LogValue | null } {
  const before = record(row.before)
  const after = record(row.after)
  if (row.action === 'orders.changePromise') return { from: dateValue(after.previous ?? before.promiseDate), to: dateValue(after.promiseDate) }
  if (row.action === PICTURE_SET_ACTION) return { from: { kind: 'PICTURE', fileId: text(before.pictureFileId) }, to: { kind: 'PICTURE', fileId: text(after.pictureFileId) } }
  // owr-s2-2 P10: the customer's ask for a file — its own words, then the file's name (typed TEXT of these named fields only).
  if (row.action === FILE_ASK_ACTION) return { from: null, to: textValue(after.what) }
  if (row.action === FILE_ASK_ANSWER_ACTION) return { from: textValue(after.what), to: textValue(after.fileName) }
  if (row.action === FILE_ASK_WITHDRAW_ACTION) return { from: textValue(after.what), to: null }
  // owr-s2-9b: the customer's answer to the file that came — the ask's words, then (asked again) the customer's own why.
  if (row.action === FILE_ASK_ACCEPT_ACTION) return { from: textValue(after.what), to: null }
  if (row.action === FILE_ASK_AGAIN_ACTION) return { from: textValue(after.what), to: textValue(after.why) }
  // N22: what the customer's Admin shared with the designers on this order, or stopped sharing.
  if (row.action === DESIGNERS_SHARE_ACTION) return { from: null, to: privateValue(after) }
  if (row.action === 'orders.restrict') return { from: floorValue(before), to: floorValue(after) }
  if (row.action === DESIGNERS_STOP_ACTION) return { from: privateValue(before), to: null }
  // s2-lines-tabs: a new line asked after Confirm, what it said before and after; a refusal says the factory's words.
  if (row.action === LINE_DETAILS_CHANGED_ACTION) return { from: lineDetailsValue(before), to: lineDetailsValue(after) }
  // s2-sent-lines: a line put back says its own words; a made-to-measure row how many people it was for and is for now (never who).
  if (row.action === SENT_LINE_PUT_BACK_ACTION) return { from: null, to: textValue(after.line) }
  if (row.action === SENT_PEOPLE_CHANGED_ACTION) return { from: countValue(before.people), to: countValue(after.people) }
  if (row.action === AMEND_ACTION) {
    const { from, to } = amendedRow(row)
    return { from, to }
  }
  if (row.action === LINES_CLOSED_ACTION) return { from: null, to: closedPieces(after.lines) }
  if (row.action === LINES_REOPENED_ACTION) return { from: null, to: null }
  if (row.action === CHARGE_ADDED_ACTION) return { from: null, to: textValue(after.label) } // its words, never its amount
  if (row.action === LINE_ASKED_ACTION) return { from: null, to: askedLineValue(after) }
  if (row.action === LINE_ASK_CHANGED_ACTION || row.action === LINE_ASK_CONFIRMED_ACTION) return { from: askedLineValue(before), to: askedLineValue(after) }
  if (row.action === LINE_ASK_WITHDRAWN_ACTION) return { from: askedLineValue(after), to: null }
  if (row.action === LINE_ASK_REFUSED_ACTION) return { from: askedLineValue(before), to: textValue(after.refuseReason) }
  if (row.action === 'portalOrdering.addLines' || row.action === 'portalOrdering.reorder') {
    const added = Array.isArray(after.lines) ? after.lines.length : typeof after.added === 'number' ? after.added : Array.isArray(after.added) ? after.added.length : null
    return { from: null, to: added === null ? null : { kind: 'COUNT', n: added } }
  }
  // N16: the step shown, set by hand — `step`, never `status` (the facts did not move).
  if (STEP_ACTIONS.has(row.action)) return { from: lifeValue(row.recordType, before.step), to: lifeValue(row.recordType, after.step) }
  if (isOfferRow(row)) return { from: null, to: null } // the order is still "Sent"
  if (row.action === 'portalOrdering.refuse' || row.action === REFUSE_BACK_ACTION) return { from: null, to: null } // its own words: "Withdrawn" is what the customer does
  const from = lifeValue(row.recordType, before.status)
  const to = lifeValue(row.recordType, after.status)
  return { from, to }
}

/** N16 (D1): a step-by-hand row reaches the customer only when the office showed that step to it. */
export const stepShownToCustomer = (row: Pick<LogAuditRow, 'action' | 'after'>): boolean => !STEP_ACTIONS.has(row.action) || record(row.after).shown === true

/**
 * owr-s2-32 step 2: the from → to of a basket moved by hand, as the steps' departments (`after.from` / `after.to`: route step ids; null:
 * Ready to ship, said as that life). A step the map does not name says nothing (never a guess). Pure.
 */
export function basketMoveValues(row: Pick<LogAuditRow, 'after'>, stepDepartments: ReadonlyMap<string, number>): { from: LogValue | null; to: LogValue | null } {
  const after = record(row.after)
  const at = (step: unknown): LogValue | null => {
    if (step === null) return { kind: 'LIFE', life: 'READY_TO_SHIP' }
    const no = typeof step === 'string' ? stepDepartments.get(step) : undefined
    return no === undefined ? null : { kind: 'DEPT', no }
  }
  return { from: 'from' in after ? at(after.from) : null, to: 'to' in after ? at(after.to) : null }
}

/** A reader of the portal may read this row: a customer record type, an allowed action, a shared file. */
function portalKeeps(row: LogAuditRow, context: LogContext): boolean {
  const viewer = context.gate.viewerPartyId
  if (!viewer || !CUSTOMER_RECORD_TYPES.has(row.recordType)) return false
  if (!customerMayRead({ action: row.action, audience: row.audience, actorPartyId: context.actorParties.get(row.actorId) ?? null }, viewer)) return false
  if (!stepShownToCustomer(row)) return false // N16 (D1)
  if (row.recordType === 'StoredFile') return context.visibleFileIds?.has(row.recordId) ?? false
  return true
}

/** A PICTURE value the portal may not open becomes "no picture" (the file id never reaches the customer). */
function shownValue(value: LogValue | null, context: LogContext): LogValue | null {
  if (!value || value.kind !== 'PICTURE' || context.door !== 'portal' || value.fileId === null) return value
  return context.visibleFileIds?.has(value.fileId) ? value : { kind: 'PICTURE', fileId: null }
}

/**
 * The customer's picture never walks back: an order that was Ready and has a piece to mend says neither the step back nor Ready once more. The
 * office reads both.
 */
function withoutStepsBack(rows: readonly LogAuditRow[]): LogAuditRow[] {
  const mended = new Set<string>()
  const moves = (row: LogAuditRow, from: string, to: string) => row.recordType === 'SalesOrder' && record(row.before).status === from && record(row.after).status === to
  const back = new Set(
    [...rows].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1)).filter((row) => {
      if (moves(row, 'READY', 'IN_PRODUCTION')) return Boolean(mended.add(row.recordId))
      return mended.has(row.recordId) && moves(row, 'IN_PRODUCTION', 'READY') ? mended.delete(row.recordId) : false
    }),
  )
  return rows.filter((row) => !back.has(row))
}

/** The rows a reader of `context.door` sees, newest first. */
export function buildOrderLog(rows: readonly LogAuditRow[], context: LogContext): OrderLogRow[] {
  // What we ask the customer, and who took an answer back, is the office's: no other door reads a row of a question, and none that says nothing.
  const told = rows.filter((row) => (row.recordType !== QUESTION_RECORD || (context.door === 'office' && questionActOf(row) !== null)) && (row.action !== TASK_ACTION || context.door === 'office'))
  const kept = context.door === 'portal' ? withoutStepsBack(told.filter((row) => portalKeeps(row, context))) : told
  return [...kept]
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1))
    .filter((row, at, all) => !sameTask(all[at - 1], row))
    .map((row) => {
      // A change of a confirmed order says its own word and names its line (amendedRow).
      const amended = row.action === AMEND_ACTION ? amendedRow(row) : null
      const question = context.door === 'office' ? context.questions?.get(questionIdOf(row) ?? '') : undefined
      // The order's own row that names a question says "Asked the customer" only to who reads that question.
      const asked = context.door === 'office' && (question || row.recordType === QUESTION_RECORD) ? questionActOf(row) : null
      const face = asked ? { key: asked, icon: ACTION_ICONS[asked] } : amended ? { key: amended.action, icon: ACTION_ICONS[amended.action] } : isSentBackRow(row) ? { key: 'SENT_BACK_ON_FLOOR' as const, icon: ACTION_ICONS.SENT_BACK_ON_FLOOR } : isOfferRow(row) ? { key: 'OFFER_MADE' as const, icon: ACTION_ICONS.OFFER_MADE } : actionFaceOf(row.action)
      const who = whoFaceOf(
        {
          audience: row.audience,
          actorId: row.actorId,
          actorName: row.audience === 'FLOOR' && context.hiddenWorkerRows?.has(row.id) ? null : (context.names.get(row.actorId) ?? context.rowNames?.get(row.id) ?? null),
          actorPartyId: context.actorParties.get(row.actorId) ?? null,
          departmentNo: context.departments?.get(row.id) ?? null,
        },
        context.door,
        context.gate,
      )
      // owr-s2-32 step 2: a basket moved by hand says its departments only for a reader that hands their map (Today's read).
      const values = asked ? { from: null, to: null } : context.stepDepartments && row.action === BASKET_MOVE_ACTION ? basketMoveValues(row, context.stepDepartments) : valuesOf(row)
      // owr-s2-2 P10: the portal reads the answer's file name only when it may open that file (shared with it, the content wall).
      if (context.door === 'portal' && row.action === FILE_ASK_ANSWER_ACTION) {
        const fileId = text(record(row.after).fileId)
        if (!fileId || !(context.visibleFileIds?.has(fileId) ?? false)) values.to = null
      }
      // N16 (D1): the customer reads a step shown to it as a plain "Status" → its word (never "by hand", never the step before it).
      const plainStep = context.door === 'portal' && STEP_ACTIONS.has(row.action)
      if (plainStep) values.from = null
      const said = context.door === 'office' ? passedOf(row) : undefined
      return {
        id: row.id,
        at: row.at,
        who,
        action: plainStep ? 'STEP_SHOWN' : face.key,
        icon: plainStep ? ACTION_ICONS.STEP_SHOWN : face.icon,
        subject: (asked ? { kind: 'QUESTION' as const, label: null } : null) ?? (amended?.line ? { kind: 'LINE' as const, label: amended.line } : null) ?? lineNamed(row) /* s2-lines-tabs */ ?? { kind: SUBJECT_OF_RECORD_TYPE[row.recordType] ?? 'ORDER', label: context.rowLabels?.get(row.id) ?? context.labels?.get(row.recordId) ?? null },
        from: shownValue(values.from, context),
        to: shownValue(values.to, context),
        reason: context.door === 'office' ? row.reason : null,
        ...(said ? { said } : {}),
        ...(question ? { question } : {}),
      }
    })
}

// ---- the cursor ---------------------------------------------------------------------------------------------------------------

/** The page cursor after a row: its time in milliseconds and its id (rows are read newest first by at, then id). */
export function encodeLogCursor(row: { readonly at: string; readonly id: string }): string {
  return `${Date.parse(row.at)}_${row.id}`
}

/** The cursor's time and id; null for a cursor that is not one of ours. */
export function decodeLogCursor(cursor: string | null | undefined): { readonly at: Date; readonly id: string } | null {
  const match = /^(\d{1,15})_([0-9a-f-]{36})$/i.exec(cursor ?? '')
  if (!match) return null
  const at = new Date(Number(match[1]))
  return Number.isNaN(at.getTime()) ? null : { at, id: match[2]!.toLowerCase() }
}
