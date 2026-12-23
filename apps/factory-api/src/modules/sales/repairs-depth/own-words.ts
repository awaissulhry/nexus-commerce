import type { CustomerRepairRow } from './views'
import type { Reader } from './store'

/** Of a repair, what the customer said themselves: what is wrong, and the work they want. */
export interface OwnWords {
  readonly problem: string | null
  readonly workWanted: string | null
}

const NOTHING: OwnWords = Object.freeze({ problem: null, workWanted: null })
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/**
 * The words of a repair that its customer's page and claim link may show: the customer's own, and no others. The repair's texts are also written and
 * changed in the office, and some hold what our people found; so they are never shown as they are, but told by where they come from.
 *
 *   asked in the portal or by link   as it was sent (the history of the request keeps it); without that history, only while nobody in the office
 *                                    changed the repair since
 *   made from a return               what stands on that line as the customer's note: their return's page shows the same
 *   made from a complaint            the complaint's description, as the complaint's page shows it, when the repair says the same
 *   made by hand in the office       nothing: nobody can tell whose words they are
 */
export async function ownWordsOf(db: Reader, repair: Pick<CustomerRepairRow, 'id' | 'channel' | 'problem' | 'workWanted' | 'returnLineId' | 'complaintId'>): Promise<OwnWords> {
  if (repair.channel !== 'OFFICE') {
    const history = await db.auditLog.findMany({ where: { recordType: 'RepairOrder', recordId: repair.id, action: { in: ['repairsDepth.request', 'repairs.change'] } }, select: { action: true, after: true }, orderBy: { at: 'asc' } })
    const asked = history.find((row) => row.action === 'repairsDepth.request')?.after as { problem?: unknown; workWanted?: unknown } | null | undefined
    if (asked) return { problem: text(asked.problem), workWanted: text(asked.workWanted) }
    return history.length === 0 ? { problem: text(repair.problem), workWanted: text(repair.workWanted) } : NOTHING
  }
  if (repair.returnLineId) {
    const line = await db.returnLine.findUnique({ where: { id: repair.returnLineId }, select: { reasonNote: true } })
    return { problem: text(line?.reasonNote), workWanted: null }
  }
  if (repair.complaintId) {
    const complaint = await db.complaint.findUnique({ where: { id: repair.complaintId }, select: { description: true } })
    const said = text(complaint?.description)
    return { problem: said !== null && said === text(repair.problem) ? said : null, workWanted: null }
  }
  return NOTHING
}
