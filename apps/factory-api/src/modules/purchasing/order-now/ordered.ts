import type { Prisma } from '@nexus/factory-db'
import { can, reachesEveryParty, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { holdWhyOf, onlyWaits } from '@nexus/factory-domain/inventory/stock-now/rows'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { OPEN_CLAIM_STATUSES } from '@nexus/factory-domain/purchasing/claims/rules'
import type { PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { blocksOf, workLinesOf, type Blocked, type WorkLine } from '../expediting/lines'
import { orderWall } from '../orders'
import { requestCounts } from '../requests/queue'
import { claimWall } from '../claims/claims'
import { askedWall } from '../plan-wall'
import { dayOf, officeContextOf, quantityText, seesCost, type Reader } from '../store'
import type { ORDERED_STATES } from './contract'
import { companyZones } from '../../../core/zones'
import { dayToSay, groupToday } from '../../../core/today'
import { sentByChat } from './order'

/**
 * The tab "Ordered" (purchasing.view): every order that still asks something of somebody, the ones for the buyer first, then what is late,
 * then what comes, by day. A row says what is on the order, the first day something of it comes (the supplier's word, else the day we
 * wanted), and which of our orders wait for it: read from the latest plan's own pegging, never guessed, and only for a person who reaches
 * every customer (a purchase order mixes them; the row names our order's number, no customer). `came`: the orders whose goods all came in
 * the last two weeks, with what they wait for now: a test nobody may skip, and the supplier's invoice (only for who reads those).
 */

/** What still asks something: everything but what is done, stopped or taken back. */
export const ORDERED_OPEN = ['DRAFT', 'PENDING_APPROVAL', 'SENT', 'CHANGES_PROPOSED', 'DECLINED', 'CONFIRMED', 'PARTLY_RECEIVED'] as const satisfies readonly PurchaseOrderStatus[]
const PAGE = 200
const FIRST_THINGS = 3
const LATELY_DAYS = 14
const LATELY = 20

type OrderedState = (typeof ORDERED_STATES)[number]
const STATE_OF: Readonly<Record<(typeof ORDERED_OPEN)[number], OrderedState>> = {
  DRAFT: 'NOT_SENT',
  PENDING_APPROVAL: 'WAITS_YES',
  SENT: 'WAITS_THEM',
  CHANGES_PROPOSED: 'THEY_CHANGED',
  DECLINED: 'THEY_SAID_NO',
  CONFIRMED: 'COMES',
  PARTLY_RECEIVED: 'COMES',
}
/** The buyer's own move first: a draft, the supplier's changes, its no. */
const MINE: readonly OrderedState[] = ['THEY_SAID_NO', 'THEY_CHANGED', 'NOT_SENT']

const THINGS = { where: { cancelledAt: null }, orderBy: { seq: 'asc' }, select: { id: true, quantity: true, uom: true, needDate: true, estimatedHides: true, item: { select: { name: true, kind: true } }, itemColour: { select: { name: true } } } } as const satisfies Prisma.PurchaseOrder$linesArgs
type Things = Prisma.PurchaseOrderGetPayload<{ select: { lines: typeof THINGS } }>['lines']
/** The first things, as a row names them. */
const firstOf = (lines: Things) => lines.slice(0, FIRST_THINGS).map((line) => ({ name: line.item.name, kind: line.item.kind, colour: line.itemColour?.name ?? null, quantity: quantityText(line.quantity), uom: line.uom as Uom, hides: line.estimatedHides }))

/** What came whole in the last two weeks, the newest first. */
async function cameLately(client: Reader, actor: Actor, where: Prisma.PurchaseOrderWhereInput, now: Date) {
  const since = new Date(now.getTime() - LATELY_DAYS * 86_400_000)
  const posted = { status: 'POSTED', postedAt: { gte: since } } as const satisfies Prisma.GoodsReceiptWhereInput
  const rows = await client.purchaseOrder.findMany({
    where: { AND: [where, { status: { in: ['RECEIVED', 'CLOSED'] }, goodsReceipts: { some: posted } }] },
    select: { id: true, number: true, companyId: true, partyId: true, party: { select: { legalName: true, tradeName: true } }, lines: THINGS, goodsReceipts: { where: { status: 'POSTED' }, orderBy: { postedAt: 'desc' }, select: { postedAt: true, lines: { select: { lots: { select: { qualityStatus: true, requiresCrViTest: true, crViStatus: true, qualityNote: true } } } } } } },
  })
  const all = rows.sort((a, b) => b.goodsReceipts[0]!.postedAt!.getTime() - a.goodsReceipts[0]!.postedAt!.getTime())
  const lately = all.slice(0, LATELY)
  const lines = new Map(lately.flatMap((order) => order.lines.map((line) => [line.id, order.id] as const)))
  const billed = lines.size === 0 ? [] : await client.supplierInvoiceLine.findMany({ where: { purchaseOrderLineId: { in: [...lines.keys()] }, invoice: { is: { status: { not: 'VOIDED' }, kind: 'INVOICE' } } }, select: { purchaseOrderLineId: true } })
  const withInvoice = new Set(billed.map((row) => lines.get(row.purchaseOrderLineId!)))
  const zoneOf = await companyZones(client)
  const came = lately.map((order) => ({
    id: order.id,
    number: order.number,
    supplier: { id: order.partyId, name: order.party.tradeName ?? order.party.legalName },
    things: order.lines.length,
    first: firstOf(order.lines),
    cameOn: businessDate(order.goodsReceipts[0]!.postedAt!, zoneOf(order.companyId)),
    // Nobody may use it before its test is good; what was found bad waits for no test.
    waitsTest: order.goodsReceipts.some((receipt) => receipt.lines.some((line) => line.lots.some((lot) => onlyWaits(holdWhyOf({ ...lot, noted: lot.qualityNote !== null }, { byHold: false, atHoldPlace: false }))))),
    invoice: can(actor, PAYABLES_VIEW, { companyId: order.companyId, partyId: order.partyId }) ? withInvoice.has(order.id) : null,
  }))
  // Only the newest stand here: the page says so when there are more.
  return { came, cameMore: all.length > LATELY }
}

/** Our orders' numbers a line's day puts at stake, each once. */
const numbersOf = (blocks: readonly Blocked[]): string[] => [...new Set(blocks.flatMap((entry) => (entry.salesOrder ? [entry.salesOrder.number] : [])))].sort()

export async function orderedList(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly partyId?: string | undefined; readonly q?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const withCost = seesCost(context)
  return caller.withClient(async (client) => {
    const days = await groupToday(client, now)
    const words: Prisma.PurchaseOrderWhereInput = query.q
      ? {
          OR: [
            { number: { contains: query.q, mode: 'insensitive' } },
            { party: { is: { OR: [{ legalName: { contains: query.q, mode: 'insensitive' } }, { tradeName: { contains: query.q, mode: 'insensitive' } }] } } },
            { lines: { some: { item: { is: { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { code: { contains: query.q, mode: 'insensitive' } }] } } } } },
          ],
        }
      : {}
    const asked: Prisma.PurchaseOrderWhereInput = { AND: [orderWall(actor), query.siteId ? { siteId: query.siteId } : {}, query.partyId ? { partyId: query.partyId } : {}, words] }
    const where: Prisma.PurchaseOrderWhereInput = { AND: [asked, { status: { in: [...ORDERED_OPEN] } }] }
    const rows = await client.purchaseOrder.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE + 1,
      select: {
        id: true,
        number: true,
        version: true,
        status: true,
        companyId: true,
        siteId: true,
        partyId: true,
        currency: true,
        netAmount: true,
        sentAt: true,
        confirmBy: true,
        requestedDate: true,
        site: { select: { id: true, code: true, name: true } },
        party: { select: { legalName: true, tradeName: true } },
        lines: THINGS,
        revision: true,
        goodsReceipts: { where: { status: 'POSTED' }, take: 1, select: { id: true } },
      },
    })
    const page = rows.slice(0, PAGE)
    const ids = page.map((order) => order.id)
    const waitingLines: readonly WorkLine[] = ids.length === 0 ? [] : (await workLinesOf(client, [{ id: { in: ids } }], days, now)).lines
    const reached = page.filter((order) => reachesEveryParty(actor, PURCHASING_VIEW, { companyId: order.companyId, siteId: order.siteId }))
    const every = new Set(reached.map((order) => order.id))
    const { blocks } = await blocksOf(client, waitingLines.filter((line) => every.has(line.purchaseOrderId)).map((line) => ({ id: line.lineId, siteId: line.order.siteId, expectedDate: line.expectedDate })))
    const chats = await sentByChat(client, page.filter((order) => order.status === 'SENT' && order.confirmBy === null).map((order) => order.id))
    const orders = page.map((order) => {
      const open = waitingLines.filter((line) => line.purchaseOrderId === order.id)
      const next = [...open].sort((a, b) => a.expectedDate.localeCompare(b.expectedDate))[0] ?? null
      const wanted = dayOf(order.requestedDate) ?? order.lines.map((line) => dayOf(line.needDate)!).sort()[0] ?? null
      const state = STATE_OF[order.status as (typeof ORDERED_OPEN)[number]]
      const sent = state !== 'NOT_SENT' && state !== 'WAITS_YES' && state !== 'THEY_SAID_NO'
      return {
        id: order.id,
        number: order.number,
        version: order.version,
        status: order.status as PurchaseOrderStatus,
        state,
        goodsHere: (state === 'NOT_SENT' || state === 'WAITS_YES') && order.revision === 1 && order.goodsReceipts.length > 0,
        companyId: order.companyId,
        site: order.site,
        supplier: { id: order.partyId, name: order.party.tradeName ?? order.party.legalName },
        things: order.lines.length,
        first: firstOf(order.lines),
        sentAt: order.sentAt ? toUtcIso(order.sentAt) : null,
        // An order the app mailed asks for an answer by a time; one ordered by WhatsApp, phone or on paper asks nothing here.
        mailed: order.confirmBy !== null,
        chat: order.status === 'SENT' && chats.has(order.id),
        answerBy: order.confirmBy ? toUtcIso(order.confirmBy) : null,
        comes: next ? { day: next.expectedDate, from: next.confirmedDate ? ('THEY_SAID' as const) : ('WANTED' as const) } : wanted ? { day: wanted, from: 'WANTED' as const } : null,
        daysLate: sent && next ? next.daysLate : 0,
        partly: order.status === 'PARTLY_RECEIVED',
        waiting: every.has(order.id) ? numbersOf(open.flatMap((line) => blocks.get(line.lineId) ?? [])) : null,
        ...(withCost ? { netAmount: asMoney('cost', order.netAmount) } : {}),
        currency: order.currency,
      }
    })
    const rank = (row: (typeof orders)[number]): number => (MINE.includes(row.state) ? 0 : row.daysLate > 0 ? 1 : 2)
    orders.sort((a, b) => rank(a) - rank(b) || b.daysLate - a.daysLate || (a.comes?.day ?? '9999').localeCompare(b.comes?.day ?? '9999') || b.number.localeCompare(a.number))
    return { asOf: toUtcIso(now), today: dayToSay(days), orders, more: rows.length > PAGE, ...(await cameLately(client, actor, asked, now)) }
  })
}

/** The numbers on the tabs of Buying (purchasing.view): what is to buy, what is on order, what came bad. */
export async function buyingCounts(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const site = query.siteId ? { siteId: query.siteId } : {}
  const { open } = await requestCounts(caller, { siteId: query.siteId })
  return caller.withClient(async (client) => {
    const ordered = await client.purchaseOrder.count({ where: { AND: [orderWall(actor), { status: { in: [...ORDERED_OPEN] } }, site] } })
    const bad = await client.supplierClaim.count({ where: { AND: [claimWall(actor), { status: { in: [...OPEN_CLAIM_STATUSES] } }, site] } })
    // Asked for in words only: the buyer says first which material it is, so the list of things to buy does not count it.
    const words = await client.purchaseRequest.count({ where: { AND: [scopeWhere(actor, PURCHASING_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.PurchaseRequestWhereInput, askedWall(actor), { status: 'OPEN', itemId: null }, site] } })
    return { toBuy: open + words, ordered, bad }
  })
}
