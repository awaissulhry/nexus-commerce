import { newId } from '@nexus/factory-domain/core/ids'
import { orderTeamMode, sameRow } from '@nexus/factory-domain/production/order-teams/rules'
import type { CommandTools } from '../../../core/command'
import { putPeopleOnOrder } from '../../sales/orders/people-writer'
import { readOrder } from '../order-teams/read'
import { isPrinted } from './facts'
import { structurePlanOf } from './handlers'
// S5 N26: who had which basket (the office's history): an order's teams changed by the rules (a replan).
import { teamActs, trackActs, type TeamRowFact } from '../history/track'

/**
 * An order that is not started follows the rules live (S3 fix list item 12; design order-workflow-2026-11-25 § 5zj C "When", prototype
 * rules.js planSync + planApply). Called INSIDE the command that changes what an order's structure gives:
 *
 *   { companyId }   a rule made, changed, moved, closed or opened again; a structure changed, closed or opened again (planSync):
 *                   every CONFIRMED order of the company whose teams were last given by a rule (no open team given by hand)
 *   { orderId }     the order's structure chosen by hand, or back to the rules (planApply): that order, when it has no team yet
 *                   or only teams a rule gave
 *
 * Each order, under its teams lock (the same as PUT /production/orders/:orderId/teams and the Confirm handler), CONFIRMED and with no
 * FIRST print, takes what its structures give now (structurePlanOf): a row that stays (team and share) is kept and only its charge
 * moves, the others are ended by the person who made the change, the new ones are inserted given by RULE (no person). The structures'
 * office people are put on it (added only). One audit row per order that changed (production.replanOrderTeams), and one
 * production.order_teams_changed per order whose teams changed (gh-b-27: the menu's Teams number reads again). A team given by hand
 * is never touched; once printed the order keeps what it has.
 */

/** The most orders one change re-plans (in id order). */
export const REPLAN_MAX = 200

/** Re-plans the orders of `scope` in the caller's command (`actorId` ends the rows taken off); answers how many orders' teams changed. */
export async function replanInCommand(tools: CommandTools, scope: { readonly companyId: string } | { readonly orderId: string }, actorId: string, cause: string): Promise<number> {
  const oneOrder = 'orderId' in scope
  const orderIds = oneOrder
    ? [scope.orderId]
    : (
        await tools.tx.salesOrder.findMany({
          where: { companyId: scope.companyId, status: 'CONFIRMED', orderTeams: { some: { givenBy: 'RULE' }, none: { endedAt: null, givenBy: 'USER' } } },
          orderBy: { id: 'asc' },
          take: REPLAN_MAX,
          select: { id: true },
        })
      ).map((order) => order.id)
  let changed = 0
  for (const orderId of orderIds) if (await replanOne(tools, orderId, oneOrder, actorId, cause)) changed += 1
  return changed
}

/** One order re-planned; true when its teams changed. */
async function replanOne(tools: CommandTools, orderId: string, oneOrder: boolean, actorId: string, cause: string): Promise<boolean> {
  const { tx, now } = tools
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`factory.order-teams|${orderId}`}::text, 0))`
  const order = await readOrder(tx, orderId)
  if (!order || order.status !== 'CONFIRMED' || (await isPrinted(tx, orderId))) return false
  const current = await tx.orderTeam.findMany({ where: { salesOrderId: orderId, endedAt: null }, select: { id: true, teamId: true, inCharge: true, basketShare: true, givenBy: true, siteId: true } })
  // A team given by hand wins: the order's teams no longer follow the rules.
  if (current.some((row) => row.givenBy !== 'RULE')) return false
  // planSync: an order with no team now follows the rules only when its last team came from a rule (a person took theirs off).
  if (!oneOrder && current.length === 0) {
    const last = await tx.orderTeam.findFirst({ where: { salesOrderId: orderId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { givenBy: true } })
    if (last?.givenBy !== 'RULE') return false
  }
  const plan = await structurePlanOf(tx, order)
  const next = plan.rows
  const same = next.length === current.length && next.every((row) => current.some((have) => sameRow(have, row)))
  if (!same) {
    // As PUT …/teams: the ends and the charges taken off go first, so the one-in-charge index never sees two.
    const ended = current.filter((have) => !next.some((row) => row.teamId === have.teamId && row.basketShare === have.basketShare))
    const kept = current.filter((have) => !ended.includes(have))
    for (const row of ended) await tx.orderTeam.update({ where: { id: row.id }, data: { endedAt: now, endedById: actorId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const chargeOff = kept.filter((have) => have.inCharge && !next.find((row) => row.teamId === have.teamId)!.inCharge)
    const chargeOn = kept.filter((have) => !have.inCharge && next.find((row) => row.teamId === have.teamId)!.inCharge)
    for (const row of chargeOff) await tx.orderTeam.update({ where: { id: row.id }, data: { inCharge: false, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const made: TeamRowFact[] = []
    for (const row of next.filter((row) => !kept.some((have) => have.teamId === row.teamId))) {
      const id = newId()
      await tx.orderTeam.create({
        data: { id, companyId: order.companyId, partyId: order.partyId, siteId: row.siteId, salesOrderId: orderId, teamId: row.teamId, inCharge: row.inCharge, basketShare: row.basketShare, givenBy: 'RULE', createdAt: now, updatedAt: now, createdById: null },
        select: { id: true },
      })
      made.push({ id, teamId: row.teamId, siteId: row.siteId })
    }
    for (const row of chargeOn) await tx.orderTeam.update({ where: { id: row.id }, data: { inCharge: true, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    // gh-b-27: the live hint (the office menu's Teams number and the order's readers read again on it).
    tools.emit({ type: 'production.order_teams_changed', subject: orderId, companyId: order.companyId, payload: { salesOrderId: orderId, partyId: order.partyId, givenBy: 'RULE' } })
    // S5 N26: the teams the rules give now and those they no longer give (by the person whose change re-planned it, or the system).
    await trackActs(tools, teamActs({ salesOrderId: orderId, before: current, after: [...kept, ...made] }))
  }
  const peopleAdded = plan.people.length === 0 ? 0 : await putPeopleOnOrder(tools, { salesOrderId: orderId, userIds: plan.people, byUserId: null })
  if (!same || peopleAdded > 0) {
    const rowsOf = (rows: readonly { readonly teamId: string; readonly inCharge: boolean; readonly basketShare: number | null }[]) => rows.map(({ teamId, inCharge, basketShare }) => ({ teamId, inCharge, basketShare }))
    tools.audit({
      action: 'production.replanOrderTeams',
      recordType: 'SalesOrder',
      recordId: orderId,
      companyId: order.companyId,
      before: { rows: rowsOf(current), mode: orderTeamMode(current) },
      after: { rows: rowsOf(next), mode: orderTeamMode(next), structures: [...plan.structureIds], cause, peopleAdded },
    })
  }
  return !same
}
