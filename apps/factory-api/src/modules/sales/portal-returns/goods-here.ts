import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * Returns the office made while their parcel lay here already ("The goods are here already" in the window of a new return): their customer sent
 * it, so nobody asks them to send it. Kept where the return's making is written down (its audit row), for it never changes afterwards.
 */
export async function goodsHereAlready(db: FactoryClient | CommandTx, returnIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (returnIds.length === 0) return new Set()
  const rows = await db.auditLog.findMany({ where: { recordType: 'ReturnAuthorisation', recordId: { in: [...returnIds] }, after: { path: ['goodsHere'], equals: true } }, select: { recordId: true } })
  return new Set(rows.flatMap((row) => (row.recordId ? [row.recordId] : [])))
}
