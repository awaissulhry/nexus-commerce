import { ConflictError, ForbiddenError, type Issue } from '@nexus/factory-domain/core/errors'
import { PRODUCTION_BUNDLES } from '@nexus/factory-domain/production/bundles/permissions'
import { QUALITY_NCR_MANAGE } from '@nexus/factory-domain/quality/ncr/permissions'
import { ANSWER_OUTCOME, ANSWER_WORDS, answerHeld, CLOSE_RIGHT, mayAnswer, needsSecond, YES_RIGHT, type ProblemAnswer } from '@nexus/factory-domain/quality/problems/rules'
import { command, type CommandCaller } from '../../../core/command'
import { askReplacement } from '../../production/scrap/replacements'
import { addAction, doneAction } from '../ncr/containment'
import { addDecision, approveDecision, carryOut, removeDecision, reworkFromDecision } from '../ncr/decisions'
import { closeNcr } from '../ncr/ncr'
import { NCR_RECORD } from '../ncr/store'
import { mayAt } from './access'
import { letGoItsStops } from './raise'
import { ANSWERED, problemFacts } from './read'

/**
 * A problem answered in one press. Each step is the nonconformance's own command with its own rules (quality/ncr, production/rework,
 * production/scrap); this file only runs them one after the other and never does what they refuse:
 *
 *   answer      the "first aid" the record asks before a decision (when nobody noted any: this answer is it), the decision over everything
 *               that is not decided yet, the answer picked (on its audit row). A repair makes its work at once; an answer that throws goods
 *               away or takes them as they are waits for a second person, whatever the disposition's own rule says
 *   yes         the second person (never who answered, nor who changed the answer), then the answer's work when they may make it
 *   carry       the work of an answer that has its yes: the rework (REPAIR), the rework done with every garment scrapped (SCRAP), and the
 *               new pieces asked from the cutting room (MAKE_AGAIN); AS_IS has none
 *   take back   an answer nobody said yes to yet
 *   close       the closing signature (a fresh code), when everything is carried out; the goods' hold goes with it
 *
 * The steps are separate transactions (as "Create rework order" always was): each is written once per key, and a press that stopped half
 * way goes on where it stopped when it is pressed again. What is written stands on the record meanwhile, never lost.
 */

export class ProblemRefusedError extends ConflictError {
  override name = 'ProblemRefusedError'
  override readonly issues: readonly Issue[]
  constructor(code: string, message: string, it?: string) {
    super(message, it)
    this.issues = [{ path: `refusal/${code}`, message, ...(it ? { words: { en: message, it } } : {}) }]
  }
}
const refuse = (code: string, message: string, it?: string): never => {
  throw new ProblemRefusedError(code, message, it)
}

type Step = () => void | Promise<void>
export interface ProblemState {
  readonly problemId: string
  readonly state: 'WAITS_FOR_YES' | 'DECIDED' | 'CLOSED' | 'TAKEN_BACK'
  readonly reworkId: string | null
}

const at = (key: string | undefined, step: string): string | undefined => (key ? `${key}:${step}` : undefined)

export interface AnswerBody {
  readonly answer: ProblemAnswer
  readonly words?: string | undefined
  readonly stepId?: string | undefined
  readonly close: boolean
}

/** POST /quality/problems/:problemId/answer. `sign`: the fresh code of the closing signature, asked before anything is written. */
export async function answerProblem(caller: CommandCaller, problemId: string, body: AnswerBody, sign: Step, key?: string): Promise<ProblemState> {
  const read = await problemFacts(caller, problemId)
  const { context, item, problem, outcomes, steps, openAction, standing } = read
  const may = mayAt(context, problem)
  if (!mayAnswer(body.answer, may)) throw new ForbiddenError('Your role may not give this answer: ask who may.', 'Il tuo ruolo non può dare questa risposta: chiedi a chi può.')
  // Pressed again after a stop half way: the same answer goes on.
  const goesOn = standing !== null && standing.answer === body.answer && standing.decision.doneAt === null && standing.decision.decidedById === context.actorId
  if (problem.stage !== 'OPEN' && problem.stage !== 'CONTAINED' && !goesOn) refuse('PROBLEM_NOT_NOW', 'This problem has its answer already.', 'Questo problema ha già la sua risposta.')
  if (standing && !goesOn) refuse('PROBLEM_NOT_NOW', 'This problem has an answer already: take it back first.', 'Questo problema ha già una risposta: prima ritirala.')
  const inWork = problem.workOrder !== null && steps.length > 0
  const held = answerHeld(body.answer, { inWork, wholePieces: problem.uom === 'PCS' && Number.isInteger(Number(problem.quantity)), critical: problem.critical, outcomes })
  if (held) refuse(`PROBLEM_${held}`, 'This answer does not fit this problem.', 'Questa risposta non va bene per questo problema.')
  if (openAction) refuse('PROBLEM_OPEN_ACTION', 'Something of this problem is still open: finish it on the problem’s own page first.', 'Qualcosa di questo problema è ancora aperto: prima finiscilo sulla sua pagina.')
  const stepId = inWork ? (body.stepId ?? steps.find((step) => step.proposed)?.id ?? null) : null
  if (body.answer !== 'AS_IS' && (stepId === null || !steps.some((step) => step.id === stepId))) refuse('PROBLEM_NO_STEP', 'Pick the department it goes back to.', 'Scegli il reparto a cui torna.')
  const closes = body.close && !needsSecond(body.answer) && may(CLOSE_RIGHT)
  if (closes) await sign()

  const words = body.words?.trim() || ANSWER_WORDS[body.answer]
  let version = item.version
  if (!goesOn) {
    if (item.actions.done === 0) {
      const added = await addAction(caller, problemId, { version, kind: 'OTHER', description: `Answered at once: ${words}`.slice(0, 500) }, at(key, 'action'))
      const action = added.record.containment.find((row) => row.status === 'OPEN')!
      // Only what is true: goods wait only where a stop of this problem stands.
      const waits = await caller.withClient((client) => client.qualityHold.count({ where: { ncrId: problemId, status: 'ACTIVE' } }))
      const done = await doneAction(caller, problemId, action.id, { version: action.version, evidenceNote: waits > 0 ? 'The goods wait for this answer.' : 'Nothing was stopped.' }, at(key, 'action-done'))
      version = done.record.ncr.version
    }
    const code = await caller.withClient((client) =>
      client.dispositionCode.findFirst({ where: { active: true, outcome: ANSWER_OUTCOME[body.answer], ...(ANSWER_OUTCOME[body.answer] === 'REWORK' ? { followUp: 'REWORK_ORDER' } : { stockMoveReason: null, followUp: null }) }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true } }),
    )
    if (!code) refuse('PROBLEM_NO_WORDS', 'The list of dispositions has none for this answer.', 'Nell’elenco delle destinazioni non ce n’è una per questa risposta.')
    const added = await addDecision(caller, problemId, { version, dispositionCodeId: code!.id, quantity: item.decided.left, note: words }, at(key, 'decision'), { secondPerson: needsSecond(body.answer) })
    const decision = [...added.record.decisions].sort((a, b) => b.seq - a.seq)[0]!
    await command(caller, { name: ANSWERED, idempotencyKey: at(key, 'answer'), input: { problemId, ...body } }, async (tools) => {
      tools.audit({ action: ANSWERED, recordType: NCR_RECORD, recordId: problemId, companyId: problem.companyId, siteId: problem.siteId, after: { answer: body.answer, decisionId: decision.id, stepId } })
      return { decisionId: decision.id }
    })
  }
  if (needsSecond(body.answer)) return { problemId, state: 'WAITS_FOR_YES', reworkId: null }
  return carryProblem(caller, problemId, { close: closes }, () => undefined, key)
}

/** POST /quality/problems/:problemId/carry: the work of the standing answer, once it has its yes. */
export async function carryProblem(caller: CommandCaller, problemId: string, body: { readonly close: boolean }, sign: Step, key?: string): Promise<ProblemState> {
  const { context, problem, standing } = await problemFacts(caller, problemId)
  const may = mayAt(context, problem)
  if (!standing || !standing.answer) return refuse('PROBLEM_NOT_NOW', 'This problem has no answer to carry out here.', 'Questo problema non ha una risposta da eseguire qui.')
  const { decision, answer } = standing
  if (decision.approvalRequired && decision.approvedAt === null) refuse('PROBLEM_WAITS', 'This answer waits for the yes of a second person.', 'Questa risposta aspetta il sì di una seconda persona.')
  if (!mayAnswer(answer, may)) throw new ForbiddenError('Your role may not make the work of this answer: ask who may.', 'Il tuo ruolo non può fare il lavoro di questa risposta: chiedi a chi può.')
  if (body.close && may(CLOSE_RIGHT)) await sign()
  let reworkId: string | null = null
  if (decision.doneAt === null) {
    if (answer === 'AS_IS') await carryOut(caller, problemId, decision.id, { version: decision.version }, at(key, 'carry'))
    else {
      // A part of a basket gets a basket and a ticket of its own only from who may part baskets; else the rework names the basket as it is.
      const made = await reworkFromDecision(caller, problemId, decision.id, { version: decision.version, reworkAtOperationId: standing.stepId!, ...(problem.basket ? { bundleId: problem.basket.id } : {}), description: decision.note ?? undefined, scrapAll: answer !== 'REPAIR', split: may(PRODUCTION_BUNDLES) }, at(key, 'work'))
      reworkId = made.reworkId
    }
  }
  if (answer === 'MAKE_AGAIN') await newPieces(caller, problemId, key)
  // What was stopped until somebody decides goes on now.
  await letGoItsStops(caller, problemId, decision.note ?? 'Answered.', key)
  if (body.close && may(CLOSE_RIGHT)) return closeProblem(caller, problemId, () => undefined, key)
  return { problemId, state: 'DECIDED', reworkId }
}

/** The new pieces of "Make it again", asked once from the scrapped rework (the cutting room's list). */
async function newPieces(caller: CommandCaller, problemId: string, key: string | undefined): Promise<void> {
  const rework = await caller.withClient((client) => client.reworkOrder.findFirst({ where: { recordType: NCR_RECORD, recordId: problemId, status: 'DONE', scrapQuantity: { gt: 0 } }, orderBy: [{ createdAt: 'desc' }], select: { id: true, scrapQuantity: true, reasonCode: true, description: true } }))
  if (!rework) return refuse('PROBLEM_NOT_NOW', 'The scrapped pieces are not written down yet: press again.', 'I pezzi scartati non sono ancora scritti: premi di nuovo.')
  const asked = await caller.withClient((client) => client.replacementRequest.count({ where: { reworkOrderId: rework.id, status: { notIn: ['CANCELLED', 'REFUSED'] } } }))
  if (asked > 0) return
  await askReplacement(caller, { kind: 'RECUT', quantity: rework.scrapQuantity, reason: (rework.description ?? 'Made again.').slice(0, 500), reworkOrderId: rework.id }, at(key, 'again'))
}

/** POST /quality/problems/:problemId/yes: the second person (the nonconformance's own approval rules), then the work when they may make it. */
export async function sayYes(caller: CommandCaller, problemId: string, body: { readonly close: boolean }, sign: Step, key?: string): Promise<ProblemState> {
  const { context, problem, standing } = await problemFacts(caller, problemId)
  const may = mayAt(context, problem)
  if (!standing || !standing.decision.approvalRequired || standing.decision.doneAt !== null) return refuse('PROBLEM_NOT_NOW', 'This problem waits for no yes.', 'Questo problema non aspetta un sì.')
  if (!may(YES_RIGHT)) throw new ForbiddenError('Your role may not say yes to this answer.', 'Il tuo ruolo non può dire sì a questa risposta.')
  if (standing.decision.decidedById === context.actorId) refuse('PROBLEM_OWN_ANSWER', 'The yes comes from a second person, never from who gave the answer.', 'Il sì viene da una seconda persona, mai da chi ha dato la risposta.')
  if (standing.decision.approvedAt === null) await approveDecision(caller, problemId, standing.decision.id, { version: standing.decision.version }, at(key, 'yes'))
  if (standing.answer && mayAnswer(standing.answer, may)) return carryProblem(caller, problemId, body, sign, key)
  return { problemId, state: 'DECIDED', reworkId: null }
}

/** POST /quality/problems/:problemId/take-back: an answer nobody said yes to. */
export async function takeBack(caller: CommandCaller, problemId: string, key?: string): Promise<ProblemState> {
  const { context, problem, standing } = await problemFacts(caller, problemId)
  if (!mayAt(context, problem)(QUALITY_NCR_MANAGE)) throw new ForbiddenError('Your role may not take an answer back.', 'Il tuo ruolo non può ritirare una risposta.')
  if (!standing || standing.decision.approvedAt !== null || standing.decision.doneAt !== null) return refuse('PROBLEM_NOT_NOW', 'This answer cannot be taken back any more.', 'Questa risposta non si può più ritirare.')
  await removeDecision(caller, problemId, standing.decision.id, { version: standing.decision.version }, key)
  return { problemId, state: 'TAKEN_BACK', reworkId: null }
}

/** POST /quality/problems/:problemId/close: the closing signature of a problem whose answer is carried out. */
export async function closeProblem(caller: CommandCaller, problemId: string, sign: Step, key?: string): Promise<ProblemState> {
  const { context, item, problem, standing } = await problemFacts(caller, problemId)
  if (!mayAt(context, problem)(CLOSE_RIGHT)) throw new ForbiddenError('Your role may not close a problem.', 'Il tuo ruolo non può chiudere un problema.')
  if (!standing || standing.decision.doneAt === null) return refuse('PROBLEM_NOT_NOW', 'The answer is not carried out yet.', 'La risposta non è ancora eseguita.')
  await sign()
  await closeNcr(caller, problemId, { version: item.version, note: standing.decision.note?.trim() || 'Answered.' }, at(key, 'close'))
  return { problemId, state: 'CLOSED', reworkId: null }
}
