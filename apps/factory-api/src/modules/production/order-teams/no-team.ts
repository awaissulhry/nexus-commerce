import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { onlyTeamOf } from '@nexus/factory-domain/production/order-teams/rules'
import type { CommandTools, CommandTx } from '../../../core/command'
import { teamActs, trackActs } from '../history/track'

/**
 * The orders no team has yet, said in ONE place: the Teams board (./read.ts), the menu's number (platform/shell/nav-counts.ts) and the team
 * leader's phone (../baskets/team.ts) count and list the same orders.
 *
 * Where an order is made: at a line's own site; a line that names none (every order from the customer's portal) at the site of its work
 * orders; with no work order yet, at each making site of its company (with one plant that is the one: ../print-start/store.ts
 * draftGroupsOf) — so an order nobody gave to a team is always on a page. A fee line makes nothing.
 *
 * And the one team: when the work is printed and started at a site with exactly one open team, an order without a team goes to it by itself
 * (`onlyTeamAt`, said in the print window before the press; `giveToOnlyTeam` in the print's own command). The person who prints gave it:
 * they read it and may say no.
 */

type Client = FactoryClient | CommandTx

/** The orders "No team yet" lists. */
export const WAITING_STATUSES = ['CONFIRMED', 'IN_PRODUCTION'] as const

const LIVE_WORK_ORDER = { status: { not: 'CANCELLED' } } as const satisfies Prisma.WorkOrderWhereInput

/** The orders made at this site that no team has (see the file's head). `site.kind`, `site.status`: whether it is an open making site. */
export function noTeamYetAt(site: { readonly id: string; readonly companyId: string; readonly kind: string; readonly status: string }): Prisma.SalesOrderWhereInput {
  const made = { takenOut: false, siteId: null, kind: { not: 'FEE' } } as const satisfies Prisma.SalesOrderLineWhereInput
  const makes = site.kind === 'PLANT' && site.status === 'ACTIVE'
  return {
    companyId: site.companyId,
    status: { in: [...WAITING_STATUSES] },
    orderTeams: { none: { endedAt: null } },
    OR: [
      { lines: { some: { siteId: site.id, takenOut: false } } },
      { lines: { some: { ...made, workOrderSizes: { some: { siteId: site.id, workOrder: LIVE_WORK_ORDER } } } } },
      ...(makes ? [{ lines: { some: { ...made, workOrderSizes: { none: { workOrder: LIVE_WORK_ORDER } } } } }] : []),
    ],
  }
}

/**
 * An order no team has, as the floor's team leaders of its site see it (their phone lists its baskets and gives them out, as a basket of no
 * team is nobody else's: factory-domain production/dispatch/hand ownTeamOf). Never a restricted order (need to know): the office names its
 * team first.
 */
export const NO_TEAM_ON_THE_FLOOR = { orderTeams: { none: { endedAt: null } }, floorRestricted: false } as const satisfies Prisma.SalesOrderWhereInput

/** The one team an order without a team goes to at Print: its work is made at ONE site, with one open team that takes orders. Null: none. */
export async function onlyTeamAt(client: Client, order: { readonly id: string; readonly companyId: string }, siteIds: readonly string[]): Promise<{ readonly id: string; readonly name: string; readonly siteId: string } | null> {
  const sites = [...new Set(siteIds)]
  if (sites.length !== 1) return null
  if ((await client.orderTeam.count({ where: { salesOrderId: order.id, endedAt: null } })) > 0) return null
  const teams = await client.team.findMany({ where: { siteId: sites[0]!, companyId: order.companyId, status: 'ACTIVE', takesOrders: true }, select: { id: true, name: true, siteId: true, takesNewOrders: true }, take: 2 })
  const team = onlyTeamOf(teams)
  return team ? { id: team.id, name: team.name, siteId: team.siteId } : null
}

/** Inside the print's command: the order goes to the site's only team (null: it has a team, there is no only team, or the person said no). */
export async function giveToOnlyTeam(tools: CommandTools, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, siteIds: readonly string[], by: { readonly actorId: string; readonly leaveOut: boolean }): Promise<{ readonly id: string; readonly name: string } | null> {
  if (by.leaveOut) return null
  // The same lock as PUT /production/orders/:orderId/teams: a team given meanwhile wins.
  await tools.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`factory.order-teams|${order.id}`}::text, 0))`
  const team = await onlyTeamAt(tools.tx, order, siteIds)
  if (!team) return null
  const row = { id: newId(), teamId: team.id, siteId: team.siteId }
  await tools.tx.orderTeam.create({
    data: { ...row, companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, inCharge: true, basketShare: null, givenBy: 'USER', createdAt: tools.now, updatedAt: tools.now, createdById: by.actorId },
    select: { id: true },
  })
  tools.audit({ action: 'production.giveToOnlyTeam', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { rows: [] }, after: { rows: [{ teamId: team.id, inCharge: true, basketShare: null }], why: 'The only team of the site, given when the work was printed.' } })
  tools.emit({ type: 'production.order_teams_changed', subject: order.id, companyId: order.companyId, payload: { salesOrderId: order.id, partyId: order.partyId, givenBy: 'USER' } })
  await trackActs(tools, teamActs({ salesOrderId: order.id, before: [], after: [row] }))
  return { id: team.id, name: team.name }
}
