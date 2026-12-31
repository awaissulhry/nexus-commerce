import type { FastifyRequest } from 'fastify'
import type { ApprovalDecision, ApprovalKind, ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { PARTNERS_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { answerWords, decideForChecks, decideForPartyProblems, decideForRefusal, heardProblems, reverseProblems, reverseRefusal, typedNameOf, type Heard } from '@nexus/factory-domain/approvals-out/rules' // owr-ov-a39a48: + decideForChecks
import { APPROVALS_DECIDE } from '@nexus/factory-domain/approvals/permissions'
import { inWords, ConflictError, DomainError, ForbiddenError, NotFoundError, saidAlways } from '@nexus/factory-domain/core/errors'
import { OverrideNeededError, overrideOutcome, type OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-a39a48 (BLOCKS A48)
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { mayOpenPriced, seesPrices } from '@nexus/factory-domain/files/priced' // owr-buildc-ns9f: the money wall on the mail or PDF
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { userAgentOf } from '@nexus/factory-domain/links/evidence'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { isOrderDesign, OVERRIDE_TASK_KIND, overrideChanges, overridePlan, SECOND_PERSON_WORDS, type OverrideOrder, type ReverseEffect } from '@nexus/factory-domain/production-brand/override'
import { tellsOfMoney } from '@nexus/factory-domain/sales/order-log/questions'
import { PRODUCTION_BRAND_OVERRIDE } from '@nexus/factory-domain/production-brand/permissions'
import type { FactoryClient } from '@nexus/factory-db'
import { clientAddressOf } from '../../core/client-address'
import { COMMAND_SETTINGS, runCommand, type CommandSettings, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf, requireContext, type OfficeContext } from '../../core/context'
import { askApproval } from '../approvals/engine'
import { decidersOf } from '../approvals/store'
import { databaseRefusal } from '../approvals/tasks'
import { requireStepUp } from '../auth/office/account'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { passChecks } from '../overrides/overrides' // owr-ov-a39a48 (BLOCKS A48)
import { appClock } from '../portal/tasks/clock' // fix-pr-5
import type { RecordAdapter } from './adapter'
import { pendingOverrideOf, viewAfterOverride } from './office'
import { fourEyesOf, madeOf } from './design-back'
import { decideForPartyInCommand, fail, refuse, reverseCheckOf, reverseInCommand, writesDownAlone, type DecideForOrder } from './override-acts'
import { moneyAnswerHeld, whoAnswersMoney } from './money'
import { adapterOf } from './records'
import { officeHeldOf } from './page'
import { readOfficeRow, RECORD, REQUEST_GONE, type OfficeRow } from './store' // owr-buildc-ns9f: + RECORD
import { dayToSay, groupToday } from '../../core/today'

/**
 * Decide for the customer, and put its answer back (B-PR-30a, B-PR-30b; production plan §3 "Decide for a brand, undo —
 * production.brand.override, step-up; a second person when the brand's switch is on", "No silent decisions … Undo is refused in
 * words when the effect cannot be undone (for example a PP approval after cutting). Not for concessions, revised orders,
 * signatures, proofs."; 08-backend §4.6; lead pick L6; review fixes R-06, R-36; the Owner rule 2026-11-16: "One brand must not be
 * able to see anything related to any other brand. But we, as the production unit, should be able to see it all. And manage it
 * all as well."):
 *
 *   POST /approvals-out/:requestId/decide-for-party {version, decision, answer?, typedName, reason, override?}
 *   POST /approvals-out/:requestId/reverse          {version, reason}
 *        production.brand.override over the request's company AND customer (another customer's request: 404, the words of an
 *        unknown id — the brand wall; a person who sees it without the right: 403), then a fresh step-up (action
 *        production.override), then the refusals in words with their codes (./override-acts.ts), all before anything is written.
 *        With the customer's PortalSettings.overrideFourEyes on, nothing is written on the request: ONE internal BRAND_OVERRIDE
 *        approval is asked (the act on its preview, a role that may override and decide approvals, a fresh step-up for the yes;
 *        never granted by the person who asked for it nor by the person who asked the customer), and the second person's yes
 *        carries it out (platform/approvals/kinds/brand-override.ts). Without it, the act runs at once in this command.
 *        owr-ov-a39a48 (BLOCKS A48; the override kit): a revised order or a design proof is the customer's own word — the office
 *        records the answer the customer gave it (by mail, on a PDF) past the OWN_WORD warning (409 `override/OWN_WORD`, after the
 *        step-up and the refusals), with a reason kept in the history; ONE passChecks in the command that writes the answer (at
 *        once: here; with a second person: in its yes, the override carried on the task's preview) and in the command that asks
 *        the second person. A concession and a signature stay refused (OWN_WORD), as every reversal of the four.
 *   The answer: the request as the office reads it (./office.ts: who decided for the customer, the reversal, the override
 *   waiting), the outcome (DONE, or SECOND_PERSON with its task and words), for a reversal what it did and, when a new date is
 *   asked again, its link ONCE (a customer without a portal answers by it).
 */

type Client = FactoryClient | CommandTx

export interface DecideForBody {
  readonly version: number
  readonly decision: ApprovalDecision
  readonly answer?: string | null | undefined
  readonly typedName: string
  readonly reason: string
  /** owr-ov-a39a48 (BLOCKS A48): OWN_WORD passed with a reason (a revised order or a design proof). */
  readonly override?: OverrideInput | undefined
  /** owr-buildc-ns9f (no-stops § 3): the customer's mail or PDF the answer is recorded from (a file of this request, office only). */
  readonly evidenceFileId?: string | null | undefined
  /** Who at the customer gave the answer, when and how: asked of who asked the customer and is alone. */
  readonly heard?: Heard | undefined
}

export interface ReverseBody {
  readonly version: number
  readonly reason: string
}

const EVIDENCE_WORDS = saidAlways("Add the customer's mail or PDF to this request first, for the office only, and pick it here.", 'Prima aggiungi a questa richiesta l’e-mail o il PDF del cliente, solo per l’ufficio, poi sceglilo qui.') // owr-buildc-ns9f
const NO_RIGHT_WORDS = saidAlways("Deciding for a customer, or putting its answer back, needs the right to override for customers (a production manager's or an admin's).", 'Decidere per un cliente, o annullare la sua risposta, lo può fare un responsabile di produzione o un amministratore.')
const PENDING_WORDS = saidAlways('What we do for the customer on this request waits for a second person already: see it in Today › Approvals.', 'Quello che facciamo per il cliente su questa richiesta aspetta già una seconda persona: guarda in Oggi › Approvazioni.')
const NO_GRANTER_WORDS =
  saidAlways("This customer needs a second person for what we do for them, and no office role may grant it: give a role the right to override for customers and the right to decide approvals (Admin › Roles), or switch the customer's second person off on its limits card.", 'Per questo cliente serve una seconda persona, ma nessun ruolo dell’ufficio può dare il sì: dai a un ruolo i due permessi (Sistema › Ruoli e permessi), oppure togli la seconda persona dai limiti del cliente.')

/** The request the office person may override for its customer: theirs to reach, or 404 (another customer's) / 403 (no right). */
export async function reach(request: FastifyRequest, requestId: string): Promise<{ context: OfficeContext; actor: Actor; row: OfficeRow; adapter: RecordAdapter }> {
  const context = requireContext(request)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const row = isUuid(requestId) ? await request.withClient((client) => readOfficeRow(client, requestId)) : null
  const adapter = row ? adapterOf(row.kind as ApprovalKind, row.recordType) : undefined
  if (!row || !adapter) throw new NotFoundError(REQUEST_GONE)
  const scope = { companyId: row.companyId, partyId: row.partyId }
  if (!can(actor, PRODUCTION_BRAND_OVERRIDE, scope)) {
    // The brand wall: a request of a customer the person does not reach reads as an unknown id (never "another customer's").
    if (!can(actor, PARTNERS_APPROVALS_VIEW, scope)) throw new NotFoundError(REQUEST_GONE)
    throw new ForbiddenError(NO_RIGHT_WORDS)
  }
  return { context, actor, row, adapter }
}

/**
 * owr-buildc-ns9f (no-stops § 3): the customer's mail or PDF a decision for it is recorded from — a stored (AVAILABLE), current file
 * of THIS request (record type ApprovalRequest), for the office only. Said in words before anything is asked or written; the
 * database checks it again (factory_approval_request_guard).
 */
async function evidenceProblem(client: Client, actor: Actor, requestId: string, fileId: string | null | undefined): Promise<string | null> {
  if (fileId === null || fileId === undefined) return null
  if (!isUuid(fileId)) return EVIDENCE_WORDS
  const file = await client.storedFile.findUnique({ where: { id: fileId }, select: { recordType: true, recordId: true, status: true, supersededAt: true, visibility: true, priced: true } })
  const officeOnly = file !== null && file.visibility.length === 1 && file.visibility[0] === 'OFFICE'
  // B-CP-014 (the money wall): a priced file is named only by someone who sees prices (else as an unknown id).
  return file && file.recordType === RECORD && file.recordId === requestId && file.status === 'AVAILABLE' && file.supersededAt === null && officeOnly && mayOpenPriced(file, seesPrices(actor)) ? null : EVIDENCE_WORDS
}

/** A question that can hold an amount is answered in the customer's name, or its answer taken back, only by who reads its words. */
async function readsItsMoney(request: FastifyRequest, actor: Actor, row: OfficeRow): Promise<void> {
  const words = await request.withClient((client) => moneyAnswerHeld(client, actor, row, new Date()))
  if (words) refuse({ code: 'MONEY', ...inWords(words.en, words.it) }, 'forbidden')
}

/** Before anything: a request already waiting for a second person, or changed since the page read it. */
async function notWaiting(request: FastifyRequest, row: OfficeRow, version: number): Promise<void> {
  if (row.version !== version) throw new ConflictError(`This request changed since you read it (now version ${row.version}). Read it again.`, 'Questa richiesta è cambiata nel frattempo: va riletta.')
  if (await request.withClient((client) => pendingOverrideOf(client, row.id))) refuse({ code: 'PENDING', message: PENDING_WORDS })
}

/**
 * The office role that grants an override when no switched-on approval rule names one: a role holding production.brand.override
 * and approvals.decide (the production manager's and the admin's templates; the Owner's role last), the first with someone other
 * than the people asking who may decide over the request's company; else the first such role (it then waits, "nobody else can
 * approve it yet"); none → null.
 */
async function granterRoleOf(tools: CommandTools, row: Pick<OfficeRow, 'id' | 'companyId' | 'partyId' | 'kind' | 'createdById'>, askers: readonly string[]): Promise<string | null> {
  const tenantId = 'tenantId' in tools.context ? tools.context.tenantId : undefined
  if (!tenantId) return null
  const roles = await tools.tx.role.findMany({ where: { audience: 'OFFICE', permissions: { hasEvery: [PRODUCTION_BRAND_OVERRIDE, APPROVALS_DECIDE] } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, key: true } })
  const ordered = [...roles.filter((role) => role.key !== 'owner'), ...roles.filter((role) => role.key === 'owner')]
  // Of a question that can hold an amount: a role with somebody who reads its words.
  const readers = tellsOfMoney(row.kind as ApprovalKind) ? new Set((await whoAnswersMoney(tools.tx, tenantId, row, tools.now)).map((person) => person.id)) : null
  for (const role of ordered) {
    const deciders = await decidersOf(tools.tx, tenantId, { approverRoleId: role.id, approverUserId: null }, { companyId: row.companyId, siteId: null }, askers, tools.now, { recordType: RECORD, recordId: row.id })
    if (deciders.some((person) => readers === null || readers.has(person.id))) return role.id
  }
  return ordered[0]?.id ?? null
}

/** ONE internal BRAND_OVERRIDE approval with the act on its preview, in the route's command; its task's id. */
async function askSecondPerson(tools: CommandTools, row: OfficeRow, askerId: string, order: OverrideOrder): Promise<string> {
  const askers = [askerId, ...(row.createdById ? [row.createdById] : [])]
  const roleId = await granterRoleOf(tools, row, askers)
  const outcome = await askApproval(tools, { kind: OVERRIDE_TASK_KIND, recordId: row.id, requester: { userId: askerId }, note: order.reason, changes: overrideChanges(order), ...(roleId ? { whenNoRule: { approverRoleId: roleId, requireStepUp: true } } : {}) })
  if (!outcome.asked) throw new DomainError('conflict', NO_GRANTER_WORDS, [{ path: 'refusal/NO_APPROVER', message: NO_GRANTER_WORDS }])
  return outcome.taskId
}

const overrideOf = (outcome: 'DONE' | 'SECOND_PERSON', taskId: string | null) => ({ outcome, taskId, words: outcome === 'SECOND_PERSON' ? SECOND_PERSON_WORDS : null })

// ── fix-pr-5: the clock of the act ───────────────────────────────────────────────────────────────────────────────────────────
/**
 * The act written at once runs on the app's clock (platform/portal/tasks/clock appClock, B-W2b-167): the one its step-up was
 * checked on, and the one the customer's own answer (the portal's) and a counter-offer's ask (production/brand-requests) are
 * written on. On the server clock, an answer decided for the customer could read earlier than the counter-offer it answers, and a
 * reversal earlier than the answer it puts back: the database refuses both ("APPROVED with the wrong answer", "reversed only once
 * answered"). A second person's ask stays on the server clock, as the internal approvals engine that decides it.
 */
export const actSettings = (request: FastifyRequest, outcome: 'AT_ONCE' | 'SECOND_PERSON'): CommandSettings => (outcome === 'AT_ONCE' ? { ...COMMAND_SETTINGS, clock: appClock(request.server) } : COMMAND_SETTINGS)
// ── end fix-pr-5 ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// ---- B-PR-30a: decide for the customer ----------------------------------------------------------------------------------------

/** POST /approvals-out/:requestId/decide-for-party. */
export async function decideForParty(request: FastifyRequest, requestId: string, body: DecideForBody, idempotencyKey?: string) {
  const { context, actor, row } = await reach(request, requestId)
  const auth = officeAuthOf(request.server)
  requireStepUp(auth, request)
  const kind = row.kind as ApprovalKind
  const status = row.status as ApprovalStatus
  const alone = await request.withClient((client) => writesDownAlone(client, row, context.actorId))
  const refusal = decideForRefusal({ kind, status, askedById: row.createdById }, context.actorId, alone)
  if (refusal) refuse(refusal, refusal.code === 'OWN_ASK' ? 'forbidden' : 'conflict')
  await readsItsMoney(request, actor, row)
  const problems = decideForPartyProblems({ kind, status, askedById: row.createdById }, { decision: body.decision, answer: body.answer, typedName: body.typedName, reason: body.reason }, context.actorId, alone)
  problems.push(...heardProblems(body.heard, alone, await request.withClient(async (client) => dayToSay(await groupToday(client, appClock(request.server).now()), row.companyId))))
  // owr-buildc-ns9f: the customer's mail or PDF, when one is picked.
  const evidenceWords = await request.withClient((client) => evidenceProblem(client, actor, row.id, body.evidenceFileId))
  if (evidenceWords) problems.push({ path: 'body/evidenceFileId', message: evidenceWords })
  if (problems.length > 0) throw fail(problems, 'The decision is not complete.', 'La decisione non è completa.')
  await notWaiting(request, row, body.version)
  // The record moved on (a newer revision, decided meanwhile): said in words before anything is asked or written.
  const held = await request.withClient((client) => officeHeldOf(client, row))
  if (held) refuse(held)
  // owr-ov-a39a48 (BLOCKS A48): the customer's own word (a revised order, a design proof) — the warning before anything is asked or
  // written; passed with a reason, the override goes with the act (and with a second person's task, to be passed again in its yes).
  const checks = decideForChecks(kind)
  const warned = overrideOutcome(checks, body.override)
  if (warned.refused.length > 0) throw new OverrideNeededError(warned.refused)
  const passed: OverrideInput | null = warned.overridden.length > 0 ? { codes: warned.overridden.map((check) => check.code), reason: body.override!.reason.trim() } : null

  const order: DecideForOrder = { act: 'DECIDE_FOR', decision: body.decision, answer: answerWords(body), typedName: typedNameOf(body), reason: body.reason.trim(), ...(passed ? { override: passed } : {}), ...(body.evidenceFileId ? { evidenceFileId: body.evidenceFileId } : {}) }
  const plan = overridePlan('DECIDE_FOR', await request.withClient((client) => fourEyesOf(client, row.partyId)))
  const evidence = { ipHash: auth.secrets.ipHash(clientAddressOf(request)), userAgent: userAgentOf(request.headers['user-agent']) }
  const { result } = await runCommand(request, { name: 'approvalsOut.decideForParty', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    if (plan.outcome === 'SECOND_PERSON') {
      // owr-ov-a39a48: ONE passChecks in the ask's command (its audit rows keep why); the yes passes it again (decideForPartyInCommand).
      await passChecks(tools, checks, passed)
      return { outcome: 'SECOND_PERSON' as const, taskId: await askSecondPerson(tools, row, context.actorId, order) }
    }
    await decideForPartyInCommand(tools, { requestId, version: body.version, deciderId: context.actorId, order, evidence, grantedById: null, heard: body.heard ?? null })
    return { outcome: 'DONE' as const, taskId: null }
  }, actSettings(request, plan.outcome)).catch(databaseRefusal)
  return { ...(await viewAfterOverride(request, requestId)), override: overrideOf(result.outcome, result.taskId) }
}

// ---- B-PR-30b: put the customer's answer back -------------------------------------------------------------------------------

/** POST /approvals-out/:requestId/reverse. */
export async function reverseAnswer(request: FastifyRequest, requestId: string, body: ReverseBody, idempotencyKey?: string) {
  const { context, actor, row, adapter } = await reach(request, requestId)
  const auth = officeAuthOf(request.server)
  requireStepUp(auth, request)
  const kind = row.kind as ApprovalKind
  const status = row.status as ApprovalStatus
  const refusal = reverseRefusal({ kind, status, reversedAt: row.reversedAt })
  if (refusal) refuse(refusal)
  await readsItsMoney(request, actor, row)
  const problems = reverseProblems({ kind, status, reversedAt: row.reversedAt }, body.reason)
  if (problems.length > 0) throw fail(problems, 'Say why the answer is put back.', 'Di’ perché la risposta torna indietro.')
  await notWaiting(request, row, body.version)
  // What it would do to the record, or why it cannot be put back any more (a cut, a counter carried out, the record keeps it).
  const check = await request.withClient((client) => reverseCheckOf(client, adapter, row))
  if (!check.ok) refuse({ code: check.code, ...inWords(check.words.en, check.words.it) })

  const order: OverrideOrder = { act: 'REVERSE', reason: body.reason.trim() }
  const plan = overridePlan('REVERSE', await request.withClient((client) => fourEyesOf(client, row.partyId)))
  // A new date asked again: its link's token minted here, outside the command (its URL handed once, never kept in the receipt).
  const askAgain = plan.outcome === 'AT_ONCE' && check.effects.includes('ASK_AGAIN')
  const linkId = newId()
  const token = askAgain ? mintLinkToken({ tenantId: context.tenantId, partyId: row.partyId, linkId }) : null
  const ask = token ? { requestId: newId(), linkId, tokenHash: linkTokenHash(token.value) } : null
  const { result, replayed } = await runCommand(request, { name: 'approvalsOut.reverse', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    if (plan.outcome === 'SECOND_PERSON') return { outcome: 'SECOND_PERSON' as const, taskId: await askSecondPerson(tools, row, context.actorId, order), effects: [] as ReverseEffect[], askedAgain: null }
    const done = await reverseInCommand(tools, { requestId, version: body.version, reverserId: context.actorId, reason: order.reason, grantedById: null, ask })
    return { outcome: 'DONE' as const, taskId: null, effects: [...done.effects], askedAgain: done.askedAgain }
  }, actSettings(request, plan.outcome)).catch(databaseRefusal)
  const asked = result.askedAgain ? { requestId: result.askedAgain, url: !replayed && token && ask?.requestId === result.askedAgain ? auth.link('/l', token.value) : null } : null
  // What was made with the design of an order by now: a colleague may have printed since the person looked.
  const made = result.outcome === 'DONE' && isOrderDesign(kind, row.recordType) ? await request.withClient((client) => madeOf(client, row)) : null
  return { ...(await viewAfterOverride(request, requestId)), override: overrideOf(result.outcome, result.taskId), effects: result.effects, asked, made }
}
