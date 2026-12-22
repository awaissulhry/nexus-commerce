import type { CommandTools } from '../../../core/command'
import { changed, lockSubstitution, SUBSTITUTION_COLUMNS, type SubstitutionRow } from './store'

/**
 * Of a given substitute taken back, whole or in part. Its material goes back where it came from by the pick's own reversal (../issue
 * reverseGroup); here the substitute itself is "approved" again: that much is asked again and is given again without a new yes. Without this
 * it would stay "given", and nobody would bring that material any more.
 */

/** The substitute these moves gave, its row locked (after the work order's issue lock, as giving it does); null: an ordinary issue. */
export async function givenBy({ tx }: Pick<CommandTools, 'tx'>, moveIds: readonly string[]): Promise<SubstitutionRow | null> {
  const [found] = await tx.materialSubstitution.findMany({ where: { status: { in: ['APPROVED', 'ISSUED'] }, moveIds: { hasSome: [...moveIds] } }, select: { id: true }, take: 1 })
  return found ? lockSubstitution(tx, found.id) : null
}

/** After these moves are reversed: approved again, without them; with the lot it was approved for (none, when any lot of the material would do). */
export async function reopenGiven(tools: CommandTools, given: SubstitutionRow, reversed: readonly string[], companyId: string, note: string): Promise<void> {
  const { tx, now } = tools
  const moveIds = given.moveIds.filter((id) => !reversed.includes(id))
  // Which lot the yes was for stands in the audit of the ask; a tablet does not read it and keeps the lot it gave.
  const [asked] = tools.context.audience === 'floor' ? [] : await tx.auditLog.findMany({ where: { recordType: 'MaterialSubstitution', recordId: given.id, action: 'inventory.substitute' }, select: { after: true }, take: 1 })
  const anyLot = given.toItemId !== given.fromItemId && asked !== undefined && (asked.after as { toLotId?: unknown } | null)?.toLotId === null
  const after = await tx.materialSubstitution.update({
    where: { id: given.id },
    data: { status: 'APPROVED', issuedAt: null, moveIds, ...(anyLot ? { toLotId: null } : {}), version: { increment: 1 }, updatedAt: now },
    select: SUBSTITUTION_COLUMNS,
  })
  tools.audit({ action: 'inventory.substituteBack', recordType: 'MaterialSubstitution', recordId: given.id, companyId, siteId: given.siteId, reason: note, before: { status: given.status, moveIds: [...given.moveIds], toLotId: given.toLotId }, after: { status: 'APPROVED', moveIds, toLotId: after.toLotId } })
  changed(tools, after, companyId, 'TAKEN_BACK')
}
