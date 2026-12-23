import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { repairToCheckWords } from '@nexus/factory-domain/insights/words'
import { SALES_REPAIRS_CHECK } from '@nexus/factory-domain/sales/repairs/permissions'
import { safetyStateOf } from '@nexus/factory-domain/sales/repairs/rules'
import { repairWall } from '../../sales/returns/bar'
import { safetyFactsOf } from '../../sales/repairs/store'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * Repaired protective garments whose safety check nobody signed since the repair: the garment lies ready and may not go back. One row for each
 * repair, for whoever may sign it (sales.repairs.check over its company, site and customer), the oldest first; it opens the repair at its safety
 * check and goes away by itself once that is signed, or the garment is back in repair, scrapped or cancelled. A check that failed is no row here:
 * whoever runs the repair takes it back into work. The same walls as the list of repairs (a private-label garment included).
 */
/** The most repaired garments one read looks at: they stay in this stage for hours, not for months. */
const MAX_REPAIRED = 1000

export const repairChecks: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const found = await db.repairOrder.findMany({
      where: { AND: [repairWall(viewer.actor), { stage: 'REPAIRED', safetyCheckRequired: true }] },
      orderBy: [{ repairedAt: 'asc' }, { id: 'asc' }],
      take: MAX_REPAIRED,
      select: { id: true, number: true, companyId: true, siteId: true, partyId: true, styleId: true, repairedAt: true, updatedAt: true, safetyCheckRequired: true, safetyCheckResult: true, safetyCheckedAt: true },
    })
    const open = found.flatMap((row) => {
      const state = safetyStateOf(safetyFactsOf(row))
      return state === 'NOT_CHECKED' || state === 'OUTDATED' ? [{ ...row, again: state === 'OUTDATED' }] : []
    })
    const { rows, complete } = capped(open, SOURCE_LIMIT)
    const names = await partyNames(db, rows.map((row) => row.partyId))
    const styleIds = [...new Set(rows.flatMap((row) => row.styleId ?? []))]
    const styles = new Map(styleIds.length > 0 ? (await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]) : [])
    const candidates = rows.map(
      (row): AttentionCandidate => ({
        kind: 'REPAIR_TO_CHECK',
        state: row.again ? 'AGAIN' : 'WAITS',
        severity: 'MEDIUM',
        record: { type: 'RepairOrder', id: row.id, label: row.number },
        scope: { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId },
        ...repairToCheckWords({ number: row.number, garment: (row.styleId && styles.get(row.styleId)) || '—', customer: names.get(row.partyId) ?? '—', again: row.again }),
        due: null,
        since: row.repairedAt ?? row.updatedAt,
        act: [SALES_REPAIRS_CHECK],
      }),
    )
    return { kind: 'REPAIR_TO_CHECK', candidates, complete: complete && found.length < MAX_REPAIRED }
  })
