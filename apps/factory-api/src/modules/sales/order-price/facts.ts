import { LEATHER_NAME, type ReaderLocale, leatherNameIn, namedFor } from '../../../platform/portal/product-name'
import { priceYesOpen } from '../orders-depth/approval'
import type { FactoryClient } from '@nexus/factory-db'
import type { ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { isMarkedJson } from '@nexus/factory-domain/money/marked'
import { priceText, samePrice } from '@nexus/factory-domain/pricing/agreed'
import { requestPriceOnOrder } from './with-vat'
import { orderPriceStateOf, priceOfColours, PRICE_AGREED_ACTION, PRICE_AGREED_BACK_ACTION, PRICE_BACK_ACTION, PRICE_GIVEN_ACTION, priceHoldOf, type AskedLine, type GivenOnce, type OrderPriceState, type PricedLine, type PriceFrom, type PriceHold, type SizePrice } from '@nexus/factory-domain/sales/order-price/rules'
import type { OrderPriceKind } from '@nexus/factory-domain/sales/order-price/contracts'
import { SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { isGoodsLine, priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandTx } from '../../../core/command'
import { orderLineLeathers } from '../../pricing/agreed-or-list'
import { requestLineUnitPricesOf } from '../../pricing/portal'
import { readCatalogue } from '../portal-ordering/catalogue'
import { readAcceptedLineMap, readLines, readPeople, type LineRow } from '../portal-ordering/store'
import { companyDay } from '../../../core/zones'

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
  readonly from: PriceFrom
  /** The price behind one typed by hand: our list's or the agreed one. */
  readonly behind: string | null
  /** An order line's sizes with their pieces. */
  readonly sizes?: readonly { readonly size: string; readonly pieces: number }[]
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
  /** The order of a private customer: its prices stand with their VAT (a request's are without it). */
  readonly withVat: boolean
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
  /** The second person's yes to this price, while it is not there (orders-depth/approval priceYesOpen). */
  readonly second: 'WAITS' | 'NO' | null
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
const ORDER = { id: true, taxMode: true, companyId: true, partyId: true, number: true, customerRef: true, status: true, version: true, currency: true, createdAt: true, portalOrderRequests: { select: { id: true, subject: true } } } as const

/** The record a page names: a request that became an order is that order. Null: unknown. */
export async function priceRecordOf(db: Reader, kind: OrderPriceKind, id: string): Promise<PriceRecord | null> {
  if (kind === 'REQUEST') {
    const row = await db.portalOrderRequest.findUnique({ where: { id }, select: REQUEST })
    if (!row) return null
    if (row.salesOrderId) return priceRecordOf(db, 'ORDER', row.salesOrderId)
    return { kind: 'REQUEST', withVat: false, id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, subject: row.subject?.trim() || row.customerRef?.trim() || '', status: row.status, version: row.version, currency: row.currency, since: row.sentAt ?? row.createdAt, requestIds: [row.id] }
  }
  const row = await db.salesOrder.findUnique({ where: { id }, select: ORDER })
  if (!row) return null
  return { kind: 'ORDER', withVat: priceBasisOf(row.taxMode) === 'GROSS', id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number, subject: row.portalOrderRequests.find((request) => request.subject?.trim())?.subject?.trim() || row.customerRef?.trim() || '', status: row.status, version: row.version, currency: row.currency, since: row.createdAt, requestIds: row.portalOrderRequests.map((request) => request.id) }
}

/** The prices may still be typed: a draft or sent request, an order until it is ready to go, also while it waits for our yes. */
const OPEN: Readonly<Record<OrderPriceKind, readonly string[]>> = { REQUEST: ['DRAFT', 'SENT'], ORDER: ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'] }
/** The goods left: a price that stands is fixed; a line that has none yet still gets its first one (orders/first-price). */
export const LEFT_STATUSES: readonly string[] = Object.freeze(['PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED'])
export const lineOpen = (record: Pick<PriceRecord, 'kind' | 'status'>, line: Pick<PriceLine, 'price'>): boolean =>
  OPEN[record.kind].includes(record.status) || (record.kind === 'ORDER' && LEFT_STATUSES.includes(record.status) && line.price === null)
export const pricesOpen = (record: Pick<PriceRecord, 'kind' | 'status'>, lines: readonly Pick<PriceLine, 'price'>[]): boolean => OPEN[record.kind].includes(record.status) || lines.some((line) => lineOpen(record, line))

async function namesOf(db: Reader, lines: readonly { readonly styleId: string | null; readonly materialValueId: string | null }[], locale?: ReaderLocale) {
  const styleIds = [...new Set(lines.flatMap((line) => (line.styleId ? [line.styleId] : [])))]
  const valueIds = [...new Set(lines.flatMap((line) => (line.materialValueId ? [line.materialValueId] : [])))]
  const kept = styleIds.length === 0 ? [] : await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } })
  return {
    styles: new Map((await namedFor(db, kept, locale)).map((style) => [style.id, style.name?.trim() || style.code])),
    values: new Map((valueIds.length === 0 ? [] : await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: LEATHER_NAME })).map((value) => [value.id, leatherNameIn(value, locale)])),
  }
}

type NamedRow = { readonly row: LineRow; readonly styleId: string; readonly colourwayId: string }
/**
 * What each line without a colour would cost, colour by colour: the whole request is asked once for each colour, so the pieces of one product still
 * count together. A product with no colour at all has no price here.
 */
async function pricesByColour(db: Reader, record: PriceRecord, day: string, chain: Parameters<typeof requestLineUnitPricesOf>[3], named: readonly NamedRow[], open: readonly { readonly row: LineRow; readonly styleId: string }[], piecesOf: (row: LineRow) => number) {
  const out = new Map<string, ReturnType<typeof priceOfColours>>()
  if (open.length === 0) return out
  const rows = await db.colourway.findMany({ where: { styleId: { in: [...new Set(open.map((line) => line.styleId))] }, status: 'ACTIVE', OR: [{ brandPartyId: null }, { brandPartyId: record.partyId }] }, select: { id: true, styleId: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
  const colours = new Map(open.map((line) => [line.styleId, rows.filter((row) => row.styleId === line.styleId).map((row) => row.id)]))
  const askOf = ({ row, styleId, colourwayId }: NamedRow) => ({ id: row.id, styleId, colourwayId, materialValueId: row.materialValueId, sizes: [{ quantity: piecesOf(row) }] })
  const found = new Map<string, ({ readonly price: string; readonly from: 'AGREED' | 'OFFER' | 'LIST' } | null)[]>(open.map((line) => [line.row.id, []]))
  for (let place = 0; place < Math.max(...[...colours.values()].map((ids) => ids.length)); place++) {
    const now = open.flatMap((line) => { const ids = colours.get(line.styleId)!; return ids.length === 0 ? [] : [{ ...line, colourwayId: ids[Math.min(place, ids.length - 1)]!, asks: place < ids.length }] })
    const prices = await requestLineUnitPricesOf(db, record, day as Parameters<typeof requestLineUnitPricesOf>[2], chain, [...named, ...now].map(askOf))
    for (const line of now) if (line.asks) { const price = prices.get(line.row.id) ?? null; found.get(line.row.id)!.push(price === null ? null : { price: price.unitPrice, from: ofYearOrList(price.source) }) }
  }
  for (const [id, prices] of found) out.set(id, priceOfColours(prices))
  return out
}

/** Where a price nobody typed comes from: agreed for the year, our offer that waits for their yes, or the list. */
const ofYearOrList = (source: string): 'AGREED' | 'OFFER' | 'LIST' => (source === 'LIST' || source === 'OFFER' ? source : 'AGREED')

async function requestPriceLines(db: Reader, record: PriceRecord, now: Date, locale?: ReaderLocale): Promise<PriceLine[]> {
  const rows = await readLines(db, [record.id])
  const people = rows.some((row) => row.byPerson) ? await readPeople(db, [record.id]) : []
  const piecesOf = (row: LineRow): number => {
    const persons = people.filter((person) => person.lineId === row.id).length
    return row.sizes.length > 0 ? row.sizes.reduce((sum, size) => sum + size.quantity, 0) : persons > 0 ? persons : (row.quantity ?? 0)
  }
  const day = await companyDay(db, record.companyId, now)
  const named = rows.flatMap((row) => (row.styleId && row.colourwayId ? [{ row, styleId: row.styleId, colourwayId: row.colourwayId }] : []))
  const uncoloured = rows.flatMap((row) => (row.styleId && !row.colourwayId ? [{ row, styleId: row.styleId }] : []))
  const catalogue = named.length + uncoloured.length === 0 ? null : await readCatalogue(db, { companyId: record.companyId, partyId: record.partyId, day, styleIds: [...named, ...uncoloured].map((line) => line.styleId) })
  // The price as the Confirm takes it: the agreed prices and the list, asked for the line itself. Whether the product is shown in the customer's
  // catalogue (not released yet, no size offered) is another question, and changes no price.
  const live = catalogue ? await requestLineUnitPricesOf(db, record, day, catalogue.chain.levels, named.map(({ row, styleId, colourwayId }) => ({ id: row.id, styleId, colourwayId, materialValueId: row.materialValueId, sizes: [{ quantity: piecesOf(row) }] }))) : new Map<string, { unitPrice: string; source: string } | null>()
  const byColour = catalogue ? await pricesByColour(db, record, day, catalogue.chain.levels, named, uncoloured, piecesOf) : new Map<string, ReturnType<typeof priceOfColours>>()
  const names = await namesOf(db, rows, locale)
  return rows.map((row): PriceLine => {
    const found = live.get(row.id) ?? null
    const known = found?.unitPrice ?? null
    const open = byColour.get(row.id) ?? null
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
      price: byHand ?? text(known ?? open?.price),
      agreed: byHand === null && known !== null && found!.source === 'AGREED',
      from: byHand !== null ? 'HAND' : known !== null ? ofYearOrList(found!.source) : (open?.from ?? 'NONE'),
      behind: byHand === null ? null : text(known ?? open?.price),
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

const orderPriceLines = async (db: Reader, record: PriceRecord, locale?: ReaderLocale): Promise<PriceLine[]> => pricedOrderLines(db, [record.id], locale)

/** The goods lines of these orders with their prices as they stand, order by order. */
export async function pricedOrderLines(db: Reader, orderIds: readonly string[], locale?: ReaderLocale): Promise<(PriceLine & { readonly orderId: string })[]> {
  if (orderIds.length === 0) return []
  // A line that is closed whole before it ever had a price (the same pieces in another colour) asks for none.
  const rows = (await db.salesOrderLine.findMany({ where: { orderId: { in: [...orderIds] }, takenOut: false }, select: { id: true, orderId: true, kind: true, closedShortQuantity: true, version: true, styleId: true, colourwayId: true, description: true, quantity: true, sizes: { select: { size: true, quantity: true, unitPrice: true }, orderBy: { size: 'asc' } }, unitPrice: true, priceSource: true, agreedUnitPrice: true, priceToFollow: true }, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }] })).filter(isGoodsLine).filter((row) => !(row.priceToFollow && row.closedShortQuantity !== null && row.closedShortQuantity >= row.quantity))
  const leathers = await orderLineLeathers(db, rows.map((row) => row.id))
  const lines = rows.map((row) => ({ ...row, materialValueId: leathers.get(row.id) ?? null }))
  const names = await namesOf(db, lines, locale)
  return lines.map((row) => ({
    orderId: row.orderId,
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
    sizes: row.sizes.map((size) => ({ size: size.size, pieces: size.quantity })),
    agreed: row.priceSource === 'AGREED',
    from: row.priceToFollow ? 'NONE' : (row.priceSource ?? 'LIST'),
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
  /** What each size cost before, when one of them had a price of its own: one price for the line took them away. */
  readonly sizesBefore?: readonly SizePrice[]
  /** It is the price the customer typed for this line: that is their yes to it, whatever they answer about the others. */
  readonly own?: true
}
export interface GivenRow {
  readonly givenId: string
  /** The customer is to be asked, once the second person said yes (./after-yes). */
  readonly askAfterYes?: boolean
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
  const row = after as { givenId?: unknown; approvalRequestId?: unknown; askAfterYes?: unknown; lines?: unknown } | null
  if (!row || typeof row.givenId !== 'string' || !Array.isArray(row.lines)) return null
  return {
    givenId: row.givenId,
    approvalRequestId: typeof row.approvalRequestId === 'string' ? row.approvalRequestId : null,
    ...(row.askAfterYes === true ? { askAfterYes: true } : {}),
    lines: row.lines.flatMap((entry: { lineId?: unknown; before?: unknown; byHand?: unknown; price?: unknown; bySize?: unknown; sizesBefore?: unknown; own?: unknown }) => {
      const price = plain(entry.price)
      const sizesBefore = sizesOf(entry.sizesBefore)
      return typeof entry.lineId === 'string' && price !== null ? [{ lineId: entry.lineId, before: plain(entry.before), byHand: plain(entry.byHand), price, bySize: sizesOf(entry.bySize), ...(sizesBefore ? { sizesBefore } : {}), ...(entry.own === true ? { own: true as const } : {}) }] : []
    }),
  }
}

/**
 * The order this one was split from (and the one before that): what was said about a price goes with its line. `into`: its lines, each with the lines
 * of today it became; `until`: what was given on it later speaks of the lines that stayed.
 */
export interface SplitSource {
  readonly record: PriceRecord
  readonly until: Date
  readonly into: ReadonlyMap<string, readonly string[]>
}
const SPLITS_FOLLOWED = 10
export async function splitSourcesOf(db: Reader, record: PriceRecord): Promise<SplitSource[]> {
  if (record.kind !== 'ORDER') return []
  const out: SplitSource[] = []
  let id = record.id
  let today: ReadonlyMap<string, readonly string[]> | null = null
  while (out.length < SPLITS_FOLLOWED) {
    const row = await db.auditLog.findFirst({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', recordId: id }, select: { at: true, after: true } })
    const after = (row?.after ?? {}) as { readonly splitFrom?: unknown; readonly lineFrom?: unknown }
    if (!row || typeof after.splitFrom !== 'string' || !Array.isArray(after.lineFrom)) break
    const into = new Map<string, readonly string[]>()
    for (const pair of after.lineFrom as readonly { readonly from?: unknown; readonly to?: unknown }[]) {
      if (typeof pair?.from !== 'string' || typeof pair.to !== 'string') continue
      into.set(pair.from, [...(into.get(pair.from) ?? []), ...(today ? (today.get(pair.to) ?? []) : [pair.to])])
    }
    const source = await priceRecordOf(db, 'ORDER', after.splitFrom)
    if (!source) break
    out.push({ record: source, until: row.at, into })
    id = after.splitFrom
    today = into
  }
  return out
}

export interface PastRow extends GivenRow {
  readonly at: Date
  readonly byId: string | null
  /** Given on the order this one was split from: when it left it. */
  readonly until?: Date
  /** The press that wrote it: a change of the order written by the same press is the same price. */
  readonly pressId: string
}

/** Every price given on this order, its request and the order it was split from, newest first, each at the lines of today; one taken back is left out. */
async function givenRowsOf(db: Reader, record: PriceRecord, sources: readonly SplitSource[] = []): Promise<PastRow[]> {
  const own = await givenOn(db, record)
  const before: PastRow[] = []
  for (const source of sources) {
    for (const row of await givenOn(db, source.record)) if (row.at <= source.until) before.push({ ...row, until: source.until, lines: row.lines.flatMap((line) => (source.into.get(line.lineId) ?? []).map((lineId) => ({ ...line, lineId }))) })
  }
  return [...own, ...before]
}

/** A price given on a request, as the order that came of it writes it: every amount of the row. */
const lineWith = (line: GivenLine, as: (price: string) => string): GivenLine => {
  const sizes = (rows: readonly SizePrice[]) => rows.map((size) => ({ ...size, price: as(size.price) }))
  return {
    ...line,
    price: as(line.price),
    before: line.before === null ? null : as(line.before),
    byHand: line.byHand === null ? null : as(line.byHand),
    ...(line.bySize ? { bySize: sizes(line.bySize) } : {}),
    ...(line.sizesBefore ? { sizesBefore: sizes(line.sizesBefore) } : {}),
  }
}

async function givenOn(db: Reader, record: PriceRecord): Promise<PastRow[]> {
  const onOrder = await requestPriceOnOrder(db, record)
  const rows = await db.auditLog.findMany({ where: { action: { in: [PRICE_GIVEN_ACTION, PRICE_BACK_ACTION] }, recordId: { in: recordIdsOf(record) } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, after: true, at: true, actorId: true, requestId: true, recordId: true } })
  const back = new Set(rows.flatMap((row) => (row.action === PRICE_BACK_ACTION ? [String((row.after as { givenId?: unknown } | null)?.givenId)] : [])))
  const given = rows.flatMap((row): PastRow[] => {
    const one = row.action === PRICE_GIVEN_ACTION ? givenOf(row.after) : null
    return one && !back.has(one.givenId) ? [{ ...one, lines: record.withVat && row.recordId !== record.id ? one.lines.map((line) => lineWith(line, onOrder)) : one.lines, at: row.at, byId: row.actorId, pressId: row.requestId }] : []
  })
  if (given.length === 0) return []
  const replaced = await replacedOn(db, record)
  // What was given on the request speaks of the order lines its Confirm made from each of them; a line the map does not name is no line of today.
  const into = new Map<string, readonly string[]>()
  if (record.kind === 'ORDER') for (const requestId of record.requestIds) for (const entry of (await readAcceptedLineMap(db, requestId)) ?? []) into.set(entry.requestLineId, entry.into)
  return given.map((row) => ({ ...row, lines: withReplaced(row.lines.flatMap((line) => (into.get(line.lineId) ?? [line.lineId]).map((lineId) => ({ ...line, lineId }))), row.at, replaced) }))
}

/** What was given last on these lines, and by whom; also on the order they were split from. Null: nothing. */
export const givenForLines = async (db: Reader, record: PriceRecord): Promise<PastRow | null> => (await givenRowsOf(db, record, await splitSourcesOf(db, record)))[0] ?? null

/** A line of the order that another one took the place of (the same pieces in another colour), oldest first: what was said of the first speaks of the second. */
export interface Replaced {
  readonly at: Date
  readonly from: string
  readonly to: string
}
export async function replacedOn(db: Reader, record: PriceRecord): Promise<Replaced[]> {
  if (record.kind !== 'ORDER') return []
  const rows = await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: record.id, action: 'orders.amend' }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { at: true, after: true } })
  return rows.flatMap((row) => {
    const pairs = ((row.after ?? {}) as { readonly lineFrom?: unknown }).lineFrom
    return Array.isArray(pairs) ? (pairs as readonly { readonly from?: unknown; readonly to?: unknown }[]).flatMap((pair) => (typeof pair?.from === 'string' && typeof pair.to === 'string' ? [{ at: row.at, from: pair.from, to: pair.to }] : [])) : []
  })
}
function withReplaced<L extends { readonly lineId: string }>(lines: readonly L[], at: Date, replaced: readonly Replaced[]): L[] {
  const out = [...lines]
  for (const pair of replaced) if (at <= pair.at) out.push(...out.filter((line) => line.lineId === pair.from).map((line) => ({ ...line, lineId: pair.to })))
  return out
}

/** One line's price in a change of the order, and what the customer said to it. */
interface Told extends GivenOnce {
  readonly at: Date
  readonly lineId: string
}

/**
 * The prices that changed with the order's lines (the Lines tab, a priced change), as the customer answered them: its yes to a changed order is a yes
 * to every price of it; its no, and a change it wished for itself, speak of the prices that change moved. The price window writes such a change too: that is its own row, not two, until the customer
 * says yes to the order as that change left it.
 */
async function toldByChanges(db: Reader, record: PriceRecord, sources: readonly SplitSource[]): Promise<Told[]> {
  if (record.kind !== 'ORDER') return []
  const out: Told[] = []
  for (const { of, until, into } of [{ of: record, until: null, into: null }, ...sources.map((source) => ({ of: source.record, until: source.until, into: source.into }))]) {
    const changes = await db.salesOrderAmendment.findMany({ where: { orderId: of.id, ...(until ? { createdAt: { lt: until } } : {}) }, select: { id: true, createdAt: true, requestId: true, before: true, after: true } })
    if (changes.length === 0) continue
    const replaced = await replacedOn(db, of)
    const ids = changes.map((change) => change.id)
    const presses = new Set((await db.auditLog.findMany({ where: { recordId: { in: recordIdsOf(of) }, action: { in: [PRICE_GIVEN_ACTION, PRICE_BACK_ACTION] } }, select: { requestId: true } })).map((row) => row.requestId))
    const theirs = new Set((await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: of.id, action: 'orders.amend' }, select: { after: true } })).flatMap((row) => { const after = (row.after ?? {}) as { readonly amendmentId?: unknown; readonly customerSaidYes?: unknown }; return after.customerSaidYes === true && typeof after.amendmentId === 'string' ? [after.amendmentId] : [] }))
    const asked = await db.approvalRequest.findMany({ where: { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: { in: ids } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { recordId: true, status: true } })
    for (const change of changes) {
      const answers = asked.filter((row) => row.recordId === change.id).map((row) => row.status)
      // The customer said yes to the changed order as it is shown: to every price of it. A change that is their own wish is a yes to what it moved, no more.
      const toAll = answers.some((status) => SAID[status] === 'YES')
      // A change the price window wrote is told by its own row, but for the yes to the order asked after it: a price taken back has no other.
      if (!toAll && presses.has(change.requestId)) continue
      const said: GivenOnce['said'] = toAll || theirs.has(change.id) ? 'YES' : answers.some((status) => SAID[status] === 'NO') ? 'NO' : answers.includes('OPEN') ? 'NO_ANSWER' : 'NOT_ASKED'
      const before = new Map(pricesIn(change.before).map((line) => [line.id, line.price]))
      for (const line of pricesIn(change.after)) {
        const was = before.get(line.id) ?? null
        // A line the change left at its price is spoken of by a yes to the whole order only.
        // A line this change added: held by the customer's no, or its silence; nobody was asked, or it was their own wish: it read no price of it, so nothing is said.
        const nothingSaid = was === null ? said === 'NOT_ASKED' || said === 'YES' : samePrice(was, line.price)
        if (!toAll && nothingSaid) continue
        const told = withReplaced([{ lineId: line.id, at: change.createdAt, before: was, price: line.price, said }], change.createdAt, replaced)
        for (const one of told) for (const lineId of into ? (into.get(one.lineId) ?? []) : [one.lineId]) out.push({ ...one, lineId })
      }
    }
  }
  return out
}

/** The prices of an order's snapshot, line by line; a line whose price is still to come has none. */
function pricesIn(snapshot: unknown): { readonly id: string; readonly price: string }[] {
  const lines = (snapshot as { readonly lines?: unknown } | null)?.lines
  if (!Array.isArray(lines)) return []
  return (lines as readonly { readonly id?: unknown; readonly unitPrice?: unknown; readonly priceToFollow?: unknown }[]).flatMap((line) => (typeof line?.id === 'string' && (typeof line.unitPrice === 'string' || typeof line.unitPrice === 'number') && line.priceToFollow !== true ? [{ id: line.id, price: priceText(String(line.unitPrice)) }] : []))
}

/** The prices each ask showed the customer, at the lines of today, by the ask's id. */
export async function askedLinesOf(db: Reader, record: PriceRecord, askIds: readonly string[]): Promise<Map<string, readonly AskedLine[]>> {
  if (askIds.length === 0) return new Map()
  return new Map((await givenRowsOf(db, record, await splitSourcesOf(db, record))).flatMap((row) => (row.approvalRequestId && askIds.includes(row.approvalRequestId) ? [[row.approvalRequestId, row.lines] as const] : [])))
}

const recordIdsOf = (record: PriceRecord): string[] => [...new Set([record.id, ...record.requestIds])]

/** The customer's asks about these prices, newest first; of an order it was split from only those asked before the split: a later one is about the lines that stayed. */
const asksOf = (db: Reader, record: PriceRecord, sources: readonly SplitSource[]) => db.approvalRequest.findMany({ where: { kind: 'ORDER_PRICE', recordType: { in: ['PortalOrderRequest', 'SalesOrder'] }, OR: [{ recordId: { in: recordIdsOf(record) } }, ...sources.map((source) => ({ recordId: { in: recordIdsOf(source.record) }, createdAt: { lte: source.until } }))], partyId: record.partyId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, status: true, answer: true, createdAt: true, answeredAt: true } })

/** A price given while a changed order waited was asked with that order (write.ts): the answer to it is the answer to the price. */
async function withChangedOrders(db: Reader, asks: Awaited<ReturnType<typeof asksOf>>, given: readonly GivenRow[]): Promise<Awaited<ReturnType<typeof asksOf>>> {
  const ids = [...new Set(given.flatMap((row) => (row.approvalRequestId !== null && !asks.some((ask) => ask.id === row.approvalRequestId) ? [row.approvalRequestId] : [])))]
  if (ids.length === 0) return asks
  const others = await db.approvalRequest.findMany({ where: { id: { in: ids }, kind: 'REVISED_ORDER' }, select: { id: true, status: true, answer: true, createdAt: true, answeredAt: true } })
  return [...asks, ...others].sort((one, other) => other.createdAt.getTime() - one.createdAt.getTime())
}

/** An answer given after the split of an order is about the lines they saw, those that stayed: of the ones that had left it says nothing. */
const answeredAsSeen = (asks: Awaited<ReturnType<typeof asksOf>>, given: readonly PastRow[]): Awaited<ReturnType<typeof asksOf>> =>
  asks.map((ask) => {
    const until = given.find((row) => row.approvalRequestId === ask.id)?.until
    return until && ask.answeredAt !== null && ask.answeredAt > until ? { ...ask, status: 'WITHDRAWN' as const, answer: null, answeredAt: null } : ask
  })

/** "They said yes elsewhere": the newest one that was not taken back; an answer the customer gave after it wins. */
async function agreedElsewhereOf(db: Reader, record: PriceRecord, answeredAt: Date | null, sources: readonly SplitSource[]): Promise<AgreedElsewhere | null> {
  const own = await agreedOn(db, record, answeredAt)
  if (own) return own
  for (const source of sources) {
    const past = await agreedOn(db, source.record, answeredAt)
    if (past && past.at <= source.until) return { ...past, lines: past.lines.flatMap((line) => (source.into.get(line.lineId) ?? []).map((lineId) => ({ ...line, lineId }))) }
  }
  return null
}
async function agreedOn(db: Reader, record: PriceRecord, answeredAt: Date | null): Promise<AgreedElsewhere | null> {
  const rows = await db.auditLog.findMany({ where: { action: { in: [PRICE_AGREED_ACTION, PRICE_AGREED_BACK_ACTION] }, recordId: record.id }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, at: true, actorId: true, after: true } })
  const row = rows[0]
  if (!row || row.action !== PRICE_AGREED_ACTION || (answeredAt !== null && answeredAt > row.at)) return null
  const given = givenOf({ givenId: (row.after as { agreedId?: unknown } | null)?.agreedId, lines: (row.after as { lines?: unknown } | null)?.lines })
  if (given === null) return null
  const lines = withReplaced(given.lines, row.at, await replacedOn(db, record))
  return { id: given.givenId, at: row.at, byId: row.actorId, words: plain((row.after as { words?: unknown }).words) ?? '', lines }
}

const SAID: Partial<Record<string, GivenOnce['said']>> = { APPROVED: 'YES', APPROVED_WITH_CHANGES: 'YES', REFUSED: 'NO' }

/** The prices our question for this order's price showed the customer, by the line of today: read, whatever they answered. None asked, or taken back by us (they may never have opened it): empty. */
export async function pricesAskedOf(db: Reader, kind: OrderPriceKind, id: string, now: Date): Promise<ReadonlyMap<string, string>> {
  const record = await priceRecordOf(db, kind, id)
  const ask = record ? (await priceFactsOf(db, record, now, { holds: false })).ask : null
  return new Map((ask && ask.status !== 'WITHDRAWN' ? ask.lines : []).map((line) => [line.lineId, line.price]))
}

/** `holds` off: the customer's own page needs the lines and the ask alone. */
export async function priceFactsOf(db: Reader, record: PriceRecord, now: Date, options: { readonly holds?: boolean; /** a customer reads them: the products in their language */ readonly locale?: ReaderLocale } = {}): Promise<PriceFacts> {
  const lines = record.kind === 'REQUEST' ? await requestPriceLines(db, record, now, options.locale) : await orderPriceLines(db, record, options.locale)
  const sources = await splitSourcesOf(db, record)
  const given = await givenRowsOf(db, record, sources)
  const asks = answeredAsSeen(await withChangedOrders(db, await asksOf(db, record, sources), given), given)
  const newest = asks[0] ?? null
  const ask: PriceAskRow | null = newest && { id: newest.id, status: newest.status as ApprovalStatus, lines: given.find((row) => row.approvalRequestId === newest.id)?.lines ?? [], answer: newest.answer, askedAt: newest.createdAt, answeredAt: newest.answeredAt }
  const byHand = await agreedElsewhereOf(db, record, newest?.answeredAt ?? null, sources)
  const second = record.kind === 'ORDER' ? await priceYesOpen(db, record.id) : null
  // Asked for, but it waited for our second person and never went out: no answer is there, so nothing is invoiced as if it were.
  const saidOf = (row: GivenRow): GivenOnce['said'] => (row.approvalRequestId === null ? (row.askAfterYes && second === null ? 'NO_ANSWER' : 'NOT_ASKED') : (SAID[asks.find((one) => one.id === row.approvalRequestId)?.status ?? ''] ?? 'NO_ANSWER'))
  const told = options.holds === false ? [] : await toldByChanges(db, record, sources)
  const holds = new Map<string, PriceHold>()
  for (const line of options.holds === false ? [] : lines) {
    const story: Told[] = given.flatMap((row) => row.lines.filter((one) => one.lineId === line.lineId).map((one): Told => ({ at: row.at, lineId: one.lineId, before: one.before, price: one.price, said: one.own ? 'YES' : saidOf(row) })))
    const all = [...story, ...told.filter((one) => one.lineId === line.lineId)].sort((one, other) => other.at.getTime() - one.at.getTime())
    const hold = priceHoldOf(line, all, byHand?.lines.find((one) => one.lineId === line.lineId) ?? null) ?? (second === 'WAITS' ? 'YES_WAITS' : second === 'NO' ? 'YES_NO' : null)
    if (hold) holds.set(line.lineId, hold)
  }
  return { record, lines, ask, byHand, second, holds, state: orderPriceStateOf(lines, ask, byHand?.lines ?? null) }
}
