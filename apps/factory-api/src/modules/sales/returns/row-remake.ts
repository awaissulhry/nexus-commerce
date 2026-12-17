import type { RemakeChannel } from '@nexus/factory-domain/sales/returns-outcomes/rules'
import type { ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import type { CommandTools } from '../../../core/command'
import { REMAKE_ACTION, remakeOf, RETURN_RECORD } from '../returns-outcomes/store'

/**
 * s4 (review #17; report-B "SESSION 4 DECISION on #17"): a row whose wish is REMAKE ("Make it again") asks the remake as
 * today's doors do (the office's POST …/remake, the portal's and the claim link's remake requests):
 *
 *   - the FIRST REMAKE row of a return writes the audit row `returnsOutcomes.remakeAsked` on the RMA and the event
 *     `return.remake_asked` {returnId, number, lineIds, via, partyId} — the same action, record and payload as
 *     returns-outcomes/remake.ts remakeAskedInCommand (written here, not imported: that file imports portal-returns/create.ts
 *     and returns/rma.ts, which call this one, so importing it would make an import cycle). Once per return: a return whose
 *     remake was asked already writes nothing more; later REMAKE rows show in the grid's "They want" column.
 *   - the case's wish stays as it is, EXCEPT when EVERY live row wishes REMAKE: the RMA then takes the wish REMAKE as the old
 *     door did (REMAKE_WISH of returns/outcomes/remake.ts; the guard lets it change to REMAKE once, while REQUESTED,
 *     AUTHORISED or RECEIVED, and never back), so today's remake flow on the record keeps working.
 *
 * Call it inside the command that wrote the rows (after them), before the RMA's version is bumped or with the bump after it.
 */

const WISH_STATUSES: readonly ReturnStatus[] = ['REQUESTED', 'AUTHORISED', 'RECEIVED']

export async function rowRemakeInCommand(tools: CommandTools, returnId: string, via: RemakeChannel): Promise<{ asked: boolean; caseWish: boolean }> {
  const { tx } = tools
  const live = await tx.returnLine.findMany({ where: { returnId, removedAt: null }, select: { id: true, outcomeWanted: true, reasonNote: true }, orderBy: { seq: 'asc' } })
  const remakes = live.filter((line) => line.outcomeWanted === 'REMAKE')
  if (remakes.length === 0) return { asked: false, caseWish: false }
  const rma = await tx.returnAuthorisation.findUnique({ where: { id: returnId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, status: true, outcomeWanted: true } })
  if (!rma) return { asked: false, caseWish: false }
  let asked = false
  if ((await remakeOf(tx, rma.id)) === null) {
    const lineIds = remakes.map((line) => line.id)
    const fit = remakes.map((line) => line.reasonNote?.trim() ?? '').filter((words) => words !== '').join('; ')
    tools.audit({ action: REMAKE_ACTION, recordType: RETURN_RECORD, recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, after: { lineIds, via, fit } })
    tools.emit({ type: 'return.remake_asked', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, lineIds, via, partyId: rma.partyId } })
    asked = true
  }
  let caseWish = false
  if (remakes.length === live.length && rma.outcomeWanted !== 'REMAKE' && WISH_STATUSES.includes(rma.status as ReturnStatus)) {
    // = REMAKE_WISH (returns/outcomes/remake.ts; not imported for the same cycle: it imports fittings/remake.ts → rma.ts)
    await tx.returnAuthorisation.update({ where: { id: rma.id }, data: { outcomeWanted: 'REMAKE' }, select: { id: true } })
    caseWish = true
  }
  return { asked, caseWish }
}
