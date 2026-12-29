import { OFFERED_REQUEST } from '../portal-orders/listed'
import { firstPiecesThatWait } from '../portal-orders/first-piece'
import { offersOf } from '../portal-ordering/offers'
import { orderOfferKey } from '../quotes/offer-source'
import { GATE_WAITS, ordersOfRounds } from '../../../platform/portal/tasks/sample-label'
import type { Prisma } from '@nexus/factory-db'
import { SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { PORTAL_APPROVE, PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, businessDayStart } from '@nexus/factory-domain/core/time'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { ASKABLE_KINDS, isTaskFor } from '@nexus/factory-domain/portal/tasks/rules'
import type { PartnerTaskKind } from '@nexus/factory-domain/portal/tasks/kinds'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { isMoneyWait, NO_WAITS, noticeWaits, paymentAskedNow, taskWaitOf, waitCountsOf, waitRowsOf, type OrderWaitCounts, type OrderWaitKind, type OrderWaits, type WaitFact, type WaitRow, type WaitSide } from '@nexus/factory-domain/sales/orders/waits'
import { DESIGN_APPROVAL_KINDS } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { readsCustomerWords } from '../../../platform/threads/records' // the designer's wall
import { asksWaiting, waitsForPerson, type WaitingAsk } from '../../production/calls/asks-waiting'
import { orderIdsOfShipments } from '../../shipping/shipments/orders-of'
import type { PortalReader } from '../portal-orders/access'
import { dayOf } from '../portal-orders/store'
import type { DraftWriter } from '../portal-ordering/writer'
import { mayOn, officeContextOf, type OrderScope } from './access'
import { paidOnDeposits } from '../../payments/paid-on-deposit'
import { openAboutBefore } from '../../../platform/approvals-out/picture-before'
import { orderDesignRecords } from './design-records'
import type { Reader } from './store'
import { priceFactsOf, priceRecordOf } from '../order-price/facts'
import { waitingForMeasuresOnly } from '../orders-depth/approval'
import { groupToday, type GroupToday } from '../../../core/today'

/**
 * N14 (owner round 2026-12-17, Session 3 PR 2): what waits on each order, and for whom — the ONE read behind both order lists, both
 * order pages, portal Home and the Changes tab's number. The rule (whose turn, the words, the order of the rows, that the count is the
 * rows) is pure: factory-domain sales/orders/waits.ts.
 *
 * ONE query per kind of ask for the whole page (never one per order), read for the order and request ids given.
 *
 * THE WALLS. The ids are the ones the caller's own read found (the office: orders.view over each, or the designer's own orders; the
 * portal: the partner read, row-level security), and each fact is taken only when its own party is its order's — so another customer's
 * ask never counts, whatever record it names. On top, per reader:
 *   money       the changed order, the deposit, the rest, "I paid" and a counter-offer with a fee: only with the price right over the
 *               order's company and customer, and for the office with orders.view (the designer, who sees an order only while on it, never)
 *   approvals   the portal: portal.approvals.view (as its Waiting page) and portal.approve: an ask is "your turn" only for a person who
 *               may answer it (end check, walk T5/T17); the others read it on its page, not as theirs
 *   problems    the office: workorders.view over the order (the list's problems flag)
 *   floor       the office: a worker's question to the designer, for the designer on the order, else for who may put one on it
 *   tasks       the portal: only a hand task, or a question from the floor, for this person (factory-domain portal/tasks isTaskFor)
 * A row never carries an amount, a person, or an office note. A read: nothing is written.
 *
 * The customer page's card "Asks that wait for the customer" keeps its own read (./customer-waits.ts); its ACCEPT, the orders list's
 * `reaccept` term, row and tile, and the portal list's "Needs your answer" read "waits for the customer's new yes" from here
 * (waitingForTheYes: the page's own ACCEPT row; next round 2026-12-18, B4 + B5).
 */

export interface WaitsReader {
  readonly side: WaitSide
  readonly seesMoney: (order: OrderScope) => boolean
  readonly seesApprovals: (order: OrderScope) => boolean
  /** The office: a missing price, or one the customer finds too high, is the turn of who may set it; the others read on the page who that is. */
  readonly setsPrice: (order: OrderScope) => boolean
  readonly seesProblems: (order: OrderScope) => boolean
  /** Whether a missing shipping label is told: in the portal only to who may send one; the office reads that it is still to come. */
  readonly hearsLabels: (order: OrderScope) => boolean
  /** The office: whether the reader reads what the customer asks for in words (a factory designer does not: the designer's wall). */
  readonly readsCustomer: (order: OrderScope) => boolean
  /** The office: whether a worker's question to the designer waits for this reader (production/calls/asks-waiting.ts); the portal reads none. */
  readonly hearsFloor: ((ask: WaitingAsk, order: OrderScope) => boolean) | null
  readonly isTaskForReader: (task: { readonly kind: PartnerTaskKind; readonly sourceKey: string | null }, order: OrderScope) => boolean
  /** The portal: its own party's records only (the tenant's read is asked for no other). */
  readonly partyId: string | null
}

const PRICE = grainPermission('price') as Permission

export const officeWaitsReader = (context: OfficeContext): WaitsReader => ({
  side: 'OFFICE',
  seesMoney: (order) => mayOn(context, PRICE, order) && mayOn(context, ORDERS_VIEW, order),
  seesApprovals: () => true,
  setsPrice: (order) => mayOn(context, PRICE, order) && mayOn(context, ORDERS_MANAGE, order),
  seesProblems: (order) => mayOn(context, WORKORDERS_VIEW, order),
  hearsLabels: () => true,
  readsCustomer: (order) => readsCustomerWords(actorOf(context), 'SalesOrder', { companyId: order.companyId, siteId: null, partyId: order.partyId }),
  hearsFloor: (ask, order) => waitsForPerson({ id: context.actorId, actor: actorOf(context) }, ask, order),
  isTaskForReader: () => true,
  partyId: null,
})

export const portalWaitsReader = (reader: Pick<PortalReader, 'actor' | 'seesPrices'> & { readonly partyId: string }): WaitsReader => ({
  side: 'PORTAL',
  seesMoney: () => reader.seesPrices,
  // End check (walk T5/T17): only a person who may answer an ask is told it is their turn (the approval page's own rule, portal.approve).
  seesApprovals: (order) => can(reader.actor, PORTAL_APPROVALS_VIEW, order) && can(reader.actor, PORTAL_APPROVE, order),
  setsPrice: () => true,
  seesProblems: () => true,
  hearsLabels: (order) => can(reader.actor, PORTAL_UPLOAD, order),
  readsCustomer: () => true,
  hearsFloor: null,
  isTaskForReader: (task, order) => isTaskFor(reader.actor, { ...task, ...order }),
  partyId: reader.partyId,
})

/** The reader of a Draft / Sent order's page, from either door (the od- writer). */
export const writerWaitsReader = (writer: DraftWriter): WaitsReader => (writer.door === 'portal' ? portalWaitsReader(writer) : officeWaitsReader(officeContextOf(writer.request)))

const SAMPLE_KINDS = ['SAMPLE', 'COLOUR', 'LEATHER', 'FABRIC', 'TRIM'] as const

const DESIGNS: readonly string[] = DESIGN_APPROVAL_KINDS
const SAMPLES: readonly string[] = SAMPLE_KINDS

/** The waits of these orders and Draft / Sent orders, by record id (one with nothing: no rows). Read in the tenant's scope. */
export async function orderWaitsOf(db: Reader, reader: WaitsReader, ids: { readonly orderIds: readonly string[]; readonly requestIds?: readonly string[] }): Promise<Map<string, OrderWaits>> {
  const out = new Map<string, OrderWaits>([...ids.orderIds, ...(ids.requestIds ?? [])].map((id) => [id, NO_WAITS]))
  // A closed or cancelled order, and a request that was decided or withdrawn, wait for nobody.
  const ofParty = reader.partyId === null ? {} : { partyId: reader.partyId }
  const orders = ids.orderIds.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: [...ids.orderIds] }, status: { notIn: ['CLOSED', 'CANCELLED'] }, ...ofParty }, select: { id: true, companyId: true, partyId: true, reapprovalNeededAt: true } })
  const requests = !ids.requestIds?.length ? [] : await db.portalOrderRequest.findMany({ where: { id: { in: [...ids.requestIds] }, status: { in: ['DRAFT', 'SENT'] }, ...ofParty }, select: { id: true, companyId: true, partyId: true } })
  // A sent order answered with our offer: decided for everything else, but the offer waits for the customer.
  const offered = !ids.requestIds?.length ? [] : await db.portalOrderRequest.findMany({ where: { id: { in: [...ids.requestIds] }, ...OFFERED_REQUEST, ...ofParty }, select: { id: true, companyId: true, partyId: true, quoteId: true } })
  const open = [...orders, ...requests, ...offered]
  if (open.length === 0) return out
  const scopeOf = new Map<string, OrderScope>(open.map((row) => [row.id, { companyId: row.companyId, partyId: row.partyId }]))
  const facts = new Map<string, WaitFact[]>(open.map((row) => [row.id, []]))
  // ONE gate for every fact: an order of the page, the fact's own party its order's, and the reader's right to that kind.
  const add = (id: string | null | undefined, partyId: string, fact: WaitFact, money = isMoneyWait(fact.kind, reader.side)): void => {
    const scope = id ? scopeOf.get(id) : undefined
    if (!scope || scope.partyId !== partyId || (money && !reader.seesMoney(scope))) return
    facts.get(id!)!.push(fact)
  }
  const now = serverClock.now()
  const days = await groupToday(db, now)
  const offers = await offersOf(db, { ids: offered.map((row) => row.quoteId) }, now)
  for (const row of offered) {
    const offer = offers.get(row.quoteId!)
    if (offer?.state === 'SENT' && offer.partyId === row.partyId && reader.isTaskForReader({ kind: 'ACCEPT_QUOTE', sourceKey: orderOfferKey(offer.id) }, row)) add(row.id, row.partyId, { kind: 'OFFER', since: offer.sentAt ?? now, due: offer.lastMoment, door: { to: 'QUOTE', id: offer.id }, what: reader.side === 'PORTAL' ? offer.number : null })
  }
  const orderIds = orders.map((row) => row.id)
  const requestIds = requests.map((row) => row.id)
  const records = [...(orderIds.length > 0 ? [{ recordType: 'SalesOrder', recordId: { in: orderIds } }] : []), ...(requestIds.length > 0 ? [{ recordType: 'PortalOrderRequest', recordId: { in: requestIds } }] : [])]

  // One piece is made first: the rest waits for the customer's word.
  for (const row of orderIds.length === 0 ? [] : await firstPiecesThatWait(db, orderIds)) {
    const scope = scopeOf.get(row.orderId)
    if (scope && reader.seesApprovals(scope)) add(row.orderId, scope.partyId, { kind: 'FIRST_PIECE', since: row.since, door: { to: 'FIRST_PIECE', id: row.pieceId } })
  }
  await approvalsThatWait(db, reader, orders, requestIds, scopeOf, add)
  await pricesThatWait(db, reader, orderIds, requestIds, scopeOf, add)

  // The asks: a change the customer asked (ours to answer), and our counter-offer — theirs while it is open, ours again once they said
  // yes or it lapsed; a no withdraws the ask (production/brand/facts.ts, B-PR-26: the same reading).
  for (const row of orderIds.length === 0 ? [] : await db.orderChangeRequest.findMany({ where: { orderId: { in: orderIds }, status: { in: ['OPEN', 'COUNTERED'] } }, select: { id: true, orderId: true, partyId: true, status: true, createdAt: true, counteredAt: true, counterFee: true, counterApproval: { select: { id: true, status: true, dueAt: true, answeredAt: true, updatedAt: true } } } })) {
    const counter = row.counterApproval
    if (row.status === 'OPEN') add(row.orderId, row.partyId, { kind: 'CHANGE_REQUEST', since: row.createdAt, door: { to: 'CHANGE_REQUEST', id: row.id } })
    else if (counter?.status === 'OPEN') {
      const scope = scopeOf.get(row.orderId)
      if (scope && reader.seesApprovals(scope)) add(row.orderId, row.partyId, { kind: 'COUNTER', since: row.counteredAt ?? row.createdAt, due: counter.dueAt, door: { to: 'CHANGE_REQUEST', id: row.id } }, row.counterFee !== null)
    } else if (counter?.status !== 'REFUSED') add(row.orderId, row.partyId, { kind: 'COUNTER_AGREED', since: counter?.answeredAt ?? counter?.updatedAt ?? row.counteredAt ?? row.createdAt, door: { to: 'CHANGE_REQUEST', id: row.id } })
  }
  // New lines the customer asked for after Confirm (session 2 PR 3, OrderLineAsk): one row an order, as the office answers them together.
  for (const row of orderIds.length === 0 ? [] : await db.orderLineAsk.groupBy({ by: ['orderId', 'partyId'], where: { orderId: { in: orderIds }, status: 'ASKED' }, _count: { _all: true }, _min: { createdAt: true } })) {
    if (row._min.createdAt) add(row.orderId, row.partyId, { kind: 'NEW_LINES', since: row._min.createdAt, door: { to: 'LINES', id: row.orderId }, what: String(row._count._all) })
  }
  // A problem the customer reported on a batch: ours until the first answer closes it.
  for (const row of orderIds.length === 0 ? [] : await db.productionIssue.findMany({ where: { salesOrderId: { in: orderIds }, status: 'OPEN', source: 'BRAND' }, select: { id: true, salesOrderId: true, partyId: true, raisedAt: true, dueDate: true } })) {
    const scope = row.salesOrderId ? scopeOf.get(row.salesOrderId) : undefined
    if (scope && reader.seesProblems(scope)) add(row.salesOrderId, row.partyId, { kind: 'PROBLEM', since: row.raisedAt, due: endOfDay(row.dueDate, days.zone(scope.companyId)), door: { to: 'PROBLEM', id: row.id } })
  }
  // The hand tasks the office asked of the customer, and a worker's question passed on (an approval's own task names the approval, never the
  // order; a deposit's and a rest's are the payment request itself, paymentsThatWait: neither is counted twice, taskWaitOf).
  for (const row of await db.partnerTask.findMany({ where: { OR: records, kind: { in: [...ASKABLE_KINDS] }, status: 'OPEN' }, select: { id: true, recordId: true, partyId: true, kind: true, sourceKey: true, dueAt: true, createdAt: true } })) {
    const scope = scopeOf.get(row.recordId)
    const task = { id: row.id, kind: row.kind as PartnerTaskKind, sourceKey: row.sourceKey }
    const wait = taskWaitOf(task)
    if (scope && wait && reader.isTaskForReader(task, scope)) add(row.recordId, row.partyId, { ...wait, since: row.createdAt, due: row.dueAt })
  }
  // The files the customer asked for: ours to send, then theirs to check (accepted or asked again: over).
  for (const row of await db.customerFileAsk.findMany({ where: { OR: records, withdrawnAt: null, acceptedAt: null, askedAgainAt: null }, select: { id: true, recordId: true, partyId: true, what: true, dueOn: true, answeredAt: true, createdAt: true } })) {
    const scope = scopeOf.get(row.recordId)
    if (scope && !reader.readsCustomer(scope)) continue // the designer's wall: the office's to answer, in the customer's words
    const door = { to: 'FILE_ASK', id: row.id } as const
    add(row.recordId, row.partyId, row.answeredAt ? { kind: 'FILE_CHECK', since: row.answeredAt, door, what: row.what } : { kind: 'CUSTOMER_FILE', since: row.createdAt, due: endOfDay(row.dueOn, days.zone(scope?.companyId)), door, what: row.what })
  }
  await labelsThatWait(db, open.filter((row) => orderIds.includes(row.id) && reader.hearsLabels(row)).map((row) => row.id), add)
  // A worker's question to the designer that this reader answers, or gives to one (the row of Today and the bell say the same).
  for (const ask of reader.hearsFloor && orderIds.length > 0 ? await asksWaiting(db, { orderIds, take: FLOOR_ASKS_MAX, now }) : []) {
    const scope = scopeOf.get(ask.orderId)
    if (scope && reader.hearsFloor?.(ask, scope)) add(ask.orderId, scope.partyId, { kind: 'FLOOR_ASK', since: ask.since, door: { to: 'FLOOR_ASK', id: ask.callId }, what: ask.about })
  }
  if (open.some((row) => reader.seesMoney(row))) await paymentsThatWait(db, orderIds, add, days)

  for (const [id, list] of facts) if (list.length > 0) out.set(id, waitRowsOf(reader.side, list, now))
  return out
}

const FLOOR_ASKS_MAX = 500

type Add = (id: string | null | undefined, partyId: string, fact: WaitFact, money?: boolean) => void

/**
 * The price of the order: a line still to be priced is ours; asked of the customer it is theirs, on the order or on the request it was; too
 * high is ours again, while it is still the price they answered. (A sent order's missing price is its own page's card: ../order-price/read.)
 */
async function pricesThatWait(db: Reader, reader: WaitsReader, orderIds: readonly string[], requestIds: readonly string[], scopeOf: ReadonlyMap<string, OrderScope>, add: Add): Promise<void> {
  for (const row of orderIds.length === 0 ? [] : await db.salesOrderLine.groupBy({ by: ['orderId', 'partyId'], where: { orderId: { in: [...orderIds] }, takenOut: false, priceToFollow: true }, _min: { createdAt: true } })) {
    const scope = scopeOf.get(row.orderId)
    if (row._min.createdAt && scope && reader.setsPrice(scope)) add(row.orderId, row.partyId, { kind: 'PRICE_MISSING', since: row._min.createdAt, door: { to: 'PRICE', id: row.orderId } })
  }
  const was = orderIds.length === 0 ? [] : await db.portalOrderRequest.findMany({ where: { salesOrderId: { in: [...orderIds] } }, select: { id: true, salesOrderId: true } })
  const orderOf = new Map<string, string>([...orderIds.map((id) => [id, id] as const), ...requestIds.map((id) => [id, id] as const), ...was.map((row) => [row.id, row.salesOrderId!] as const)])
  if (orderOf.size === 0) return
  const seen = new Set<string>()
  const now = serverClock.now()
  for (const ask of await db.approvalRequest.findMany({ where: { kind: 'ORDER_PRICE', recordType: { in: ['SalesOrder', 'PortalOrderRequest'] }, recordId: { in: [...orderOf.keys()] } }, select: { id: true, recordId: true, partyId: true, status: true, createdAt: true, dueAt: true, answeredAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })) {
    const id = orderOf.get(ask.recordId)!
    if (seen.has(id)) continue
    seen.add(id)
    const scope = scopeOf.get(id)
    if (!scope || !reader.seesApprovals(scope)) continue
    if (ask.status === 'OPEN') add(id, ask.partyId, { kind: 'PRICE', since: ask.createdAt, due: ask.dueAt, door: { to: 'APPROVAL', id: ask.id } })
    else if (ask.status === 'REFUSED' && reader.setsPrice(scope)) {
      const record = await priceRecordOf(db, orderIds.includes(id) ? 'ORDER' : 'REQUEST', id)
      if (record && (await priceFactsOf(db, record, now)).state === 'TOO_HIGH') add(id, ask.partyId, { kind: 'PRICE_TOO_HIGH', since: ask.answeredAt ?? ask.createdAt, door: { to: 'PRICE', id } })
    }
  }
  // A part that was split off while its price was asked: the ask stands on the order it came from (../order-price/facts follows it).
  const parts = orderIds.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: { in: orderIds.filter((id) => !seen.has(id)) }, action: SPLIT_OFF_ACTION }, select: { recordId: true } })
  for (const id of new Set(parts.map((row) => row.recordId))) {
    const scope = scopeOf.get(id)
    const record = scope && reader.seesApprovals(scope) ? await priceRecordOf(db, 'ORDER', id) : null
    if (!scope || !record) continue
    const { ask, state } = await priceFactsOf(db, record, now, { holds: false })
    if (ask === null) continue
    if (state === 'WAITS') add(id, record.partyId, { kind: 'PRICE', since: ask.askedAt, door: { to: 'APPROVAL', id: ask.id } })
    else if (state === 'TOO_HIGH' && reader.setsPrice(scope)) add(id, record.partyId, { kind: 'PRICE_TOO_HIGH', since: ask.answeredAt ?? ask.askedAt, door: { to: 'PRICE', id } })
  }
}

/** A day is late once it is over at the company, not from its first minute. */
const endOfDay = (day: Date | null, zone: string): Date | null => (day === null ? null : businessDayStart(plusDays(dayOf(day), 1), zone))

/** What the customer is asked to approve: designs, samples, a new promise date, the changed order; and the two refusals that are ours. */
async function approvalsThatWait(
  db: Reader,
  reader: WaitsReader,
  orders: readonly { readonly id: string; readonly partyId: string; readonly reapprovalNeededAt: Date | null }[],
  requestIds: readonly string[],
  scopeOf: ReadonlyMap<string, OrderScope>,
  add: Add,
): Promise<void> {
  const orderIds = orders.map((row) => row.id)
  // A design on the order, a line of it, or the Draft / Sent order it was confirmed from (./design-records.ts: THE rule); a sample on the
  // order, or the round one of its gates waits for; the changed order on its revision.
  const designs = await orderDesignRecords(db, orderIds)
  const gates = orderIds.length === 0 ? [] : await db.orderGate.findMany({ where: { salesOrderId: { in: orderIds }, ...GATE_WAITS, sampleRoundId: { not: null } }, select: { salesOrderId: true, sampleRoundId: true, sampleRound: { select: { approvalRequestId: true } } } })
  // A sample two orders wait for counts once: on the order its question names, or, when that one is not read here, on this one.
  const named = new Map<string, string>()
  const partyOf = new Map(orders.map((order) => [order.id, order.partyId]))
  for (const partyId of new Set(gates.map((gate) => partyOf.get(gate.salesOrderId)!))) for (const [roundId, order] of await ordersOfRounds(db, partyId, [...new Set(gates.filter((gate) => partyOf.get(gate.salesOrderId) === partyId).map((gate) => gate.sampleRoundId!))])) named.set(roundId, order.id)
  const orderOfRound = new Map(gates.flatMap((gate) => (gate.sampleRound?.approvalRequestId ? [[gate.sampleRound.approvalRequestId, orderIds.find((id) => id === named.get(gate.sampleRoundId!)) ?? gate.salesOrderId] as const] : [])))
  const revisions = orderIds.length === 0 ? [] : await db.salesOrderAmendment.findMany({ where: { orderId: { in: orderIds } }, select: { id: true, orderId: true }, orderBy: [{ orderId: 'asc' }, { revision: 'desc' }] })
  const orderOfRevision = new Map(revisions.map((row) => [row.id, row.orderId]))
  const asked: Prisma.ApprovalRequestWhereInput[] = [
    ...(designs.where.length > 0 ? [{ status: 'OPEN' as const, kind: { in: [...DESIGN_APPROVAL_KINDS] }, OR: designs.where }] : []),
    ...(requestIds.length > 0 ? [{ status: 'OPEN' as const, kind: { in: [...DESIGN_APPROVAL_KINDS, ...SAMPLE_KINDS] }, recordType: 'PortalOrderRequest', recordId: { in: [...requestIds] } }] : []),
    ...(orderIds.length > 0 ? [{ kind: { in: [...SAMPLE_KINDS, 'REPROMISE' as const] }, recordType: 'SalesOrder', recordId: { in: orderIds } }] : []),
    ...(orderOfRound.size > 0 ? [{ status: 'OPEN' as const, id: { in: [...orderOfRound.keys()] } }] : []),
  ]
  // Next round 2026-12-18 (B6): the changed order's asks in EVERY state — a newer ask withdrawn or lapsed is the newest (newestOnLatest),
  // never skipped so that an older no comes back.
  const revised: Prisma.ApprovalRequestWhereInput[] = orderOfRevision.size > 0 ? [{ kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: { in: [...orderOfRevision.keys()] } }] : []
  if (asked.length === 0 && revised.length === 0) return
  const rows = await db.approvalRequest.findMany({
    where: { OR: [...(asked.length > 0 ? [{ AND: [{ status: { in: ['OPEN' as const, 'REFUSED' as const, 'APPROVED' as const, 'APPROVED_WITH_CHANGES' as const] } }, { OR: asked }] }] : []), ...revised] },
    select: { id: true, recordType: true, recordId: true, partyId: true, kind: true, status: true, dueAt: true, createdAt: true, answeredAt: true, reversedAt: true, answerHolds: { where: { state: 'WAITING' }, select: { id: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  // A design that was changed since waits for the office's new question, not for the customer.
  const changed = await openAboutBefore(db, rows)
  const orderOf = (row: (typeof rows)[number]): string | null =>
    row.recordType === 'SalesOrderAmendment' ? (orderOfRevision.get(row.recordId) ?? null) : (orderOfRound.get(row.id) ?? designs.orderOf(row) ?? (requestIds.includes(row.recordId) ? row.recordId : null))
  for (const row of rows) {
    // An answer the customer gave some seconds ago, and can still take back, is given: it waits for nobody.
    if (row.status !== 'OPEN' || row.answerHolds.length > 0 || changed.has(row.id)) continue
    const id = orderOf(row)
    const scope = id ? scopeOf.get(id) : undefined
    if (!scope || !reader.seesApprovals(scope)) continue
    const kind = DESIGNS.includes(row.kind) ? 'DESIGN' : SAMPLES.includes(row.kind) ? 'SAMPLE' : row.kind === 'REPROMISE' ? 'REPROMISE' : row.kind === 'REVISED_ORDER' ? 'ACCEPT' : null
    if (kind) add(id, row.partyId, { kind, since: row.createdAt, due: row.dueAt, door: { to: 'APPROVAL', id: row.id } })
  }
  // L11: the customer said no to the order's latest revision while the order still waits for the yes: ours (restore it, or change it again).
  // Next round 2026-12-18 (B6): the NEWEST ask on it in any state (newestOnLatest). The customer's turn is the OPEN ask's ACCEPT row above
  // (waitingForTheYes counts exactly those).
  const revisionAsks = rows.filter((row) => row.kind === 'REVISED_ORDER')
  for (const order of orders) {
    const on = order.reapprovalNeededAt !== null ? newestOnLatest(order, revisions, revisionAsks) : null
    if (on?.newest?.status === 'REFUSED') add(order.id, on.newest.partyId, { kind: 'REVISION_REFUSED', since: on.newest.answeredAt ?? on.newest.createdAt, door: { to: 'ACCEPTANCE', id: on.latestId } })
  }
  // B-PR-28: a new date the customer did not accept is ours while its follow-up task (the same id) is open.
  const refused = rows.filter((row) => row.kind === 'REPROMISE' && row.status === 'REFUSED' && row.reversedAt === null)
  const followed = new Set(refused.length === 0 ? [] : (await db.task.findMany({ where: { id: { in: refused.map((row) => row.id) }, status: 'OPEN' }, select: { id: true } })).map((task) => task.id))
  for (const row of refused) if (followed.has(row.id)) add(orderOf(row), row.partyId, { kind: 'REPROMISE_REFUSED', since: row.answeredAt ?? row.createdAt, door: { to: 'PROMISE', id: row.id } })
}

// ---- next round 2026-12-18 (B4, B5, B6): "waits for the customer's new yes", ONE rule --------------------------------------------

/**
 * The newest REVISED_ORDER ask of the order's own customer on the order's LATEST revision, in any state: an ask made again after a no wins,
 * answered or not, withdrawn or lapsed (production/brand/facts.ts revisedOrderBlockersOf reads it the same). `revisions` newest revision
 * first for each order, `asks` newest first. Null: no revision was saved.
 */
function newestOnLatest<A extends { readonly recordId: string; readonly partyId: string }>(
  order: { readonly id: string; readonly partyId: string },
  revisions: readonly { readonly id: string; readonly orderId: string }[],
  asks: readonly A[],
): { readonly latestId: string; readonly newest: A | undefined } | null {
  const latest = revisions.find((row) => row.orderId === order.id)
  return latest ? { latestId: latest.id, newest: asks.find((row) => row.recordId === latest.id && row.partyId === order.partyId) } : null
}

/**
 * THE rule of "waits for the customer's new yes" — the order page's own ACCEPT row (approvalsThatWait): an OPEN REVISED_ORDER ask of the
 * order's own customer on one of its revisions, the order still running. So never after the customer's no (REVISION_REFUSED: the
 * factory's turn — restore the order, or change it again), never once the newest ask was withdrawn or lapsed, and never before the
 * order is first asked: the mark alone (reapprovalNeededAt) is no row on the page, so it is no count either (PR-4 fix 3). Read by the
 * customer page's card (./customer-waits.ts ACCEPT), the orders list's `reaccept` term, row and tile (./orders.ts) and the portal
 * list's "Needs your answer" (../portal-orders/orders.ts). The orders are the reader's own (its scope found them); a read.
 */
export async function waitingForTheYes(db: Reader, orders: readonly { readonly id: string; readonly partyId: string; readonly status: string }[]): Promise<Set<string>> {
  const running = new Map(orders.filter((order) => order.status !== 'CLOSED' && order.status !== 'CANCELLED').map((order) => [order.id, order.partyId]))
  if (running.size === 0) return new Set()
  const revisions = await db.salesOrderAmendment.findMany({ where: { orderId: { in: [...running.keys()] } }, select: { id: true, orderId: true } })
  const orderOfRevision = new Map(revisions.map((row) => [row.id, row.orderId]))
  const asks = orderOfRevision.size === 0 ? [] : await db.approvalRequest.findMany({ where: { kind: 'REVISED_ORDER', status: 'OPEN', answerHolds: { none: { state: 'WAITING' } }, recordType: 'SalesOrderAmendment', recordId: { in: [...orderOfRevision.keys()] } }, select: { recordId: true, partyId: true } })
  // The page's own gate: the ask's party is its order's (another customer's ask never counts, whatever revision it names).
  return new Set(asks.flatMap((ask) => {
    const orderId = orderOfRevision.get(ask.recordId)
    return orderId !== undefined && running.get(orderId) === ask.partyId ? [orderId] : []
  }))
}

/** The same rule over the orders a where keeps (the orders list's `reaccept` term, the board's tile): read from the OPEN asks, never every order. */
export async function waitingForTheYesWhere(db: Reader, base: Prisma.SalesOrderWhereInput): Promise<Prisma.SalesOrderWhereInput> {
  const asks = await db.approvalRequest.findMany({ where: { kind: 'REVISED_ORDER', status: 'OPEN', answerHolds: { none: { state: 'WAITING' } }, recordType: 'SalesOrderAmendment' }, select: { recordId: true } })
  const revisions = asks.length === 0 ? [] : await db.salesOrderAmendment.findMany({ where: { id: { in: [...new Set(asks.map((ask) => ask.recordId))] } }, select: { orderId: true } })
  const orders = revisions.length === 0 ? [] : await db.salesOrder.findMany({ where: { AND: [base, { id: { in: [...new Set(revisions.map((row) => row.orderId))] } }] }, select: { id: true, partyId: true, status: true } })
  // And the orders not confirmed yet that wait for more of the customer's measures.
  return { id: { in: [...(await waitingForTheYes(db, orders)), ...(await waitingForMeasuresOnly(db, base))] } }
}

// ---- end B4, B5, B6 ------------------------------------------------------------------------------------------------------------

/** A shipment at our warehouse that waits for the customer's own label: arrived, not sent on, no label (on every order it carries). */
async function labelsThatWait(db: Reader, orderIds: readonly string[], add: Add): Promise<void> {
  if (orderIds.length === 0) return
  const legs = await db.shipmentWarehouseLeg.findMany({
    where: {
      arrivedAt: { not: null },
      forwardedAt: null,
      customerLabelFileId: null,
      shipment: { OR: [{ salesOrderId: { in: [...orderIds] } }, { lines: { some: { salesOrderLine: { orderId: { in: [...orderIds] } } } } }] },
    },
    select: { partyId: true, arrivedAt: true, shipment: { select: { id: true, salesOrderId: true } } },
  })
  const ordersOf = legs.length === 0 ? new Map<string, string[]>() : await orderIdsOfShipments(db, legs.map((leg) => leg.shipment))
  for (const leg of legs) for (const orderId of ordersOf.get(leg.shipment.id) ?? []) add(orderId, leg.partyId, { kind: 'LABEL', since: leg.arrivedAt!, door: { to: 'SHIPMENT', id: leg.shipment.id } })
}

/**
 * The payments asked and not paid — theirs — and "I paid" — ours to check; a payment they say they made is no longer asked of them.
 * End check (walk T4, T10): a request is asked only while its step is due now (paymentAskedNow: the Money tab's rule), and "I paid" stays
 * ours once RECORDED while the request it names is still open (noticeWaits; DISMISSED gives the turn back).
 */
async function paymentsThatWait(db: Reader, orderIds: readonly string[], add: Add, today: GroupToday): Promise<void> {
  if (orderIds.length === 0) return
  const requests = await db.depositRequest.findMany({ where: { orderId: { in: [...orderIds] }, status: 'OPEN' }, select: { id: true, companyId: true, orderId: true, partyId: true, amount: true, dueDate: true, createdAt: true, milestones: { select: { id: true, kind: true } } } })
  const openSteps = new Set(requests.flatMap((row) => [row.id, ...row.milestones.map((milestone) => milestone.id)]))
  const read = await db.paymentNotice.findMany({ where: { salesOrderId: { in: [...orderIds] }, state: { in: ['OPEN', 'RECORDED'] } }, select: { id: true, salesOrderId: true, partyId: true, depositRequestId: true, milestoneId: true, state: true, createdAt: true } })
  const notices = read.filter((row) => {
    const steps = [row.depositRequestId, row.milestoneId].filter((id): id is string => id !== null)
    return noticeWaits({ state: row.state, namesStep: steps.length > 0, requestOpen: steps.some((id) => openSteps.has(id)) })
  })
  for (const row of notices) add(row.salesOrderId, row.partyId, { kind: 'PAYMENT_NOTICE', since: row.createdAt, door: { to: 'PAYMENT_NOTICE', id: row.id } })
  const said = new Set(notices.flatMap((row) => [row.depositRequestId, row.milestoneId].filter((id): id is string => id !== null)))
  const paidOf = await paidOnDeposits(db, requests.map((row) => row.id))
  for (const row of requests) {
    if (said.has(row.id) || row.milestones.some((milestone) => said.has(milestone.id))) continue
    if (!paymentAskedNow({ amount: row.amount, paid: Math.min(row.amount, paidOf.get(row.id) ?? 0), due: dayOf(row.dueDate) }, today.of(row.companyId))) continue
    add(row.orderId, row.partyId, { kind: row.milestones.some((milestone) => milestone.kind === 'BEFORE_SHIPPING') ? 'REST' : 'DEPOSIT', since: row.createdAt, due: endOfDay(row.dueDate, today.zone(row.companyId)), door: { to: 'PAYMENT', id: row.id } })
  }
}

// ---- as the reads answer it ---------------------------------------------------------------------------------------------------

const rowView = (row: WaitRow) => ({ kind: row.kind, label: { ...row.label }, since: toUtcIso(row.since), late: row.late, door: { ...row.door } })
/** An order read's `waits`: the window's rows (the button's number is `forYou.length`). */
export const waitsView = (waits: OrderWaits | undefined) => ({ forYou: (waits ?? NO_WAITS).forYou.map(rowView), onOther: (waits ?? NO_WAITS).onOther.map(rowView) })
/** A list row's two numbers: the same rows, counted. */
export const waitCountsView = (waits: OrderWaits | undefined): OrderWaitCounts => waitCountsOf(waits ?? NO_WAITS)
/**
 * Next round 2026-12-18 (B2, B3; A3's rule): how many of an order's rows are of one kind, on either side — a list's or a card's own count of
 * a kind ("n to answer", "n I paid", "Design: your yes?") is the page's rows of that kind, under the same walls.
 */
export const waitsOfKind = (waits: OrderWaits | undefined, kind: OrderWaitKind): number => (waits ? [...waits.forYou, ...waits.onOther].filter((row) => row.kind === kind).length : 0)
