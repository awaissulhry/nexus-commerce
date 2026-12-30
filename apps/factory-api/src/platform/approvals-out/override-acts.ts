import { HOLD_REFUSALS } from '@nexus/factory-domain/approvals-out/hold'
import { waitingHoldOf } from './hold'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { KIND_RULES, type ApprovalKind, type ApprovalStatus, type Words } from '@nexus/factory-domain/approvals-out/kinds'
import { decideForChecks, decideForPartyProblems, decideForRefusal, reversalLines, reverseProblems, reverseRefusal, type Heard } from '@nexus/factory-domain/approvals-out/rules' // owr-ov-a39a48: + decideForChecks
import { inWords, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { isOrderDesign, REVERSE_EFFECT_WORDS, reverseVerdict, type OverrideOrder, type ReverseEffect } from '@nexus/factory-domain/production-brand/override'
import { tellsOfMoney } from '@nexus/factory-domain/sales/order-log/questions'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import type { CommandTools, CommandTx } from '../../core/command'
import { counterReverseFacts } from '../../modules/sales/change-requests/counter-reverse'
import { passChecks } from '../overrides/overrides' // owr-ov-a39a48 (BLOCKS A48)
import { closeTasksInCommand } from '../portal/tasks/store'
import { ensureThread, writeMessage } from '../threads/threads'
import type { RecordAdapter, RecordReverseFacts, ReverseInput } from './adapter'
import { adapterOf } from './records'
import { settleInCommand, theirLocaleOf, theirRecordWords } from './settle'
import { officeHeldOf } from './page'
import { localeOf, lockRequest, RECORD, refOf, REQUEST_GONE, revokeLinksInCommand, sourceKeyOf, type PartnerRow } from './store'
import { PRODUCTION_BRAND_OVERRIDE } from '@nexus/factory-domain/production-brand/permissions'
import { isAloneFor, markSaidAlone } from '../approvals/alone'
import { fourEyesOf } from './design-back'

/**
 * B-PR-30a / B-PR-30b (production plan §3 "Full control: decide for a brand or undo, always with a reason it reads", "No silent
 * decisions"; 08-backend §4.6; lead pick L6; Owner answer 11-10 Q3; rules factory-domain approvals-out/rules and
 * production-brand/override): what the office does FOR a customer on one of its approval requests, inside ONE command — the
 * route's own (./override.ts, at once) or the second person's yes (platform/approvals/kinds/brand-override.ts onApproved, while
 * the customer's overrideFourEyes is on). Both re-read and re-check the request under its lock; nothing here reads or names
 * another customer (every write is about the request's own party).
 *
 *   decide for   an OPEN request of a kind the office may decide (never a concession or a signature; owr-ov-a39a48, BLOCKS
 *                A48: a revised order or a proof past the OWN_WORD warning — ONE passChecks here, the order's override, so the
 *                database's guard reads it in this command), by an office person who did not ask it: the answer written as
 *                theirs (decidedForPartyById, the typed name, why the customer reads — no portal person, no link), its APPROVAL
 *                links revoked, the customer's task
 *                cancelled (it is no longer theirs to do), then the settle in the same command (./settle.ts settleInCommand:
 *                the record's consequence — a sample round or swatch decided as OFFICE by that person, so its gate passes by
 *                the round's event —, OUR message on the record's thread "Decided by us for you: …", the settle's marker);
 *                approval_request.decided_for_party
 *   reverse      an answered request, once, while the record's effect can still be put back (reverseVerdictOf: the domain's
 *                verdict on the live facts, then the record's own hold): the reversal written beside the answer (the answer
 *                itself never changes), then the record's hook (B-PR-40: after it — a new date asked again, a sample round
 *                back under review and its gate waiting again, a swatch undecided), OUR message on the record's thread "Put
 *                back by us: …" with what it did; approval_request.reversed
 * Each refusal is said in words with its code (409 `refusal/<CODE>`, 403 for the person who asked).
 */

type Client = FactoryClient | CommandTx

/** Throws a refusal in words with its code (the screens key on `refusal/<CODE>`). */
export function refuse(refusal: { readonly code: string; readonly message: string }, kind: 'conflict' | 'forbidden' = 'conflict'): never {
  throw new DomainError(kind, refusal.message, [{ path: `refusal/${refusal.code}`, message: refusal.message }])
}

export const fail = (issues: readonly Issue[], what: string, it: string): ValidationError => new ValidationError(issues.length === 1 ? issues[0]!.message : what, [...issues], issues.length === 1 ? undefined : it)

/** The answer's evidence of an office decision (the office request's address hash and user agent; none on a second person's yes). */
export interface OverrideEvidence {
  readonly ipHash: string | null
  readonly userAgent: string | null
}

export type DecideForOrder = Extract<OverrideOrder, { act: 'DECIDE_FOR' }>

/** The asker of a request (the office person who asked the party; null for a request a job made). */
async function askerOf(tx: Client, requestId: string): Promise<string | null> {
  return (await tx.approvalRequest.findUnique({ where: { id: requestId }, select: { createdById: true } }))?.createdById ?? null
}

/**
 * They asked the customer themselves, and nobody else in the company could write the answer down (platform/approvals/alone, door CUSTOMERS_YES).
 * Never for a customer who wants two people for what the office does in its name.
 */
export const writesDownAlone = async (client: Client, row: Pick<PartnerRow, 'companyId' | 'partyId'> & { readonly createdById: string | null }, personId: string): Promise<boolean> =>
  row.createdById === personId && !(await fourEyesOf(client, row.partyId)) && (await isAloneFor(client, { companyId: row.companyId, personId, permission: PRODUCTION_BRAND_OVERRIDE, door: 'CUSTOMERS_YES' }))

/** The request's adapter, or 404 (a kind nobody registered is never acted on: fail closed). */
export function adapterFor(row: Pick<PartnerRow, 'kind' | 'recordType'>): RecordAdapter {
  const adapter = adapterOf(row.kind as ApprovalKind, row.recordType)
  if (!adapter) throw new NotFoundError(REQUEST_GONE)
  return adapter
}

// ---- decide for the party --------------------------------------------------------------------------------------------------

/** Decides the request for its party, in the command (the route's at once, or the second person's yes). */
export async function decideForPartyInCommand(
  tools: CommandTools,
  input: { readonly requestId: string; readonly version?: number | undefined; readonly deciderId: string; readonly order: DecideForOrder; readonly evidence: OverrideEvidence | null; readonly grantedById: string | null; /** Who at the customer gave the answer, when and how. */ readonly heard?: Heard | null },
): Promise<{ readonly settled: boolean }> {
  const { tx, now } = tools
  const current = await lockRequest(tx, input.requestId, input.version)
  const kind = current.kind as ApprovalKind
  const status = current.status as ApprovalStatus
  const { order } = input
  const askedById = await askerOf(tx, current.id)
  // Never on a second person's yes: that is somebody else's word already.
  const alone = input.grantedById === null && input.heard != null && (await writesDownAlone(tx, { ...current, createdById: askedById }, input.deciderId))
  const refusal = decideForRefusal({ kind, status, askedById }, input.deciderId, alone)
  if (refusal) refuse(refusal, refusal.code === 'OWN_ASK' ? 'forbidden' : 'conflict')
  const problems = decideForPartyProblems({ kind, status, askedById: null }, { decision: order.decision, answer: order.answer, typedName: order.typedName, reason: order.reason }, input.deciderId)
  if (problems.length > 0) throw fail(problems, 'The decision is not complete.', 'La decisione non è completa.')
  // The customer pressed an answer some seconds ago and may still take it back: the own word goes first.
  if (await waitingHoldOf(tx, current.id)) refuse({ code: 'HELD', ...inWords(HOLD_REFUSALS.ANSWERING.en, HOLD_REFUSALS.ANSWERING.it) })
  adapterFor(current)
  // The record moved on (a newer revision, decided meanwhile), or its design was changed since: nothing is decided for the party.
  const held = await officeHeldOf(tx, current)
  if (held) refuse(held)
  // owr-ov-a39a48 (BLOCKS A48): the customer's own word (a revised order, a design proof) — passed with the reason the order carries
  // (the route's, or the second person's task's preview); the audit rows of this command keep it (`overridden`).
  await passChecks(tools, decideForChecks(kind), order.override ?? null)

  const answer = order.answer?.trim() ? order.answer.trim() : null
  const typedName = order.typedName.trim()
  const reason = order.reason.trim()
  const { count } = await tx.approvalRequest.updateMany({
    where: { id: current.id, status: 'OPEN', version: current.version },
    data: {
      status: order.decision,
      answer,
      typedName,
      markupFileId: null,
      evidenceFileId: order.evidenceFileId ?? null, // owr-buildc-ns9f (no-stops § 3): the customer's mail or PDF, when one was picked
      ...(input.heard ? { heardFrom: input.heard.from.trim(), heardOn: new Date(`${input.heard.on}T00:00:00.000Z`), heardHow: input.heard.how } : {}),
      answeredAt: now,
      answeredByUserId: null,
      answeredViaLinkId: null,
      decidedForPartyById: input.deciderId,
      decidedForPartyReason: reason,
      answerRequestId: tools.context.requestId,
      answerIpHash: input.evidence?.ipHash ?? null,
      answerUserAgent: input.evidence?.userAgent ?? null,
      version: current.version + 1,
      updatedAt: now,
    },
  })
  if (count !== 1) throw new InvalidStateError('This request changed meanwhile: read it again.', 'Questa richiesta è cambiata nel frattempo: va riletta.')
  if (alone) await markSaidAlone(tx, current.companyId, input.deciderId)
  const revoked = await revokeLinksInCommand(tools, current, input.deciderId)
  // The customer's task is no longer theirs to do (an office "cancel"; the portal reads the decision on the request). A
  // concession's own answer (onAnswered) never comes here: nobody decides a concession for the customer.
  await closeTasksInCommand(tools, { recordType: RECORD, recordId: current.id, sourceKey: sourceKeyOf(current.id), status: 'CANCELLED', doneById: null })
  tools.audit({
    action: 'approvalsOut.decideForParty',
    recordType: RECORD,
    recordId: current.id,
    companyId: current.companyId,
    reason,
    before: { status: 'OPEN' },
    after: { status: order.decision, decidedForPartyById: input.deciderId, grantedById: input.grantedById, typedName, answered: answer !== null, /* owr-buildc-ns9f */ evidenceFileId: order.evidenceFileId ?? null, linksRevoked: revoked.length, ...(input.heard ? { heardFrom: input.heard.from.trim(), heardOn: input.heard.on, heardHow: input.heard.how } : {}), ...(alone ? { alone: true } : {}) },
  })
  tools.emit({ type: 'approval_request.decided_for_party', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, kind, recordType: current.recordType, recordId: current.recordId, partyId: current.partyId, decision: order.decision } })
  const settled = await settleInCommand(tools, current.id)
  return { settled: settled.settled }
}

/** OUR words about a request on its record's thread, in the language of its reader, under the party's own number (never who of us, never one of our series); an internal note where the thread is not the party's. */
export async function tellParty(
  tools: CommandTools,
  request: PartnerRow,
  adapter: RecordAdapter,
  wordsIn: (locale: 'it' | 'en') => readonly string[],
  /** Who hears of the same act by a note of the office. */
  alreadyTold: readonly string[] = [],
): Promise<{ readonly messageId: string; readonly thread: { readonly type: string; readonly id: string }; readonly shared: boolean }> {
  const { tx, now } = tools
  const kind = request.kind as ApprovalKind
  const record = await adapter.read(tx, request.recordId, kind, { partyId: request.partyId, now })
  const { type, id } = record?.thread ?? { type: RECORD, id: request.id }
  const { thread } = await ensureThread(tools, { type, id }, null)
  const locale = localeOf(await theirLocaleOf(tx, request))
  const shared = thread.partyId === request.partyId
  const label = record && shared ? await theirRecordWords(tx, request, record.label) : record?.label
  const company = shared ? await tx.company.findUnique({ where: { id: request.companyId }, select: { legalName: true, tradeName: true } }) : null
  const text = [`${KIND_RULES[kind].name[locale]} · ${label?.[locale] ?? ''}`, ...wordsIn(locale)].join('\n')
  const message = await writeMessage(tools, thread, { direction: shared ? 'OUTBOUND' : 'INTERNAL_NOTE', channel: shared ? 'PORTAL' : 'APP', author: { kind: 'SYSTEM', id: null, name: company ? (company.tradeName ?? company.legalName) : null }, bodyText: cleanBody(text), ...(alreadyTold.length > 0 ? { alreadyTold } : {}) })
  return { messageId: message.id, thread: { type, id }, shared }
}

/** What the party reads of a taken-back answer: why, and what it did. Null: the chat does not say why (the question can hold an amount). */
export const reversalWords = (reason: string | null, effects: readonly ReverseEffect[], locale: 'it' | 'en'): string[] => reversalLines(reason, effects.map((effect) => REVERSE_EFFECT_WORDS[effect][locale]).join(' '), locale)
/** From when on the party is told of one that can be undone. */
export const tellAtOf = (reversedAt: Date): string => toUtcIso(new Date(reversedAt.getTime() + UNDO_NOTICE_WAIT_MS))

// ---- put the party's answer back -------------------------------------------------------------------------------------------

export type ReverseCheck =
  | { readonly ok: true; readonly effects: readonly ReverseEffect[]; readonly words: Words }
  | { readonly ok: false; readonly code: string; readonly words: Words }

const NO_FACTS: RecordReverseFacts = Object.freeze({ sampleKind: null, cut: null, passedGate: false, applied: false, held: null })

/**
 * Whether the party's answer can be put back now and what that does (the record's live facts through its adapter; a
 * counter-offer's from its change request when its adapter says nothing): the domain's verdict first (the party's own word, a
 * cut, a counter carried out), then the record's own hold.
 */
export async function reverseCheckOf(client: Client, adapter: RecordAdapter, row: PartnerRow): Promise<ReverseCheck> {
  const ref = refOf(row)
  const facts = adapter.reverseFacts ? await adapter.reverseFacts(client, ref) : row.kind === 'COUNTER_OFFER' ? await counterReverseFacts(client, row.id) : NO_FACTS
  const verdict = reverseVerdict({ kind: row.kind as ApprovalKind, recordType: row.recordType, sampleKind: facts.sampleKind ?? null, cut: facts.cut, passedGate: facts.passedGate, applied: facts.applied })
  if (!verdict.possible) return { ok: false, code: verdict.code, words: verdict.words }
  if (facts.held) return { ok: false, code: facts.held.code, words: facts.held.words }
  return { ok: true, effects: verdict.effects, words: verdict.words }
}

/** Puts the party's answer back, in the command (the route's at once, or the second person's yes). */
export async function reverseInCommand(
  tools: CommandTools,
  input: { readonly requestId: string; readonly version?: number | undefined; readonly reverserId: string; readonly reason: string; readonly grantedById: string | null; readonly ask: ReverseInput['ask'] },
): Promise<{ readonly effects: readonly ReverseEffect[]; readonly askedAgain: string | null }> {
  const { tx, now } = tools
  const current = await lockRequest(tx, input.requestId, input.version)
  const kind = current.kind as ApprovalKind
  const status = current.status as ApprovalStatus
  const refusal = reverseRefusal({ kind, status, reversedAt: current.reversedAt })
  if (refusal) refuse(refusal)
  const problems = reverseProblems({ kind, status, reversedAt: current.reversedAt }, input.reason)
  if (problems.length > 0) throw fail(problems, 'Say why the answer is put back.', 'Di’ perché la risposta torna indietro.')
  const adapter = adapterFor(current)
  const check = await reverseCheckOf(tx, adapter, current)
  if (!check.ok) refuse({ code: check.code, ...inWords(check.words.en, check.words.it) })
  const reason = input.reason.trim()

  // B-PR-40: the reversal beside the answer first, then the record's own effect (a new date asked again; a sample round back
  // under review and the gate it passed waiting again; a swatch undecided; schema wave 5/5): the database lets a decided round,
  // a decided swatch and a passed gate move back only once their request names its reversal. One command: either both or none.
  const { count } = await tx.approvalRequest.updateMany({
    where: { id: current.id, reversedAt: null, version: current.version },
    data: { reversedAt: now, reversedById: input.reverserId, reverseReason: reason, version: current.version + 1, updatedAt: now },
  })
  if (count !== 1) throw new InvalidStateError('This request changed meanwhile: read it again.', 'Questa richiesta è cambiata nel frattempo: va riletta.')
  const done = adapter.reverse ? await adapter.reverse(tools, refOf(current), { effects: check.effects, actorId: input.reverserId, ask: input.ask }) : null

  // OUR message on the record's thread, in the party's language (never who of us): why, and what it did. The one about an order's design can be undone: then nobody
  // is told for a few seconds, and not at all once it is (./tell-reversal.ts).
  const waits = isOrderDesign(kind, current.recordType)
  const told = waits ? null : await tellParty(tools, current, adapter, (locale) => reversalWords(tellsOfMoney(kind) ? null : reason, check.effects, locale))

  const askedAgain = typeof done?.askedAgain === 'string' ? done.askedAgain : null
  tools.audit({
    action: 'approvalsOut.reverse',
    recordType: RECORD,
    recordId: current.id,
    companyId: current.companyId,
    reason,
    before: { status, reversedAt: null },
    after: { status, reversedAt: toUtcIso(now), reversedById: input.reverserId, grantedById: input.grantedById, effects: [...check.effects], ...(told ? { thread: told.thread, shared: told.shared, messageId: told.messageId } : {}), ...(done ? { done: done as Prisma.InputJsonObject } : {}) },
  })
  tools.emit({ type: 'approval_request.reversed', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, kind, recordType: current.recordType, recordId: current.recordId, partyId: current.partyId, ...(waits ? { tellAt: tellAtOf(now) } : {}) } })
  return { effects: check.effects, askedAgain }
}
