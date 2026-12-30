import { ConflictError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { answerAt, sameAnswer, type RuleAnswer } from '@nexus/factory-domain/org/rules'
import type { CommandCaller } from '../../../core/command'
import type { BackBody, RuleView } from './contract'
import { changesOfRule, foundOf, isChanged, rowsAt, rulesOf, trailOf } from './read'

/**
 * POST /admin/rules/back: one rule gets the usual answer again, or (`undo`) the answer the reader's own press took away. The rule's own part
 * saves it (./sources `save`): its right, its fresh code, its trail and its event, as from its page. The app never says why for the person:
 * where a rule of law or safety gets softer its own part asks the words of why, and they are the person's (`body.reason`). An undo takes the
 * answer, and the words it had, from the audit trail, never from the request: only the reader's own last change of this rule, made a short
 * time ago.
 */

/** As long as a person may still mean "no, not that". */
const UNDO_MS = 30 * 60_000

export async function backToUsual(caller: CommandCaller, body: BackBody, how: { readonly stepUp: () => void; readonly key?: string | undefined }): Promise<RuleView> {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  const place = { companyId: body.companyId, siteId: body.siteId }
  const rule = (await foundOf(caller, place)).find((entry) => entry.id === body.rule)
  if (!rule) throw new NotFoundError('Rule not found.')
  if (!rule.mayChange) throw new ForbiddenError()
  if (!rule.save) throw new ConflictError('This rule is changed on its own page.', 'Questa regola si cambia nella sua pagina.')
  // Somebody gave another answer since the reader saw the list: their answer is not taken away unseen.
  if (body.seen !== undefined && !sameAnswer(body.seen, rule.now)) throw new ConflictError('This rule was changed meanwhile.', 'Questa regola è cambiata nel frattempo: ricarica la pagina.')
  if (body.undo) {
    if (!sameAnswer(rule.now, rule.usual)) throw new ConflictError('This rule was changed again meanwhile.', 'Questa regola è cambiata ancora nel frattempo: ricarica la pagina.')
    const { changes } = await trailOf(caller, rowsAt(context.tenantId, place), [rule.trail.type])
    const own = changesOfRule(changes, rule, { tenantId: context.tenantId, ...place })
    const last = own[0] ?? null
    const before = last && last.actorId === context.actorId && Date.now() - last.at.getTime() < UNDO_MS ? answerAt(last.before, rule.trail.paths) : undefined
    if (before === undefined) throw new ConflictError('There is nothing of yours to take back here.', 'Qui non c’è niente di tuo da annullare.')
    await rule.save(before, { ...how, reason: body.reason ?? wordsBefore(own) })
  } else if (isChanged(rule)) {
    await rule.save(rule.usual as RuleAnswer, { ...how, reason: body.reason })
  }
  return (await rulesOf(caller, place)).rules.find((entry) => entry.id === body.rule)!
}

/** The words the answer had that an undo brings back: those the row kept beside it, else those of the change that gave it. */
function wordsBefore(changes: readonly { readonly before: unknown; readonly reason?: string | null }[]): string | undefined {
  const kept = (changes[0]?.before as { readonly separationOffReason?: unknown } | null)?.separationOffReason
  return typeof kept === 'string' && kept.trim() ? kept : (changes[1]?.reason ?? undefined)
}
