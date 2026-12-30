import { chooseRules } from '@nexus/factory-domain/approvals/rules'
import { inWords, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { markMoney } from '@nexus/factory-domain/money/marked'
import {
  checkWords,
  creditFacts,
  CREDIT_OVERRIDE_FIELDS,
  creditResult,
  exposureOf,
  findingsOf,
  heldWords,
  HOLDING_STEPS,
  ORDER_STEPS, // B-OO-003
  OVERRIDE_CHANGES,
  refusedWords,
  type CreditFinding,
  type CreditReading,
  type CreditResult,
  type CreditStep,
} from '@nexus/factory-domain/sales/credit/credit'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { countOf, newPieces } from '@nexus/factory-domain/shipping/holds/covers'
import { askApproval, recheck, taskInCommand, withdrawPending } from '../../../platform/approvals/engine'
import { decidersOf } from '../../../platform/approvals/store'
import { noIsPastInCommand, piecesOn, readCovers, yesEndsInCommand } from './covers'
import { readCredit, type Reader } from './reading'
import { seesPrices } from './access'

/**
 * The credit check of a step (B-W2b-304; SAL-148, SAL-237, SAL-241, SAL-244), inside the step's own command: ONE
 * CreditCheck row with what it saw (factory-db, append-only), its result and words, the audit row and
 * credit_check.recorded. No limit set: no check, no row (as before).
 *
 *   planCredit(db, …)                 the reading and the result; HOLD only at a step that may hold and only when a
 *                                     CREDIT_OVERRIDE approval rule of the company (switched on, in force) holds on the
 *                                     check's facts — the company's "hold or warn" (factory-domain sales/credit)
 *   writeCheck(tools, plan, record)   the row (an override names the HOLD and the approved request)
 *   askOverride(tools, checkId, …)    the CREDIT_OVERRIDE request for a yes about a HOLD check (platform/approvals)
 *
 *   quoteCreditInCommand              the quote being sent: PASS or WARN (a quote never holds)
 *   planOrderCredit / recordOrderCredit
 *                                     an order being made (typed, from an accepted quote, a portal request, the API): the
 *                                     plan BEFORE the order row (a HOLD makes it PENDING_APPROVAL: nothing moves into that
 *                                     state later), the row and the request after it
 *   creditGateInCommand               a work order's release, a shipment leaving: PASS/WARN written and the step goes
 *                                     on; a HOLD stops the step with 409 in words (CreditHeldError) and is written after
 *                                     the rollback by withCreditHolds (with its request), as compliance gates write
 *                                     their refusals; a HOLD already waiting for a yes stops it without a new row; an
 *                                     override of the last HOLD lets it through
 *                                     (a shipment whose last yes was answered with no: it stops with who said no and why,
 *                                     and nothing is asked by itself)
 *   creditWaitInCommand               the same for a step that waits alone while the rest of its command stands: the HOLD
 *                                     and its request are written in that command
 *   askCreditAgainInCommand           "Ask again" after a no: a new HOLD with what it sees now, and its request with a word
 *   askCreditForInCommand             the app asks in somebody's name, when who may say yes stands before goods nobody asked for (./yes.ts)
 *   standingYes                       the yes that lets a record through now (of a shipment also what was added to it, or split from it)
 *   holdCreditAgainInCommand          a yes taken back by who said it: a new HOLD, with nothing asked
 *   creditAllowsInCommand             the credit lets the goods go by itself again (a payment, a higher limit): the check says so, and the yes
 *                                     that was asked is needed no more
 */

export interface CreditPlan {
  readonly step: CreditStep
  readonly partyId: string
  readonly companyId: string
  readonly customerCode: string
  readonly reading: CreditReading
  readonly findings: readonly CreditFinding[]
  readonly result: CreditResult
  readonly words: string
  /** The rule that would decide a yes (null: none matched, or every matching one names the person asking). */
  readonly approver: { readonly ruleId: string; readonly roleId: string | null; readonly userId: string | null; /** The yes needs a fresh code. */ readonly signed: boolean } | null
}

export interface PlanInput {
  readonly step: CreditStep
  readonly partyId: string
  readonly companyId: string
  /** The amount checked when it is not counted yet, in its currency (counted only in the limit's currency). */
  readonly subject?: { readonly amount: number; readonly currency: string } | null
  readonly exclude?: readonly string[]
  readonly now: Date
  /** The people asking (the person acting): a rule naming one of them never decides. */
  readonly askers: readonly string[]
}

/** The credit rules of the company (kind CREDIT_OVERRIDE) that are switched on: the ones a check may hold by. */
async function overrideRules(db: Reader, companyId: string) {
  return db.approvalRule.findMany({
    where: { kind: 'CREDIT_OVERRIDE', active: true, OR: [{ companyId: null }, { companyId }] },
    select: { id: true, companyId: true, sequence: true, createdAt: true, active: true, effectiveFrom: true, condition: true, approverRoleId: true, approverUserId: true, requireStepUp: true },
  })
}

/** The check a step would write now, or null when the customer has no limit with the company (no check). */
export async function planCredit(db: Reader, input: PlanInput): Promise<CreditPlan | null> {
  const probe = await readCredit(db, { partyId: input.partyId, companyId: input.companyId, exclude: input.exclude ?? [], now: input.now })
  if (!probe) return null
  const subject = input.subject && input.subject.currency === probe.currency ? input.subject.amount : 0
  const reading: CreditReading = { currency: probe.currency, openOrders: probe.openOrders, openInvoices: probe.openInvoices, overdue: probe.overdue, subject, limit: probe.limit, onHold: probe.onHold }
  const party = await db.party.findUnique({ where: { id: input.partyId }, select: { code: true } })
  const customerCode = party?.code ?? ''
  const findings = findingsOf(reading)
  let rulesHold = false
  let approver: CreditPlan['approver'] = null
  if (findings.length > 0 && HOLDING_STEPS.includes(input.step)) {
    const choice = chooseRules(await overrideRules(db, input.companyId), { companyId: input.companyId, facts: creditFacts(reading, input.step, customerCode), askers: input.askers }, CREDIT_OVERRIDE_FIELDS, input.now)
    rulesHold = choice.matched.length > 0
    approver = choice.deciding ? { ruleId: choice.deciding.id, roleId: choice.deciding.approverRoleId, userId: choice.deciding.approverUserId, signed: choice.deciding.requireStepUp } : null
  }
  const result = creditResult(reading, input.step, rulesHold)
  return { step: input.step, partyId: input.partyId, companyId: input.companyId, customerCode, reading, findings, result, words: checkWords(findings, result), approver }
}

export interface CheckRecord {
  readonly recordType: string
  readonly recordId: string
}

const writerOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/**
 * When the check happened: the command's time, unless that clock runs more than a minute ahead of the database's (a
 * command on an app clock a test moves on: the …_guards refuse a check "in the future"), then the database's. An override
 * keeps the command's time: it must not be before the yes its command wrote.
 */
async function checkedAtOf(tools: CommandTools, override: boolean): Promise<Date> {
  if (override) return tools.now
  const [row] = await tools.tx.$queryRaw<{ now: Date }[]>`SELECT now() AS now`
  return row && tools.now.getTime() > row.now.getTime() + 60_000 ? row.now : tools.now
}

/** Writes one CreditCheck (the step's, or an override's), its audit row and credit_check.recorded; the row's id. */
export async function writeCheck(tools: CommandTools, plan: CreditPlan, record: CheckRecord, override: { readonly checkId: string; readonly taskId: string } | null = null): Promise<string> {
  const id = newId()
  const { reading } = plan
  const exposure = exposureOf(reading)
  const words = override ? checkWords(plan.findings, plan.result, 'en', true) : plan.words
  const checkedAt = await checkedAtOf(tools, override !== null)
  await tools.tx.creditCheck.create({
    data: {
      id,
      companyId: plan.companyId,
      partyId: plan.partyId,
      step: plan.step,
      recordType: record.recordType,
      recordId: record.recordId,
      currency: reading.currency,
      openOrdersAmount: reading.openOrders,
      openInvoicesAmount: reading.openInvoices,
      overdueAmount: reading.overdue,
      subjectAmount: reading.subject,
      exposureAmount: exposure,
      limitAmount: reading.limit,
      onHold: reading.onHold,
      result: plan.result,
      words,
      overridesCheckId: override?.checkId ?? null,
      overrideTaskId: override?.taskId ?? null,
      checkedAt,
      requestId: tools.context.requestId,
      createdAt: tools.now,
      createdById: writerOf(tools),
    },
    select: { id: true },
  })
  tools.audit({
    action: override ? 'credit.override' : 'credit.check',
    recordType: record.recordType,
    recordId: record.recordId,
    companyId: plan.companyId,
    after: {
      creditCheckId: id,
      partyId: plan.partyId,
      step: plan.step,
      result: plan.result,
      findings: [...plan.findings],
      currency: reading.currency,
      openOrders: markMoney('price', reading.openOrders),
      openInvoices: markMoney('price', reading.openInvoices),
      overdue: markMoney('price', reading.overdue),
      subject: markMoney('price', reading.subject),
      exposure: markMoney('price', exposure),
      limit: markMoney('price', reading.limit),
      onHold: reading.onHold,
      overridesCheckId: override?.checkId ?? null,
      overrideTaskId: override?.taskId ?? null,
    },
  })
  tools.emit({
    type: 'credit_check.recorded',
    subject: id,
    companyId: plan.companyId,
    payload: { checkId: id, partyId: plan.partyId, step: plan.step, recordType: record.recordType, recordId: record.recordId, result: plan.result, overridesCheckId: override?.checkId ?? null },
  })
  return id
}

export type AskOutcome = { readonly asked: true; readonly taskId: string } | { readonly asked: false; readonly why: 'NO_RULE' | 'NO_APPROVER' | 'NO_REQUESTER' }

/**
 * The CREDIT_OVERRIDE request for a yes about a HOLD check, asked by `requesterId` (the person whose step was held) and
 * written by the person acting. No rule switched on any more, or every matching rule names a person asking: nothing asked
 * (the hold stays; another person may ask).
 */
export async function askOverride(tools: CommandTools, checkId: string, requesterId: string | null, plan: Pick<CreditPlan, 'approver'>, note: string | null = null): Promise<AskOutcome> {
  if (requesterId === null) return { asked: false, why: 'NO_REQUESTER' }
  if (plan.approver === null) return { asked: false, why: 'NO_APPROVER' }
  const outcome = await askApproval(tools, { kind: 'CREDIT_OVERRIDE', recordId: checkId, requester: { userId: requesterId }, note, changes: OVERRIDE_CHANGES })
  return outcome.asked ? { asked: true, taskId: outcome.taskId } : { asked: false, why: 'NO_RULE' }
}

const actorOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

// ---- the quote ------------------------------------------------------------------------------------------------------------

/** The quote being sent (SAL-148): one check of its version (PASS or WARN: a quote never holds); null without a limit. */
export async function quoteCreditInCommand(tools: CommandTools, versionId: string): Promise<string | null> {
  const version = await tools.tx.quoteVersion.findUnique({ where: { id: versionId }, select: { id: true, partyId: true, grossAmount: true, currency: true, quote: { select: { companyId: true } } } })
  if (!version) return null
  const plan = await planCredit(tools.tx, { step: 'QUOTE', partyId: version.partyId, companyId: version.quote.companyId, subject: { amount: version.grossAmount, currency: version.currency }, now: tools.now, askers: [] })
  return plan ? writeCheck(tools, plan, { recordType: 'QuoteVersion', recordId: version.id }) : null
}

// ---- an order being made --------------------------------------------------------------------------------------------------

export type OrderStep = Extract<CreditStep, 'ORDER' | 'PORTAL' | 'API'>

/** The check of an order being made, BEFORE its row: `status` is what the order is made with. */
export async function planOrderCredit(tools: CommandTools, input: { readonly step: OrderStep; readonly partyId: string; readonly companyId: string; readonly grossAmount: number; readonly currency: string }): Promise<{ plan: CreditPlan | null; status: 'CONFIRMED' | 'PENDING_APPROVAL' }> {
  const actor = actorOf(tools)
  const plan = await planCredit(tools.tx, { step: input.step, partyId: input.partyId, companyId: input.companyId, subject: { amount: input.grossAmount, currency: input.currency }, now: tools.now, askers: actor ? [actor] : [] })
  return { plan, status: plan?.result === 'HOLD' ? 'PENDING_APPROVAL' : 'CONFIRMED' }
}

/** After the order row: the check (and on a HOLD the request for a yes, asked by the person making it). */
export async function recordOrderCredit(tools: CommandTools, plan: CreditPlan | null, orderId: string, requesterId: string | null = actorOf(tools)): Promise<{ checkId: string; result: CreditResult; ask: AskOutcome | null } | null> {
  if (!plan) return null
  const checkId = await writeCheck(tools, plan, { recordType: 'SalesOrder', recordId: orderId })
  const ask = plan.result === 'HOLD' ? await askOverride(tools, checkId, requesterId, plan) : null
  return { checkId, result: plan.result, ask }
}

// ---- a release, a shipment: the gate ---------------------------------------------------------------------------------------

/** A HOLD found in a step's command, written (with its request) after the step rolled back. */
export interface PendingHold {
  readonly plan: CreditPlan
  readonly record: CheckRecord
}

/** The step held for credit: 409 in words; `creditHolds` are written after the rollback (withCreditHolds). */
export class CreditHeldError extends DomainError {
  override name = 'CreditHeldError'
  constructor(
    message: string,
    readonly creditHolds: readonly PendingHold[],
    /** The yes is asked (by this step, or by one before it). A page says so in its reader's own words, by the path. */
    asked = false,
    /** Somebody said no: who and why, for the page to say; it is asked again only by a press of its own. */
    no: CreditNo | null = null,
  ) {
    super('conflict', message, [no ? { path: 'credit/NO', message: no.en, words: no } : { path: asked ? 'credit/ASKED' : 'credit', message }])
  }
}

/** Who said no and why, in both languages. */
export type CreditNo = { readonly en: string; readonly it: string }

/**
 * The no that stands on a held record: the newest yes asked about it was refused (null: none was, or it was asked again since). A check made again
 * with nobody to ask leaves the no as it is. Its reason may name an amount: only with the price right.
 */
export async function noOn(db: Reader, reader: RequestContext, input: Pick<GateInput, 'step' | 'recordType' | 'recordId'>, partyId: string): Promise<CreditNo | null> {
  const checks = await db.creditCheck.findMany({ where: { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId, result: 'HOLD' }, select: { id: true } })
  const COLUMNS = { status: true, decidedById: true, rejectReason: true, requestedAt: true, decidedAt: true } as const
  // After a yes, or a check that let it through, an old no is past.
  const newest = await newestCheck(db, { ...input, partyId })
  const own = newest && !newest.held ? null : await db.approvalTask.findFirst({ where: { kind: 'CREDIT_OVERRIDE', recordType: 'CreditCheck', recordId: { in: checks.map((check) => check.id) } }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: COLUMNS })
  // Pieces that came from another shipment bring the no along that was said there, until somebody asks here.
  const cameWith = input.recordType === 'Shipment' ? (await readCovers(db, input.recordId)).no : null
  const along = cameWith ? await db.approvalTask.findUnique({ where: { id: cameWith }, select: COLUMNS }) : null
  const last = along?.decidedAt && (!own || along.decidedAt > own.requestedAt) ? along : own
  if (last?.status !== 'REJECTED') return null
  const by = last.decidedById ? ((await db.user.findUnique({ where: { id: last.decidedById }, select: { displayName: true } }))?.displayName ?? null) : null
  const mayReadWhy = reader.audience === 'office' && seesPrices(reader)
  return refusedWords({ by, why: mayReadWhy ? last.rejectReason : null })
}

/** The newest check of a record at a step for a customer, and whether a yes is asked on it. */
export async function newestCheck(db: Reader, input: { readonly step: CreditStep; readonly recordType: string; readonly recordId: string; readonly partyId?: string }) {
  const check = await db.creditCheck.findFirst({
    where: { step: input.step, recordType: input.recordType, recordId: input.recordId, ...(input.partyId ? { partyId: input.partyId } : {}) },
    orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, partyId: true, companyId: true, result: true, overridesCheckId: true, checkedAt: true, words: true },
  })
  if (!check) return null
  const pending = check.result === 'HOLD' && check.overridesCheckId === null ? await db.approvalTask.findFirst({ where: { kind: 'CREDIT_OVERRIDE', recordType: 'CreditCheck', recordId: check.id, status: 'PENDING' }, select: { id: true } }) : null
  return { ...check, held: check.result === 'HOLD' && check.overridesCheckId === null, pendingTaskId: pending?.id ?? null }
}

/**
 * The yes that lets a record through now, or null: the newest check when it is an override. Of a shipment the yes counts for the pieces it was said
 * to (./covers.ts): not while others wait that somebody added since, and again once they are off; and it goes along to a part that is split off.
 * `checkId`: the override check; `byId`: who said it.
 */
export async function standingYes(db: Reader, input: { readonly step: CreditStep; readonly recordType: string; readonly recordId: string; readonly partyId?: string }): Promise<{ readonly checkId: string | null; readonly byId: string | null } | null> {
  if (input.recordType !== 'Shipment') {
    const last = await newestCheck(db, input)
    return last?.overridesCheckId ? { checkId: last.id, byId: null } : null
  }
  const covers = await readCovers(db, input.recordId)
  if (!covers.yes || countOf(newPieces(await piecesOn(db, input.recordId), covers)) > 0) return null
  return { checkId: covers.yes.checkId, byId: covers.yes.by }
}

// ── B-OO-003 (order overview N3): the order's standing credit hold, here beside newestCheck (moved from orders-depth/approval.ts, which
// imports orders/moves.ts: the cancel reads it with no import cycle) ──────────────────────────────────────────────────────────────
/** The order's credit HOLD that still stands (its newest ORDER / PORTAL / API check, no override row), or null. */
export async function creditHoldOf(db: Reader, orderId: string): Promise<{ checkId: string; pendingTaskId: string | null } | null> {
  const step = (await db.creditCheck.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, step: { in: [...ORDER_STEPS] } }, orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }], select: { step: true } }))?.step
  if (!step) return null
  const last = await newestCheck(db, { step: step as CreditStep, recordType: 'SalesOrder', recordId: orderId })
  return last?.held ? { checkId: last.id, pendingTaskId: last.pendingTaskId } : null
}
// ── end B-OO-003 ──

export interface GateInput {
  readonly step: Extract<CreditStep, 'RELEASE' | 'SHIPMENT'>
  readonly recordType: 'WorkOrder' | 'Shipment'
  readonly recordId: string
  /** The record in words ("Work order WO-0012", "Shipment SH-0004"). */
  readonly label: string
  readonly companyId: string
  /** The customers whose orders the record makes or ships. */
  readonly partyIds: readonly string[]
}

/**
 * The plan of a release or a shipment. Of a shipment nobody is named as who decides when nobody could: the only one who may say yes put the goods
 * there, or asks for them. So no question is written down that nobody can answer, and the page never says that one is asked.
 */
async function planGate(tools: CommandTools, input: GateInput, partyId: string, askers: readonly string[]): Promise<CreditPlan | null> {
  const plan = await planCredit(tools.tx, { step: input.step, partyId, companyId: input.companyId, now: tools.now, askers })
  if (input.recordType !== 'Shipment' || plan?.result !== 'HOLD' || !plan.approver || !('tenantId' in tools.context)) return plan
  const place = await tools.tx.shipment.findUniqueOrThrow({ where: { id: input.recordId }, select: { siteId: true } })
  const { since } = await readCovers(tools.tx, input.recordId)
  const others = await decidersOf(tools.tx, tools.context.tenantId, { approverRoleId: plan.approver.roleId, approverUserId: plan.approver.userId }, { companyId: input.companyId, siteId: place.siteId }, [...askers, ...since], tools.now, { partyId })
  return others.length > 0 ? plan : { ...plan, approver: null }
}

/** What a refusal names. How a customer pays is not for everybody who packs or sends: they read that it is held for credit. */
const toldOf = (tools: CommandTools, input: GateInput, plan: CreditPlan): readonly CreditFinding[] | null =>
  input.recordType !== 'Shipment' || (tools.context.audience === 'office' && seesPrices(tools.context)) ? plan.findings : null

/** The gate of a release or a shipment, inside its command (see the file's head). */
export async function creditGateInCommand(tools: CommandTools, input: GateInput): Promise<void> {
  const actor = actorOf(tools)
  const pending: PendingHold[] = []
  const waiting: string[] = []
  let no: CreditNo | null = null
  for (const partyId of [...new Set(input.partyIds)].sort()) {
    const plan = await planGate(tools, input, partyId, actor ? [actor] : [])
    // No limit (any more): no check, as before.
    if (!plan) continue
    const last = await newestCheck(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
    // A yes that stands lets it through.
    if (await standingYes(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })) continue
    if (plan.result !== 'HOLD') {
      await writeCheck(tools, plan, { recordType: input.recordType, recordId: input.recordId })
      // The customer paid, or the limit was raised: the yes asked on the last HOLD is no longer needed.
      if (last?.held && last.pendingTaskId) await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: last.id, byId: actor, words: 'Checked again: within what the company lets through.' })
      continue
    }
    // A HOLD already waiting for a yes stops it again, without a new row.
    if (last?.held && last.pendingTaskId) {
      waiting.push(heldWords(input.label, toldOf(tools, input, plan), 'ASKED'))
      continue
    }
    // Goods somebody said no to: said again with who and why, and asked again only by a press of its own (askCreditAgainInCommand).
    const refused = input.step === 'SHIPMENT' ? await noOn(tools.tx, tools.context, input, partyId) : null
    if (refused) {
      no = refused
      continue
    }
    pending.push({ plan, record: { recordType: input.recordType, recordId: input.recordId } })
  }
  if (no) throw new CreditHeldError(`${input.label}: ${no.en}`, pending, false, no)
  if (pending.length === 0 && waiting.length === 0) return
  const asks = (hold: PendingHold) => hold.plan.approver !== null && actor !== null
  const words = [...pending.map((hold) => heldWords(input.label, toldOf(tools, input, hold.plan), asks(hold) ? 'ASKED' : 'TO_ASK')), ...waiting]
  throw new CreditHeldError([...new Set(words)].join(' '), pending, pending.every(asks))
}

/**
 * The same question for a step that WAITS instead of stopping the whole command (goods packed now that would leave with the same press):
 * a HOLD is written with its request in this command, and the caller leaves that step out. null: nothing holds it; the step's own gate
 * writes the check then.
 */
export async function creditWaitInCommand(tools: CommandTools, input: GateInput): Promise<{ readonly asked: boolean; readonly words: string; readonly no: CreditNo | null } | null> {
  const actor = actorOf(tools)
  const held: { readonly asked: boolean; readonly words: string; readonly no: CreditNo | null }[] = []
  for (const partyId of [...new Set(input.partyIds)].sort()) {
    const plan = await planGate(tools, input, partyId, actor ? [actor] : [])
    if (!plan || plan.result !== 'HOLD') continue
    const last = await newestCheck(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
    if (await standingYes(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })) continue
    let asked = last?.held === true && last.pendingTaskId !== null
    const no = !asked ? await noOn(tools.tx, tools.context, input, partyId) : null
    if (!asked && !no) {
      const checkId = await writeCheck(tools, plan, { recordType: input.recordType, recordId: input.recordId })
      asked = (await askOverride(tools, checkId, actor, plan)).asked
    }
    held.push({ asked, words: no ? `${input.label}: ${no.en}` : heldWords(input.label, toldOf(tools, input, plan), asked ? 'ASKED' : 'TO_ASK'), no })
  }
  return held.length === 0 ? null : { asked: held.every((entry) => entry.asked), words: held.map((entry) => entry.words).join(' '), no: held.find((entry) => entry.no)?.no ?? null }
}

/** ASKED: a new yes is asked. WAITS: one is asked already. FREE: nothing holds it any more. */
export type AskedAgain = 'ASKED' | 'WAITS' | 'FREE'

/**
 * "Ask again", a press of its own with a word to who decides (the first time, about goods that are only planned, without one): a new HOLD with what
 * the check sees now and its request, asked by the person who presses. 409 when no rule names anybody else who may say yes: the no stands as it is.
 */
export async function askCreditAgainInCommand(tools: CommandTools, input: GateInput, note: string | null): Promise<AskedAgain> {
  const actor = actorOf(tools)
  let answer: AskedAgain = 'FREE'
  for (const partyId of [...new Set(input.partyIds)].sort()) {
    const plan = await planGate(tools, input, partyId, actor ? [actor] : [])
    if (!plan || plan.result !== 'HOLD') continue
    const last = await newestCheck(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
    if (await standingYes(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })) continue
    if (last?.held && last.pendingTaskId) {
      if (answer === 'FREE') answer = 'WAITS'
      continue
    }
    if (note === null && (await noOn(tools.tx, tools.context, input, partyId))) throw new ValidationError('Say in a word why it is asked again.', [{ path: 'body/note', ...inWords('Say in a word why it is asked again.', 'Scrivi in due parole perché lo chiedi di nuovo.') }])
    const checkId = await writeCheck(tools, plan, { recordType: input.recordType, recordId: input.recordId })
    const { asked } = await askOverride(tools, checkId, actor, plan, note)
    if (!asked) {
      const message = `${heldWords(input.label, toldOf(tools, input, plan), 'TO_ASK')} Nobody else may say yes: an administrator names somebody in the approval rules.`
      throw new DomainError('conflict', message, [{ path: 'credit/NOBODY', message }])
    }
    answer = 'ASKED'
  }
  return answer
}

/**
 * The app asks for a yes in somebody's name, inside its own command: who may say yes stands before goods that wait and nobody asked for (or whose
 * last yes was answered with no, or was asked about goods that changed since). null: nothing holds them any more, or nobody else may say it.
 */
export async function askCreditForInCommand(tools: CommandTools, input: GateInput, requesterId: string, note: string): Promise<string | null> {
  const partyId = input.partyIds[0]!
  const plan = await planGate(tools, input, partyId, [requesterId])
  if (plan?.result !== 'HOLD') return null
  const last = await newestCheck(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
  if (await standingYes(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })) return null
  // Somebody asked in this very moment (a colleague, or another person who may say yes): that question is the one to answer.
  const waiting = last?.pendingTaskId ? await taskInCommand(tools.tx, last.pendingTaskId) : null
  if (waiting && (await recheck(tools.tx, waiting)).state === 'CURRENT') return waiting.id
  if (last?.pendingTaskId) await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: last.id, byId: null, words: 'Asked again: the goods changed since.' })
  const checkId = await writeCheck(tools, plan, { recordType: input.recordType, recordId: input.recordId })
  const outcome = await askOverride(tools, checkId, requesterId, plan, note)
  return outcome.asked ? outcome.taskId : null
}

/** More goods were put to a question that waits: it is asked anew about all of them (the word of who asked before was theirs, about fewer). Nobody else to answer it: none waits. */
export async function askAnewInCommand(tools: CommandTools, input: GateInput, requesterId: string): Promise<void> {
  const partyId = input.partyIds[0]!
  const last = await newestCheck(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
  if (!last?.pendingTaskId) return
  await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: last.id, byId: null, words: 'More goods were put on it since: asked anew.' })
  const plan = await planGate(tools, input, partyId, [requesterId])
  if (plan?.result !== 'HOLD') return
  await askOverride(tools, await writeCheck(tools, plan, { recordType: input.recordType, recordId: input.recordId }), requesterId, plan)
}

/** A yes is taken back: the credit is checked anew, so that the yes is not the last word any more. false: it lets the goods go by itself now. */
export async function holdCreditAgainInCommand(tools: CommandTools, input: GateInput): Promise<boolean> {
  const plan = await planCredit(tools.tx, { step: input.step, partyId: input.partyIds[0]!, companyId: input.companyId, now: tools.now, askers: [] })
  if (plan?.result !== 'HOLD') return false
  await writeCheck(tools, plan, { recordType: input.recordType, recordId: input.recordId })
  if (input.recordType === 'Shipment') await yesEndsInCommand(tools, input.recordId)
  return true
}

/** The credit lets the goods go by itself again: said by a check of its own, so that an old no is past, and the yes that was asked is needed no more. */
export async function creditAllowsInCommand(tools: CommandTools, input: GateInput, /** Also over a yes: what was added after it goes by the credit alone, and the yes is past. */ anew = false): Promise<void> {
  for (const partyId of [...new Set(input.partyIds)].sort()) {
    const last = await newestCheck(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
    const past = last?.held === true || anew
    if (!past && input.recordType !== 'Shipment') continue
    const plan = await planCredit(tools.tx, { step: input.step, partyId, companyId: input.companyId, now: tools.now, askers: [] })
    if (plan?.result === 'HOLD') continue
    // Also a no that came along with goods which were never checked here.
    if (input.recordType === 'Shipment') await (past ? yesEndsInCommand : noIsPastInCommand)(tools, input.recordId)
    if (!past) continue
    if (plan) await writeCheck(tools, plan, { recordType: input.recordType, recordId: input.recordId })
    if (last?.pendingTaskId) await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: last.id, byId: null, words: 'Checked again: within what the company lets through.' })
  }
}

/** Inside a command that ends the record (a shipment cancelled): the yes that was asked for it is asked no more. Answers how many were withdrawn. */
export async function withdrawCreditAsk(tools: CommandTools, input: Pick<GateInput, 'step' | 'recordType' | 'recordId' | 'partyIds'>, words: string): Promise<number> {
  let count = 0
  for (const partyId of [...new Set(input.partyIds)].sort()) {
    const last = await newestCheck(tools.tx, { step: input.step, recordType: input.recordType, recordId: input.recordId, partyId })
    if (last?.held && last.pendingTaskId) count += await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: last.id, byId: actorOf(tools), words })
  }
  return count
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/

/**
 * Runs a step that may be held for credit: the HOLDs its CreditHeldError carries are written after it rolled back, in
 * one command as the person (each with its request for a yes), then the error goes on unchanged. A resent step (its
 * Idempotency-Key) writes them once. A HOLD that is already written and waiting meanwhile is not written twice.
 */
export async function withCreditHolds<T>(caller: CommandCaller, idempotencyKey: string | null | undefined, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const holds = error instanceof CreditHeldError ? error.creditHolds : []
    if (holds.length > 0) await recordHolds(caller, holds, idempotencyKey)
    throw error
  }
}

/** Writes the HOLDs of a held step (each with its request), one command as the person; never throws (a failure is logged). */
async function recordHolds(caller: CommandCaller, holds: readonly PendingHold[], idempotencyKey: string | null | undefined): Promise<void> {
  const derived = idempotencyKey ? `credit:${idempotencyKey}`.slice(0, 128) : null
  try {
    await command(caller, { name: 'credit.recordHold', idempotencyKey: derived && KEY.test(derived) ? derived : null, input: holds.map((hold) => ({ step: hold.plan.step, partyId: hold.plan.partyId, ...hold.record })) }, async (tools) => {
      let written = 0
      for (const hold of holds) {
        const last = await newestCheck(tools.tx, { step: hold.plan.step, recordType: hold.record.recordType, recordId: hold.record.recordId, partyId: hold.plan.partyId })
        if (last?.held && last.pendingTaskId) continue
        const checkId = await writeCheck(tools, hold.plan, hold.record)
        await askOverride(tools, checkId, actorOf(tools), hold.plan)
        written++
      }
      if (written === 0) tools.audit({ action: 'credit.check', recordType: holds[0]!.record.recordType, recordId: holds[0]!.record.recordId, companyId: holds[0]!.plan.companyId, after: { skipped: true, reason: 'a HOLD of this record waits for a yes already' } })
      return { written }
    })
  } catch (error) {
    ;(caller as { log?: { warn?: (object: unknown, message: string) => void } }).log?.warn?.({ err: error }, 'credit: a hold could not be recorded')
  }
}
