/**
 * FBA v3 FB-13 — the exceptions of the proposed sends (boards F35 cards, F36 window, F43 phone, F30 "Needs you").
 * Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-13. The words, codes, order and fixes are the pure
 * engine's (@nexus/shared/fba-exceptions); this file reads the facts the engine needs, and serves the list, the window
 * and a person's pick of a fix.
 *
 *   facts    (exception-facts.ts) per SKU from Nexus's own data, read once before the run's transaction: the FNSKU and the dangerous-goods
 *            fields of the product, its prep owner (ProductPackage), its case-pack template and whether a real case was
 *            weighed (ProductCaseSize, FB-9) — and the boxes the carton builder counts for the card. Per market: the
 *            FB-10 readiness (terms, pallet path, box content mode, capacity typed and its age). A SKU whose facts were
 *            not read leaves that fact unknown for the card (NEEDS_PERSON), never a pass. Amazon's carrier quote,
 *            placement options and the working-day rule are FB-17's: unknown here.
 *   list     GET …/automation/exceptions: cards with an exception, newest first; filters code / market / rule / status.
 *   window   GET …/automation/exceptions/:proposalId: the card, its proposal (lines, cartons), every limit check of its
 *            latest decision, and where it sits among the open ones ("1 of 2").
 *   decide   POST …/automation/exceptions/:proposalId/decide { code, fixId, version, reason? } — the same call from a card
 *            and from the window. The version is the proposal's updatedAt as read: changed meanwhile → 409 with the
 *            server's sentence ("Decided by someone else: …"). Only fixes done inside Nexus run here (skip the card,
 *            leave lines out, set units, raise a limit, set prep owner = us through the case keeper, accept once); an OPEN fix is a page (400);
 *            a LATER fix is not built yet and names its PR (409 COMES_LATER, nothing changed); QUOTE / BOOK fixes ask
 *            Amazon or book (FB-17, `decideWithAmazon`). Who may pick a fix is the
 *            fix's: OWNER (403 for anyone else), ROLE (the route's `inbound.manage`), NEVER (403). One audit row each.
 * Nothing here calls Amazon, books, confirms or sends anything, or writes an FBA quantity.
 */
import { Prisma } from '@prisma/client'
import {
  FBA_EXCEPTION_CODES, FBA_EXCEPTION_LATER, FBA_EXCEPTION_NOT_PLANNED, fbaExceptionsOf, isFbaExceptionCode, primaryException,
  type FbaException, type FbaExceptionCode, type FbaExceptionFix,
} from '@nexus/shared/fba-exceptions'
import type { FbaLimitCheck, FbaLimitOverride } from '@nexus/shared/fba-limits'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import { setCasePacks } from '../stock/stock-cases.service.js'
import { saveLimits } from './auto-limits.service.js'
import { bookPlan, startSend } from './auto-chain.service.js'
import { FbaSendError } from '../fba-inbound/contract.js'
import { retryPlan } from '../fba-inbound/send.service.js'
import { readBooking } from '../fba-inbound/booking.service.js'
import { bookPallet } from '../fba-inbound/pallets.service.js'
import { palletGate } from '../fba-inbound/pallet-gate.js'
import {
  FBA_PROPOSAL_STATUSES, FbaAutoError, linesOf, publishProposalChanged, romeTime, type FbaAutoActor, type FbaProposalStatus,
} from './common.js'
import {
  editIn, exceptionDecisionOf, lockCard, readProposal, skipIn,
  type FbaExceptionDecision, type ProposalRow, type ProposalView,
} from './proposals.service.js'

/* ── the card view ────────────────────────────────────────────────────────────────────────────── */

export interface FbaExceptionCardView {
  proposalId: string
  /** The proposal's updatedAt: send it back as `version` on decide. */
  version: string
  ruleId: string
  ruleName: string | null
  market: string
  from: { id: string; code: string | null }
  runDay: string
  status: FbaProposalStatus
  skus: number
  units: number
  /** The card's one code (primaryException); null when the run found none. */
  code: FbaExceptionCode | null
  title: string | null
  state: 'STOP' | 'NEEDS_PERSON' | null
  override: FbaLimitOverride | null
  words: string | null
  /** The fixes of the card's code (the first is the one Nexus picks). */
  fixes: FbaExceptionFix[]
  /** Every exception of the send, in card order. */
  exceptions: FbaException[]
  /** When Amazon's options end (FB-17); null = not known. */
  optionExpiresAt: string | null
  exceptionAt: string | null
  decision: FbaExceptionDecision | null
}

type CardRow = Pick<ProposalRow, 'id' | 'updatedAt' | 'ruleId' | 'market' | 'fromLocationId' | 'runDay' | 'status' | 'skus' | 'units' | 'exceptionCode' | 'exceptions' | 'exceptionAt' | 'exceptionDecision'>
const CARD_SELECT = {
  id: true, updatedAt: true, ruleId: true, market: true, fromLocationId: true, runDay: true, status: true, skus: true, units: true,
  exceptionCode: true, exceptions: true, exceptionAt: true, exceptionDecision: true,
} satisfies Prisma.FbaAutomationProposalSelect

/** Cards as the list, the window and Today show them; two reads for the names (rules, warehouses). */
export async function cardViews(rows: readonly CardRow[]): Promise<FbaExceptionCardView[]> {
  if (rows.length === 0) return []
  const [rules, locations] = await Promise.all([
    prisma.fbaAutomationRule.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ruleId))] } }, select: { id: true, name: true } }),
    prisma.stockLocation.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.fromLocationId))] } }, select: { id: true, code: true } }),
  ])
  const ruleOf = new Map(rules.map((r) => [r.id, r.name]))
  const codeOf = new Map(locations.map((l) => [l.id, l.code]))
  return rows.map((row) => cardView(row, ruleOf.get(row.ruleId) ?? null, codeOf.get(row.fromLocationId) ?? null))
}

export function cardView(row: CardRow, ruleName: string | null, fromCode: string | null): FbaExceptionCardView {
  const exceptions = fbaExceptionsOf(row.exceptions)
  const primary = (isFbaExceptionCode(row.exceptionCode) ? exceptions.find((e) => e.code === row.exceptionCode) : undefined) ?? primaryException(exceptions)
  return {
    proposalId: row.id, version: row.updatedAt.toISOString(), ruleId: row.ruleId, ruleName, market: row.market,
    from: { id: row.fromLocationId, code: fromCode }, runDay: row.runDay.toISOString().slice(0, 10), status: row.status as FbaProposalStatus,
    skus: row.skus, units: row.units,
    code: primary?.code ?? null, title: primary?.title ?? null, state: primary?.state ?? null, override: primary?.override ?? null,
    words: primary?.words ?? null, fixes: primary?.fixes ?? [], exceptions,
    optionExpiresAt: exceptions.map((e) => e.expiresAt).filter((v): v is string => !!v).sort()[0] ?? null,
    exceptionAt: row.exceptionAt?.toISOString() ?? null, decision: exceptionDecisionOf(row.exceptionDecision),
  }
}

/* ── list ─────────────────────────────────────────────────────────────────────────────────────── */

export interface ExceptionListQuery {
  code?: string | null; market?: string | null; ruleId?: string | null; status?: string | null; cursor?: string | null; limit?: number | null
}

/** Cards with an exception, newest first. status: PENDING (default), another proposal status, or ALL. */
export async function listExceptions(q: ExceptionListQuery): Promise<{ exceptions: FbaExceptionCardView[]; byCode: Record<string, number>; next: string | null }> {
  if (q.code && !isFbaExceptionCode(q.code)) throw new FbaAutoError('REFUSED', `code must be one of ${FBA_EXCEPTION_CODES.join(', ')}`)
  const status = q.status ?? 'PENDING'
  if (status !== 'ALL' && !(FBA_PROPOSAL_STATUSES as readonly string[]).includes(status)) throw new FbaAutoError('REFUSED', `status must be ALL or one of ${FBA_PROPOSAL_STATUSES.join(', ')}`)
  const limit = Math.min(100, Math.max(1, Number.isInteger(q.limit) ? q.limit! : 50))
  const base: Prisma.FbaAutomationProposalWhereInput = {
    exceptionCode: { not: null },
    ...(status === 'ALL' ? {} : { status }),
    ...(q.market ? { market: q.market.toUpperCase() } : {}),
    ...(q.ruleId ? { ruleId: q.ruleId } : {}),
  }
  const [rows, grouped] = await Promise.all([
    prisma.fbaAutomationProposal.findMany({
      where: { ...base, ...(q.code ? { exceptionCode: q.code } : {}) }, select: CARD_SELECT,
      orderBy: [{ exceptionAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    }),
    prisma.fbaAutomationProposal.groupBy({ by: ['exceptionCode'], where: base, _count: { _all: true } }),
  ])
  const page = rows.slice(0, limit)
  return {
    exceptions: await cardViews(page),
    byCode: Object.fromEntries(grouped.filter((g) => g.exceptionCode).map((g) => [g.exceptionCode!, g._count._all])),
    next: rows.length > limit ? page[page.length - 1].id : null,
  }
}

/* ── the window ───────────────────────────────────────────────────────────────────────────────── */

export interface FbaExceptionWindow {
  card: FbaExceptionCardView
  proposal: ProposalView
  /** Every check of the latest limits decision (held ones too: the "Limits" tab). */
  limits: { decisionId: string | null; verdict: string | null; checks: FbaLimitCheck[]; held: number; total: number }
  /** Where the card sits among the open (PENDING) exceptions, newest first: "1 of 2 · Needs you". */
  position: { index: number | null; of: number; prevId: string | null; nextId: string | null }
  comingLater: Record<string, string>
  // FB-17c — the window's booking facts (F36 / F59), from FB-17's booking read (`readBooking`); null = not known yet.
  /** The Send-to-FBA plan the proposal made (FbaAutomationProposal.planId); null = not sent yet. */
  planId: string | null
  /** Σ the chosen partnered carrier quotes in cents (`readBooking` amountCents); null = no pick or own carrier. */
  quotedCents: number | null
  currency: string | null
  carrier: string | null
  /** Amazon's void deadline of the booked quotes; null = none stored (never assumed). */
  voidableUntil: string | null
  /** What the person reading may do here (the same rule as the Today read's viewer). */
  viewer: { mayDecideOwner: boolean; mayStart: boolean }
}

/** The booking facts of the proposal's plan; all null when there is no plan (or it is gone). No Amazon call. */
export async function bookingFactsOf(planId: string | null, now: Date): Promise<Pick<FbaExceptionWindow, 'quotedCents' | 'currency' | 'carrier' | 'voidableUntil'> & { why: string | null }> {
  const none = { quotedCents: null, currency: null, carrier: null, voidableUntil: null }
  if (!planId) return { ...none, why: 'No plan yet: the quoted €, the carrier and the void deadline come once the send is at Amazon.' }
  const booking = await readBooking(planId, now).catch((error: unknown) => {
    if (error instanceof FbaSendError && error.code === 'NOT_FOUND') return null
    throw error
  })
  if (!booking) return { ...none, why: 'The plan of this proposal is gone: there is no quote to show.' }
  return {
    quotedCents: booking.amountCents, currency: booking.amountCents !== null ? booking.currency : null, carrier: booking.carrier,
    voidableUntil: booking.void.voidableUntil,
    why: booking.amountCents === null ? 'No partnered carrier quote is picked for this plan yet (or it goes by own carrier).' : null,
  }
}

export async function readException(proposalId: string, who: Pick<FbaAutoActor, 'isOwner'> = {}, now: Date = new Date()): Promise<FbaExceptionWindow> {
  const row = await prisma.fbaAutomationProposal.findFirst({ where: { id: proposalId }, select: { ...CARD_SELECT, planId: true } })
  if (!row) throw new FbaAutoError('NOT_FOUND', 'Proposal not found')
  if (!row.exceptionCode) throw new FbaAutoError('NOT_FOUND', 'This proposal has no exception')
  const [[card], proposal, decision, open] = await Promise.all([
    cardViews([row]),
    readProposal(proposalId),
    prisma.fbaSendDecision.findFirst({ where: { proposalId }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], select: { id: true, verdict: true, checks: true } }),
    prisma.fbaAutomationProposal.findMany({ where: { status: 'PENDING', exceptionCode: { not: null } }, orderBy: [{ exceptionAt: 'desc' }, { id: 'desc' }], select: { id: true }, take: 500 }),
  ])
  const checks = (Array.isArray(decision?.checks) ? decision!.checks : []) as unknown as FbaLimitCheck[]
  const at = open.findIndex((o) => o.id === proposalId)
  const { why, ...booking } = await bookingFactsOf(row.planId, now)
  return {
    card, proposal,
    limits: { decisionId: decision?.id ?? null, verdict: decision?.verdict ?? null, checks, held: checks.filter((c) => c.pass === true).length, total: checks.length },
    position: { index: at === -1 ? null : at + 1, of: open.length, prevId: at > 0 ? open[at - 1].id : null, nextId: at !== -1 && at < open.length - 1 ? open[at + 1].id : null },
    comingLater: {
      carrierOptions: `Amazon's placement and carrier options come with ${FBA_EXCEPTION_LATER}`,
      booking: `Approve once, book and void come with ${FBA_EXCEPTION_LATER}`,
      ...(why ? { quotedCents: why } : {}),
    },
    planId: row.planId,
    ...booking,
    viewer: { mayDecideOwner: who.isOwner === true, mayStart: who.isOwner === true },
  }
}

/* ── decide ───────────────────────────────────────────────────────────────────────────────────── */

export interface DecideAnswer { decision: FbaExceptionDecision; card: FbaExceptionCardView; proposal: ProposalView }

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** The server's sentence when the card changed since the person read it (F31 "decided by someone else"). */
function changedWords(row: Pick<ProposalRow, 'exceptionDecision' | 'status' | 'decidedBy'>): string {
  const d = exceptionDecisionOf(row.exceptionDecision)
  if (d) return `Decided by someone else: ${d.by} picked "${d.words}" at ${romeTime(new Date(d.at))}. Read it again.`
  if (row.status !== 'PENDING') return `Decided by someone else: the proposal is ${row.status}${row.decidedBy ? ` (${row.decidedBy})` : ''}. Read it again.`
  return 'The proposal changed meanwhile: read it again.'
}

/**
 * A person's pick of a fix. Body { code, fixId, version, reason? }. Only Nexus-side fixes run; nothing calls Amazon.
 */
export async function decideException(proposalId: string, body: Record<string, unknown>, who: FbaAutoActor): Promise<DecideAnswer> {
  const code = text(body.code)
  const fixId = text(body.fixId)
  const version = text(body.version)
  if (!code || !fixId || !version) throw new FbaAutoError('REFUSED', 'Send { code, fixId, version }: version is the proposal\'s updatedAt as you read it')
  const reason = text(body.reason)?.slice(0, 300) ?? null

  const pre = await prisma.fbaAutomationProposal.findFirst({ where: { id: proposalId } })
  if (!pre) throw new FbaAutoError('NOT_FOUND', 'Proposal not found')
  const exception = fbaExceptionsOf(pre.exceptions).find((e) => e.code === code)
  if (!exception) throw new FbaAutoError('REFUSED', `${code} is not an exception of this proposal`)
  const fix = exception.fixes.find((f) => f.id === fixId)
  if (!fix) throw new FbaAutoError('REFUSED', `${fixId} is not a fix of ${code} (fixes: ${exception.fixes.map((f) => f.id).join(', ')})`)
  if (fix.who === 'NEVER') throw new FbaAutoError('FORBIDDEN', `Nobody may pick "${fix.words}"`)
  if (fix.who === 'OWNER' && !who.isOwner) throw new FbaAutoError('FORBIDDEN', `Only the Owner picks "${fix.words}"`)
  if (fix.kind === 'OPEN') throw new FbaAutoError('REFUSED', `"${fix.words}" opens a page (${fix.page ?? 'elsewhere'}): nothing is decided here`)
  if (fix.kind === 'LATER' && fix.id === 'BOOK_PALLET') {
    // FB-18: the pallet switches as they are now (one shared sentence); both on meanwhile → read the card again.
    const gate = await palletGate(pre.market)
    throw new FbaAutoError(gate.ok ? 'CHANGED' : 'COMES_LATER', gate.ok ? 'Pallets are on for this market now: read the card again.' : `${gate.words}. Nothing was changed.`)
  }
  if (fix.kind === 'LATER') throw new FbaAutoError('COMES_LATER', `"${fix.words}" is not built yet. ${fix.comesWith ?? FBA_EXCEPTION_NOT_PLANNED}. Nothing was changed.`)
  if (pre.updatedAt.toISOString() !== version) throw new FbaAutoError('CONFLICT', changedWords(pre))
  if (fix.kind === 'QUOTE' || fix.kind === 'BOOK') return decideWithAmazon(pre, exception.title, { id: fix.id, kind: fix.kind, words: fix.words }, code, body, who, reason)
  if (pre.status !== 'PENDING') throw new FbaAutoError('WRONG_STATE', `The proposal is ${pre.status}: only a PENDING one is decided.`)

  const lines = linesOf(pre.lines)
  const productOf = (sku: string) => {
    const line = lines.find((l) => l.sku === sku)
    if (!line) throw new FbaAutoError('CONFLICT', `${sku} is no longer on this proposal: read it again.`)
    return line.productId
  }
  const fixLines = (fix.lines ?? []).map((l) => ({ ...l, productId: productOf(l.sku) }))
  if ((fix.kind === 'SKIP_LINES' || fix.kind === 'SET_UNITS' || fix.kind === 'SET_PREP_OWNER') && fixLines.length === 0) {
    throw new FbaAutoError('REFUSED', `"${fix.words}" names no SKU`)
  }

  // A raise is the Owner's (checked above) and saved first, as the limits window saves it (its own audit row).
  if (fix.kind === 'RAISE_LIMIT') {
    if (!fix.limitKey || typeof fix.to !== 'number') throw new FbaAutoError('REFUSED', `"${fix.words}" names no limit`)
    await saveLimits({ [fix.limitKey]: fix.to }, who)
  }
  // Prep owner = us goes through the case keeper (the one writer of ProductPackage; its own lock and audit rows).
  if (fix.kind === 'SET_PREP_OWNER') {
    const saved = await setCasePacks({ productIds: fixLines.map((l) => l.productId), fbaPrepOwner: 'SELLER', actor: who.actor, userId: who.userId })
    const failed = saved.filter((r) => !r.ok)
    if (failed.length) throw new FbaAutoError('REFUSED', `Prep owner not saved: ${failed.map((r) => r.error ?? r.productId).join('; ')}`)
  }

  const at = new Date()
  const decision: FbaExceptionDecision = { code, fixId, kind: fix.kind, words: fix.words, by: who.actor, at: at.toISOString(), reason }
  const why = reason ?? `${exception.title}: ${fix.words}`
  await prisma.$transaction(async (tx) => {
    const row = await lockCard(tx, proposalId)
    if (row.updatedAt.toISOString() !== version) throw new FbaAutoError('CONFLICT', changedWords(row))
    if (row.status !== 'PENDING') throw new FbaAutoError('WRONG_STATE', `The proposal is ${row.status}: only a PENDING one is decided.`)
    let status: FbaProposalStatus = 'PENDING'
    switch (fix.kind) {
      case 'SKIP_CARD': status = await skipIn(tx, row, why, null, who); break
      case 'SKIP_LINES': status = await skipIn(tx, row, why, fixLines.map((l) => l.productId), who); break
      case 'SET_UNITS':
        await editIn(tx, row, fixLines.map((l) => ({ productId: l.productId, units: l.units, reason: why })), who)
        break
      case 'SET_PREP_OWNER': case 'RAISE_LIMIT': case 'ACCEPT': break
    }
    await tx.fbaAutomationProposal.update({ where: { id: proposalId }, data: { exceptionDecision: decision as unknown as Prisma.InputJsonValue } })
    // Skip publishes its own change; the other fixes publish here so open pages refresh.
    if (fix.kind !== 'SKIP_CARD' && fix.kind !== 'SKIP_LINES' && fix.kind !== 'SET_UNITS') {
      await publishProposalChanged(tx, { id: proposalId, ruleId: row.ruleId, status, planId: row.planId, lines: linesOf(row.lines) })
    }
  }, TX_OPTIONS)

  await auditLogService.write({
    userId: who.userId, entityType: 'FbaAutomationProposal', entityId: proposalId, action: 'decide_fba_exception',
    before: { status: pre.status, exceptionDecision: exceptionDecisionOf(pre.exceptionDecision) },
    after: { decision, ...(fix.kind === 'RAISE_LIMIT' ? { limit: { [fix.limitKey!]: fix.to } } : {}), ...(fixLines.length ? { lines: fixLines } : {}) },
    metadata: { actor: who.actor, code, fixId, kind: fix.kind },
  }).catch(() => undefined)

  const fresh = await prisma.fbaAutomationProposal.findFirst({ where: { id: proposalId }, select: CARD_SELECT })
  const [card] = await cardViews([fresh!])
  return { decision, card, proposal: await readProposal(proposalId) }
}

/**
 * FB-17 — the fixes that ask Amazon or book (QUOTE, BOOK). QUOTE on a PENDING card starts its send (its own plan; the
 * runner asks Amazon, nothing is booked); "Ask Amazon again" on a card with a plan gets new options. BOOK books the
 * send's partnered parcel by this person (auto-chain.service `bookPlan`; FB-18 BOOK_PALLET: pallets.service `bookPallet`):
 * the plan must be waiting for a choice and the
 * body must name the € the dialog showed (`expectCents`; a changed price is 409).
 */
async function decideWithAmazon(
  pre: ProposalRow, title: string, fix: { id: string; kind: 'QUOTE' | 'BOOK'; words: string }, code: string,
  body: Record<string, unknown>, who: FbaAutoActor, reason: string | null,
): Promise<DecideAnswer> {
  let after: Record<string, unknown>
  if (fix.kind === 'QUOTE') {
    if (pre.status === 'PENDING') {
      const { planId } = await startSend(pre.id, who)
      after = { planId, words: 'Nexus asks Amazon for the options; nothing is booked.' }
    } else if (pre.status === 'APPROVED' && pre.planId) {
      try {
        await retryPlan(pre.planId, { actor: who.actor, userId: who.userId })
      } catch (error) {
        if (error instanceof FbaSendError) throw new FbaAutoError(error.httpStatus === 404 ? 'NOT_FOUND' : 'WRONG_STATE', `${error.message} Amazon's options are on the plan.`)
        throw error
      }
      after = { planId: pre.planId, words: 'Amazon is asked again for new options.' }
    } else {
      throw new FbaAutoError('WRONG_STATE', `The proposal is ${pre.status}: there is no send to ask Amazon about.`)
    }
  } else {
    if (pre.status !== 'APPROVED' || !pre.planId) {
      throw new FbaAutoError('WRONG_STATE', fix.id === 'BOOK_PALLET'
        ? 'Amazon has not quoted this send yet: pick "Get the carrier quote" first, then enter the pallets in the plan window.'
        : 'Amazon has not quoted this send yet: pick "Get the carrier quote" first.')
    }
    // FB-18: "Book the pallet" books the pallet pick (pallets.service: the pallet gate again, a person, the € named).
    const booked = fix.id === 'BOOK_PALLET'
      ? await bookPallet(pre.planId, { expectCents: body.expectCents }, who)
      : await bookPlan(pre.planId, { expectCents: body.expectCents }, who)
    after = { planId: pre.planId, words: booked.words, estimateCents: booked.booking.estimateCents }
  }
  const decision: FbaExceptionDecision = { code, fixId: fix.id, kind: fix.kind, words: fix.words, by: who.actor, at: new Date().toISOString(), reason: reason ?? `${title}: ${fix.words}` }
  await prisma.fbaAutomationProposal.update({ where: { id: pre.id }, data: { exceptionDecision: decision as unknown as Prisma.InputJsonValue } })
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaAutomationProposal', entityId: pre.id, action: 'decide_fba_exception',
    before: { status: pre.status, exceptionDecision: exceptionDecisionOf(pre.exceptionDecision) },
    after: { decision, ...after }, metadata: { actor: who.actor, code, fixId: fix.id, kind: fix.kind },
  }).catch(() => undefined)
  const fresh = await prisma.fbaAutomationProposal.findFirst({ where: { id: pre.id }, select: CARD_SELECT })
  const [card] = await cardViews([fresh!])
  return { decision, card, proposal: await readProposal(pre.id) }
}
