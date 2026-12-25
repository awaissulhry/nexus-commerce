import { PRINT_DRAWING_ACTION } from '@nexus/factory-domain/production/print-start/untold'
import { STANDING_PRINT } from '../../production/print-start/store'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { orderLifeOf } from '@nexus/factory-domain/sales/order-life' // owr-s1-f12a: the card's state, the nine words' ONE rule
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { hasSmallPreview } from '../../../platform/files/thumbs/small'
import { openDesignerAsks } from '../../production/calls/asks'
import { ordersWithPages } from '../../production/print-start/drawing'
import { placedOf } from '../../production/prints/placements'
import { mainPictureThumbnails } from '../../product/images/main-picture'
import { officeContextOf, seenOrdersWhere, seenRequestsWhere } from '../orders/access'
import { typedFor } from '../../brand-privacy/mask'
import { ORDER_RECORD, ownOrdersOf, REQUEST_RECORD } from '../orders/on-the-order'
import { mayAskCustomer, mayRelay } from '../orders/floor-asks' // owr-s5-f1: the order page's own "who passes a question to the customer"
import { readsCustomerWords, wallScopesOf } from '../../../platform/threads/records' // the designer's wall
import { designsSomewhere, seesDesignAnswer } from '@nexus/factory-domain/threads/designer/contact'
import { handedOverFiles, passedChanges, passedWords, sentBack, waitingDesigns, type PassedWord, type WaitingDesign } from '../../../platform/threads/designer/passes'
import { deskFilesOf, type DeskPlace } from './cards'
import type { DesignDeskView } from './contract'
import { basketNameOfCode } from '../../production/baskets/name'
import { openBasketPicturesOf, pictureViews, type BasketPicture } from '../../production/baskets/pictures'
import { readLines, readPeople } from '../portal-ordering/store' // owr-s1-f12a: a Draft / Sent order's pieces, as its own read counts them
import { piecesOfLine } from '../portal-ordering/people'
import { openAboutBefore } from '../../../platform/approvals-out/picture-before'
import { orderDesignRecords } from '../orders/design-records' // owr-s1-r5-2
import { currentPictures } from '../orders/floor-picture'
import { handStepOf, standingStepsOf } from '../orders/step-read' // N16: the step shown
import { mayOpenPriced, seesPrices } from '@nexus/factory-domain/files/priced' // session 6 (N22): THE rule of a file that shows prices

/**
 * owb-of2 step 4 (order workflow, plan.md § 5f "Design desk", R20; LF shared-asks: S5 00:36 openDesignerAsks, S3 07:43 placedOf):
 * GET /design-desk — the Factory designer's first page, four lists, each ONLY of the orders the caller may see (orders.view over the
 * order, or orders.view.own while on it: ../orders/on-the-order.ts — the ONE rule; ids in SQL). Needs orders.view or orders.view.own,
 * and files.read (the pictures and the files are the desk's work). No price, ever.
 *
 *   asked      the open orders (CONFIRMED · IN_PRODUCTION · READY · PARTLY_SHIPPED · PENDING_APPROVAL) and the Draft/Sent orders the
 *              designer works on: for a person with orders.view.own, its OWN follow rows — HELP_ASKED (asked in the thread: a mention,
 *              the "Ask the Factory designer" door), GIVEN (put on it by someone: "Give to the designer", the order's People, Confirm
 *              gives the office people), ON_IT (it follows by its own choice, or made or was assigned something) — and a confirmed order
 *              given to it while it was a sent one, CONFIRMED (never an order only because of the customer's slot: the designer's wall). For a reader with orders.view (Sales, the
 *              Owner): the same follow rows of each customer's Factory designer or backup, over every order it sees. Newest first, 200.
 *   approvals  the OPEN design approvals (PROOF on an order line, ARTWORK on the order) of the orders the caller sees, oldest first
 *              — owr-s1-r5-3: and of the Draft / Sent orders it sees (an ARTWORK on the request: `record` REQUEST, `orderId` the request's id)
 *   codes      "n of m placed" (owb-of-f1a, F1): the confirmed orders it sees that are not printed yet (CONFIRMED or IN_PRODUCTION with no
 *              OrderPrint FIRST row), newest first, 200 at most, each with S3's count (production/prints/placements.ts `placedOf`, ONE
 *              call: page 1 of each goods line with a design file, and how many carry a place); an order with no design page is left
 *              out (nothing to place). Never null now.
 *   done       the designs the customers approved in the last seven days (the newest request of each record), newest first, each with its scan codes
 *   a card     says who gave the work, the newest word of the customer the office passed on to this designer (passes.ts passedWords), and the files to
 *              work from (./cards.ts)
 *   floor      the floor's open asks to the designer (ASK_LOGO · ASK_PATCH · ASK_UNCLEAR), read ONLY through S5's openDesignerAsks over
 *              the orders the caller sees, oldest first; owr-s2-5: each with its order's id and its basket's number (the card's Chat,
 *              Mockup), what the basket is and ITS picture (the design of its own line, never another suit's), never the worker who asked
 */

type Reader = FactoryClient

const DESK_ORDER_STATUSES: readonly SalesOrderStatus[] = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED']
const SEEN_MAX = 2000
const ASKED_MAX = 200
/** How long a design the customer approved stays on the desk. */
const DONE_DAYS = 7
/** gh-s1-desk (E4): the newest design request's states that make a desk card: waits (OPEN), or a change is asked. */
const DESK_STATES: ReadonlySet<string> = new Set(['OPEN', 'REFUSED', 'APPROVED_WITH_CHANGES'])
const WHY_RANK = { HELP_ASKED: 0, GIVEN: 1, ON_IT: 2, CONFIRMED: 3 } as const
type Why = keyof typeof WHY_RANK

/** A follow row's reason as the desk says why. */
const whyOf = (reason: string): Why => (reason === 'MENTIONED' ? 'HELP_ASKED' : reason === 'ADDED' ? 'GIVEN' : 'ON_IT')

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]
/** The customer as every other page names it. */
const nameOf = (party: { readonly legalName: string; readonly tradeName: string | null }): string => party.tradeName ?? party.legalName

/** The order's conversation, as the designer's wall asks it. */
type Place = { readonly recordType: string; readonly recordId: string; readonly companyId: string; readonly siteId: null; readonly partyId: string }
const requestPlaceOf = (request: { readonly id: string; readonly companyId: string; readonly partyId: string }): Place => ({ recordType: REQUEST_RECORD, recordId: request.id, companyId: request.companyId, siteId: null, partyId: request.partyId })
const placeOf = (order: { readonly id: string; readonly companyId: string; readonly partyId: string }): Place => ({ recordType: ORDER_RECORD, recordId: order.id, companyId: order.companyId, siteId: null, partyId: order.partyId })

/** GET /design-desk (see the file's head). */
export async function designDesk(caller: CommandCaller): Promise<DesignDeskView> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if ((!holds(actor, ORDERS_VIEW) && !holds(actor, ORDERS_VIEW_OWN)) || !holds(actor, FILES_READ)) throw new ForbiddenError()
  // The picture of each asking basket: the design of its OWN line, one the reader may open (production/baskets/pictures.ts), its address made after the read.
  const cellOf = new Map<string, string>()
  let ofBaskets: ReadonlyMap<string, BasketPicture> = new Map()
  const view = await caller.withClient(async (client) => {
    const own = await ownOrdersOf(client, context)
    const orders = await client.salesOrder.findMany({
      where: { AND: [seenOrdersWhere(context, own), { status: { in: [...DESK_ORDER_STATUSES] } }] },
      select: { id: true, number: true, companyId: true, partyId: true, status: true, createdAt: true, pictureFileId: true, language: true /* owr-s1-f12b */, party: { select: { code: true, legalName: true, tradeName: true } }, portalOrderRequests: { select: { id: true, subject: true }, orderBy: { createdAt: 'asc' } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: SEEN_MAX,
    })
    const requests = await client.portalOrderRequest.findMany({
      where: { AND: [seenRequestsWhere(context, own), { status: { in: ['DRAFT', 'SENT'] } }] },
      select: { id: true, number: true, companyId: true, partyId: true, status: true /* owr-s1-f12a */, createdAt: true, subject: true, pictureFileId: true, party: { select: { code: true, legalName: true, tradeName: true, language: true /* owr-s1-r5-3: its send's language */ } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: SEEN_MAX,
    })
    const orderIds = orders.map((order) => order.id)
    const lines = orderIds.length > 0 ? await client.salesOrderLine.findMany({ where: { takenOut: false, orderId: { in: orderIds }, kind: { not: 'FEE' } }, select: { id: true, orderId: true, styleId: true, quantity: true /* owr-s1-f12a */ }, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }] }) : []
    // owr-s1-f12a (OFFICE-ORDERS 45; P office.js:81 "customer · N pieces · state"): an order's pieces (its lines, the charges not).
    const orderPieces = new Map<string, number>()
    for (const line of lines) orderPieces.set(line.orderId, (orderPieces.get(line.orderId) ?? 0) + line.quantity)
    // N16 (owner round 2026-12-17): the step set by hand, the card's state while it stands (the office reads every one).
    const standing = await standingStepsOf(client, orderIds)
    const lifeOfOrder = (order: { readonly id: string; readonly status: SalesOrderStatus }) => orderLifeOf({ order: { status: order.status, handStep: handStepOf(order.status, standing.get(order.id)) } }).life

    // The designer's wall: whether this reader's words reach the customer of each order and sent order (else the office sends the design).
    const wordsOf = await wallScopesOf(client, [...orders.map(placeOf), ...requests.map(requestPlaceOf)])
    const toOffice = (place: ReturnType<typeof placeOf>) => ({ toOffice: !readsCustomerWords(actor, place.recordType, wordsOf(place)) })

    // ---- (a) asked ----
    const designersOf = new Map<string, string[]>()
    const slots = await client.portalSettings.findMany({ where: { OR: [{ factoryDesignerId: { not: null } }, { factoryDesignerBackupId: { not: null } }] }, select: { partyId: true, factoryDesignerId: true, factoryDesignerBackupId: true } })
    for (const slot of slots) designersOf.set(slot.partyId, [slot.factoryDesignerId, slot.factoryDesignerBackupId].filter((value): value is string => value !== null))
    const watchers = own !== null ? [context.actorId] : unique([...designersOf.values()].flat())
    const follows = watchers.length > 0
      ? await client.recordFollower.findMany({
          where: { userId: { in: watchers }, OR: [{ recordType: ORDER_RECORD, recordId: { in: orderIds } }, { recordType: REQUEST_RECORD, recordId: { in: requests.map((request) => request.id) } }] },
          select: { recordType: true, recordId: true, userId: true, reason: true, createdAt: true, createdById: true },
        })
      : []
    const partyOfRecord = new Map<string, string>([...orders.map((order) => [order.id, order.partyId] as const), ...requests.map((request) => [request.id, request.partyId] as const)])
    const asked = new Map<string, { kind: 'ORDER' | 'REQUEST'; why: Why; since: Date; byId: string | null }>()
    const keep = (recordId: string, kind: 'ORDER' | 'REQUEST', why: Why, since: Date, byId: string | null = null) => {
      const before = asked.get(recordId)
      if (!before || WHY_RANK[why] < WHY_RANK[before.why]) asked.set(recordId, { kind, why, since, byId })
    }
    for (const follow of follows) {
      // For Sales: a follow counts only when it is the record's own customer's designer (or backup).
      if (own === null && !(designersOf.get(partyOfRecord.get(follow.recordId) ?? '') ?? []).includes(follow.userId)) continue
      keep(follow.recordId, follow.recordType === ORDER_RECORD ? 'ORDER' : 'REQUEST', whyOf(follow.reason), follow.createdAt, follow.createdById === follow.userId ? null : follow.createdById)
    }
    if (own !== null) {
      // Every confirmed order they are on is on the desk: one they were given while it was a sent order holds no follow row of its own.
      for (const order of orders) if (order.status !== 'PENDING_APPROVAL') keep(order.id, 'ORDER', 'CONFIRMED', order.createdAt)
    }
    const askedRows = [...asked.entries()].sort(([, a], [, b]) => b.since.getTime() - a.since.getTime()).slice(0, ASKED_MAX)
    const firstStyle = new Map<string, string>()
    for (const line of lines) if (!firstStyle.has(line.orderId)) firstStyle.set(line.orderId, line.styleId)
    const askedRequestIds = askedRows.filter(([, row]) => row.kind === 'REQUEST').map(([id]) => id)
    if (askedRequestIds.length > 0) {
      for (const line of await client.portalOrderRequestLine.findMany({ where: { requestId: { in: askedRequestIds }, removedAt: null, styleId: { not: null } }, select: { requestId: true, styleId: true }, orderBy: [{ requestId: 'asc' }, { seq: 'asc' }] })) {
        if (line.styleId && !firstStyle.has(line.requestId)) firstStyle.set(line.requestId, line.styleId)
      }
    }
    // owr-s1-r5-3 (no-stops row 5; P office.js:78 designJobs: a Draft / Sent order whose design waits or a change is asked is a desk card
    // too): the Draft / Sent orders' own design requests (an ARTWORK on the request, r5-1), newest first — read here, their cards in (b).
    const requestDesignRows = requests.length > 0
      ? await client.approvalRequest.findMany({
          where: { kind: 'ARTWORK', recordType: REQUEST_RECORD, recordId: { in: requests.map((request) => request.id) } },
          select: { id: true, recordType: true, recordId: true, kind: true, status: true, answer: true /* the change's words */, answeredAt: true, createdAt: true, reversedAt: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        })
      : []
    // owr-s1-f12a: a Draft / Sent order's pieces as its own read counts them (sizes, a total, its people: piecesOfLine). owr-s1-r5-3: + the
    // ones on an approval card.
    const requestPieces = new Map<string, number>()
    const piecedRequestIds = unique([...askedRequestIds, ...requestDesignRows.map((row) => row.recordId)])
    if (piecedRequestIds.length > 0) {
      const [requestLines, people] = await Promise.all([readLines(client, piecedRequestIds), readPeople(client, piecedRequestIds)])
      for (const line of requestLines) requestPieces.set(line.requestId, (requestPieces.get(line.requestId) ?? 0) + piecesOfLine(line, people))
    }
    const records = askedRows.map(([id, row]) => {
      const order = row.kind === 'ORDER' ? orders.find((entry) => entry.id === id) : undefined
      const request = row.kind === 'REQUEST' ? requests.find((entry) => entry.id === id) : undefined
      return { id, row, order, request, pictureFileId: order?.pictureFileId ?? request?.pictureFileId ?? null }
    })
    const pictures = await picturesOf(client, actor, records.map((record) => ({ id: record.id, pictureFileId: record.pictureFileId, styleId: firstStyle.get(record.id) ?? null })))

    // ---- (b) the design approvals of the orders it sees ----
    // gh-s1-desk (glitch hunt 12-07, E4): the NEWEST design request of each record decides its card — OPEN waits for approval; REFUSED or
    // APPROVED_WITH_CHANGES (no newer ask) is "A change is asked". Before, only OPEN rows were read: the change cards and their tile were
    // always empty, and the customer's change ask dropped off the desk. An older answer under a newer ask is history, not a card.
    // owr-s1-r5-2: + the artwork asked on the Draft / Sent order an order was confirmed from (../orders/design-records.ts, read through):
    // it is the ORDER's design — one card with the order's own asks (the newest of both decides), never a second one.
    const designRecords = await orderDesignRecords(client, orderIds, { lines })
    const designRows = orderIds.length > 0
      ? await client.approvalRequest.findMany({
          where: { kind: { in: ['PROOF', 'ARTWORK'] }, OR: designRecords.where },
          select: { id: true, recordType: true, recordId: true, kind: true, status: true, answer: true /* the change's words */, answeredAt: true, createdAt: true, reversedAt: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        })
      : []
    const keyOf = (row: (typeof designRows)[number]): string => (row.recordType === 'PortalOrderRequest' ? `SalesOrder:${designRecords.orderOf(row)}` : `${row.recordType}:${row.recordId}`)
    const newestOf = new Map<string, (typeof designRows)[number]>()
    for (const row of designRows) if (!newestOf.has(keyOf(row))) newestOf.set(keyOf(row), row)
    // owr-s1-r5-3: a Draft / Sent order's own newest design request is its card (its key: the request).
    for (const row of requestDesignRows) if (!newestOf.has(`${row.recordType}:${row.recordId}`)) newestOf.set(`${row.recordType}:${row.recordId}`, row)
    // The designer's wall: the change a customer asks goes to the office first; a designer's desk shows it once it is passed on to them.
    const placeOfDesign = (row: (typeof designRows)[number]): Place => {
      const orderId = designRecords.orderOf(row)
      const order = orderId === null ? undefined : orders.find((entry) => entry.id === orderId)
      if (order) return placeOf(order)
      return requestPlaceOf(requests.find((entry) => entry.id === row.recordId)!)
    }
    const waiting = designsSomewhere(actor) ? await waitingDesigns(client, context.actorId, [...orderIds, ...requests.map((request) => request.id)]) : new Map<string, WaitingDesign>()
    const passed = await passedChanges(client, context.actorId, designsSomewhere(actor) ? [...newestOf.values()].map((row) => row.id) : [])
    const approvals = [...newestOf.values()]
      // A change that was asked in an answer the office took back is asked no more.
      .filter((row) => DESK_STATES.has(row.status) && row.reversedAt === null && seesDesignAnswer(row.status, { words: !toOffice(placeOfDesign(row)).toOffice, passed: passed.has(row.id) }))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, ASKED_MAX)
    // Nobody can say yes to a design that was changed since: the office asks again.
    const changed = await openAboutBefore(client, approvals)
    // The words of the change, for a card this reader has (the designer's wall left the others out above).
    const changeOf = (row: (typeof designRows)[number]): string | null => (row.status === 'REFUSED' || row.status === 'APPROVED_WITH_CHANGES' ? row.answer : null)
    const orderOf = new Map(orders.map((order) => [order.id, order]))
    // The customer said yes in the last seven days: what is left is the scan code.
    const lately = serverClock.now().getTime() - DONE_DAYS * 86_400_000
    const done = [...newestOf.values()].filter((row) => row.status === 'APPROVED' && row.reversedAt === null && row.answeredAt !== null && row.answeredAt.getTime() >= lately).sort((a, b) => b.answeredAt!.getTime() - a.answeredAt!.getTime() || a.id.localeCompare(b.id)).slice(0, ASKED_MAX)

    // ---- what a card carries to work from: who gave it, the customer's word the office passed on, the files ----
    const placeAt = (kind: 'ORDER' | 'REQUEST', id: string): DeskPlace | null => {
      const order = kind === 'ORDER' ? orderOf.get(id) : undefined
      if (order) return { id, type: ORDER_RECORD, requestIds: order.portalOrderRequests.map((request) => request.id), scope: wordsOf(placeOf(order)) }
      const request = requests.find((entry) => entry.id === id)
      return request ? { id, type: REQUEST_RECORD, requestIds: [], scope: wordsOf(requestPlaceOf(request)) } : null
    }
    const workOf = (row: (typeof designRows)[number]): DeskPlace | null => {
      const orderId = designRecords.orderOf(row)
      return orderId !== null && orderOf.has(orderId) ? placeAt('ORDER', orderId) : placeAt('REQUEST', row.recordId)
    }
    const places = new Map([...askedRows.map(([id, row]) => placeAt(row.kind, id)), ...approvals.map(workOf)].filter((place): place is DeskPlace => place !== null).map((place) => [place.id, place]))
    const files = await deskFilesOf(client, actor, [...places.values()])
    const said = await passedWords(client, context.actorId, designsSomewhere(actor) ? [...places.values()].flatMap((place) => [place.id, ...place.requestIds]) : [])
    const back = await sentBack(client, context.actorId, designsSomewhere(actor) ? [...places.keys()] : [])
    // A word passed on while it was a sent order stays with the order made from it; the newest of both stands.
    const saidOf = (id: string): PassedWord | null => [id, ...(places.get(id)?.requestIds ?? [])].flatMap((one) => (said.has(one) ? [said.get(one)!] : [])).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null
    const givers = unique([...asked.values()].flatMap((row) => (row.byId ? [row.byId] : [])))
    const giverNames = new Map((givers.length > 0 ? await client.user.findMany({ where: { id: { in: givers } }, select: { id: true, displayName: true } }) : []).map((user) => [user.id, user.displayName]))
    // When the customer approved the newest design of each order (absent: it did not, or a newer design went since).
    const lastDesign = new Map<string, (typeof designRows)[number]>()
    for (const row of [...newestOf.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) lastDesign.set(designRecords.orderOf(row) ?? row.recordId, row)
    const yesOf = (id: string): string | null => {
      const last = lastDesign.get(id)
      return last?.status === 'APPROVED' && last.reversedAt === null && last.answeredAt ? toUtcIso(last.answeredAt) : null
    }
    const workingOn = (id: string) => ({ passed: saidOf(id), sentBack: back.get(id) ?? null, files: [...(files.get(id)?.files ?? [])], fileCount: files.get(id)?.count ?? 0 })
    // owr-s1-f12b (OFFICE-ORDERS 45; P core.js:749): what "Send the design for approval" sends at once from an order's card — the order's
    // own picture (the mockup the customer approves) and its language; null: no picture yet (the card holds the send, as the order page).
    // What a designer handed over goes before it: the order's picture may be the one the customer refused.
    const handed = designsSomewhere(actor) ? new Map<string, string>() : await handedOverFiles(client, [...orderIds, ...requests.map((request) => request.id)])
    // Of a picture with versions the newest goes to the customer.
    const newest = await currentPictures(client, [...handed.values(), ...orders.flatMap((order) => order.pictureFileId ?? []), ...requests.flatMap((request) => request.pictureFileId ?? [])])
    const sendOf = (order: { readonly id: string; readonly pictureFileId: string | null; readonly language: string }) => {
      const chosen = handed.get(order.id) ?? order.pictureFileId
      const pictureFileId = chosen === null ? null : (newest.get(chosen) ?? chosen)
      return pictureFileId ? { pictureFileId, language: order.language === 'en' ? ('en' as const) : ('it' as const) } : null
    }
    // owr-s1-r5-3 (P office.js:84 `send` on every help / change card): a Draft / Sent order's send — its own picture, its customer's language.
    const requestSendOf = (request: (typeof requests)[number]) => sendOf({ id: request.id, pictureFileId: request.pictureFileId, language: request.party.language })
    const requestOf = new Map(requests.map((request) => [request.id, request]))
    const languageOf = (language: string | null | undefined): 'it' | 'en' => (language === 'en' ? 'en' : 'it')

    // ---- (c) the scan codes: the confirmed orders not printed yet, "n of m placed" through S3's placedOf (one call) ----
    const unprinted = orders.filter((order) => order.status === 'CONFIRMED' || order.status === 'IN_PRODUCTION')
    const printed = unprinted.length > 0
      ? new Set((await client.orderPrint.findMany({ where: { salesOrderId: { in: unprinted.map((order) => order.id) }, ...STANDING_PRINT }, select: { salesOrderId: true } })).map((row) => row.salesOrderId))
      : new Set<string>()
    const toPlace = unprinted.filter((order) => !printed.has(order.id)).slice(0, ASKED_MAX)
    // The approved drawing went to the printer after the yes: it is on paper.
    const drawn = toPlace.length > 0 ? await client.auditLog.findMany({ where: { action: PRINT_DRAWING_ACTION, recordType: 'SalesOrder', recordId: { in: toPlace.map((order) => order.id) } }, select: { recordId: true, at: true } }) : []
    const withPages = await ordersWithPages(client, toPlace.filter((order) => done.some((row) => (designRecords.orderOf(row) ?? row.recordId) === order.id)).map((order) => order.id))
    const placed = toPlace.length > 0 ? await placedOf(client, { orderIds: toPlace.map((order) => order.id) }) : new Map<string, { done: number; of: number }>()
    const codes: NonNullable<DesignDeskView['codes']> = toPlace.flatMap((order) => {
      const count = placed.get(order.id)
      return count && count.of > 0 ? [{ orderId: order.id, number: order.number, subject: typedFor(actor, order, order.portalOrderRequests[0]?.subject ?? null), placed: count.done, pages: count.of }] : []
    })

    // ---- (d) the floor's asks to the designer, through S5's read, per company of the orders it sees ----
    const floor: DesignDeskView['floor'] = []
    for (const companyId of unique(orders.map((order) => order.companyId))) {
      const ids = orders.filter((order) => order.companyId === companyId).map((order) => order.id)
      for (const ask of await openDesignerAsks(client, { companyId, orderIds: ids })) {
        // owr-s2-5 (O4, O6): its order's id (an order this reader sees: `ids` are only those) and its basket's number; no worker.
        const order = ask.salesOrderId ? orderOf.get(ask.salesOrderId) : undefined
        // owr-s5-f1: the two doors of the order page (Ask the customer · Give the answer to the floor…), only on an order it sees.
        const may = order ? mayRelay(context, order) : false
        const mayAsk = order ? mayAskCustomer(context, order, wordsOf(placeOf(order))) : false // the designer's wall
        if (ask.cellId) cellOf.set(ask.callId, ask.cellId)
        floor.push({
          callId: ask.callId,
          orderId: order?.id ?? null,
          companyId: order?.companyId ?? null,
          // Where the answer goes: a file for the worker lands on their basket (POST /chat/threads/SalesOrder/:id/floor-notes).
          workOrderId: ask.workOrderId,
          basketId: ask.bundleId,
          orderNumber: order?.number ?? null,
          // owr-s5-f1 (look18 N4; P office.js:86 "B-0405"): the basket's NAME, as the order page (orders/floor-asks.ts, owr-s5-38), never
          // its card code "BN-…" (display only; the field keeps its old key).
          basketCode: ask.basketCode ? basketNameOfCode(ask.basketCode) : null,
          what: ask.typeCode,
          since: ask.since,
          state: ask.state,
          label: ask.label,
          picture: null, // below
          department: ask.department,
          may: { askCustomer: mayAsk && ask.state !== 'WITH_CUSTOMER', giveAnswer: may && ask.state === 'WITH_CUSTOMER' },
        })
      }
    }
    floor.sort((a, b) => a.since.localeCompare(b.since))
    ofBaskets = await openBasketPicturesOf(client, actor, [...cellOf.values()])

    return {
      asked: records.flatMap((record) => {
        const party = record.order?.party ?? record.request?.party
        if (!party) return []
        return [{
          kind: record.row.kind,
          id: record.id,
          companyId: (record.order ?? record.request)!.companyId,
          language: languageOf(record.order?.language ?? record.request?.party.language),
          number: record.order?.number ?? record.request?.number ?? null,
          subject: typedFor(actor, (record.order ?? record.request)!, record.order ? (record.order.portalOrderRequests[0]?.subject ?? null) : (record.request?.subject ?? null)),
          party: { code: party.code, name: nameOf(party) },
          why: record.row.why,
          since: toUtcIso(record.row.since),
          givenBy: record.row.byId ? (giverNames.get(record.row.byId) ?? null) : null,
          approvedAt: yesOf(record.id),
          ...workingOn(record.id),
          picture: pictures.get(record.id) ?? null,
          // owr-s1-f12a (P office.js:81): the card's "N pieces · state" — office only (the desk is an office page), no money.
          pieces: record.order ? (orderPieces.get(record.id) ?? 0) : (requestPieces.get(record.id) ?? 0),
          life: record.order ? lifeOfOrder(record.order) /* N16 */ : orderLifeOf({ request: { status: record.request!.status } }).life,
          send: record.order ? sendOf(record.order) : record.request ? requestSendOf(record.request) : null, // owr-s1-f12b; owr-s1-r5-3: + a Draft / Sent order
          ...toOffice(record.order ? placeOf(record.order) : requestPlaceOf(record.request!)),
          waits: waiting.get(record.id) ?? null, // the designer's wall
        }]
      }),
      approvals: approvals.flatMap((approval): DesignDeskView['approvals'] => {
        // owr-s1-r5-3: a Draft / Sent order's own design request — its card names the request (record REQUEST; `orderId` is its id).
        const request = approval.recordType === REQUEST_RECORD ? requestOf.get(approval.recordId) : undefined
        if (request) {
          return [{ record: 'REQUEST' as const, approvalId: approval.id, orderId: request.id, companyId: request.companyId, language: languageOf(request.party.language), answeredAt: approval.answeredAt ? toUtcIso(approval.answeredAt) : null, number: request.number ?? '', subject: typedFor(actor, request, request.subject), kind: approval.kind as 'PROOF' | 'ARTWORK', sentAt: toUtcIso(approval.createdAt), state: approval.status, changed: changed.has(approval.id),
            party: { code: request.party.code, name: nameOf(request.party) }, pieces: requestPieces.get(request.id) ?? 0, life: orderLifeOf({ request: { status: request.status } }).life, send: requestSendOf(request), ...toOffice(requestPlaceOf(request)), change: changeOf(approval), waits: waiting.get(request.id) ?? null, ...workingOn(request.id) }]
        }
        const orderId = designRecords.orderOf(approval) // owr-s1-r5-2
        const order = orderId ? orderOf.get(orderId) : undefined
        if (!order) return []
        return [{ record: 'ORDER' as const, approvalId: approval.id, orderId: order.id, companyId: order.companyId, language: languageOf(order.language), answeredAt: approval.answeredAt ? toUtcIso(approval.answeredAt) : null, number: order.number, subject: typedFor(actor, order, order.portalOrderRequests[0]?.subject ?? null), kind: approval.kind as 'PROOF' | 'ARTWORK', sentAt: toUtcIso(approval.createdAt), state: approval.status, changed: changed.has(approval.id),
          // owr-s1-f12a (P office.js:81): the card's "customer · N pieces · state", as the asked cards.
          party: { code: order.party.code, name: nameOf(order.party) }, pieces: orderPieces.get(order.id) ?? 0, life: lifeOfOrder(order) /* N16 */, send: sendOf(order) /* owr-s1-f12b */, ...toOffice(placeOf(order)), change: changeOf(approval), waits: waiting.get(order.id) ?? null, ...workingOn(order.id) }]
      }),
      done: done.flatMap((row): DesignDeskView['done'] => {
        const place = workOf(row)
        const order = place?.type === ORDER_RECORD ? orderOf.get(place.id) : undefined
        const request = place?.type === REQUEST_RECORD ? requestOf.get(place.id) : undefined
        const card = order ? { number: order.number, subject: typedFor(actor, order, order.portalOrderRequests[0]?.subject ?? null), party: order.party } : request ? { number: request.number ?? '', subject: typedFor(actor, request, request.subject), party: request.party } : null
        if (!place || !card) return []
        const code = codes.find((one) => one.orderId === place.id)
        return [{ record: order ? ('ORDER' as const) : ('REQUEST' as const), approvalId: row.id, orderId: place.id, number: card.number, subject: card.subject, party: { code: card.party.code, name: nameOf(card.party) }, at: toUtcIso(row.answeredAt!), code: code ? { placed: code.placed, pages: code.pages } : null, notOnPaper: order !== undefined && !drawn.some((print) => print.recordId === order.id && print.at > row.answeredAt!) && toPlace.some((one) => one.id === order.id) && (withPages.get(order.id) === 'BEFORE' || (placed.get(order.id)?.of ?? 0) < lines.filter((line) => line.orderId === order.id).length), pages: order !== undefined && withPages.has(order.id) }]
      }),
      codes,
      floor,
    }
  })
  const shown = await pictureViews(caller, ofBaskets)
  return { ...view, floor: view.floor.map((row) => ({ ...row, picture: shown.get(cellOf.get(row.callId) ?? '') ?? null })) }
}

/**
 * Each record's picture: its own (a file the reader may open), else its first line's design picture. Session 6 (N22): a file that shows
 * prices is a picture only for a person who sees prices; for anyone else the next of the two is taken, or none.
 */
async function picturesOf(client: Reader, actor: Actor, records: readonly { readonly id: string; readonly pictureFileId: string | null; readonly styleId: string | null }[]): Promise<Map<string, DesignDeskView['asked'][number]['picture']>> {
  const out = new Map<string, DesignDeskView['asked'][number]['picture']>()
  if (records.length === 0) return out
  const chosenIds = unique(records.flatMap((record) => (record.pictureFileId ? [record.pictureFileId] : [])))
  const chosen = chosenIds.length > 0
    ? await client.storedFile.findMany({ where: { AND: [scopeWhere(actor, FILES_READ, { company: { field: 'companyId', nullable: true } }) as Prisma.StoredFileWhereInput, { id: { in: chosenIds }, status: 'AVAILABLE' }] }, select: { id: true, contentType: true, thumbnailKey: true, priced: true } })
    : []
  const sees = seesPrices(actor)
  const chosenOf = new Map(chosen.filter((file) => mayOpenPriced(file, sees)).map((file) => [file.id, file]))
  const thumbnails = await mainPictureThumbnails(client, actor, unique(records.flatMap((record) => (record.styleId ? [record.styleId] : []))))
  const thumbIds = unique([...thumbnails.values()].map((thumbnail) => thumbnail.fileId))
  const thumbFiles = new Map(thumbIds.length > 0 ? (await client.storedFile.findMany({ where: { id: { in: thumbIds } }, select: { id: true, contentType: true, thumbnailKey: true, priced: true } })).filter((file) => mayOpenPriced(file, sees)).map((file) => [file.id, file]) : [])
  for (const record of records) {
    const thumbnail = record.styleId ? thumbnails.get(record.styleId) : undefined
    const file = (record.pictureFileId ? chosenOf.get(record.pictureFileId) : undefined) ?? (thumbnail ? thumbFiles.get(thumbnail.fileId) : undefined)
    if (file) out.set(record.id, { fileId: file.id, contentType: file.contentType, small: hasSmallPreview(file) })
  }
  return out
}
