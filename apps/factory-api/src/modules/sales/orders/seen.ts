import { firstDayOf } from '../../../platform/threads/first-day'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { FILES_READ, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { rowNewsOf, unreadSinceOf, type RecordNews, type RowNews, type SeenMark } from '@nexus/factory-domain/sales/orders/seen'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { databaseNow } from '../../../platform/audit/security-events/record'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { notHiddenFor } from '../../../platform/threads/chat/deleted'
import { mayOnThread } from '../../../platform/threads/records'
import { heldThreadIds } from '../../../platform/threads/designer-wall' // the designer's wall
import { ownersOf } from '../file-acts/acts'
import { isDraftKeeper, portalReader, type PortalReader } from '../portal-orders/access'
import { officeContextOf, seenOrdersWhere, seenRequestsWhere } from './access'
import { ownOrdersOf } from './on-the-order'
import type { Reader } from './store'

/**
 * N15 "Not read" (owner round 2026-12-17, Session 3 PR 2): what each person has not read in the order lists is bold, for that person,
 * and back again. The rule is pure (factory-domain sales/orders/seen.ts); the marks are factory-db OrderSeen (N15 guards).
 *
 *   read    rowNewsFor: one page's marks and the other side's news, ONE query per kind for the whole page, in the tenant's scope, for
 *           rows the caller's own read found. Office: the order was sent by the customer · a file of the customer (who sent a file is
 *           PR 1's one rule, file-acts ownersOf; never a floor photo) · a message the customer wrote. Portal: the order was confirmed ·
 *           a file the factory shared · a message the factory wrote (an internal note never counts).
 *   mark    the order is opened (seen) or marked by hand (seen / unread), one or up to 100 rows: the person's own mark only, for the
 *           records they see. An id out of reach is left out of a many, "not found" alone — never "it exists".
 *
 * Bookkeeping, not a command() (the reports' run log does the same): a mark is the person's own and the row says all there is to say, so
 * there is no audit row and no order-log line — nobody reads what another person has seen, and no list says so. Marking twice is the same
 * as once (no receipt needed). A preview of a customer's portal by the office writes nothing and shows nothing as new. Never the floor.
 */

export type SeenAct = 'SEEN' | 'UNREAD'

/** A row of a list: an order with the Sent order it was confirmed from, or a Draft / Sent order alone. */
export interface SeenRow {
  readonly kind: 'ORDER' | 'REQUEST'
  readonly id: string
  readonly partyId: string
}

export interface SeenReader {
  readonly door: 'office' | 'portal'
  readonly personId: string
  readonly preview: boolean
  readonly actor: Actor
}

export const officeSeenReader = (caller: CommandCaller): SeenReader => {
  const context = officeContextOf(caller)
  return { door: 'office', personId: context.actorId, preview: false, actor: actorOf(context) }
}
export const portalSeenReader = (reader: PortalReader): SeenReader => ({ door: 'portal', personId: reader.session.userId, preview: reader.session.preview, actor: reader.actor })

/** The tenant's day one: marks count from here (the newest of its companies' rows, all filled together by the migration); a colleague's, from their first day (as their chats). */
async function startOf(db: Reader, reader: Pick<SeenReader, 'door' | 'personId'>): Promise<Date> {
  const settings = await db.salesSettings.aggregate({ _max: { ordersUnreadSince: true } })
  const person = await db.user.findUnique({ where: { id: reader.personId }, select: { createdAt: true } })
  const began = person && reader.door === 'office' ? await firstDayOf(db, reader.personId) : person?.createdAt
  return unreadSinceOf(settings._max.ordersUnreadSince, began ?? serverClock.now())
}

const FILES_MAX = 2000

/** Each row's bold and what is new on it (see the file's head). A row with nothing new is in the map too. */
export async function rowNewsFor(db: Reader, reader: SeenReader, rows: readonly SeenRow[]): Promise<Map<string, RowNews>> {
  const quiet: RowNews = { unread: false, newOrder: false, newFiles: 0 }
  const out = new Map<string, RowNews>(rows.map((row) => [row.id, quiet]))
  if (rows.length === 0 || reader.preview) return out
  const since = await startOf(db, reader)
  const orderIds = rows.filter((row) => row.kind === 'ORDER').map((row) => row.id)
  const requestIds = rows.filter((row) => row.kind === 'REQUEST').map((row) => row.id)
  const partyOf = new Map(rows.map((row) => [row.id, row.partyId]))

  // The Draft / Sent orders: the rows' own, and the one each order was confirmed from (an order reads its mark and its news too).
  const requests = (await db.portalOrderRequest.findMany({ where: { OR: [{ id: { in: requestIds } }, { salesOrderId: { in: orderIds } }] }, select: { id: true, salesOrderId: true, partyId: true, sentAt: true, sentById: true } }))
    .map((request) => ({ ...request, rowId: requestIds.includes(request.id) ? request.id : request.salesOrderId! }))
    .filter((request) => partyOf.get(request.rowId) === request.partyId)
  const rowOf = new Map<string, string>([...orderIds.map((id) => [`SalesOrder:${id}`, id] as const), ...requests.map((request) => [`PortalOrderRequest:${request.id}`, request.rowId] as const)])
  const heads = [{ recordType: 'SalesOrder', recordId: { in: orderIds } }, { recordType: 'PortalOrderRequest', recordId: { in: requests.map((request) => request.id) } }]

  const marks = new Map<string, SeenMark[]>()
  for (const mark of await db.orderSeen.findMany({ where: { personId: reader.personId, portal: reader.door === 'portal', OR: [{ salesOrderId: { in: orderIds } }, { requestId: { in: requests.map((request) => request.id) } }] }, select: { salesOrderId: true, requestId: true, seenAt: true, markedUnreadAt: true } })) {
    const rowId = rowOf.get(mark.salesOrderId ? `SalesOrder:${mark.salesOrderId}` : `PortalOrderRequest:${mark.requestId}`)
    if (rowId) marks.set(rowId, [...(marks.get(rowId) ?? []), mark])
  }
  // Nothing before the oldest "last opened" of the page can be new on any row.
  const opened = rows.map((row) => (marks.get(row.id) ?? []).reduce((top, mark) => (mark.seenAt > top ? mark.seenAt : top), since))
  const after = opened.reduce((low, at) => (at < low ? at : low), opened[0]!)

  const orderAt = reader.door === 'office' ? await sentByCustomer(db, requests) : new Map((await db.salesOrder.findMany({ where: { id: { in: orderIds }, createdAt: { gt: after }, status: { notIn: ['PENDING_APPROVAL'] } }, select: { id: true, createdAt: true } })).map((order) => [order.id, order.createdAt]))
  const files = await otherSidesFiles(db, reader, partyOf, orderIds, requests, rowOf, heads, after)
  const messages = await otherSidesMessages(db, reader, partyOf, rowOf, heads, after)
  for (const row of rows) {
    const news: RecordNews = { orderAt: orderAt.get(row.id) ?? null, filesAt: files.get(row.id) ?? [], messageAt: messages.get(row.id) ?? null }
    out.set(row.id, rowNewsOf(marks.get(row.id) ?? [], since, news))
  }
  return out
}

/** Office: when the CUSTOMER sent each row's order (one an office person sent for it is no news to the office). */
async function sentByCustomer(db: Reader, requests: readonly { readonly rowId: string; readonly partyId: string; readonly sentAt: Date | null; readonly sentById: string | null }[]): Promise<Map<string, Date>> {
  const sent = requests.filter((request) => request.sentAt !== null && request.sentById !== null)
  if (sent.length === 0) return new Map()
  const people = new Map((await db.user.findMany({ where: { id: { in: [...new Set(sent.map((request) => request.sentById!))] }, audience: 'PARTNER' }, select: { id: true, partyId: true } })).map((user) => [user.id, user.partyId]))
  return new Map(sent.flatMap((request) => (people.get(request.sentById!) === request.partyId ? [[request.rowId, request.sentAt!] as const] : [])))
}

/** When each file of the other side came (office: the customer's uploads; portal: the factory's files, when they were shared). */
async function otherSidesFiles(
  db: Reader,
  reader: SeenReader,
  partyOf: ReadonlyMap<string, string>,
  orderIds: readonly string[],
  requests: readonly { readonly id: string; readonly rowId: string }[],
  rowOf: ReadonlyMap<string, string>,
  heads: readonly Prisma.StoredFileWhereInput[],
  after: Date,
): Promise<Map<string, Date[]>> {
  const out = new Map<string, Date[]>()
  const office = reader.door === 'office'
  const lines = new Map<string, string>([
    ...(orderIds.length > 0 ? await db.salesOrderLine.findMany({ where: { orderId: { in: [...orderIds] } }, select: { id: true, orderId: true } }) : []).map((line) => [`SalesOrderLine:${line.id}`, line.orderId] as const),
    ...(requests.length > 0 ? await db.portalOrderRequestLine.findMany({ where: { requestId: { in: requests.map((request) => request.id) }, removedAt: null }, select: { id: true, requestId: true } }) : []).map((line) => [`PortalOrderRequestLine:${line.id}`, rowOf.get(`PortalOrderRequest:${line.requestId}`)!] as const),
  ])
  const idsOf = (type: string): string[] => [...lines.keys()].flatMap((key) => (key.startsWith(`${type}:`) ? [key.slice(type.length + 1)] : []))
  const found = await db.storedFile.findMany({
    where: {
      AND: [
        { OR: [...heads, { recordType: 'SalesOrderLine', recordId: { in: idsOf('SalesOrderLine') } }, { recordType: 'PortalOrderRequestLine', recordId: { in: idsOf('PortalOrderRequestLine') } }] },
        // One document once, by its version in force; a copy (Confirm carries the request's files to the order) is no new file.
        { status: 'AVAILABLE', supersededAt: null, visibility: { has: 'PARTNER' } },
        office ? { createdById: null, sourceFileId: null, createdAt: { gt: after }, NOT: { visibility: { has: 'FLOOR' } } } : { createdById: { not: null }, updatedAt: { gt: after } },
      ],
    },
    select: { id: true, seriesId: true, recordType: true, recordId: true, partyId: true, companyId: true, createdAt: true, updatedAt: true, priced: true },
    take: FILES_MAX,
  })
  const owners = await ownersOf(db, found)
  // The customer's door: a file whose content is another customer's is left out and uncounted (content-wall), as the card's files are.
  const walled = new Set<string>()
  if (!office) for (const partyId of new Set(partyOf.values())) for (const id of await contentWalledFor(db, partyId, found.filter((file) => file.partyId === partyId).map((file) => file.id))) walled.add(id)
  for (const file of found) {
    if (walled.has(file.id)) continue
    const rowId = rowOf.get(`${file.recordType}:${file.recordId}`) ?? lines.get(`${file.recordType}:${file.recordId}`)
    const partyId = rowId ? partyOf.get(rowId) : undefined
    if (!rowId || !partyId || file.partyId !== partyId) continue
    const scope = { companyId: file.companyId, partyId }
    if (office && !can(reader.actor, FILES_READ, scope)) continue
    if (file.priced && !can(reader.actor, grainPermission('price') as Permission, scope)) continue // a priced file is never named to them
    const owner = owners.get(file.id)
    const theirs = owner?.side === 'CUSTOMER' && owner.partyId === partyId
    if (theirs !== office) continue
    out.set(rowId, [...(out.get(rowId) ?? []), office ? file.createdAt : file.updatedAt])
  }
  return out
}

/** The other side's newest shared message on each row's chat, only of a chat the reader may read (a bold row always says why: no chat right, no chat news). */
async function otherSidesMessages(db: Reader, reader: SeenReader, partyOf: ReadonlyMap<string, string>, rowOf: ReadonlyMap<string, string>, heads: readonly Prisma.ThreadWhereInput[], after: Date): Promise<Map<string, Date>> {
  const out = new Map<string, Date>()
  const office = reader.door === 'office'
  const threads = (await db.thread.findMany({ where: { OR: [...heads], lastMessageAt: { gt: after } }, select: { id: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } })).filter((thread) => {
    const rowId = rowOf.get(`${thread.recordType}:${thread.recordId}`)
    return rowId !== undefined && partyOf.get(rowId) === thread.partyId && (office ? mayOnThread(reader.actor, THREADS_READ, thread.recordType, thread) : can(reader.actor, THREADS_READ, { companyId: thread.companyId, partyId: thread.partyId }))
  })
  // The designer's wall: a factory designer does not read what the customer writes, so it is no news of theirs.
  const held = new Set(office ? await heldThreadIds(db, reader.actor, threads.map((thread) => thread.id)) : [])
  const read = threads.filter((thread) => !held.has(thread.id))
  if (read.length === 0) return out
  const newest = await db.message.groupBy({
    by: ['threadId'],
    // A quiet line (eventKey) is never news, as it is never unread (platform/threads/reads); a floor message the office shows to the customer is.
    where: { threadId: { in: read.map((thread) => thread.id) }, audience: 'PARTNER', authorKind: office ? 'PARTY' : { in: ['USER', 'WORKER'] }, eventKey: null, at: { gt: after }, ...notHiddenFor(reader.personId) },
    _max: { at: true },
  })
  const rowOfThread = new Map(threads.map((thread) => [thread.id, rowOf.get(`${thread.recordType}:${thread.recordId}`)!]))
  for (const row of newest) {
    const rowId = rowOfThread.get(row.threadId)!
    const at = row._max.at
    if (at && (out.get(rowId) ?? at) <= at) out.set(rowId, at)
  }
  return out
}

// ---- the marks ----------------------------------------------------------------------------------------------------------------------

interface SeenTarget {
  readonly salesOrderId: string | null
  readonly requestId: string | null
  readonly companyId: string
  readonly partyId: string
}

/** The person's marks on these records, moved or made. `client`: the door's own scope (the portal: its party's rows, its own marks). */
async function writeMarks(client: FactoryClient, reader: SeenReader, targets: readonly SeenTarget[], act: SeenAct, since: Date): Promise<void> {
  if (targets.length === 0) return
  // The earlier of the two clocks: the database refuses a mark of a time ahead of its own (as a read mark of a chat: pg-fx2).
  const [clock, databaseAt] = [serverClock.now(), await databaseNow(client)]
  const now = databaseAt < clock ? databaseAt : clock
  const mine: Prisma.OrderSeenWhereInput = { personId: reader.personId, OR: [{ salesOrderId: { in: targets.flatMap((target) => target.salesOrderId ?? []) } }, { requestId: { in: targets.flatMap((target) => target.requestId ?? []) } }] }
  // Missing ones first (two tabs opening the same order at once make one row), then every one of them is moved.
  await client.orderSeen.createMany({
    data: targets.map((target) => ({ id: newId(), ...target, personId: reader.personId, portal: reader.door === 'portal', seenAt: since < now ? since : now, createdAt: now, updatedAt: now })),
    skipDuplicates: true,
  })
  await client.orderSeen.updateMany({ where: mine, data: act === 'SEEN' ? { seenAt: now, markedUnreadAt: null, updatedAt: now } : { markedUnreadAt: now, updatedAt: now } })
}

const RECORD = { id: true, companyId: true, partyId: true } as const
const targetsOf = (orders: readonly { id: string; companyId: string; partyId: string }[], requests: readonly { id: string; companyId: string; partyId: string }[]): SeenTarget[] => [
  ...orders.map((row) => ({ salesOrderId: row.id, requestId: null, companyId: row.companyId, partyId: row.partyId })),
  ...requests.map((row) => ({ salesOrderId: null, requestId: row.id, companyId: row.companyId, partyId: row.partyId })),
]
const asked = (ids: readonly string[]): string[] => [...new Set(ids.filter(isUuid))]

/** How many records were marked (a preview: none). */
export interface MarkedAnswer {
  readonly marked: number
}

/** The office: the orders and requests among `ids` the person sees (orders.view, or the designer's own orders) are marked for them. */
export async function officeMark(caller: CommandCaller, ids: readonly string[], act: SeenAct): Promise<MarkedAnswer> {
  const context = officeContextOf(caller)
  const reader = officeSeenReader(caller)
  const wanted = asked(ids)
  if (wanted.length === 0) return { marked: 0 }
  return caller.withClient(async (client) => {
    const own = await ownOrdersOf(client, context)
    const orders = await client.salesOrder.findMany({ where: { AND: [seenOrdersWhere(context, own), { id: { in: wanted } }] }, select: RECORD })
    const requests = await client.portalOrderRequest.findMany({ where: { AND: [seenRequestsWhere(context, own), { id: { in: wanted } }] }, select: RECORD })
    const targets = targetsOf(orders, requests)
    await writeMarks(client, reader, targets, act, await startOf(client, reader))
    return { marked: targets.length }
  })
}

/** One record by its own route: "not found" when the person does not see it. */
export async function officeMarkOne(caller: CommandCaller, id: string, act: SeenAct, what: 'Sales order' | 'Order request'): Promise<MarkedAnswer> {
  const answer = await officeMark(caller, [id], act)
  if (answer.marked === 0) throw new NotFoundError(`${what} not found.`)
  return answer
}

/** The party's own orders in the portal's company among `ids`, and its requests (a draft only for those who keep drafts). */
async function portalTargets(request: FastifyRequest, portal: PortalReader, ids: readonly string[]): Promise<SeenTarget[]> {
  const wanted = asked(ids)
  if (wanted.length === 0) return []
  const own = { id: { in: wanted }, companyId: portal.session.company.id, partyId: portal.session.partyId }
  return request.withClient(async (client) =>
    targetsOf(
      await client.salesOrder.findMany({ where: own, select: RECORD }),
      await client.portalOrderRequest.findMany({ where: { ...own, ...(isDraftKeeper(portal) ? {} : { status: { not: 'DRAFT' } }) }, select: RECORD }),
    ),
  )
}

/** The portal's marks, written in the party's own scope (its person's rows only). A preview by the office writes nothing. */
async function markInPortal(request: FastifyRequest, portal: PortalReader, targets: readonly SeenTarget[], act: SeenAct): Promise<MarkedAnswer> {
  const reader = portalSeenReader(portal)
  if (reader.preview || targets.length === 0) return { marked: 0 }
  const since = await portal.inTenant((db) => startOf(db, reader))
  await request.withClient((client) => writeMarks(client, reader, targets, act, since))
  return { marked: targets.length }
}

export async function portalMark(app: FastifyInstance, request: FastifyRequest, ids: readonly string[], act: SeenAct): Promise<MarkedAnswer> {
  const portal = portalReader(app, request)
  return markInPortal(request, portal, await portalTargets(request, portal, ids), act)
}

/** One record by its own route: "not found" when it is not the party's (or a draft of theirs the person does not keep). */
export async function portalMarkOne(app: FastifyInstance, request: FastifyRequest, id: string, act: SeenAct, what: 'Order' | 'Order request'): Promise<MarkedAnswer> {
  const portal = portalReader(app, request)
  const targets = await portalTargets(request, portal, [id])
  if (targets.length === 0) throw new NotFoundError(`${what} not found.`)
  return markInPortal(request, portal, targets, act)
}
