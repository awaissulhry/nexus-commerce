import type { Prisma } from '@nexus/factory-db'
import { holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { QUALITY_LOTS_VIEW } from '@nexus/factory-domain/quality/lab/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { lotView } from './read'
import { labCostsByLot, processLabResults, type LabCostSum } from './results-store'
import { LOT_SELECT, officeOf } from './store'

/**
 * The lots list (design warehouse.lots "Lots & traceability", lt-grid; Owner answer Q3 (a): goods on hold are reached
 * from here before the Holds page of W2a; B-W1-45): newest received first, within the caller's companies and sites
 * (quality.lots.view), each lot as its record shows it. `onHold` keeps the lots in QUARANTINE or BLOCKED (not usable:
 * the release step refuses garments made from them).
 */

export interface LotQuery {
  readonly companyId?: string | undefined
  readonly siteId?: string | undefined
  readonly status?: 'QUARANTINE' | 'RELEASED' | 'REJECTED' | 'BLOCKED' | undefined
  readonly onHold?: boolean | undefined
  /** N33: any of these suppliers; at any of these sites. */
  readonly supplierIds?: readonly string[] | undefined
  readonly siteIds?: readonly string[] | undefined
  readonly q?: string | undefined
  readonly limit: number
}

export async function listLots(caller: CommandCaller, query: LotQuery) {
  const context = officeOf(caller)
  const scope = scopeWhere(actorOf(context), QUALITY_LOTS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.LotWhereInput
  const filter: Prisma.LotWhereInput = {
    ...(query.companyId ? { companyId: query.companyId } : {}),
    ...(query.siteId ? { siteId: query.siteId } : {}),
    ...(query.status ? { qualityStatus: query.status } : {}),
    ...(query.onHold ? { qualityStatus: { in: ['QUARANTINE', 'BLOCKED'] } } : {}),
    ...(query.supplierIds ? { supplierId: { in: [...query.supplierIds] } } : {}),
    ...(query.q?.trim() ? { code: { contains: query.q.trim(), mode: 'insensitive' } } : {}),
  }
  return caller.withClient(async (client) => {
    const rows = await client.lot.findMany({ where: { AND: [scope, filter, query.siteIds ? { siteId: { in: [...query.siteIds] } } : {}] }, select: LOT_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit })
    // B-W2b-288 (FU2:03): the Lab cost column — the lab prices of each lot's results, per currency; read only for a caller
    // with the cost grain (the grain filter drops the field for everyone else).
    const costs = holds(actorOf(context), 'money.cost') ? labCostsByLot(await processLabResults().costs(client, rows.map((row) => row.id))) : new Map<string, LabCostSum[]>()
    const lots = []
    for (const row of rows) lots.push({ ...(await lotView(client, row)), labCost: asMoney('cost', costs.get(row.id) ?? []) })
    return { lots }
  })
}
