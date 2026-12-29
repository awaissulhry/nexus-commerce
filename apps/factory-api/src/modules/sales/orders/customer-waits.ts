import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { anyOf, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { DESIGN_APPROVAL_KINDS } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { PARTY_SCOPE } from '../../parties/store'
import { shipmentsOfOrderWhere } from '../../shipping/shipments/orders-of'
import { atWarehouseOf } from '../../shipping/warehouse-leg/portal'
import { officeContextOf } from './access'
import { customerOfferOf, type CustomerOffer } from '../portal-ordering/catalogue'
import type { CustomerWaitKind } from './customer-waits-contract'
import { ownOrdersOf } from './on-the-order'
import { hearsWaitsOf } from './money-waits'
import { whereOf } from './orders'
import type { Reader } from './store'
import { waitingForTheYes } from './waits' // next round 2026-12-18 (B4): ACCEPT = the ONE rule of "waits for the new yes"
import { openAboutBefore } from '../../../platform/approvals-out/picture-before'
import { orderDesignRecords } from './design-records' // owr-s1-r5-2
import { groupToday } from '../../../core/today'
import { companyDay } from '../../../core/zones'

/**
 * owr-s2-9c (S2 web's ask 2026-11-30 07:27; O9 the customer's Portal settings › "Asks that wait for the customer"; prototype rec.js:245 +
 * waitingOf rec.js:498-527, side 'them') — GET /sales/customers/:partyId/customer-waits (./customer-waits-contract.ts):
 *
 * THE WALL. The customer first: it exists and the reader reaches it — orders.view over it (the orders' own scope) or parties.view over
 * it (the customer page's) — else 404 "Customer not found." (the words an unknown customer gets: a person limited to Brand Beta asking
 * for Brand Alpha learns nothing). Its orders then as the orders list scopes them (./orders.ts whereOf: orders.view over the order, or
 * the designer's own orders: on-the-order.ts ownOrdersOf), of THIS customer only (partyId equality, read on the server). Every fact
 * below is read for those order ids only.
 *
 * THE THINGS (office words; never an amount, a price, a worker, a basket number or an office note):
 *   DESIGN      an OPEN ARTWORK / PROOF approval on the order or one of its lines (the portal sheet's "Design: your yes?")
 *   ACCEPT      the changed order waits for the customer's yes: the order page's own ACCEPT row, an OPEN ask of this customer on one
 *               of its revisions (./waits.ts waitingForTheYes; next round 2026-12-18, B4) — not after its no, nor a withdrawn ask
 *   LABEL       a shipment of the order at the factory's warehouse that waits for the customer's label (S3's warehouse leg read,
 *               the portal sheet's SEND_LABEL rule: arrived, not sent on, no label)
 *   FILE        an OPEN UPLOAD_DOCUMENT task of the portal on the order: the factory asked the customer for a document
 *   FILE_CHECK  the customer's own ask for a file on the order that the factory answered (ARRIVED): the customer checks it
 *   DEPOSIT     an OPEN deposit request of the order (the deposit's own: no before-shipping step) — every one, as the portal's own
 *               order page says "Deposit to pay by …" for every OPEN request (portal-orders/store.ts readDeposits + the web's
 *               openDeposits) and the design's waitingOf adds 'them' for every payment step due (rec.js:519 `PL.due`).
 *               owr-s2-29 (look round 3, C-O9): it no longer asks for the order's depositRequired mark — an extra deposit asked
 *               after a change (SEED-SO-W39-02: depositRequired false, its request OPEN) waited on the customer in the portal and
 *               was missing here ("Nothing waits for the customer.").
 *   REST        an OPEN before-shipping request of the order (the rest of the payment)
 *   (DEPOSIT and REST only to who hears that an order waits for money: ./money-waits.ts; to everybody else the answer says neither)
 * A read: no command, no event, nothing written.
 */

/** The orders a customer has open (at most this many, oldest first). */
export const CUSTOMER_WAITS_ORDERS = 200

/** Not open any more: nothing waits on the customer. */
const ENDED_STATUSES = ['CLOSED', 'CANCELLED', 'DELIVERED'] as const

type Words = { readonly en: string; readonly it: string }

/**
 * Each thing's office words (en + it); the web may word the kind itself.
 * owr-s2-f3b: DESIGN and ACCEPT are also the order page's words for the same asks (production-read.ts askWaitWordsOf: ONE source), and
 * the office's Italian word for the design is "grafica" (the lead's word 2026-12-04 Q4; the portal's own "disegno" words are lane S1's).
 */
export const CUSTOMER_WAIT_WORDS: Readonly<Record<Exclude<CustomerWaitKind, 'FILE_CHECK'>, Words>> = Object.freeze({
  DESIGN: { en: "The design waits for the customer's approval", it: "La grafica attende l'approvazione del cliente" }, // owr-s2-f3b: "grafica"
  ACCEPT: { en: 'The changed order waits for the customer to accept it', it: "L'ordine modificato attende l'accettazione del cliente" },
  LABEL: { en: 'The shipping label is not sent yet', it: "L'etichetta di spedizione non è ancora arrivata" },
  FILE: { en: 'The customer sends a file', it: 'Il cliente invia un file' },
  DEPOSIT: { en: 'The deposit is open', it: "L'acconto è aperto" },
  REST: { en: 'The rest of the payment is open', it: 'Il saldo è aperto' },
})

/** FILE_CHECK names the file the customer asked for (its own words). */
export const fileCheckWords = (what: string): Words => ({ en: `The customer checks our file: ${what}`, it: `Il cliente controlla il nostro file: ${what}` })

export interface CustomerWaitThing {
  readonly kind: CustomerWaitKind
  readonly words: Words
}

export interface CustomerWaitsAnswer {
  readonly partyId: string
  /** What the customer finds on its product page: a list or agreed prices, only its own products (there was never a list), or nothing. */
  readonly offer: CustomerOffer
  /** false: of one of these orders this person does not hear whether a payment is open. */
  readonly moneyTold: boolean
  readonly orders: { readonly orderId: string; readonly number: string; readonly things: CustomerWaitThing[] }[]
}

/** GET /sales/customers/:partyId/customer-waits (see the file's head). */
export async function customerWaits(caller: CommandCaller, partyId: string): Promise<CustomerWaitsAnswer> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!isUuid(partyId)) throw new NotFoundError('Customer not found.')
  return caller.withClient(async (db) => {
    // owr-s2-29: ONE clause for "either right" (anyOf): a reader of every customer has the empty clause, and Prisma drops an empty object
    // inside OR (`OR: [{}, NO_ROWS]` matched no row: Sales with orders.view over every customer and no parties.view got 404).
    const reached = await db.party.findFirst({
      where: { AND: [{ id: partyId }, anyOf([scopeWhere(actor, ORDERS_VIEW, { party: 'id' }), scopeWhere(actor, PARTIES_VIEW, PARTY_SCOPE)]) as Prisma.PartyWhereInput] },
      select: { id: true },
    })
    if (!reached) throw new NotFoundError('Customer not found.')
    const orders = await db.salesOrder.findMany({
      where: { AND: [whereOf(context, { partyId }, await groupToday(db, serverClock.now()), await ownOrdersOf(db, context)), { partyId }, { status: { notIn: [...ENDED_STATUSES] } }] },
      select: { id: true, number: true, partyId: true, companyId: true, status: true },
      orderBy: [{ orderDate: 'asc' }, { number: 'asc' }, { id: 'asc' }],
      take: CUSTOMER_WAITS_ORDERS,
    })
    // An open payment is said only to who hears of it, order by order; the rest of the list is everybody's.
    const unheard = new Set(orders.filter((order) => !hearsWaitsOf(actor, order)).map((order) => order.id))
    const things = await waitsOf(db, partyId, orders, unheard)
    const offer = context.companyId ? await customerOfferOf(db, { companyId: context.companyId, partyId, day: await companyDay(db, context.companyId, serverClock.now()) }) : 'LISTED'
    return { partyId, offer, moneyTold: unheard.size === 0, orders: orders.flatMap((order) => ((things.get(order.id) ?? []).length > 0 ? [{ orderId: order.id, number: order.number, things: things.get(order.id)! }] : [])) }
  })
}

/** The things that wait on the customer, per order (the order ids are the reader's own, of this customer). */
export async function waitsOf(db: Reader, partyId: string, orders: readonly { readonly id: string; readonly partyId: string; readonly status: string }[], unheard: ReadonlySet<string> = new Set()): Promise<Map<string, CustomerWaitThing[]>> {
  const out = new Map<string, CustomerWaitThing[]>(orders.map((order) => [order.id, []]))
  if (orders.length === 0) return out
  const orderIds = orders.map((order) => order.id)
  const add = (orderId: string | null | undefined, kind: CustomerWaitKind, words: Words) => {
    if (orderId && out.has(orderId)) out.get(orderId)!.push({ kind, words })
  }
  // DESIGN: on the order or one of its lines (ONE thing per order) — owr-s1-r5-2: or on the Draft / Sent order it was confirmed from
  // (./design-records.ts, read through: an artwork asked before Confirm still waits on the customer).
  const designRecords = await orderDesignRecords(db, orderIds)
  const designs = await db.approvalRequest.findMany({
    where: { partyId, status: 'OPEN', kind: { in: [...DESIGN_APPROVAL_KINDS] }, OR: designRecords.where },
    select: { id: true, kind: true, status: true, createdAt: true, recordType: true, recordId: true },
  })
  const changed = await openAboutBefore(db, designs)
  const designed = new Set(designs.filter((row) => !changed.has(row.id)).map((row) => designRecords.orderOf(row)))
  const accept = await waitingForTheYes(db, orders)
  for (const order of orders) {
    if (designed.has(order.id)) add(order.id, 'DESIGN', CUSTOMER_WAIT_WORDS.DESIGN)
    // ACCEPT: the page's own ACCEPT row (B4; PR-4 fix 3: an OPEN ask, never the mark alone).
    if (accept.has(order.id)) add(order.id, 'ACCEPT', CUSTOMER_WAIT_WORDS.ACCEPT)
  }
  // LABEL: a shipment of the order (made for it or carrying its garments; this customer's) at our warehouse, waiting for its label.
  for (const order of orders) {
    const shipments = await db.shipment.findMany({ where: { AND: [shipmentsOfOrderWhere(order.id), { partyId }] }, select: { id: true } })
    if (shipments.length === 0) continue
    const legs = await atWarehouseOf(db, { partyId, shipmentIds: shipments.map((row) => row.id) })
    if ([...legs.values()].some((leg) => leg.since !== null && !leg.sentOn && !leg.labelSent)) add(order.id, 'LABEL', CUSTOMER_WAIT_WORDS.LABEL)
  }
  // FILE: the factory's open asks to the customer for a document (one thing each).
  for (const task of await db.partnerTask.findMany({ where: { partyId, recordType: 'SalesOrder', recordId: { in: orderIds }, kind: 'UPLOAD_DOCUMENT', status: 'OPEN' }, select: { recordId: true }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }] })) {
    add(task.recordId, 'FILE', CUSTOMER_WAIT_WORDS.FILE)
  }
  // FILE_CHECK: the customer's own asks the factory answered and the customer has not accepted nor asked again (ARRIVED).
  for (const ask of await db.customerFileAsk.findMany({ where: { partyId, recordType: 'SalesOrder', recordId: { in: orderIds }, answeredAt: { not: null }, acceptedAt: null, askedAgainAt: null, withdrawnAt: null }, select: { recordId: true, what: true }, orderBy: [{ answeredAt: 'asc' }, { id: 'asc' }] })) {
    add(ask.recordId, 'FILE_CHECK', fileCheckWords(ask.what))
  }
  // DEPOSIT / REST: an open payment request of the order — its state only, never its amount. owr-s2-29: every OPEN request (the
  // portal's "Deposit to pay by …" rule), not only on an order marked depositRequired.
  for (const request of await db.depositRequest.findMany({ where: { partyId, orderId: { in: orderIds.filter((id) => !unheard.has(id)) }, status: 'OPEN' }, select: { orderId: true, milestones: { select: { kind: true } } }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] })) {
    const rest = request.milestones.some((milestone) => milestone.kind === 'BEFORE_SHIPPING')
    add(request.orderId, rest ? 'REST' : 'DEPOSIT', rest ? CUSTOMER_WAIT_WORDS.REST : CUSTOMER_WAIT_WORDS.DEPOSIT)
  }
  // Each kind once per order but FILE and FILE_CHECK (one per ask), in the design's order.
  const ORDER: readonly CustomerWaitKind[] = ['DESIGN', 'ACCEPT', 'LABEL', 'FILE', 'FILE_CHECK', 'DEPOSIT', 'REST']
  for (const [orderId, list] of out) {
    const once = list.filter((thing, index) => thing.kind === 'FILE' || thing.kind === 'FILE_CHECK' || list.findIndex((other) => other.kind === thing.kind) === index)
    out.set(orderId, once.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)))
  }
  return out
}
