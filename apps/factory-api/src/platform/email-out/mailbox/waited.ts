import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can, holds, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import { suppressedAmong } from '../outbound'
import type { WaitedView } from './contract'

/**
 * What was made while no mail could go (GET /integrations/mailbox/waited): a list a person looks at, and then sends in one press,
 * each by its own existing command. Nothing here ever goes by itself.
 *
 *   people    everybody whose invitation is still open and was never mailed (its link was given by hand, or not at all): the office's
 *             (users.invite) and the customers' and suppliers' (partners.invite over the party). Sending makes a NEW link, so one
 *             given by hand stops: the list says it. An invitation that ended is only counted: it is made again on its own page.
 *   papers    order confirmations that were made and never sent, of orders still open (orders.manage, and who sees prices): they may
 *             have been given by hand, so the page never ticks them by itself.
 *   blocked   no mail goes to that address: it stands in the list with its reason, and is not sent.
 */

type Client = Prisma.TransactionClient
const INVITATION_MAILS = { startsWith: 'auth.', contains: 'invitation' } as const
const OPEN_ORDERS = ['CONFIRMED', 'IN_PRODUCTION', 'READY'] as const
const PAPERS_SINCE_MS = 60 * 24 * 3_600_000
const MOST = 200

export async function whatWaited(caller: CommandCaller, now: Date): Promise<WaitedView> {
  const context = caller.factoryContext
  if (!context) throw new ApiError('unauthenticated')
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const { people, ended } = await peopleOf(client, actor, now)
    const papers = await papersOf(client, actor, now)
    const blocked = await suppressedAmong(client, [...people.map((person) => person.email.toLowerCase()), ...papers.flatMap((paper) => (paper.to ? [paper.to.toLowerCase()] : []))])
    const isBlocked = (address: string | null) => address !== null && blocked.has(address.toLowerCase())
    return { people: people.map((person) => ({ ...person, blocked: isBlocked(person.email) })), ended, papers: papers.map((paper) => ({ ...paper, blocked: isBlocked(paper.to) })) }
  })
}

async function peopleOf(client: Client, actor: Actor, now: Date): Promise<{ people: Omit<WaitedView['people'][number], 'blocked'>[]; ended: number }> {
  const office = holds(actor, 'users.invite' satisfies Permission)
  const partners = holds(actor, 'partners.invite' satisfies Permission)
  if (!office && !partners) return { people: [], ended: 0 }
  const rows = await client.invitation.findMany({
    where: {
      acceptedAt: null,
      revokedAt: null,
      user: { status: 'INVITED' },
      OR: [...(office ? [{ audience: 'OFFICE' as const }] : []), ...(partners ? [{ audience: 'PARTNER' as const }] : [])],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MOST,
    select: { id: true, userId: true, email: true, audience: true, partyId: true, createdAt: true, expiresAt: true, user: { select: { displayName: true } }, party: { select: { legalName: true, tradeName: true, companyId: true } } },
  })
  if (rows.length === 0) return { people: [], ended: 0 }
  const mails = await client.emailOutbound.findMany({ where: { recordType: 'User', recordId: { in: rows.map((row) => row.userId) }, templateKey: INVITATION_MAILS, status: { in: ['SENDING', 'SENT', 'DELIVERED'] } }, select: { recordId: true, queuedAt: true } })
  // The mail of an invitation is written right after it: one of the same person from then on carried its link.
  const mailed = new Set(rows.filter((row) => mails.some((mail) => mail.recordId === row.userId && mail.queuedAt.getTime() >= row.createdAt.getTime() - 60_000)).map((row) => row.id))
  const mine = rows.filter((row) => !mailed.has(row.id) && (row.audience === 'OFFICE' || (row.partyId !== null && can(actor, 'partners.invite' satisfies Permission, { partyId: row.partyId, ...(row.party?.companyId ? { companyId: row.party.companyId } : {}) }))))
  const open = mine.filter((row) => row.expiresAt.getTime() > now.getTime())
  return {
    people: open.map((row) => ({
      invitationId: row.id,
      userId: row.userId,
      kind: row.audience === 'OFFICE' ? 'OFFICE' : 'PORTAL',
      name: row.user.displayName,
      email: row.email,
      party: row.partyId ? { id: row.partyId, name: row.party?.tradeName?.trim() || (row.party?.legalName ?? '') } : null,
      since: toUtcIso(row.createdAt),
      until: toUtcIso(row.expiresAt),
    })),
    ended: mine.length - open.length,
  }
}

async function papersOf(client: Client, actor: Actor, now: Date): Promise<Omit<WaitedView['papers'][number], 'blocked'>[]> {
  if (!holds(actor, ORDERS_MANAGE) || !seesPrices(actor)) return []
  const orders = await client.salesOrder.findMany({
    where: { AND: [scopeWhere(actor, ORDERS_MANAGE, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput, { status: { in: [...OPEN_ORDERS] }, confirmationSentAt: null, createdAt: { gte: new Date(now.getTime() - PAPERS_SINCE_MS) } }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MOST,
    select: { id: true, number: true, partyId: true, party: { select: { legalName: true, tradeName: true, contacts: { where: { status: 'ACTIVE', erasedAt: null, roles: { has: 'ORDERS' }, email: { not: null } }, select: { email: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1 } } } },
  })
  if (orders.length === 0) return []
  const papers = await client.generatedDocument.findMany({ where: { recordType: 'SalesOrder', kind: 'ORDER_CONFIRMATION', recordId: { in: orders.map((order) => order.id) } }, select: { recordId: true, createdAt: true }, orderBy: { createdAt: 'desc' } })
  return orders.flatMap((order) => {
    const paper = papers.find((entry) => entry.recordId === order.id)
    return paper ? [{ orderId: order.id, number: order.number, customer: order.party.tradeName?.trim() || order.party.legalName, to: order.party.contacts[0]?.email ?? null, since: toUtcIso(paper.createdAt) }] : []
  })
}
