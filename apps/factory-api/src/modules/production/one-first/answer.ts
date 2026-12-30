import { inWords, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FIRST_NOT_MADE, FIRST_NOT_MADE_WORDS, WHICH_PIECE, type FirstAnswer } from '@nexus/factory-domain/production/one-first/rules'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { lockWorkOrderIssues } from '../../inventory/issue/store'
import { officeContextOf } from '../../sales/orders/access'
import { printsOf } from '../print-start/store'
import { moveInCommand } from '../work-orders/moves'
import { pieceFor, readyPieces, restStarted, workedOn } from './store'
import { whichPiece } from './yes'

/**
 * POST /production/one-first/:pieceId/answer — the customer's answer to the first piece, written by who speaks for them (orders.manage): yes, or
 * what they want changed in their words. The same press takes an answer back (MAKING) or writes the other one, until the rest is started.
 * A yes to a piece that was itself changed to the version the order takes now counts for that version: when the two differ, who writes it says
 * which (`changed`; left out: 409 `refusal/WHICH_PIECE`, with what is different).
 *
 * POST /production/one-first/:pieceId/undo — started by mistake: the piece's work order is cancelled and the order is as it was, while nobody
 * worked on it (production.print.start). Then its own work order is the way: it is cancelled there, with what was cut.
 */
const stop = (code: string, en: string, it: string): never => {
  throw new DomainError('conflict', en, [{ path: `refusal/${code}`, message: en, words: { en, it } }])
}

export async function answerFirst(caller: CommandCaller, pieceId: string, body: { readonly version: number; readonly answer: FirstAnswer; readonly note?: string | undefined; /** SAID_YES: the piece was changed to the version the order takes now. */ readonly changed?: boolean | undefined; readonly override?: OverrideInput | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await pieceFor(caller, pieceId, ORDERS_MANAGE)
  if (body.answer === 'CHANGE' && !body.note) throw new ValidationError('Say what the customer wants changed.', [{ path: 'body/note', ...inWords('Say what the customer wants changed.', 'Scrivi che cosa il cliente vuole cambiare.') }])
  if (body.answer === 'MAKING' && body.note) throw new ValidationError('An answer taken back has no words.', [{ path: 'body/note', ...inWords('Leave it out.', 'Lascialo vuoto.') }], 'Una risposta ritirata non ha testo.')
  // Over is over (the database holds it in a race): said before the press writes anything.
  if (seen.state === 'TAKEN_BACK') stop('TAKEN_BACK', 'This first piece was taken back.', 'Questo primo pezzo è stato annullato.')
  if (seen.state === 'REPLACED') stop('REPLACED', 'Another first piece is made in its place: answer for that one.', 'Al suo posto si fa un altro primo pezzo: rispondi per quello.')
  const { result } = await command(caller, { name: 'production.answerFirst', idempotencyKey, input: { pieceId, ...body }, record: { type: 'FirstPiece', id: seen.id, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const current = await tx.firstPiece.findUniqueOrThrow({ where: { id: seen.id }, select: { state: true, note: true, workOrderId: true, salesOrderLineId: true, workOrder: { select: { styleRevisionId: true } } } })
    if ((await restStarted(tx, [seen])).has(seen.id)) stop('STARTED', 'The rest is started already: the answer stays.', 'Il resto è già iniziato: la risposta resta.')
    const answered = body.answer !== 'MAKING'
    // The version it was made to is asked again at each answer: the piece may have been changed since the last one.
    const other = body.answer === 'SAID_YES' ? await whichPiece(tx, { ...current, styleRevisionId: null }) : null
    if (other && body.changed === undefined) stop(WHICH_PIECE, other.words.en, other.words.it)
    const yesTo = other && body.changed ? { styleId: other.styleId, styleRevisionId: other.revisionId } : { styleId: null, styleRevisionId: null }
    // Said before it was made: from a picture, perhaps. The person says why.
    if (answered && !(await readyPieces(tx, [seen])).has(seen.id)) await passChecks(tools, [{ code: FIRST_NOT_MADE, words: FIRST_NOT_MADE_WORDS.en, said: FIRST_NOT_MADE_WORDS, overridable: true }], body.override)
    await tx.firstPiece.update({ where: { id: seen.id }, data: { state: body.answer, note: answered ? (body.note ?? null) : null, answeredAt: answered ? now : null, answeredById: answered ? context.actorId : null, ...yesTo, updatedAt: now }, select: { id: true } })
    const change = { before: { state: current.state, note: current.note }, after: { state: body.answer, note: body.note ?? null, ...(other ? { pieceVersion: body.changed ? other.revision : 'as it was made' } : {}) } }
    tools.audit({ recordType: 'FirstPiece', recordId: seen.id, companyId: seen.companyId, siteId: seen.siteId, ...change })
    tools.audit({ action: 'production.answerFirst', recordType: 'SalesOrder', recordId: seen.salesOrderId, companyId: seen.companyId, ...change })
    tools.emit({ type: 'production.first_piece_answered', subject: seen.id, companyId: seen.companyId, siteId: seen.siteId, payload: { firstPieceId: seen.id, salesOrderId: seen.salesOrderId, partyId: seen.partyId, answer: body.answer } })
    return { piece: { id: seen.id, version: tools.record!.version, state: body.answer } }
  })
  return result
}

export async function takeBackFirst(caller: CommandCaller, pieceId: string, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await pieceFor(caller, pieceId, PRODUCTION_PRINT_START)
  const { result } = await command(caller, { name: 'production.takeBackFirst', idempotencyKey, input: { pieceId }, record: { type: 'FirstPiece', id: seen.id } }, async (tools) => {
    const { tx, now } = tools
    const current = await tx.firstPiece.findUniqueOrThrow({ where: { id: seen.id }, select: { state: true } })
    if (current.state !== 'MAKING') stop('ANSWERED', 'The customer answered already: take the answer back first.', 'Il cliente ha già risposto: prima annulla la risposta.')
    if ((await restStarted(tx, [seen])).has(seen.id)) stop('STARTED', 'The rest is started already: this piece stays.', 'Il resto è già iniziato: questo pezzo resta.')
    // The order was printed without it: its place would be free again, and no print would make it.
    if ((await printsOf(tx, seen.salesOrderId)).some((row) => row.kind === 'FIRST'))
      stop('PRINTED', 'The other pieces of the order are started: this one stays. You can make another one first in its place.', 'Gli altri pezzi dell’ordine sono già iniziati: questo resta. Puoi farne prima un altro al suo posto.')
    await lockWorkOrderIssues(tx, context.tenantId, seen.workOrderId)
    if (await workedOn(tx, seen.workOrderId)) stop('WORKED_ON', 'Somebody worked on this piece already: it stays.', 'Qualcuno ha già lavorato su questo pezzo: resta.')
    await tx.workOrder.update({ where: { id: seen.workOrderId }, data: { version: { increment: 1 } }, select: { id: true } })
    await moveInCommand(tools, seen.workOrderId, 'CANCELLED', 'The first piece was taken back.')
    await tx.firstPiece.update({ where: { id: seen.id }, data: { state: 'TAKEN_BACK', updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'FirstPiece', recordId: seen.id, companyId: seen.companyId, siteId: seen.siteId, before: { state: current.state }, after: { state: 'TAKEN_BACK' } })
    tools.audit({ action: 'production.takeBackFirst', recordType: 'SalesOrder', recordId: seen.salesOrderId, companyId: seen.companyId, after: { firstPieceId: seen.id, workOrderId: seen.workOrderId, state: 'TAKEN_BACK' } })
    return { piece: { id: seen.id, version: tools.record!.version, state: 'TAKEN_BACK' as const } }
  })
  return result
}
