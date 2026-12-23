import { leftToGive } from '@nexus/factory-domain/inventory/substitutions/rules'
import { ZERO } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools } from '../../../core/command'
import { changed, endedShort, givenOf, lockSubstitution, SUBSTITUTION_COLUMNS, type SubstitutionRow } from './store'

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
  // Ended short, it stays ended: what is back counts for nothing any more, and the line asks for its own material.
  if (await endedShort(tx, given)) return
  const moveIds = given.moveIds.filter((id) => !reversed.includes(id))
  // Given before the row kept the lot of its yes, it names the one it took: which lot the yes was for stands in the audit of the ask (a tablet reads none).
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

/**
 * After something went back to stock unused, or that is undone (the work order's issue lock is held): a given substitute of which the work
 * order holds nothing any more is approved again; one that lies whole at the work order again is given.
 */
export async function settleGiven(tools: CommandTools, of: { readonly workOrderId: string; readonly itemId: string; readonly itemColourId: string | null; readonly companyId: string }): Promise<void> {
  const { tx, now } = tools
  const found = await tx.materialSubstitution.findMany({ where: { workOrderId: of.workOrderId, toItemId: of.itemId, toItemColourId: of.itemColourId, status: { in: ['APPROVED', 'ISSUED'] }, NOT: { moveIds: { isEmpty: true } } }, select: { id: true }, orderBy: { id: 'asc' } })
  for (const { id } of found) {
    const row = (await lockSubstitution(tx, id))!
    const given = (await givenOf(tx, [row])).get(id) ?? ZERO
    const opens = row.status === 'ISSUED' && given.lte(ZERO) && !(await endedShort(tx, row))
    if (!opens && !(row.status === 'APPROVED' && leftToGive('APPROVED', row.baseQuantity.toString(), given).lte(ZERO))) continue
    const after = await tx.materialSubstitution.update({ where: { id }, data: { status: opens ? 'APPROVED' : 'ISSUED', issuedAt: opens ? null : now, version: { increment: 1 }, updatedAt: now }, select: SUBSTITUTION_COLUMNS })
    tools.audit({ action: opens ? 'inventory.substituteBack' : 'inventory.issueSubstitute', recordType: 'MaterialSubstitution', recordId: id, companyId: of.companyId, siteId: row.siteId, before: { status: row.status }, after: { status: after.status } })
    changed(tools, after, of.companyId, opens ? 'TAKEN_BACK' : 'ISSUED')
  }
}
