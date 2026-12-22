import type { Prisma } from '@nexus/factory-db'
import { reachesEveryParty, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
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
import { dayOf, officeContextOf, quantityText, seesCost } from '../store'
import type { ORDERED_STATES } from './contract'

/**
 * The tab "Ordered" (purchasing.view): every order that still asks something of somebody, the ones for the buyer first, then what is late,
 * then what comes, by day. A row says what is on the order, the first day something of it comes (the supplier's word, else the day we
 * wanted), and which of our orders wait for it: read from the latest plan's own pegging, never guessed, and only for a person who reaches
 * every customer (a purchase order mixes them; the row names our order's number, no customer).
 */

/** What still asks something: everything but what is done, stopped or taken back. */
export const ORDERED_OPEN = ['DRAFT', 'PENDING_APPROVAL', 'SENT', 'CHANGES_PROPOSED', 'DECLINED', 'CONFIRMED', 'PARTLY_RECEIVED'] as const satisfies readonly PurchaseOrderStatus[]
const PAGE = 200
const FIRST_THINGS = 3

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

/** Our orders' numbers a line's day puts at stake, each once. */
const numbersOf = (blocks: readonly Blocked[]): string[] => [...new Set(blocks.flatMap((entry) => (entry.salesOrder ? [entry.salesOrder.number] : [])))].sort()

export async function orderedList(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly partyId?: string | undefined; readonly q?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const today = businessDate(now)
  const withCost = seesCost(context)
  return caller.withClient(async (client) => {
    const words: Prisma.PurchaseOrderWhereInput = query.q
      ? {
          OR: [
            { number: { contains: query.q, mode: 'insensitive' } },
            { party: { is: { OR: [{ legalName: { contains: query.q, mode: 'insensitive' } }, { tradeName: { contains: query.q, mode: 'insensitive' } }] } } },
            { lines: { some: { item: { is: { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { code: { contains: query.q, mode: 'insensitive' } }] } } } } },
          ],
        }
      : {}
    const where: Prisma.PurchaseOrderWhereInput = { AND: [orderWall(actor), { status: { in: [...ORDERED_OPEN] } }, query.siteId ? { siteId: query.siteId } : {}, query.partyId ? { partyId: query.partyId } : {}, words] }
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
        lines: { where: { cancelledAt: null }, orderBy: { seq: 'asc' }, select: { id: true, quantity: true, uom: true, needDate: true, estimatedHides: true, item: { select: { name: true, kind: true } }, itemColour: { select: { name: true } } } },
      },
    })
    const page = rows.slice(0, PAGE)
    const ids = page.map((order) => order.id)
    const waitingLines: readonly WorkLine[] = ids.length === 0 ? [] : (await workLinesOf(client, [{ id: { in: ids } }], today, now)).lines
    const reached = page.filter((order) => reachesEveryParty(actor, PURCHASING_VIEW, { companyId: order.companyId, siteId: order.siteId }))
    const every = new Set(reached.map((order) => order.id))
    const { blocks } = await blocksOf(client, waitingLines.filter((line) => every.has(line.purchaseOrderId)).map((line) => ({ id: line.lineId, siteId: line.order.siteId, expectedDate: line.expectedDate })))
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
        companyId: order.companyId,
        site: order.site,
        supplier: { id: order.partyId, name: order.party.tradeName ?? order.party.legalName },
        things: order.lines.length,
        first: order.lines.slice(0, FIRST_THINGS).map((line) => ({ name: line.item.name, kind: line.item.kind, colour: line.itemColour?.name ?? null, quantity: quantityText(line.quantity), uom: line.uom as Uom, hides: line.estimatedHides })),
        sentAt: order.sentAt ? toUtcIso(order.sentAt) : null,
        // An order the app mailed asks for an answer by a time; one ordered by WhatsApp, phone or on paper asks nothing here.
        mailed: order.confirmBy !== null,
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
    return { asOf: toUtcIso(now), today, orders, more: rows.length > PAGE }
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
