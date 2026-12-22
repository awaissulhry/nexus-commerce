import { ConflictError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { answerAt, lastChangeOf, sameAnswer, type RuleAnswer } from '@nexus/factory-domain/org/rules'
import type { CommandCaller } from '../../../core/command'
import type { BackBody, RuleView } from './contract'
import { foundOf, isChanged, rulesOf, trailOf } from './read'

/**
 * POST /admin/rules/back: one rule gets the usual answer again, or (`undo`) the answer the reader's own press took away. The rule's own part
 * saves it (./sources `save`): its right, its fresh code, its words of why, its trail and its event, as from its page. An undo takes the
 * answer from the audit trail, never from the request: only the reader's own last change of this rule, made a short time ago.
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
  if (!rule.save) throw new ConflictError('This rule is changed on its own page.')
  if (body.undo) {
    if (!sameAnswer(rule.now, rule.usual)) throw new ConflictError('This rule was changed again meanwhile.')
    const { changes } = await trailOf(caller, [context.tenantId, body.companyId, ...(body.siteId ? [body.siteId] : [])], [rule.trail.type])
    const last = lastChangeOf(changes, rule.trail.type, rule.trail.paths)
    const before = last && last.actorId === context.actorId && Date.now() - last.at.getTime() < UNDO_MS ? answerAt(last.before, rule.trail.paths) : undefined
    if (before === undefined) throw new ConflictError('There is nothing of yours to take back here.')
    await rule.save(before, { ...how, reason: 'Undo: back to the answer before.' })
  } else if (isChanged(rule)) {
    await rule.save(rule.usual as RuleAnswer, { ...how, reason: 'Back to the usual answer.' })
  }
  return (await rulesOf(caller, place)).rules.find((entry) => entry.id === body.rule)!
}
