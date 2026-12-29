import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { receiptStoppedWords } from '@nexus/factory-domain/insights/words'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { RELEASED_RECEIPT, stoppedBy } from '../../inventory/receipts/refusals'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/** RECEIPT_STOPPED: goods that came and have every yes, and could not be posted (modules/inventory/receiving): why, for whoever receives goods there. */
export const receiptStopped: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const wall = scopeWhere(viewer.actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.GoodsReceiptWhereInput
    const found = capped(await db.goodsReceipt.findMany({ where: { AND: [wall, RELEASED_RECEIPT] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: SOURCE_LIMIT + 1, select: { id: true, number: true, companyId: true, siteId: true, supplierId: true, createdAt: true } }), SOURCE_LIMIT)
    const names = await partyNames(db, found.rows.map((row) => row.supplierId))
    const candidates: AttentionCandidate[] = []
    for (const row of found.rows) {
      // Refused by nobody yet: the worker posts it in this moment.
      const refusal = await stoppedBy(db, row.id, viewer.now)
      if (!refusal) continue
      candidates.push({
        kind: 'RECEIPT_STOPPED',
        state: refusal.stop,
        severity: 'HIGH',
        record: { type: 'GoodsReceipt', id: row.id, label: row.number },
        scope: { companyId: row.companyId, siteId: row.siteId, partyId: null },
        ...receiptStoppedWords(refusal.stop, { number: row.number, supplier: names.get(row.supplierId) ?? '—' }),
        due: null,
        since: row.createdAt,
      })
    }
    return { kind: 'RECEIPT_STOPPED', candidates, complete: found.complete }
  })
