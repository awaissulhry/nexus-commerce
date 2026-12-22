import type { FactoryClient } from '@nexus/factory-db'
import type { ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { businessDate } from '@nexus/factory-domain/core/time'
import { isMarkedJson } from '@nexus/factory-domain/money/marked'
import { priceText, samePrice } from '@nexus/factory-domain/pricing/agreed'
import { orderPriceStateOf, PRICE_AGREED_ACTION, PRICE_AGREED_BACK_ACTION, PRICE_BACK_ACTION, PRICE_GIVEN_ACTION, priceHoldOf, type AskedLine, type GivenOnce, type OrderPriceState, type PricedLine, type PriceHold, type SizePrice } from '@nexus/factory-domain/sales/order-price/rules'
import type { OrderPriceKind } from '@nexus/factory-domain/sales/order-price/contracts'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandTx } from '../../../core/command'
import { orderLineLeathers } from '../../pricing/agreed-or-list'
import { requestLineUnitPricesOf } from '../../pricing/portal'
import { factsOfLine, readCatalogue } from '../portal-ordering/catalogue'
import { readAcceptedLineMap, readLines, readPeople, type LineRow } from '../portal-ordering/store'

/**
 * What the price of an order is made of, read for one or many: each line with its price (a request line: ours typed by hand, else the ONE price
 * function's; an order line: its own, none while it is still to come), and the newest ask of the customer with the prices it was shown.
 * The caller has checked that the reader may see the records; amounts leave only through a contract that marks them.
 */
export type Reader = FactoryClient | CommandTx

export interface PriceLine extends PricedLine {
  readonly version: number
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly materialValueId: string | null
  readonly what: string
  readonly material: string | null
  readonly pieces: number
  /** The price behind one typed by hand: our list's or the agreed one. */
  readonly behind: string | null
  /** Our price typed by hand on a request line (what a take-back puts back). */
  readonly byHand: string | null
}
export interface PriceRecord {
  readonly kind: OrderPriceKind
  readonly id: string
  readonly companyId: string
  readonly partyId: string
  readonly number: string | null
  readonly subject: string
  readonly status: string
  /** The record's version as it was read: a change in between refuses the write. */
  readonly version: number
  readonly currency: string
  readonly since: Date
  /** The request it was, or is: an ask made before the Confirm stands on it. */
  readonly requestIds: readonly string[]
}
export interface PriceAskRow {
  readonly id: string
  readonly status: ApprovalStatus
  /** The prices it showed, each at its line of today. */
  readonly lines: readonly AskedLine[]
  readonly answer: string | null
  readonly askedAt: Date
  readonly answeredAt: Date | null
}
export interface PriceFacts {
  readonly record: PriceRecord
  readonly lines: readonly PriceLine[]
  readonly ask: PriceAskRow | null
  readonly state: OrderPriceState
  /** "They said yes elsewhere", when it was said after the customer's last answer. */
  readonly byHand: AgreedElsewhere | null
  /** Why the invoice of a line waits, by the line; a line that may be invoiced is not in it. */
  readonly holds: ReadonlyMap<string, PriceHold>
}
export interface AgreedElsewhere {
  readonly id: string
  readonly at: Date
  readonly byId: string | null
  readonly words: string
  readonly lines: readonly AskedLine[]
}

const text = (value: { toString(): string } | null | undefined): string | null => (value === null || value === undefined ? null : priceText(value.toString()))
const REQUEST = { id: true, companyId: true, partyId: true, number: true, subject: true, customerRef: true, status: true, version: true, currency: true, salesOrderId: true, sentAt: true, createdAt: true } as const
const ORDER = { id: true, companyId: true, partyId: true, number: true, customerRef: true, status: true, version: true, currency: true, createdAt: true, portalOrderRequests: { select: { id: true, subject: true } } } as const

/** The record a page names: a request that became an order is that order. Null: unknown. */
export async function priceRecordOf(db: Reader, kind: OrderPriceKind, id: string): Promise<PriceRecord | null> {
  if (kind === 'REQUEST') {
    const row = await db.portalOrderRequest.findUnique({ where: { id }, select: REQUEST })
    if (!row) return null
    if (row.salesOrderId) return priceRecordOf(db, 'ORDER', row.salesOrderId)
    return { kind: 'REQUEST', id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, subject: row.subject?.trim() || row.customerRef?.trim() || '', status: row.status, version: row.version, currency: row.currency, since: row.sentAt ?? row.createdAt, requestIds: [row.id] }
  }
  const row = await db.salesOrder.findUnique({ where: { id }, select: ORDER })
  if (!row) return null
  return { kind: 'ORDER', id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, subject: row.portalOrderRequests.find((request) => request.subject?.trim())?.subject?.trim() || row.customerRef?.trim() || '', status: row.status, version: row.version, currency: row.currency, since: row.createdAt, requestIds: row.portalOrderRequests.map((request) => request.id) }
}

/** The prices may still be typed: a draft or sent request, an order until it is ready to go, also while it waits for our yes. */
const OPEN: Readonly<Record<OrderPriceKind, readonly string[]>> = { REQUEST: ['DRAFT', 'SENT'], ORDER: ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'] }
/** The goods left: a price that stands is fixed; a line that has none yet still gets its first one (orders/first-price). */
export const LEFT_STATUSES: readonly string[] = Object.freeze(['PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED'])
export const lineOpen = (record: Pick<PriceRecord, 'kind' | 'status'>, line: Pick<PriceLine, 'price'>): boolean =>
  OPEN[record.kind].includes(record.status) || (record.kind === 'ORDER' && LEFT_STATUSES.includes(record.status) && line.price === null)
export const pricesOpen = (record: Pick<PriceRecord, 'kind' | 'status'>, lines: readonly Pick<PriceLine, 'price'>[]): boolean => OPEN[record.kind].includes(record.status) || lines.some((line) => lineOpen(record, line))

async function namesOf(db: Reader, lines: readonly { readonly styleId: string | null; readonly materialValueId: string | null }[]) {
  const styleIds = [...new Set(lines.flatMap((line) => (line.styleId ? [line.styleId] : [])))]
  const valueIds = [...new Set(lines.flatMap((line) => (line.materialValueId ? [line.materialValueId] : [])))]
  return {
    styles: new Map((styleIds.length === 0 ? [] : await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } })).map((style) => [style.id, style.name?.trim() || style.code])),
    values: new Map((valueIds.length === 0 ? [] : await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: { id: true, name: true } })).map((value) => [value.id, value.name])),
  }
}

async function requestPriceLines(db: Reader, record: PriceRecord, now: Date): Promise<PriceLine[]> {
  const rows = await readLines(db, [record.id])
  const people = rows.some((row) => row.byPerson) ? await readPeople(db, [record.id]) : []
  const piecesOf = (row: LineRow): number => {
    const persons = people.filter((person) => person.lineId === row.id).length
    return row.sizes.length > 0 ? row.sizes.reduce((sum, size) => sum + size.quantity, 0) : persons > 0 ? persons : (row.quantity ?? 0)
  }
  const day = businessDate(now)
  const named = rows.flatMap((row) => (row.styleId && row.colourwayId ? [{ row, styleId: row.styleId, colourwayId: row.colourwayId }] : []))
  const catalogue = named.length === 0 ? null : await readCatalogue(db, { companyId: record.companyId, partyId: record.partyId, day, styleIds: named.map((line) => line.styleId) })
  const live = catalogue ? await requestLineUnitPricesOf(db, record, day, catalogue.chain.levels, named.map(({ row, styleId, colourwayId }) => ({ id: row.id, styleId, colourwayId, materialValueId: row.materialValueId, sizes: [{ quantity: piecesOf(row) }] }))) : new Map<string, { unitPrice: string; source: string } | null>()
  const names = await namesOf(db, rows)
  return rows.map((row): PriceLine => {
    const found = live.get(row.id) ?? null
    const known = catalogue && row.styleId && row.colourwayId && found ? (factsOfLine(catalogue, row.styleId, row.colourwayId, found.unitPrice)?.priceNow ?? null) : null
    const byHand = text(row.handUnitPrice)
    return {
      lineId: row.id,
      version: row.version,
      styleId: row.styleId,
      colourwayId: row.colourwayId,
      materialValueId: row.materialValueId,
      what: (row.styleId ? names.styles.get(row.styleId) : null) ?? row.description?.trim() ?? row.garmentType?.trim() ?? '',
      material: row.materialValueId ? (names.values.get(row.materialValueId) ?? null) : null,
      pieces: piecesOf(row),
      price: byHand ?? text(known),
      agreed: byHand === null && known !== null && found!.source === 'AGREED',
      behind: byHand === null ? null : text(known),
      byHand,
    }
  })
}

/** The line's sizes with what each costs, when one of them has a price of its own: the invoice counts by size. */
function bySizeOf(row: { readonly priceToFollow: boolean; readonly quantity: number; readonly unitPrice: { toString(): string }; readonly sizes: readonly { readonly size: string; readonly quantity: number; readonly unitPrice: { toString(): string } | null }[] }): SizePrice[] | null {
  const line = text(row.unitPrice)!
  if (row.priceToFollow || !row.sizes.some((size) => size.unitPrice !== null && !samePrice(text(size.unitPrice), line))) return null
  return row.sizes.map((size) => ({ size: size.size, pieces: size.quantity, price: text(size.unitPrice) ?? line }))
}

async function orderPriceLines(db: Reader, record: PriceRecord): Promise<PriceLine[]> {
  const rows = (await db.salesOrderLine.findMany({ where: { orderId: record.id, takenOut: false }, select: { id: true, kind: true, version: true, styleId: true, colourwayId: true, description: true, quantity: true, sizes: { select: { size: true, quantity: true, unitPrice: true }, orderBy: { size: 'asc' } }, unitPrice: true, priceSource: true, agreedUnitPrice: true, priceToFollow: true }, orderBy: { seq: 'asc' } })).filter(isGoodsLine)
  const leathers = await orderLineLeathers(db, rows.map((row) => row.id))
  const lines = rows.map((row) => ({ ...row, materialValueId: leathers.get(row.id) ?? null }))
  const names = await namesOf(db, lines)
  return lines.map((row): PriceLine => ({
    lineId: row.id,
    version: row.version,
    styleId: row.styleId,
    colourwayId: row.colourwayId,
    materialValueId: row.materialValueId,
    what: names.styles.get(row.styleId) ?? row.description?.trim() ?? '',
    material: row.materialValueId ? (names.values.get(row.materialValueId) ?? null) : null,
    pieces: row.quantity,
    price: row.priceToFollow ? null : text(row.unitPrice),
    bySize: bySizeOf(row),
    agreed: row.priceSource === 'AGREED',
    behind: row.priceSource === 'HAND' ? text(row.agreedUnitPrice) : null,
    byHand: null,
  }))
}

export interface GivenLine {
  readonly lineId: string
  /** The line's price before, as it was read; null: it had none. */
  readonly before: string | null
  /** The request line's own typed price before (null: none was typed). */
  readonly byHand: string | null
  readonly price: string
  readonly bySize?: readonly SizePrice[] | null
}
export interface GivenRow {
  readonly givenId: string
  readonly approvalRequestId: string | null
  readonly lines: readonly GivenLine[]
}

const plain = (value: unknown): string | null => {
  const inner = isMarkedJson(value) ? value.value : value
  return typeof inner === 'string' ? inner : null
}
const sizesOf = (value: unknown): SizePrice[] | null => {
  const inner = isMarkedJson(value) ? value.value : value
  if (!Array.isArray(inner)) return null
  return inner.flatMap((entry: { size?: unknown; pieces?: unknown; price?: unknown }) => (typeof entry?.size === 'string' && typeof entry.pieces === 'number' && typeof entry.price === 'string' ? [{ size: entry.size, pieces: entry.pieces, price: entry.price }] : []))
}
/** The audit row of a price given, read back (its amounts are marked in it). */
export function givenOf(after: unknown): GivenRow | null {
  const row = after as { givenId?: unknown; approvalRequestId?: unknown; lines?: unknown } | null
  if (!row || typeof row.givenId !== 'string' || !Array.isArray(row.lines)) return null
  return {
    givenId: row.givenId,
    approvalRequestId: typeof row.approvalRequestId === 'string' ? row.approvalRequestId : null,
    lines: row.lines.flatMap((entry: { lineId?: unknown; before?: unknown; byHand?: unknown; price?: unknown; bySize?: unknown }) => {
      const price = plain(entry.price)
      return typeof entry.lineId === 'string' && price !== null ? [{ lineId: entry.lineId, before: plain(entry.before), byHand: plain(entry.byHand), price, bySize: sizesOf(entry.bySize) }] : []
    }),
  }
}

/** Every price given on this order and its request, newest first, each at the lines of today; one that was taken back is left out. */
async function givenRowsOf(db: Reader, record: PriceRecord): Promise<GivenRow[]> {
  const rows = await db.auditLog.findMany({ where: { action: { in: [PRICE_GIVEN_ACTION, PRICE_BACK_ACTION] }, recordId: { in: recordIdsOf(record) } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, after: true } })
  const back = new Set(rows.flatMap((row) => (row.action === PRICE_BACK_ACTION ? [String((row.after as { givenId?: unknown } | null)?.givenId)] : [])))
  const given = rows.flatMap((row) => (row.action === PRICE_GIVEN_ACTION ? (givenOf(row.after) ?? []) : [])).filter((row) => !back.has(row.givenId))
  if (given.length === 0) return []
  // What was given on the request speaks of the order lines its Confirm made from each of them; a line the map does not name is no line of today.
  const into = new Map<string, readonly string[]>()
  if (record.kind === 'ORDER') for (const requestId of record.requestIds) for (const entry of (await readAcceptedLineMap(db, requestId)) ?? []) into.set(entry.requestLineId, entry.into)
  return given.map((row) => ({ ...row, lines: row.lines.flatMap((line) => (into.get(line.lineId) ?? [line.lineId]).map((lineId) => ({ ...line, lineId }))) }))
}
/** The prices each ask showed the customer, at the lines of today, by the ask's id. */
export async function askedLinesOf(db: Reader, record: PriceRecord, askIds: readonly string[]): Promise<Map<string, readonly AskedLine[]>> {
  if (askIds.length === 0) return new Map()
  return new Map((await givenRowsOf(db, record)).flatMap((row) => (row.approvalRequestId && askIds.includes(row.approvalRequestId) ? [[row.approvalRequestId, row.lines] as const] : [])))
}

const recordIdsOf = (record: PriceRecord): string[] => [...new Set([record.id, ...record.requestIds])]

/** Its asks of a price, newest first, before and after its Confirm. */
const asksOf = (db: Reader, record: PriceRecord) => db.approvalRequest.findMany({ where: { kind: 'ORDER_PRICE', recordType: { in: ['PortalOrderRequest', 'SalesOrder'] }, recordId: { in: recordIdsOf(record) }, partyId: record.partyId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, status: true, answer: true, createdAt: true, answeredAt: true } })

/** "They said yes elsewhere": the newest one that was not taken back; an answer the customer gave after it wins. */
async function agreedElsewhereOf(db: Reader, record: PriceRecord, answeredAt: Date | null): Promise<AgreedElsewhere | null> {
  const rows = await db.auditLog.findMany({ where: { action: { in: [PRICE_AGREED_ACTION, PRICE_AGREED_BACK_ACTION] }, recordId: record.id }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, at: true, actorId: true, after: true } })
  const row = rows[0]
  if (!row || row.action !== PRICE_AGREED_ACTION || (answeredAt !== null && answeredAt > row.at)) return null
  const given = givenOf({ givenId: (row.after as { agreedId?: unknown } | null)?.agreedId, lines: (row.after as { lines?: unknown } | null)?.lines })
  return given ? { id: given.givenId, at: row.at, byId: row.actorId, words: plain((row.after as { words?: unknown }).words) ?? '', lines: given.lines } : null
}

const SAID: Partial<Record<string, GivenOnce['said']>> = { APPROVED: 'YES', APPROVED_WITH_CHANGES: 'YES', REFUSED: 'NO' }

export async function priceFactsOf(db: Reader, record: PriceRecord, now: Date): Promise<PriceFacts> {
  const lines = record.kind === 'REQUEST' ? await requestPriceLines(db, record, now) : await orderPriceLines(db, record)
  const [asks, given] = [await asksOf(db, record), await givenRowsOf(db, record)]
  const newest = asks[0] ?? null
  const ask: PriceAskRow | null = newest && { id: newest.id, status: newest.status as ApprovalStatus, lines: given.find((row) => row.approvalRequestId === newest.id)?.lines ?? [], answer: newest.answer, askedAt: newest.createdAt, answeredAt: newest.answeredAt }
  const byHand = await agreedElsewhereOf(db, record, newest?.answeredAt ?? null)
  const saidOf = (row: GivenRow): GivenOnce['said'] => (row.approvalRequestId === null ? 'NOT_ASKED' : (SAID[asks.find((one) => one.id === row.approvalRequestId)?.status ?? ''] ?? 'NO_ANSWER'))
  const holds = new Map<string, PriceHold>()
  for (const line of lines) {
    const story = given.flatMap((row) => row.lines.filter((one) => one.lineId === line.lineId).map((one): GivenOnce => ({ before: one.before, price: one.price, said: saidOf(row) })))
    const hold = priceHoldOf(line, story, byHand?.lines.find((one) => one.lineId === line.lineId) ?? null)
    if (hold) holds.set(line.lineId, hold)
  }
  return { record, lines, ask, byHand, holds, state: orderPriceStateOf(lines, ask, byHand?.lines ?? null) }
}
