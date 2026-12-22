import type { FactoryClient } from '@nexus/factory-db'
import type { ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { businessDate } from '@nexus/factory-domain/core/time'
import { isMarkedJson } from '@nexus/factory-domain/money/marked'
import { priceText } from '@nexus/factory-domain/pricing/agreed'
import { orderPriceStateOf, PRICE_GIVEN_ACTION, type OrderPriceState, type PricedLine } from '@nexus/factory-domain/sales/order-price/rules'
import type { OrderPriceKind } from '@nexus/factory-domain/sales/order-price/contracts'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandTx } from '../../../core/command'
import { orderLineLeathers } from '../../pricing/agreed-or-list'
import { requestLineUnitPricesOf } from '../../pricing/portal'
import { factsOfLine, readCatalogue } from '../portal-ordering/catalogue'
import { readLines, readPeople, type LineRow } from '../portal-ordering/store'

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
  readonly currency: string
  readonly since: Date
  /** The request it was, or is: an ask made before the Confirm stands on it. */
  readonly requestIds: readonly string[]
}
export interface PriceAskRow {
  readonly id: string
  readonly status: ApprovalStatus
  readonly prices: readonly string[]
  readonly answer: string | null
  readonly askedAt: Date
  readonly answeredAt: Date | null
}
export interface PriceFacts {
  readonly record: PriceRecord
  readonly lines: readonly PriceLine[]
  readonly ask: PriceAskRow | null
  readonly state: OrderPriceState
}

const text = (value: { toString(): string } | null | undefined): string | null => (value === null || value === undefined ? null : priceText(value.toString()))
const REQUEST = { id: true, companyId: true, partyId: true, number: true, subject: true, customerRef: true, status: true, currency: true, salesOrderId: true, sentAt: true, createdAt: true } as const
const ORDER = { id: true, companyId: true, partyId: true, number: true, customerRef: true, status: true, currency: true, createdAt: true, portalOrderRequests: { select: { id: true, subject: true } } } as const

/** The record a page names: a request that became an order is that order. Null: unknown. */
export async function priceRecordOf(db: Reader, kind: OrderPriceKind, id: string): Promise<PriceRecord | null> {
  if (kind === 'REQUEST') {
    const row = await db.portalOrderRequest.findUnique({ where: { id }, select: REQUEST })
    if (!row) return null
    if (row.salesOrderId) return priceRecordOf(db, 'ORDER', row.salesOrderId)
    return { kind: 'REQUEST', id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, subject: row.subject?.trim() || row.customerRef?.trim() || '', status: row.status, currency: row.currency, since: row.sentAt ?? row.createdAt, requestIds: [row.id] }
  }
  const row = await db.salesOrder.findUnique({ where: { id }, select: ORDER })
  if (!row) return null
  return { kind: 'ORDER', id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, subject: row.portalOrderRequests.find((request) => request.subject?.trim())?.subject?.trim() || row.customerRef?.trim() || '', status: row.status, currency: row.currency, since: row.createdAt, requestIds: row.portalOrderRequests.map((request) => request.id) }
}

/** The prices may still be typed: a draft or sent request, an order until it is ready to go. */
const OPEN: Readonly<Record<OrderPriceKind, readonly string[]>> = { REQUEST: ['DRAFT', 'SENT'], ORDER: ['CONFIRMED', 'IN_PRODUCTION', 'READY'] }
export const pricesOpen = (record: Pick<PriceRecord, 'kind' | 'status'>): boolean => OPEN[record.kind].includes(record.status)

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

async function orderPriceLines(db: Reader, record: PriceRecord): Promise<PriceLine[]> {
  const rows = (await db.salesOrderLine.findMany({ where: { orderId: record.id, takenOut: false }, select: { id: true, kind: true, version: true, styleId: true, colourwayId: true, description: true, quantity: true, unitPrice: true, priceSource: true, agreedUnitPrice: true, priceToFollow: true }, orderBy: { seq: 'asc' } })).filter(isGoodsLine)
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
/** The audit row of a price given, read back (its amounts are marked in it). */
export function givenOf(after: unknown): GivenRow | null {
  const row = after as { givenId?: unknown; approvalRequestId?: unknown; lines?: unknown } | null
  if (!row || typeof row.givenId !== 'string' || !Array.isArray(row.lines)) return null
  return {
    givenId: row.givenId,
    approvalRequestId: typeof row.approvalRequestId === 'string' ? row.approvalRequestId : null,
    lines: row.lines.flatMap((entry: { lineId?: unknown; before?: unknown; byHand?: unknown; price?: unknown }) => {
      const price = plain(entry.price)
      return typeof entry.lineId === 'string' && price !== null ? [{ lineId: entry.lineId, before: plain(entry.before), byHand: plain(entry.byHand), price }] : []
    }),
  }
}

/** The prices each ask showed the customer, by the ask's id. */
export async function askedPricesOf(db: Reader, askIds: readonly string[], recordIds: readonly string[]): Promise<Map<string, GivenRow>> {
  if (askIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { action: PRICE_GIVEN_ACTION, recordId: { in: [...recordIds] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  const given = rows.flatMap((row) => givenOf(row.after) ?? [])
  return new Map(given.flatMap((row) => (row.approvalRequestId && askIds.includes(row.approvalRequestId) ? [[row.approvalRequestId, row] as const] : [])))
}

const recordIdsOf = (record: PriceRecord): string[] => [...new Set([record.id, ...record.requestIds])]

/** The newest ask of a price on this order, before or after its Confirm; one taken back says nothing any more. */
export async function priceAskOf(db: Reader, record: PriceRecord): Promise<PriceAskRow | null> {
  const ids = recordIdsOf(record)
  const row = await db.approvalRequest.findFirst({ where: { kind: 'ORDER_PRICE', recordType: { in: ['PortalOrderRequest', 'SalesOrder'] }, recordId: { in: ids }, partyId: record.partyId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, status: true, answer: true, createdAt: true, answeredAt: true } })
  if (!row) return null
  const shown = (await askedPricesOf(db, [row.id], ids)).get(row.id)
  return { id: row.id, status: row.status as ApprovalStatus, prices: shown ? shown.lines.map((line) => line.price) : [], answer: row.answer, askedAt: row.createdAt, answeredAt: row.answeredAt }
}

export async function priceFactsOf(db: Reader, record: PriceRecord, now: Date): Promise<PriceFacts> {
  const lines = record.kind === 'REQUEST' ? await requestPriceLines(db, record, now) : await orderPriceLines(db, record)
  const ask = await priceAskOf(db, record)
  return { record, lines, ask, state: orderPriceStateOf(lines, ask) }
}
