import type { FactoryClient } from '@nexus/factory-db'
import { customerNumberOf, type CustomerNumberKind } from '@nexus/factory-domain/sales/customer-numbers'
import type { Locale } from '@nexus/factory-domain/email/rules'
import type { CommandTx } from '../../core/command'
import { repairSeqOf } from '../../modules/sales/repairs-depth/their-number'
import { orderRefsOfShipment, orderWordsOf } from '../../modules/shipping/shipments/orders-of'
import type { RecordRef } from '../threads/threads'

/**
 * What the first mail of a conversation is about, as its customer calls it: "Your order 12 (PO-77)", in the customer's language. The page proposes
 * it as the subject. A subject is read by whoever gets the mail, so the office's own number never stands in it.
 *
 *   words   the record has a number of its own for its customer, or an order they gave a number
 *   ''      a customer's record that has none yet: the person writes the subject
 *   null    nothing to hide: another kind of record, or somebody who is no customer; the page proposes what it shows
 */
type Db = FactoryClient | CommandTx

interface Named {
  readonly kind: CustomerNumberKind
  readonly seq: number | null
  readonly ref: string | null
}

const OWN = { customerSeq: true, customerRef: true } as const
const named = (kind: CustomerNumberKind, row: { readonly customerSeq: number | null; readonly customerRef: string | null } | null): Named | null =>
  row && { kind, seq: row.customerSeq, ref: row.customerRef }

/** The records that the office numbers in a series all customers share. */
const NUMBERED: Readonly<Record<string, (db: Db, id: string) => Promise<Named | string | null>>> = {
  Inquiry: async (db, id) => named('REQUEST', await db.inquiry.findUnique({ where: { id }, select: OWN })),
  Quote: async (db, id) => named('QUOTE', await db.quote.findUnique({ where: { id }, select: OWN })),
  // What a customer ordered from the catalogue: "your order 7" from the day they sent it, and as the order it became.
  PortalOrderRequest: async (db, id) => {
    const request = await db.portalOrderRequest.findUnique({ where: { id }, select: { ...OWN, salesOrderId: true } })
    const order = request?.salesOrderId ? await db.salesOrder.findUnique({ where: { id: request.salesOrderId }, select: OWN }) : null
    return named('ORDER', order ?? request)
  },
  SalesOrder: async (db, id) => named('ORDER', await db.salesOrder.findUnique({ where: { id }, select: OWN })),
  ReturnAuthorisation: async (db, id) => named('RETURN', await db.returnAuthorisation.findUnique({ where: { id }, select: OWN })),
  Complaint: async (db, id) => named('COMPLAINT', await db.complaint.findUnique({ where: { id }, select: OWN })),
  RepairOrder: async (db, id) => {
    const repair = await db.repairOrder.findUnique({ where: { id }, select: { id: true, companyId: true, partyId: true } })
    return repair && { kind: 'REPAIR', seq: await repairSeqOf(db, repair), ref: null }
  },
  Shipment: async (db, id) => {
    const shipment = await db.shipment.findUnique({ where: { id }, select: { id: true, salesOrderId: true } })
    return shipment && orderWordsOf(await orderRefsOfShipment(db, shipment))
  },
  ServiceCase: async () => null,
  SampleRound: async () => null,
  WorkOrder: async () => null,
}

const DELIVERY: Readonly<Record<Locale, string>> = { it: 'La vostra consegna', en: 'Your delivery' }

export async function aboutForCustomer(db: Db, record: RecordRef, partyId: string | null): Promise<string | null> {
  const read = NUMBERED[record.type]
  if (!read || partyId === null) return null
  const party = await db.party.findUnique({ where: { id: partyId }, select: { roles: true, language: true } })
  if (!party?.roles.includes('CUSTOMER')) return null
  const locale: Locale = party.language === 'it' ? 'it' : 'en'
  const found = await read(db, record.id)
  if (record.type === 'Shipment') return `${DELIVERY[locale]}${typeof found === 'string' ? ` (${found})` : ''}`
  if (found === null || typeof found === 'string') return ''
  const words = customerNumberOf(found.kind, found.seq)?.words[locale]
  const ref = found.ref?.trim() || null
  return words ? `${words}${ref ? ` (${ref})` : ''}` : (ref ?? '')
}
