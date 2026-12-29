import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { PRESS_UNDO_REFUSALS, pressUndoRefusal, type PressKind, type PressStatus } from '@nexus/factory-domain/invoicing/presses/rules'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { RECEIVABLES_VIEW } from '@nexus/factory-domain/receivables/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { deleteDraftInCommand } from '../drafts'
import { assertMay, mayOn, officeContextOf, readInvoice } from '../store'
import { rowProblems, type PressLog } from './ask'
import { lockPress, movePress, outcomeOf, PRESS_RIGHT, pressViews, readPress, type PressView } from './store'

/**
 * A waiting press taken back (who may press it may take it back): nothing was final, so nothing stays. A draft that was made for the press
 * goes; one that stood there before stays as it was. Once the worker acted it is refused with the number it took.
 */
export async function undoPress(caller: CommandCaller, pressId: string, idempotencyKey?: string): Promise<{ press: PressView }> {
  const context = officeContextOf(caller)
  const seen = await caller.withClient((db) => readPress(db, pressId))
  const view = seen?.kind === 'INVOICE_SEND' ? INVOICES_VIEW : RECEIVABLES_VIEW
  if (!seen || !mayOn(context, view, seen)) throw new NotFoundError('It is not there any more.')
  assertMay(context, view, PRESS_RIGHT[seen.kind as PressKind], seen, 'Press')
  await command(caller, { name: 'invoices.undoPress', idempotencyKey, input: { pressId } }, async (tools) => {
    // The record's row first, then the press's, in the worker's own order: the two never wait for each other in a ring.
    if (seen.kind === 'INVOICE_SEND') await tools.tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${seen.recordId}::uuid FOR UPDATE`
    const row = await lockPress(tools, pressId)
    const refused = pressUndoRefusal(row.status as PressStatus)
    if (refused) throw new DomainError('conflict', PRESS_UNDO_REFUSALS[refused], [{ path: `undo/${refused}`, message: PRESS_UNDO_REFUSALS[refused] }])
    await movePress(tools, row, 'TAKEN_BACK', {})
    if (row.madeRecord) {
      const draft = await readInvoice(tools.tx, row.recordId)
      if (draft?.status === 'DRAFT') await deleteDraftInCommand(tools, draft)
    }
    return { takenBack: true }
  })
  return { press: (await caller.withClient(async (db) => pressViews(db, context, [(await readPress(db, pressId))!], serverClock.now())))[0]! }
}

/** Several at once (the Undo of "Invoice and send 12"): each its own command; what cannot be taken back is named, and the others still are. */
export async function undoPresses(caller: CommandCaller, pressIds: readonly string[], idempotencyKey?: string, log?: PressLog): Promise<{ takenBack: number; refused: { id: string; code: string; number: string | null }[] }> {
  let takenBack = 0
  const refused = []
  for (const [index, id] of pressIds.entries()) {
    try {
      await undoPress(caller, id, idempotencyKey ? `${idempotencyKey}:${index}` : undefined)
      takenBack += 1
    } catch (error) {
      const row = await caller.withClient((db) => readPress(db, id))
      refused.push({ id, code: rowProblems(error, log)[0]!.code, number: row ? (outcomeOf(row).number ?? null) : null })
    }
  }
  return { takenBack, refused }
}
