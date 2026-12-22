import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { askRecordsOfOrder, orderLineAskPlace } from '../line-asks/store'
import type { ReturnCase } from './rules'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, N11 / N31; contract § 3): the ORDER FAMILY — the records whose files a person
 * removes (the bytes stay, "Put back" brings them back) instead of deleting, and whose files a customer changes from its portal.
 * ONE map, record type → how its place is read: its company and customer (the brand wall: a file of another customer is "File not
 * found."), its order and its Draft/Sent order (a PortalOrderRequest), its line. OrderLineAsk (session 2): a new line the customer asks for
 * after Confirm.
 *
 * s4 (N30): and the returns: the photos of a return, of one of its rows, of a complaint. Such a place names its case (`returnCase`), no
 * order: no change note after a print, no quiet line; who may and until when are the case's own (./rules.ts caseChangeRefusal).
 */

type Reader = FactoryClient | CommandTx

export interface FamilyPlace {
  readonly recordType: string
  readonly recordId: string
  readonly companyId: string
  readonly partyId: string
  /** The sales order (null: a request not confirmed yet). */
  readonly orderId: string | null
  /** The Draft / Sent order (null: an order typed by the office, with no request). */
  readonly requestId: string | null
  /** The order's line (a SalesOrderLine) or the request's line (a PortalOrderRequestLine); null: the order or request itself. */
  readonly lineId: string | null
  /** The order's status (null: a request not confirmed yet). */
  readonly orderStatus: string | null
  /** The request's status (null: none). */
  readonly requestStatus: string | null
  /** s2-lines-tabs: a new-line ask refused or withdrawn and not asked again (its files no longer change from the portal). */
  readonly askEnded?: boolean
  /** s4 (N30): the return or the complaint the file is on (absent: an order's file). */
  readonly returnCase?: ReturnCase
}

type Resolver = (db: Reader, recordId: string) => Promise<FamilyPlace | null>

const orderPlace = async (db: Reader, orderId: string, recordType: string, recordId: string, lineId: string | null): Promise<FamilyPlace | null> => {
  const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true, status: true } })
  if (!order) return null
  const request = await db.portalOrderRequest.findFirst({ where: { salesOrderId: order.id }, select: { id: true, status: true }, orderBy: { createdAt: 'desc' } })
  return { recordType, recordId, companyId: order.companyId, partyId: order.partyId, orderId: order.id, requestId: request?.id ?? null, lineId, orderStatus: order.status, requestStatus: request?.status ?? null }
}

const requestPlace = async (db: Reader, requestId: string, recordType: string, recordId: string, lineId: string | null): Promise<FamilyPlace | null> => {
  const request = await db.portalOrderRequest.findUnique({ where: { id: requestId }, select: { id: true, companyId: true, partyId: true, status: true, salesOrderId: true } })
  if (!request) return null
  const order = request.salesOrderId ? await db.salesOrder.findUnique({ where: { id: request.salesOrderId }, select: { status: true } }) : null
  return { recordType, recordId, companyId: request.companyId, partyId: request.partyId, orderId: request.salesOrderId, requestId: request.id, lineId, orderStatus: order?.status ?? null, requestStatus: request.status }
}

const returnPlace = async (db: Reader, returnId: string, recordType: string, recordId: string, lineId: string | null): Promise<FamilyPlace | null> => {
  const rma = await db.returnAuthorisation.findUnique({ where: { id: returnId }, select: { id: true, companyId: true, siteId: true, partyId: true, status: true } })
  return rma && { recordType, recordId, companyId: rma.companyId, partyId: rma.partyId, orderId: null, requestId: null, lineId, orderStatus: null, requestStatus: null, returnCase: { kind: 'RETURN', id: rma.id, status: rma.status, siteId: rma.siteId } }
}

/** The order family's record types and how each one's place is read. */
export const ORDER_FAMILY: Readonly<Record<string, Resolver>> = Object.freeze({
  SalesOrder: (db: Reader, recordId: string) => orderPlace(db, recordId, 'SalesOrder', recordId, null),
  SalesOrderLine: async (db: Reader, recordId: string) => {
    const line = await db.salesOrderLine.findUnique({ where: { id: recordId }, select: { orderId: true } })
    return line ? orderPlace(db, line.orderId, 'SalesOrderLine', recordId, recordId) : null
  },
  PortalOrderRequest: (db: Reader, recordId: string) => requestPlace(db, recordId, 'PortalOrderRequest', recordId, null),
  PortalOrderRequestLine: async (db: Reader, recordId: string) => {
    const line = await db.portalOrderRequestLine.findUnique({ where: { id: recordId }, select: { requestId: true } })
    return line ? requestPlace(db, line.requestId, 'PortalOrderRequestLine', recordId, recordId) : null
  },
  OrderLineAsk: orderLineAskPlace, // s2-lines-tabs
  ReturnAuthorisation: (db: Reader, recordId: string) => returnPlace(db, recordId, 'ReturnAuthorisation', recordId, null),
  ReturnLine: async (db: Reader, recordId: string) => {
    const line = await db.returnLine.findUnique({ where: { id: recordId }, select: { returnId: true } })
    return line ? returnPlace(db, line.returnId, 'ReturnLine', recordId, recordId) : null
  },
  Complaint: async (db: Reader, recordId: string): Promise<FamilyPlace | null> => {
    const complaint = await db.complaint.findUnique({ where: { id: recordId }, select: { id: true, companyId: true, partyId: true, status: true } })
    return complaint && { recordType: 'Complaint', recordId, companyId: complaint.companyId, partyId: complaint.partyId, orderId: null, requestId: null, lineId: null, orderStatus: null, requestStatus: null, returnCase: { kind: 'COMPLAINT', id: complaint.id, status: complaint.status, siteId: null } }
  },
})

export const isOrderFamily = (recordType: string): boolean => Object.hasOwn(ORDER_FAMILY, recordType)

/** The file's place in the order family (null: not a file of the family, or its record is gone). */
export async function familyPlaceOf(db: Reader, file: { readonly recordType: string; readonly recordId: string }): Promise<FamilyPlace | null> {
  const resolve = Object.hasOwn(ORDER_FAMILY, file.recordType) ? ORDER_FAMILY[file.recordType] : undefined
  return resolve ? resolve(db, file.recordId) : null
}

/** Every record of the place's family (the order, its lines, its new-line asks, its requests and theirs; or the request and its lines; or the return and its rows; or the complaint): `type:id` keys. */
export async function familyRecordsOf(db: Reader, place: Pick<FamilyPlace, 'orderId' | 'requestId' | 'returnCase'>): Promise<Set<string>> {
  const out = new Set<string>()
  if (place.returnCase?.kind === 'COMPLAINT') out.add(`Complaint:${place.returnCase.id}`)
  if (place.returnCase?.kind === 'RETURN') {
    out.add(`ReturnAuthorisation:${place.returnCase.id}`)
    for (const line of await db.returnLine.findMany({ where: { returnId: place.returnCase.id }, select: { id: true } })) out.add(`ReturnLine:${line.id}`)
  }
  const requestIds = new Set<string>(place.requestId ? [place.requestId] : [])
  if (place.orderId) {
    out.add(`SalesOrder:${place.orderId}`)
    for (const line of await db.salesOrderLine.findMany({ where: { orderId: place.orderId }, select: { id: true } })) out.add(`SalesOrderLine:${line.id}`)
    for (const ask of await askRecordsOfOrder(db, place.orderId)) out.add(`${ask.recordType}:${ask.recordId}`) // s2-lines-tabs
    for (const request of await db.portalOrderRequest.findMany({ where: { salesOrderId: place.orderId }, select: { id: true } })) requestIds.add(request.id)
  }
  for (const requestId of requestIds) {
    out.add(`PortalOrderRequest:${requestId}`)
    for (const line of await db.portalOrderRequestLine.findMany({ where: { requestId }, select: { id: true } })) out.add(`PortalOrderRequestLine:${line.id}`)
  }
  return out
}

/** An order still being made: its files' changes reach the floor (not shipped, closed or cancelled). */
const DONE_ORDER: ReadonlySet<string> = new Set(['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'])
export const isOpenOrder = (status: string | null): boolean => status !== null && !DONE_ORDER.has(status)
