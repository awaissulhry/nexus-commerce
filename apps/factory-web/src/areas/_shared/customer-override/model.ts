import { APPROVAL_DECISIONS, isAnswered, KIND_RULES, type ApprovalDecision, type ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-a39a48 (BLOCKS A48)
import type { DecideForAnswer, DecideForBody, DesignMade, Heard, OverrideRequest, ReverseAnswer } from './api'
import { approvalsOpenHref } from '../../../lib/approvals/open-kind' // FR-6 (R2 #11)

/**
 * F-PR-09 — the office's "Decide for <customer>" and "Reverse" on an approval asked of a customer (a sample round, a swatch, the
 * round a gate waits for, a new date, our counter-offer), pure: which act a request offers now, why it is held (in our words), the
 * decision's draft and what holds its Send, the body sent, a refusal said from its code, what was done. Every word is a key of the
 * `customer-override` catalogue (it, en). The rules are the API's (factory-domain approvals-out/rules, production-brand/override —
 * server-only modules, so their few constants are mirrored here and named): the API checks everything again.
 *
 * Wall (PW-04, PW-09 web side): the part is about ONE request of ONE customer, read in the reader's scope; another customer's id
 * reads as "not there any more" — never "another customer's".
 */

export const NS = 'customer-override'
export const NAMESPACES = [NS] as const

/** The office right both acts need (production-brand/permissions PRODUCTION_BRAND_OVERRIDE). */
export const OVERRIDE_RIGHT = 'production.brand.override'

/** The customer's own word: nobody reverses it (mirror of approvals-out/rules OWN_WORD_KINDS). */
export const OWN_WORD_KINDS: readonly ApprovalKind[] = Object.freeze(['CONCESSION', 'REVISED_ORDER', 'SIGNATURE', 'PROOF', 'ORDER_PRICE'])
export const isOwnWord = (kind: ApprovalKind): boolean => OWN_WORD_KINDS.includes(kind)
/**
 * owr-ov-a39a48 (BLOCKS A48): of those, nobody ever decides a concession or a signature for the customer (mirror of approvals-out/rules
 * NEVER_DECIDED_KINDS). A revised order or a design proof the customer answered by mail or on a PDF is recorded for them: the API
 * answers 409 `override/OWN_WORD` and the override kit's window asks why (the mail or PDF itself is not attached: left out).
 */
export const NEVER_DECIDED_KINDS: readonly ApprovalKind[] = Object.freeze(['CONCESSION', 'SIGNATURE'])
export const isNeverDecided = (kind: ApprovalKind): boolean => NEVER_DECIDED_KINDS.includes(kind)
/** The override kit's code of the customer's own word (approvals-out/rules OWN_WORD). */
export const OWN_WORD_CODE = 'OWN_WORD'

/** The limits the API checks (approvals-out/rules APPROVAL_LIMITS, OVERRIDE_LIMITS). */
export const OVERRIDE_LIMITS = Object.freeze({ reason: 1000, answer: 4000, typedNameMin: 2, typedName: 200 })

/** What a reversal does to its record (mirror of production-brand/override REVERSE_EFFECTS; an unknown one is said plainly). */
export const KNOWN_EFFECTS = ['ROUND_UNDER_REVIEW', 'GATE_WAITING', 'SWATCH_UNDECIDED', 'ASK_AGAIN', 'DESIGN_ASK_AGAIN', 'MARK_ONLY'] as const

/** Every refusal code the two routes send (`refusal/<CODE>`), each with its words in the catalogue. */
export const KNOWN_REFUSALS = ['OWN_WORD', 'NOT_OPEN', 'ANSWERED', 'OWN_ASK', 'NOT_ANSWERED', 'REVERSED', 'PENDING', 'HELD', 'DESIGN_CHANGED', 'NO_APPROVER', 'CUT', 'LEATHER_CUT', 'APPLIED', 'NOT_REVERSED', 'NO_UNDO', 'TWO_PEOPLE', 'ASKED_SINCE'] as const

/** A phrase of the catalogue: its key and parameters. */
export interface Phrase {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

export type OverrideAct = 'decide' | 'reverse'

/** The records an order's design is asked on (mirror of production-brand/override isOrderDesign): its answer is taken back in a window of its own, and that can be undone. */
const ORDER_DESIGNS: readonly string[] = ['SalesOrder', 'PortalOrderRequest', 'SalesOrderLine']
export const isOrderDesign = (request: Pick<OverrideRequest, 'kind' | 'record'>): boolean => request.kind === 'ARTWORK' && ORDER_DESIGNS.includes(request.record.type)
/** The customer's yes to it: only a yes has the window that says what was made with it. */
export const isDesignYes = (request: Pick<OverrideRequest, 'kind' | 'record' | 'status'>): boolean => isOrderDesign(request) && request.status === 'APPROVED'

/** What was made with the design since the window looked: a colleague printed or cut meanwhile. `before` null: the window could not read it, so all of it is news. */
export function madeSince(before: DesignMade | null, now: DesignMade | null): { readonly papers: readonly string[]; readonly cut: readonly string[] } {
  if (!now) return { papers: [], cut: [] }
  return { papers: now.printedAt !== null && (!before?.printedAt || Date.parse(now.printedAt) > Date.parse(before.printedAt)) ? now.papers : [], cut: now.cut.filter((line) => !before?.cut.some((known) => known.line === line.line)).map((line) => line.name) }
}
/** Why a yes is taken back, ready to press (`takeBack.reasons.*`): the customer reads the words. */
export const TAKE_BACK_REASONS = ['wrong', 'change', 'phone'] as const

// ---- which act, and why it is held --------------------------------------------------------------------------------------------

/** The act a request offers now: an open request is decided for the customer; an answer not reversed yet is reversed; else none. */
export function actOf(request: Pick<OverrideRequest, 'status' | 'reversed'>): OverrideAct | null {
  if (request.status === 'OPEN') return 'decide'
  if (isAnswered(request.status) && request.reversed === null) return 'reverse'
  return null
}

export interface HeldContext {
  /** The reader holds production.brand.override (somewhere: the API says per customer through `may`). */
  readonly can: boolean
  readonly offline: boolean
  readonly busy: boolean
  readonly locale: Locale
}

const NAMES_SHOWN = 5
/** A question that speaks of money is answered for the customer by who reads prices, said by name; null: nothing is held for this person. */
function moneyHeldOf(request: Pick<OverrideRequest, 'moneyHeld'>): Phrase | null {
  const names = request.moneyHeld?.answers
  if (!names) return null // not held, or this person would not answer it anyway: the next reason says why
  if (names.length === 0) return { key: 'held.moneyNobody' }
  const more = names.length - NAMES_SHOWN
  return more > 0 ? { key: 'held.moneyMore', params: { names: names.slice(0, NAMES_SHOWN).join(', '), count: more } } : { key: 'held.money', params: { names: names.join(', ') } }
}

/** Why the act is held, in our words (null: it may go): the right first, then the request's own state, then the reader's scope. */
export function overrideHeld(request: Pick<OverrideRequest, 'kind' | 'status' | 'reversed' | 'override' | 'may' | 'moneyHeld' | 'alone'>, act: OverrideAct, context: HeldContext): Phrase | null {
  if (!context.can) return { key: 'held.noRight' }
  // owr-ov-a39a48 (BLOCKS A48): a concession or a signature is never decided for them; no own-word answer is reversed.
  if (isNeverDecided(request.kind)) return { key: 'held.ownWord', params: { kind: KIND_RULES[request.kind].name[context.locale] } }
  if (act === 'reverse' && isOwnWord(request.kind)) return { key: 'held.ownWordReverse', params: { kind: KIND_RULES[request.kind].name[context.locale] } }
  if (request.override !== null) return { key: 'held.pending' }
  if (act === 'decide') {
    if (request.status !== 'OPEN') return { key: isAnswered(request.status) ? 'held.answered' : 'held.notOpen' }
    const money = moneyHeldOf(request)
    if (money) return money
    // Never the person who asked the customer (Owner answer 11-10 Q3), or a right that does not reach this customer. The Owner who is alone
    // opens the window all the same: there they switch on that they may.
    if (!request.may.decideForParty && request.alone !== 'SWITCH') return { key: 'held.notYours' }
  } else {
    if (request.reversed !== null) return { key: 'held.reversed' }
    if (!isAnswered(request.status)) return { key: 'held.notAnswered' }
    const money = moneyHeldOf(request)
    if (money) return money
    if (!request.may.reverse) return { key: 'held.noReach' }
  }
  if (context.busy) return { key: 'held.busy' }
  if (context.offline) return { key: 'held.offline' }
  return null
}

/**
 * Of a record's requests (newest first), the one its part is about: an open one (to decide for the customer), else the newest
 * answer not reversed yet (to reverse), else the newest reversed one (said as reversed); null: nothing asked of the customer.
 */
export function pickRequest<R extends Pick<OverrideRequest, 'status' | 'reversed'>>(requests: readonly R[]): R | null {
  return requests.find((request) => request.status === 'OPEN') ?? requests.find((request) => isAnswered(request.status) && request.reversed === null) ?? requests.find((request) => request.reversed !== null) ?? null
}

// ---- what the part says about the request ---------------------------------------------------------------------------------------

export type OverrideFact =
  | { readonly kind: 'decidedFor'; readonly name: string | null; /** Null: not for this person to read. */ readonly reason: string | null; /** Who at the customer said it, when and how. */ readonly heard: Heard | null; /* owr-buildc-ns9f: the customer's mail or PDF kept with it */ readonly evidence: { readonly fileId: string; readonly name: string; readonly locked: boolean } | null }
  | { readonly kind: 'reversed'; readonly name: string | null; readonly at: string; readonly reason: string | null }
  | { readonly kind: 'pending'; readonly act: 'DECIDE_FOR' | 'REVERSE'; readonly taskId: string }

/** Decided by us for the customer, its answer reversed, an override waiting for a second person — in that order. */
export function factsOf(request: Pick<OverrideRequest, 'decidedForParty' | 'reversed' | 'override'>): OverrideFact[] {
  const facts: OverrideFact[] = []
  if (request.decidedForParty) {
    const evidence = request.decidedForParty.evidence ?? null // owr-buildc-ns9f
    facts.push({ kind: 'decidedFor', name: request.decidedForParty.byName, reason: request.decidedForParty.reason, heard: request.decidedForParty.heard ?? null, evidence: evidence ? { fileId: evidence.fileId, name: evidence.name, locked: evidence.locked === true } : null })
  }
  if (request.reversed) facts.push({ kind: 'reversed', name: request.reversed.byName, at: request.reversed.at, reason: request.reversed.reason })
  if (request.override) facts.push({ kind: 'pending', act: request.override.act, taskId: request.override.taskId })
  return facts
}

/** Where a second person grants it: its task in Home › Approvals (with the company prefix). FR-6: asked as a task only. */
export const taskHref = (prefix: string, taskId: string): string => approvalsOpenHref(prefix, taskId, 'task')

/** What reversing this answer does, before it is done (the API says exactly what it did afterwards). */
export function reverseWhatKey(request: Pick<OverrideRequest, 'kind' | 'record'>): string {
  if (request.record.type === 'SampleRound') return 'reverse.what.SampleRound'
  if (request.record.type === 'SampleSwatch') return 'reverse.what.SampleSwatch'
  if (request.kind === 'REPROMISE') return 'reverse.what.REPROMISE'
  if (request.kind === 'COUNTER_OFFER') return 'reverse.what.COUNTER_OFFER'
  return 'reverse.what.other'
}

/** A reversal's effect in our words. */
export const effectKey = (effect: string): string => ((KNOWN_EFFECTS as readonly string[]).includes(effect) ? `effect.${effect}` : 'effect.other')

// ---- the decision we take for the customer ----------------------------------------------------------------------------------------

export interface DecideDraft {
  readonly decision: ApprovalDecision | null
  /** What should change, or why it is refused (the customer reads it). */
  readonly answer: string
  /** Why we decide for them (the customer reads it). */
  readonly reason: string
  /** The office person's typed name (prefilled with their own). */
  readonly typedName: string
  /** Who at the customer gave the answer, on which day, and how: only where they asked it themselves and are alone. */
  readonly heard: { readonly from: string; readonly on: string; readonly how: Heard['how'] | null }
}

export type DecideField = 'decision' | 'answer' | 'reason' | 'typedName' | 'heard.from' | 'heard.on' | 'heard.how'

export const emptyDecideDraft = (typedName: string, today = ''): DecideDraft => ({ decision: null, answer: '', reason: '', typedName, heard: { from: '', on: today, how: null } })

/** The decisions the kind allows (approve with changes only where it may). */
export const decisionsFor = (kind: ApprovalKind): ApprovalDecision[] => APPROVAL_DECISIONS.filter((decision) => decision !== 'APPROVED_WITH_CHANGES' || KIND_RULES[kind].withChanges)

/** Why "Decide for <customer>" is held in the dialog (null: it may be sent) — the API's own checks, said first. */
export function decideDraftHeld(kind: ApprovalKind, draft: DecideDraft, alone: { readonly says: 'MAY' | 'SWITCH'; readonly today: string } | null = null): Phrase | null {
  if (alone?.says === 'SWITCH') return { key: 'decide.held.switchFirst' }
  if (!draft.decision || !decisionsFor(kind).includes(draft.decision)) return { key: 'decide.held.pick' }
  const answer = draft.answer.trim()
  if (draft.decision !== 'APPROVED' && answer === '') return { key: draft.decision === 'REFUSED' ? 'decide.held.why' : 'decide.held.changes' }
  if (answer.length > OVERRIDE_LIMITS.answer) return { key: 'decide.held.answerLong', params: { max: OVERRIDE_LIMITS.answer } }
  if (alone) {
    if (draft.heard.how === null) return { key: 'decide.held.heardHow' }
    if (draft.heard.from.trim().length < OVERRIDE_LIMITS.typedNameMin) return { key: 'decide.held.heardFrom' }
    if (draft.heard.on === '') return { key: 'decide.held.heardOn' }
    if (draft.heard.on > alone.today) return { key: 'decide.held.heardLater' }
  }
  const reason = reasonHeld(draft.reason)
  if (reason) return reason
  const name = draft.typedName.trim()
  if (name.length < OVERRIDE_LIMITS.typedNameMin) return { key: 'decide.held.typedName' }
  if (name.length > OVERRIDE_LIMITS.typedName) return { key: 'decide.held.typedNameLong', params: { max: OVERRIDE_LIMITS.typedName } }
  return null
}

/** Why the reason holds the Send (both acts): the customer reads it, so it is said in words, 1 to 1000 characters. */
export function reasonHeld(reason: string): Phrase | null {
  const words = reason.trim()
  if (words === '') return { key: 'held.reason' }
  if (words.length > OVERRIDE_LIMITS.reason) return { key: 'held.reasonLong', params: { max: OVERRIDE_LIMITS.reason } }
  return null
}

/**
 * The body of POST …/decide-for-party from the draft (a plain approval sends no words). owr-ov-a39a48 (BLOCKS A48): sent again from
 * the override kit's window with `override` (OWN_WORD and the reason kept in the history).
 */
export function decideBodyOf(request: Pick<OverrideRequest, 'version'>, draft: Omit<DecideDraft, 'heard'> & Partial<Pick<DecideDraft, 'heard'>> & { readonly decision: ApprovalDecision }, override: OverrideInput | null = null, evidenceFileId: string | null = null, /** Their own ask, written down alone: with who gave the answer. */ alone = false): DecideForBody {
  const answer = draft.answer.trim()
  return {
    version: request.version,
    decision: draft.decision,
    ...(draft.decision !== 'APPROVED' && answer !== '' ? { answer } : {}),
    typedName: draft.typedName.trim(),
    reason: draft.reason.trim(),
    ...(override ? { override } : {}),
    ...(evidenceFileId ? { evidenceFileId } : {}), // owr-buildc-ns9f
    ...(alone && draft.heard && draft.heard.how !== null ? { heard: { from: draft.heard.from.trim(), on: draft.heard.on, how: draft.heard.how } } : {}),
  }
}

/**
 * owr-buildc-ns9f (no-stops § 3, the Owner 2026-12-05): the customer's own mail or PDF the answer is recorded from — optional, never a new
 * stop. Chosen in the window (`file`), marked "This file has prices" by a price reader, added to the request for the office only before
 * the decision goes (`fileId` once added: a second send — the OWN_WORD window, a fresh code — never adds it twice).
 */
export interface EvidenceDraft {
  readonly file: { readonly name: string; readonly size: number; readonly type: string }
  readonly priced: boolean
  readonly fileId: string | null
}

/**
 * owr-ov-a39a48 (BLOCKS A48): the warnings of the kit's window in our words — the customer's own word on a revised order or a proof
 * (`override/OWN_WORD`) said by its key with the kind; any other warning as the API said it.
 */
export const anywayWarningKey = (code: string): string | null => (code === OWN_WORD_CODE ? 'anyway.ownWord' : null)

// ---- a refused act, and what was done ----------------------------------------------------------------------------------------------

/** The refusal's code the API sent (`refusal/<CODE>`, also on the 403 of the person who asked), else null. */
export function refusalCodeOf(error: unknown): string | null {
  if (!isApiError(error)) return null
  for (const issue of error.issues) {
    const path = issuePath(issue)
    if (path.startsWith('refusal/')) return path.slice('refusal/'.length)
  }
  return null
}

export interface OverrideProblem {
  readonly phrase: Phrase
  /** The fields the API named (a 400). */
  readonly fields: Partial<Record<DecideField, Phrase>>
  /** The request changed or is gone: the part reads it again. */
  readonly reload: boolean
}

const FIELD_OF_PATH: Readonly<Record<string, DecideField>> = { 'body/decision': 'decision', 'body/answer': 'answer', 'body/reason': 'reason', 'body/typedName': 'typedName', 'body/heard': 'heard.how', 'body/heard/from': 'heard.from', 'body/heard/on': 'heard.on' }

/** A refused act in our words: its code first, then the kind of the answer (another customer's id reads as gone, neutral). */
export function overrideProblem(error: unknown): OverrideProblem {
  if (!isApiError(error)) return { phrase: { key: 'refusal.failed' }, fields: {}, reload: false }
  const code = refusalCodeOf(error)
  if (code) return { phrase: { key: (KNOWN_REFUSALS as readonly string[]).includes(code) ? `refusal.${code}` : 'refusal.other' }, fields: {}, reload: true }
  switch (error.kind) {
    case 'conflict':
      return { phrase: { key: 'refusal.stale' }, fields: {}, reload: true }
    case 'invalid': {
      const fields: Partial<Record<DecideField, Phrase>> = {}
      for (const issue of error.issues) {
        const field = FIELD_OF_PATH[issuePath(issue).replace(/\./g, '/')]
        if (field) fields[field] = { key: `field.${field}` }
      }
      return { phrase: { key: 'refusal.invalid' }, fields, reload: false }
    }
    case 'forbidden':
      return { phrase: { key: 'refusal.forbidden' }, fields: {}, reload: true }
    case 'not_found':
      return { phrase: { key: 'refusal.notFound' }, fields: {}, reload: true }
    case 'step_up':
      return { phrase: { key: 'refusal.stepUp' }, fields: {}, reload: false }
    case 'rate_limited':
      return { phrase: { key: 'refusal.rateLimited' }, fields: {}, reload: false }
    case 'unavailable':
      return { phrase: { key: 'refusal.unavailable' }, fields: {}, reload: false }
    default:
      return { phrase: { key: 'refusal.failed' }, fields: {}, reload: false }
  }
}

/** A failed read in our words (another customer's request, or one the reader may not see, is hidden: the part draws nothing). */
export function readOutcomeOf(error: unknown): { readonly hidden: true } | { readonly hidden: false; readonly problem: string } {
  if (isApiError(error) && (error.kind === 'not_found' || error.kind === 'forbidden')) return { hidden: true }
  if (isApiError(error) && error.kind === 'unavailable') return { hidden: false, problem: 'read.offline' }
  return { hidden: false, problem: 'read.failed' }
}

/** The step-up code refused: wrong or used, too many tries, or no answer. */
export function stepUpProblemOf(error: unknown): string {
  if (!isApiError(error)) return 'stepUp.problem.unavailable'
  if (error.kind === 'rate_limited') return 'stepUp.problem.locked'
  if (error.kind === 'invalid' || error.kind === 'forbidden' || error.kind === 'signed_out') return 'stepUp.problem.wrong'
  return 'stepUp.problem.unavailable'
}

export interface OverrideOutcome {
  readonly act: OverrideAct
  /** A second person grants it first (the customer's switch): its task. */
  readonly secondPerson: boolean
  readonly taskId: string | null
  /** What a reversal did to the record (codes). */
  readonly effects: readonly string[]
  /** A new date asked again: its link ONCE, for a customer without a portal (never kept beyond this part). */
  readonly link: string | null
}

export const outcomeOfDecide = (answer: Pick<DecideForAnswer, 'override'>): OverrideOutcome => ({ act: 'decide', secondPerson: answer.override.outcome === 'SECOND_PERSON', taskId: answer.override.taskId, effects: [], link: null })

export const outcomeOfReverse = (answer: Pick<ReverseAnswer, 'override' | 'effects' | 'asked'>): OverrideOutcome => ({
  act: 'reverse',
  secondPerson: answer.override.outcome === 'SECOND_PERSON',
  taskId: answer.override.taskId,
  effects: [...answer.effects],
  link: answer.asked?.url ?? null,
})

/** The outcome's title key: done, or asked of a second person. */
export const outcomeKey = (outcome: Pick<OverrideOutcome, 'act' | 'secondPerson'>): string => (outcome.secondPerson ? 'done.secondPerson' : outcome.act === 'decide' ? 'done.decided' : 'done.reversed')

/** The ready words of the reason, by how they answered; the person's own words are never written over. */
export const readyReason = (now: string, ready: readonly string[], next: string): string => (now.trim() === '' || ready.includes(now) ? next : now)
