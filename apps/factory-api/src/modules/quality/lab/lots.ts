import type { Prisma } from '@nexus/factory-db'
import { holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { QUALITY_LOTS_VIEW } from '@nexus/factory-domain/quality/lab/permissions'
import { LOT_TEST_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { type GroupToday, onItsDay, sitesToday } from '../../../core/today'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { lotView } from './read'
import { labCostsByLot, processLabResults, type LabCostSum } from './results-store'
import { LOT_SELECT, officeOf } from './store'
import { OWNED_LOT_SCOPE } from '../../inventory/trace/wall'
import { serverClock } from '../../../core/time'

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
  /** N33: the filter bar of Tests & substances (LOT_TEST_FILTERS), and its saved rows that are no status. */
  readonly f?: string | undefined
  readonly view?: LotTestView | undefined
  readonly q?: string | undefined
  /** The last lot of the page before. */
  readonly cursor?: string | undefined
  readonly limit: number
}

/** On hold; in quarantine with the chromium VI test needed and no result yet; failed and not rejected yet. */
export const LOT_TEST_VIEWS = ['onHold', 'waiting', 'failed'] as const
export type LotTestView = (typeof LOT_TEST_VIEWS)[number]
const VIEW_WHERE: Readonly<Record<LotTestView, Prisma.LotWhereInput>> = {
  onHold: { qualityStatus: { in: ['QUARANTINE', 'BLOCKED'] } },
  waiting: { qualityStatus: 'QUARANTINE', requiresCrViTest: true, crViStatus: 'PENDING' },
  failed: { qualityStatus: { in: ['QUARANTINE', 'BLOCKED'] }, crViStatus: 'FAIL' },
}

/**
 * The lots a person sees here: the list, its tiles and its filter's choices. FR-1g (fix round 2026-12-21; the brand wall): a
 * lot of another customer's own material (Lot.ownerPartyId) is left out of all three (OWNED_LOT_SCOPE: the rows lotWalled()
 * keeps out); a person who reaches every customer gets the same filter as before.
 */
export const labLotWall = (actor: Actor): Prisma.LotWhereInput => scopeWhere(actor, QUALITY_LOTS_VIEW, OWNED_LOT_SCOPE) as Prisma.LotWhereInput

const barWhere = (actor: Actor, f: string | undefined, clock: GroupToday): Prisma.LotWhereInput =>
  filterWhere<typeof LOT_TEST_FILTERS, Prisma.LotWhereInput>(LOT_TEST_FILTERS, asksOf(actor, LOT_TEST_FILTERS, f), {
    material: (ask) => ({ itemId: { in: [...ask.values] } }),
    supplier: (ask) => ({ supplierId: { in: [...ask.values] } }),
    status: (ask) => ({ qualityStatus: { in: [...ask.values] as ('QUARANTINE' | 'RELEASED' | 'REJECTED' | 'BLOCKED')[] } }),
    // As the column says it: a lot that needs no test says so, whatever its result field holds.
    crVi: (ask) => ({ OR: [...(ask.values.includes('NOT_REQUIRED') ? [{ requiresCrViTest: false }] : []), { requiresCrViTest: true, crViStatus: { in: [...ask.values] as ('NOT_REQUIRED' | 'PENDING' | 'PASS' | 'FAIL')[] } }] }),
    tested: (ask) => onItsDay<Prisma.LotWhereInput>(clock, (today) => dayWhere<Prisma.LotWhereInput>(ask, { today, column: (crViTestedAt) => ({ crViTestedAt }) })),
    site: (ask) => ({ siteId: { in: [...ask.values] } }),
  })

const searchWhere = (q: string | undefined): Prisma.LotWhereInput => (q?.trim() ? { code: { contains: q.trim(), mode: 'insensitive' } } : {})

/** GET /quality/lots/counts (N33): the four tiles, under the bar (the page leaves its status out: each tile picks its own) and the search. */
export async function countLots(caller: CommandCaller, query: { readonly f?: string | undefined; readonly q?: string | undefined }) {
  const actor = actorOf(officeOf(caller))
  return caller.withClient(async (client) => {
    const within = [labLotWall(actor), barWhere(actor, query.f, await sitesToday(client, serverClock.now())), searchWhere(query.q)]
    const count = (where: Prisma.LotWhereInput) => client.lot.count({ where: { AND: [...within, where] } })
    return { onHold: await count(VIEW_WHERE.onHold), waiting: await count(VIEW_WHERE.waiting), failed: await count(VIEW_WHERE.failed), released: await count({ qualityStatus: 'RELEASED' }) }
  })
}

export async function listLots(caller: CommandCaller, query: LotQuery) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const scope = labLotWall(actor)
  const filter: Prisma.LotWhereInput = {
    ...(query.companyId ? { companyId: query.companyId } : {}),
    ...(query.siteId ? { siteId: query.siteId } : {}),
    ...(query.status ? { qualityStatus: query.status } : {}),
    ...(query.onHold ? { qualityStatus: { in: ['QUARANTINE', 'BLOCKED'] } } : {}),
    ...(query.supplierIds ? { supplierId: { in: [...query.supplierIds] } } : {}),
    ...searchWhere(query.q),
  }
  return caller.withClient(async (client) => {
    const rows = await client.lot.findMany({ where: { AND: [scope, filter, query.siteIds ? { siteId: { in: [...query.siteIds] } } : {}, query.view ? VIEW_WHERE[query.view] : {}, barWhere(actor, query.f, await sitesToday(client, serverClock.now()))] }, select: LOT_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}), take: query.limit + 1 })
    const more = rows.length > query.limit
    if (more) rows.pop()
    // B-W2b-288 (FU2:03): the Lab cost column — the lab prices of each lot's results, per currency; read only for a caller
    // with the cost grain (the grain filter drops the field for everyone else).
    const costs = holds(actorOf(context), 'money.cost') ? labCostsByLot(await processLabResults().costs(client, rows.map((row) => row.id))) : new Map<string, LabCostSum[]>()
    const lots = []
    for (const row of rows) lots.push({ ...(await lotView(client, row)), labCost: asMoney('cost', costs.get(row.id) ?? []) })
    return { lots, nextCursor: more ? rows.at(-1)!.id : null }
  })
}
