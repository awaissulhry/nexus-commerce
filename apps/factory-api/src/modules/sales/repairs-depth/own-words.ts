import type { CustomerRepairRow } from './views'
import type { Reader } from './store'

/** Of a repair, the words that its customer may read: what is wrong, and the work they want. */
export interface OwnWords {
  readonly problem: string | null
  readonly workWanted: string | null
}
type Field = keyof OwnWords

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/**
 * The words of a repair on its customer's page and claim link: the customer's own, or what somebody wrote for the customer to read. The repair's
 * texts were also filled from elsewhere (an inspection, a fitting), and rows made so stay as they are. So a text is never shown as it stands on the
 * repair, but only when the history of the repair says where it comes from.
 *
 *   asked in the portal or by link   as it was sent, whatever the office wrote since; without that history, only while nobody changed the repair
 *   typed in the office              in a field that says that the customer reads it (`customerReads`, kept with each write since the fields say so)
 *   made from a return               else what stands on that line as the customer's note: their return's page shows the same
 *   made from a complaint            else the complaint's description, as the complaint's page shows it, when the repair says the same
 *   anything else                    nothing: nobody can tell whose words they are
 */
export async function ownWordsOf(db: Reader, repair: Pick<CustomerRepairRow, 'id' | 'channel' | 'problem' | 'workWanted' | 'returnLineId' | 'complaintId'>): Promise<OwnWords> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'RepairOrder', recordId: repair.id }, select: { action: true, after: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const history = rows.map((row) => ({ action: row.action, after: (row.after ?? {}) as Readonly<Record<string, unknown>> }))
  if (repair.channel !== 'OFFICE') {
    const asked = history.find((row) => row.action === 'repairsDepth.request')?.after
    if (asked) return { problem: text(asked.problem), workWanted: text(asked.workWanted) }
    const changed = history.some((row) => 'problem' in row.after || 'workWanted' in row.after)
    return changed ? { problem: null, workWanted: null } : { problem: text(repair.problem), workWanted: text(repair.workWanted) }
  }
  /** The last write of the field was typed for the customer to read. */
  const forThem = (field: Field): boolean => {
    // The row that made the repair names its number; a later one names the field only when it wrote it.
    const last = history.filter((row) => 'number' in row.after || field in row.after).at(-1)?.after.customerReads
    return Array.isArray(last) && last.includes(field)
  }
  return { problem: forThem('problem') ? text(repair.problem) : await fromSource(db, repair), workWanted: forThem('workWanted') ? text(repair.workWanted) : null }
}

/** What the customer said on the record the repair was made from. */
async function fromSource(db: Reader, repair: Pick<CustomerRepairRow, 'problem' | 'returnLineId' | 'complaintId'>): Promise<string | null> {
  if (repair.returnLineId) return text((await db.returnLine.findUnique({ where: { id: repair.returnLineId }, select: { reasonNote: true } }))?.reasonNote)
  if (!repair.complaintId) return null
  const said = text((await db.complaint.findUnique({ where: { id: repair.complaintId }, select: { description: true } }))?.description)
  return said !== null && said === text(repair.problem) ? said : null
}
