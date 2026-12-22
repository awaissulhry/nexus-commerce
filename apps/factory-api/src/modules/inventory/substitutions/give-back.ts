import { DomainError } from '@nexus/factory-domain/core/errors'
import type { CommandTools } from '../../../core/command'
import { changed, lockSubstitution, SUBSTITUTION_COLUMNS, type SubstitutionRow } from './store'

/**
 * A given substitute taken back. Its material goes back where it came from by the pick's own reversal (../issue reverseGroup); here the
 * substitute itself goes back to "approved": the work order asks for it again and it is given again without a new yes. Without this it would
 * stay "given", and nobody would bring that material any more.
 */

/** The substitute these moves gave, its row locked (after the work order's issue lock, as giving it does); null: an ordinary issue. */
export async function givenBy({ tx }: Pick<CommandTools, 'tx'>, moveIds: readonly string[]): Promise<SubstitutionRow | null> {
  const [found] = await tx.materialSubstitution.findMany({ where: { status: 'ISSUED', moveIds: { hasSome: [...moveIds] } }, select: { id: true }, take: 1 })
  return found ? lockSubstitution(tx, found.id) : null
}

/** One hide of several goes back alone only with the others: a substitute is given whole. `whole`: the caller takes back all of it. */
export async function assertWholeSubstitute({ tx }: Pick<CommandTools, 'tx'>, given: SubstitutionRow, moveIds: readonly string[], whole: boolean): Promise<void> {
  const others = given.moveIds.filter((id) => !moveIds.includes(id))
  if (whole || others.length === 0 || (await tx.stockMove.count({ where: { reversalOfId: { in: others } } })) === others.length) return
  const words = 'It was given as one substitute with other hides: take it back as a whole, in the history of the stock.'
  throw new DomainError('conflict', words, [{ path: 'refusal/PART_OF_SUBSTITUTE', message: words }])
}

/** After its moves are reversed: approved again, with the lot it was approved for (none, when any lot of the material would do). */
export async function reopenGiven(tools: CommandTools, given: SubstitutionRow, companyId: string, note: string): Promise<void> {
  const { tx, now } = tools
  if ((await tx.stockMove.count({ where: { reversalOfId: { in: [...given.moveIds] } } })) < given.moveIds.length) return
  // Which lot the yes was for stands in the audit of the ask; a tablet does not read it and keeps the lot it gave.
  const [asked] = tools.context.audience === 'floor' ? [] : await tx.auditLog.findMany({ where: { recordType: 'MaterialSubstitution', recordId: given.id, action: 'inventory.substitute' }, select: { after: true }, take: 1 })
  const anyLot = given.toItemId !== given.fromItemId && asked !== undefined && (asked.after as { toLotId?: unknown } | null)?.toLotId === null
  const after = await tx.materialSubstitution.update({
    where: { id: given.id },
    data: { status: 'APPROVED', issuedAt: null, moveIds: [], ...(anyLot ? { toLotId: null } : {}), version: { increment: 1 }, updatedAt: now },
    select: SUBSTITUTION_COLUMNS,
  })
  tools.audit({ action: 'inventory.substituteBack', recordType: 'MaterialSubstitution', recordId: given.id, companyId, siteId: given.siteId, reason: note, before: { status: 'ISSUED', moveIds: [...given.moveIds], toLotId: given.toLotId }, after: { status: 'APPROVED', toLotId: after.toLotId } })
  changed(tools, after, companyId, 'TAKEN_BACK')
}
