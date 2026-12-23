import type { Prisma } from '@nexus/factory-db'
import { uncountedOf } from '@nexus/factory-domain/planning/mrp/counted'
import { can, reachesEveryParty } from '@nexus/factory-domain/core/permissions'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { COUNTED_ITEM, MAY_BE_UNCOUNTED } from '../../planning/counted'
import { officeContextOf, quantityText } from '../store'
import { latestRuns } from './build'

const DAY = 86_400_000
/** So long the page still says what an earlier plan asked for and today's does not. */
const FIRST_DAYS = 7

/**
 * GET /purchasing/requests/not-counted (purchasing.view): what "To buy" does not ask for, said beside it, so that nobody waits for a request
 * that never comes. No order counts sewing thread or tape by the metre (planning/counted).
 *
 *   things    what the garments' lists of materials name and no order counts, by name
 *   stopped   what a plan of the last days still asked to buy of them and the newest one does not: once more, with how much
 *
 * Names of materials only, never an order. A reader who does not reach every customer at a site reads nothing of it (the wall of the plan).
 */
export async function notCountedToBuy(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const actor = actorOf(officeContextOf(caller))
  const since = new Date(serverClock.now().getTime() - FIRST_DAYS * DAY)
  return caller.withClient(async (client) => {
    const runs = (await latestRuns(client, query.siteId)).filter((run) => can(actor, PURCHASING_VIEW, { companyId: run.companyId, siteId: run.siteId }) && reachesEveryParty(actor, PURCHASING_VIEW, { companyId: run.companyId, siteId: run.siteId }))
    const things = new Map<string, string>()
    const stopped = new Map<string, { id: string; name: string; quantity: string; uom: string }>()
    const small = runs.length === 0 ? [] : await client.item.findMany({ where: { AND: [MAY_BE_UNCOUNTED, { status: 'ACTIVE', bomLines: { some: { revision: { status: 'RELEASED' } } } }] }, select: COUNTED_ITEM, orderBy: { name: 'asc' }, take: 500 })
    for (const run of runs) {
      const rules = await client.itemPlanning.findMany({ where: { siteId: run.siteId, itemId: { in: small.map((item) => item.id) } }, select: { itemId: true, method: true, safetyStock: true } })
      const uncounted = uncountedOf(small, rules)
      for (const item of small) if (uncounted.has(item.id)) things.set(item.id, item.name)
      if (uncounted.size === 0) continue
      const asked: Prisma.MaterialRequirementWhereInput = { itemId: { in: [...uncounted] }, action: 'BUY', suggestedQuantity: { gt: 0 }, decision: 'OPEN' }
      const before = await client.materialRequirement.findFirst({ where: { ...asked, siteId: run.siteId, runId: { not: run.id }, run: { is: { finishedAt: { gte: since } } } }, select: { runId: true }, orderBy: { id: 'desc' } })
      if (!before) continue
      const now = new Set((await client.materialRequirement.findMany({ where: { ...asked, runId: run.id }, select: { itemId: true } })).map((row) => row.itemId))
      for (const row of await client.materialRequirement.findMany({ where: { ...asked, runId: before.runId }, select: { itemId: true, suggestedQuantity: true, suggestedUom: true }, orderBy: { seq: 'asc' } })) {
        if (now.has(row.itemId)) continue
        const known = stopped.get(`${row.itemId}|${row.suggestedUom}`)
        stopped.set(`${row.itemId}|${row.suggestedUom}`, { id: row.itemId, name: things.get(row.itemId) ?? '', quantity: quantityText(row.suggestedQuantity.plus(known?.quantity ?? 0)), uom: row.suggestedUom })
      }
    }
    return { things: [...things].map(([id, name]) => ({ id, name })), stopped: [...stopped.values()] }
  })
}
