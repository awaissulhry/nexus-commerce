/**
 * FBA v3 FB-17 — the Auto chain for PARCELS ONLY, and a person's "Get the quote" / "Book now" (boards F30, F31, F36,
 * F37, F44, F54). Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-17, plan.md "Safety (binding)".
 *
 * The chain runs inside the existing automation tick (run.service `fbaAutomationTick`, cron env-gated, default OFF); no
 * new cron. Every step asks the Auto gate first (auto-gate.ts: NEXUS_ENABLE_FBA_AUTO_LEVEL=1, no emergency stop, the
 * business level AUTO, the rule's level AUTO). Amazon writes stay behind NEXUS_ENABLE_FBA_INBOUND_SEND (off → the
 * runner HOLDS the plan; nothing is sent).
 *
 *   1 start   a PENDING card of an AUTO rule whose run decision is no STOP and whose exceptions are only facts Amazon
 *             has not given yet (`autoMayStart`) becomes its OWN plan (send.service `createSendPlan`, source
 *             'automation' — never a person's draft). The card is APPROVED by 'auto' with the plan. The runner asks
 *             Amazon for the options and stops at WAITING_FOR_CHOICE (it never confirms by itself).
 *   2 book    a plan Auto started, at WAITING_FOR_CHOICE with options not decided yet: the pick (`fbaBookingPick`: every
 *             shipment an Amazon-partnered parcel, € only), then ONE FbaSendDecision at level AUTO (written BEFORE
 *             anything moves) over every FB-11 limit with the real € (carrier + Amazon fees), the Amazon fee (any fee > €0
 *             stops), pallets (always a person), FB-13 exceptions incl. the carrier, the placement split and the Italian
 *             working-day rule (a working day must START inside [now, voidableUntil); Amazon's voidableUntil is read
 *             from the quote, never assumed). PASS → the gate again → send.service `autoConfirmChoice` (confirmedBy
 *             'auto:<decision id>'); the runner asks the gate once more before Amazon's first confirm. Anything else →
 *             the card carries the exceptions, the plan waits for a person (Today: Needs you).
 *   person    `quoteCard` (QUOTE fixes: a PENDING card becomes a plan; nothing is booked), `readBookPick` / `bookPlan`
 *             ("Book now": names the €; POST must name the same € — a changed price is 409 — one PASS decision by the
 *             person, then send.service `confirmChoice` with the person's id).
 *
 * FB-18: a pallet pick (or a plan a person asked pallet quotes for) is never PASS for Auto; a person's "Book now" on a
 * pallet pick goes to pallets.service `bookPallet` when the pallet gate is on, else answers the held words.
 *
 * Never: a pallet / LTL booked by Auto, a booking with an Amazon fee, a booking without a decision row, an FBA quantity
 * written, a call to Amazon from here (the runner makes every call through the client → the channel gateway).
 */
import { Prisma } from '@prisma/client'
import { autoMayStart, fbaBookingPick, fbaOwnerFee, type FbaBookingPick } from '@nexus/shared/fba-booking'
import { FBA_LIMIT_EXCEPTION_CODES, fbaExceptionsFor, primaryException, type FbaException } from '@nexus/shared/fba-exceptions'
import { checkFbaLimits, euros } from '@nexus/shared/fba-limits'
import type { FbaPackingSnapshot, FbaPlanOptions } from '@nexus/shared/fba-send'
import { nextWorkingDayStart, romeDayOf, workingDayInVoidWindow } from '@nexus/shared/fba-working-day'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { auditLogService } from '../audit-log.service.js'
import { FbaSendError } from '../fba-inbound/contract.js'
import { autoConfirmChoice, confirmChoice, createSendPlan } from '../fba-inbound/send.service.js'
import { palletGate } from '../fba-inbound/pallet-gate.js'
import { bookPallet } from '../fba-inbound/pallets.service.js'
import { decisionRow, limitsForRule, monthToDateCents, sendOfLines } from './auto-limits.service.js'
import { fbaAutoGate, fbaBusinessLevel } from './auto-gate.js'
import { activeLines, FbaAutoError, fbaAutoLevelEnabled, linesOf, publishProposalChanged, type FbaAutoActor, type FbaAutoLevel, type FbaProposalLine } from './common.js'
import { cardFactsOf, marketFactsOf, readSkuFacts, type FbaCardFacts } from './exception-facts.js'
import { capacityForPlan } from './capacity.service.js'
import { marketReadiness } from './market-settings.service.js'

/** The most shipments Auto books in one send (more = PLACEMENT_SPLIT, a person). */
export const FBA_AUTO_MAX_SHIPMENTS = 2
/** decidedBy of what Auto did. */
export const FBA_AUTO_ACTOR = 'auto'

export interface ChainDeps {
  businessLevel: () => Promise<FbaAutoLevel>
  /** FB-10 / FB-17b: does the send fit the capacity left this month? null / fits null = not known (NEEDS_PERSON). */
  capacity: (card: { market: string; planRowId: string }) => Promise<{ fits: boolean | null; words?: string } | null>
  /** FB-13 card facts (FNSKU, hazmat, prep, case packs, market); absent = read from the database. */
  cardFacts?: (card: { market: string; lines: readonly FbaProposalLine[] }) => Promise<FbaCardFacts>
}
export const DEFAULT_CHAIN_DEPS: ChainDeps = {
  businessLevel: fbaBusinessLevel,
  // FB-17b: typed m³ − at Amazon − booked, per storage type (capacity.service); anything unknown → a person.
  capacity: (card) => capacityForPlan(card),
}

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const json = (v: unknown) => v as Prisma.InputJsonValue
const exceptionsOf = (v: unknown): FbaException[] => (Array.isArray(v) ? (v as FbaException[]) : [])

/* ── 1. start a send ──────────────────────────────────────────────────────────────────────────── */

/**
 * A card becomes its own plan (QUEUED; holds the units; the runner asks Amazon). The card is claimed first (APPROVED,
 * no plan yet), so a crash leaves a card nobody books, never a second plan. A refusal puts the card back to PENDING.
 */
export async function startSend(cardId: string, who: FbaAutoActor, now: Date = new Date()): Promise<{ planId: string }> {
  const card = await prisma.fbaAutomationProposal.findFirst({ where: { id: cardId } })
  if (!card) throw new FbaAutoError('NOT_FOUND', 'Proposal not found')
  if (card.status !== 'PENDING') throw new FbaAutoError('WRONG_STATE', `The proposal is ${card.status}: only a PENDING one starts a send.`)
  const location = await prisma.stockLocation.findFirst({ where: { id: card.fromLocationId }, select: { code: true } })
  if (!location) throw new FbaAutoError('REFUSED', 'The proposal\'s From warehouse is gone')
  const lines = activeLines(linesOf(card.lines))
  if (!lines.length) throw new FbaAutoError('REFUSED', 'Nothing to send: every line is skipped or 0 units')

  const claimed = await prisma.fbaAutomationProposal.updateMany({
    where: { id: cardId, status: 'PENDING', updatedAt: card.updatedAt },
    // updatedAt kept: a refused start leaves the card exactly as the person read it (their version still holds).
    data: { status: 'APPROVED', decidedBy: who.actor, decidedAt: now, planId: null, updatedAt: card.updatedAt },
  })
  if (claimed.count !== 1) throw new FbaAutoError('CONFLICT', 'The proposal changed meanwhile: read it again.')
  let planId: string
  try {
    ;({ planId } = await createSendPlan({
      from: location.code, market: card.market, readyToShipOn: romeDayOf(nextWorkingDayStart(now)),
      lines: lines.map((line) => ({ productId: line.productId, cases: line.cases, looseUnits: line.looseUnits })),
    }, { actor: who.actor, userId: who.userId }, 'automation'))
  } catch (error) {
    await prisma.fbaAutomationProposal.updateMany({ where: { id: cardId, status: 'APPROVED', planId: null }, data: { status: 'PENDING', decidedBy: card.decidedBy, decidedAt: card.decidedAt, updatedAt: card.updatedAt } })
    if (error instanceof FbaSendError) throw new FbaAutoError(error.httpStatus === 404 ? 'NOT_FOUND' : error.httpStatus === 409 ? 'CONFLICT' : 'REFUSED', error.message)
    throw error
  }
  await prisma.$transaction(async (tx) => {
    await tx.fbaAutomationProposal.update({ where: { id: cardId }, data: { planId } })
    await publishProposalChanged(tx, { id: cardId, ruleId: card.ruleId, status: 'APPROVED', planId, lines })
  })
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaAutomationProposal', entityId: cardId, action: 'fba_send_started',
    after: { planId, units: lines.reduce((n, l) => n + l.units, 0), by: who.actor }, metadata: { actor: who.actor },
  }).catch(() => undefined)
  return { planId }
}

/** Stage 1 of the tick: every PENDING card of an AUTO rule that Auto may start. */
export async function autoStartTick(now: Date, deps: ChainDeps = DEFAULT_CHAIN_DEPS): Promise<string> {
  const gate = await fbaAutoGate(null, deps.businessLevel)
  if (!gate.ok) return `start: ${gate.words}`
  const rules = await prisma.fbaAutomationRule.findMany({ where: { deletedAt: null, level: 'AUTO' }, select: { id: true } })
  if (!rules.length) return 'start: no rule at Auto'
  const cards = await prisma.fbaAutomationProposal.findMany({
    where: { ruleId: { in: rules.map((r) => r.id) }, status: 'PENDING', expiresAt: { gt: now }, exceptionDecision: { equals: Prisma.DbNull } },
    select: { id: true, ruleId: true, exceptions: true },
    orderBy: { createdAt: 'asc' },
  })
  let started = 0
  let held = 0
  for (const card of cards) {
    const decision = await prisma.fbaSendDecision.findFirst({ where: { proposalId: card.id, planRowId: null }, orderBy: { decidedAt: 'desc' }, select: { verdict: true } })
    if (!decision || decision.verdict === 'STOP' || !autoMayStart(exceptionsOf(card.exceptions)).ok) { held++; continue }
    if (!(await fbaAutoGate(card.ruleId, deps.businessLevel)).ok) { held++; continue }
    try {
      await startSend(card.id, { actor: FBA_AUTO_ACTOR, userId: null }, now)
      started++
    } catch (error) {
      held++
      logger.warn('fba auto chain: start refused', { proposalId: card.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return `start: started=${started} held=${held}`
}

/* ── 2. book a parcel send ────────────────────────────────────────────────────────────────────── */

type CardRow = Prisma.FbaAutomationProposalGetPayload<{ select: { id: true; ruleId: true; runId: true; market: true; fromLocationId: true; lines: true; status: true; planId: true; decidedBy: true; exceptions: true } }>
type PlanRow = { id: string; status: string; options: unknown; packing: unknown }

export interface FbaBookingCheck {
  pick: FbaBookingPick
  /** Carrier + Amazon fees above 0, euro cents (what the send costs). */
  estimateCents: number | null
  verdict: 'PASS' | 'STOP' | 'NEEDS_PERSON'
  words: string
  exceptions: FbaException[]
  data: Prisma.FbaSendDecisionCreateManyInput
}

/** Every check of booking this plan now, as one decision row (not written here). */
export async function bookingCheck(card: CardRow, plan: PlanRow, now: Date, level: 'AUTO' | 'PROPOSE', decidedBy: string, deps: ChainDeps = DEFAULT_CHAIN_DEPS): Promise<FbaBookingCheck> {
  const options = plan.options as FbaPlanOptions | null
  const packing = plan.packing as FbaPackingSnapshot | null
  const pick = fbaBookingPick(options, packing, now.toISOString())
  const lines = linesOf(card.lines)
  const rule = await prisma.fbaAutomationRule.findFirst({ where: { id: card.ruleId }, select: { limits: true } })
  const limits = await limitsForRule(rule?.limits)
  const month = await monthToDateCents(now)
  // Own stock after the send and the age of the FBA read: as the run saw them (its snapshots), the age counted to now.
  const run = card.runId ? await prisma.fbaAutomationRun.findFirst({ where: { id: card.runId }, select: { fbaSyncAt: true } }) : null
  const dataAgeHours = run?.fbaSyncAt ? Math.max(0, (now.getTime() - run.fbaSyncAt.getTime()) / 3_600_000) : null
  const snapshotIds = lines.map((l) => l.snapshotId).filter((id): id is string => !!id)
  const snapshots = snapshotIds.length ? await prisma.fbaAutomationSkuSnapshot.findMany({ where: { id: { in: snapshotIds } }, select: { id: true, inputs: true } }) : []
  const inputsOf = new Map(snapshots.map((s) => [s.id, s.inputs as { fromAvailable?: number; inOpenDraftsFromHere?: number; ownChannelsPerDay?: number } | null]))
  const ownDaysAfter = (line: FbaProposalLine): number | null | undefined => {
    const i = line.snapshotId ? inputsOf.get(line.snapshotId) : undefined
    if (!i || typeof i.fromAvailable !== 'number' || typeof i.ownChannelsPerDay !== 'number') return undefined
    if (!(i.ownChannelsPerDay > 0)) return null
    return Math.max(0, i.fromAvailable - (i.inOpenDraftsFromHere ?? 0) - line.units) / i.ownChannelsPerDay
  }
  const boxes = packing?.groups?.length ? packing.groups.reduce((n, g) => n + g.boxes.reduce((m, b) => m + b.quantity, 0), 0) : null
  const estimateCents = pick.found && pick.carrierCents !== null ? pick.carrierCents + Math.max(0, pick.feeCents ?? 0) : null
  const capacity = await deps.capacity({ market: card.market, planRowId: plan.id }).catch((error) => ({ fits: null, words: `Capacity could not be read: ${error instanceof Error ? error.message : String(error)}` }))
  const facts = { estimateCents, boxes, pallets: pick.found ? pick.pallets : null }
  const send = sendOfLines(lines, ownDaysAfter, facts)
  const amazonFeeCents = pick.found ? pick.feeCents : null
  const pre = checkFbaLimits(send, limits, month, { dataAgeHours, amazonFeeCents, capacity })

  const { boxes: _cardBoxes, ...cardFacts } = deps.cardFacts
    ? await deps.cardFacts({ market: card.market, lines })
    : await Promise.all([
      readSkuFacts(lines.map((l) => l.productId)),
      marketReadiness(workspaceIdForQuery(), card.market, now).then(marketFactsOf).catch(() => null),
    ]).then(([skuFacts, market]) => cardFactsOf(lines, skuFacts, market))
  const working = pick.found ? workingDayInVoidWindow(now, pick.voidableUntil ? new Date(pick.voidableUntil) : null) : null
  // Stuck inbound SKUs were the run's fact: a card the run found none on has none (Auto starts no card that had one);
  // a card that had one keeps it unknown (a person).
  const hadStuck = exceptionsOf(card.exceptions).some((e) => e.code === 'STUCK_INBOUND')
  const exceptions = fbaExceptionsFor({
    ...cardFacts, checks: pre.checks, now: now.toISOString(), stuckInbound: hadStuck ? null : [],
    lines: activeLines(lines).map((line) => ({ sku: line.sku, units: line.units })),
    carrier: pick.found ? { partnered: true, expiresAt: pick.expiresAt } : (options?.placements?.length ? { partnered: false, expiresAt: options.expiresAt } : null),
    placement: pick.found ? { shipments: pick.shipments, max: FBA_AUTO_MAX_SHIPMENTS } : null,
    workingDay: working ? { ok: working.ok, words: working.words } : null,
  })
  const held = (code: string) => pre.checks.find((c) => c.code === code)?.pass === true
  const extra = exceptions.filter((e) => !FBA_LIMIT_EXCEPTION_CODES.includes(e.code) || (e.code === 'CAPACITY' && held('CAPACITY')))
  const { result, data } = decisionRow({
    runId: card.runId, proposalId: card.id, planRowId: plan.id, ruleId: card.ruleId, level, send, limits, monthToDateCents: month,
    decidedBy, now,
    facts: { dataAgeHours, amazonFeeCents, capacity, exceptions: extra.map((e) => ({ code: e.code, words: e.words })) },
    notes: pick.found ? `${pick.words}` : pick.words,
  })
  data.money = json({ ...(data.money as object), carrier: pick.carrier, carrierCents: pick.carrierCents, voidableUntil: pick.voidableUntil, optionsReadAt: options?.readAt ?? null, placementOptionId: pick.placementOptionId, mode: pick.mode })
  // A send Auto cannot book at all (no partnered parcel) is never a PASS, whatever the checks. FB-18: a pallet pick, or a
  // plan a person asked pallet quotes for, is never Auto's (pallets always a person) — at most NEEDS_PERSON.
  const palletWords = pick.found && pick.mode === 'PALLET'
    ? 'A pallet always goes to a person: Auto never books a pallet'
    : packing?.pallet ? 'A person asked Amazon for pallet quotes on this send: a person books it' : null
  const verdict = !pick.found ? 'NEEDS_PERSON' : palletWords ? (result.verdict === 'STOP' ? 'STOP' : 'NEEDS_PERSON') : result.verdict
  data.verdict = verdict
  return { pick, estimateCents, verdict, words: !pick.found ? pick.words : palletWords && result.verdict === 'PASS' ? palletWords : result.words, exceptions, data }
}

async function storeCheck(card: CardRow, check: FbaBookingCheck, now: Date): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.fbaSendDecision.create({ data: check.data, select: { id: true } })
    await tx.fbaAutomationProposal.update({
      where: { id: card.id },
      data: { exceptions: json(check.exceptions), exceptionCode: primaryException(check.exceptions)?.code ?? null, exceptionAt: now },
    })
    return row.id
  }, TX_OPTIONS)
}

/** Stage 2 of the tick: book the parcel sends Auto started whose options came. */
export async function autoBookTick(now: Date, deps: ChainDeps = DEFAULT_CHAIN_DEPS): Promise<string> {
  const gate = await fbaAutoGate(null, deps.businessLevel)
  if (!gate.ok) return `book: ${gate.words}`
  const cards = await prisma.fbaAutomationProposal.findMany({
    where: { status: 'APPROVED', decidedBy: FBA_AUTO_ACTOR, planId: { not: null } },
    select: { id: true, ruleId: true, runId: true, market: true, fromLocationId: true, lines: true, status: true, planId: true, decidedBy: true, exceptions: true },
  })
  if (!cards.length) return 'book: nothing to book'
  const plans = await prisma.fbaInboundPlanV2.findMany({ where: { id: { in: cards.map((c) => c.planId!) }, status: 'WAITING_FOR_CHOICE', source: 'automation' }, select: { id: true, status: true, options: true, packing: true } })
  let booked = 0
  let person = 0
  for (const plan of plans) {
    const card = cards.find((c) => c.planId === plan.id)!
    const readAt = (plan.options as unknown as FbaPlanOptions | null)?.readAt ?? null
    // One decision per set of Amazon's options: a person decides what Auto did not book; new options are checked again.
    const earlier = await prisma.fbaSendDecision.findMany({ where: { planRowId: plan.id, level: 'AUTO' }, select: { money: true } })
    if (earlier.some((d) => (d.money as { optionsReadAt?: unknown } | null)?.optionsReadAt === readAt)) continue
    if (!(await fbaAutoGate(card.ruleId, deps.businessLevel)).ok) continue
    const check = await bookingCheck(card, plan, now, 'AUTO', FBA_AUTO_ACTOR, deps)
    const decisionId = await storeCheck(card, check, now)
    if (check.verdict !== 'PASS' || !check.pick.choice) { person++; continue }
    // The gate once more, just before the money step (an emergency stop pressed meanwhile wins).
    if (!(await fbaAutoGate(card.ruleId, deps.businessLevel)).ok) { person++; continue }
    try {
      await autoConfirmChoice(plan.id, check.pick.choice, decisionId, now)
      booked++
      await auditLogService.write({
        userId: null, entityType: 'FbaInboundPlanV2', entityId: plan.id, action: 'fba_auto_booked',
        after: { decisionId, carrierCents: check.pick.carrierCents, voidableUntil: check.pick.voidableUntil, carrier: check.pick.carrier },
        metadata: { actor: FBA_AUTO_ACTOR, proposalId: card.id },
      }).catch(() => undefined)
    } catch (error) {
      person++
      logger.warn('fba auto chain: book refused', { planId: plan.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return `book: booked=${booked} person=${person}`
}

/** The chain, once per tick (after the nightly run). Never throws. */
export async function fbaAutoChainTick(now: Date, deps: ChainDeps = DEFAULT_CHAIN_DEPS): Promise<string> {
  // Auto off on this server (the default): the chain has nothing to say.
  if (!fbaAutoLevelEnabled()) return ''
  try {
    return `${await autoStartTick(now, deps)}; ${await autoBookTick(now, deps)}`
  } catch (error) {
    logger.warn('fba auto chain failed', { error: error instanceof Error ? error.message : String(error) })
    return `chain failed: ${error instanceof Error ? error.message : String(error)}`
  }
}

/* ── a person's doors ─────────────────────────────────────────────────────────────────────────── */

async function cardOfPlan(planId: string): Promise<CardRow | null> {
  return prisma.fbaAutomationProposal.findFirst({
    where: { planId, status: 'APPROVED' },
    select: { id: true, ruleId: true, runId: true, market: true, fromLocationId: true, lines: true, status: true, planId: true, decidedBy: true, exceptions: true },
  })
}

export interface FbaBookRead {
  planId: string
  status: string
  pick: FbaBookingPick
  estimateCents: number | null
  /** The checks as Auto would see them (a person may book past a NEEDS_PERSON; a STOP that is the Owner's needs the Owner). */
  verdict: 'PASS' | 'STOP' | 'NEEDS_PERSON' | null
  words: string
  exceptions: FbaException[]
}

/** "Book now" — the dialog's read: the pick and its € (names the money before the click). */
export async function readBookPick(planId: string, now: Date = new Date(), deps: ChainDeps = DEFAULT_CHAIN_DEPS): Promise<FbaBookRead> {
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { id: true, status: true, options: true, packing: true, source: true } })
  if (!plan || plan.source === null) throw new FbaAutoError('NOT_FOUND', 'FBA plan not found')
  const card = await cardOfPlan(planId)
  if (!card) {
    const pick = fbaBookingPick(plan.options as unknown as FbaPlanOptions | null, plan.packing as unknown as FbaPackingSnapshot | null, now.toISOString())
    const estimateCents = pick.found && pick.carrierCents !== null ? pick.carrierCents + Math.max(0, pick.feeCents ?? 0) : null
    return { planId, status: plan.status, pick, estimateCents, verdict: null, words: pick.words, exceptions: [] }
  }
  const check = await bookingCheck(card, plan, now, 'PROPOSE', 'read', deps)
  return { planId, status: plan.status, pick: check.pick, estimateCents: check.estimateCents, verdict: check.verdict, words: check.words, exceptions: check.exceptions }
}

/**
 * "Book now" by a person (POST …/plans/:id/book { expectCents }): the pick must still cost what the dialog named (else
 * 409), a pallet goes to the pallet door (FB-18; gate off → 409 COMES_LATER), an Amazon fee above €0 needs the Owner. ONE FbaSendDecision PASS by the person
 * is written before the click goes to send.service `confirmChoice` (the person's own door).
 */
export async function bookPlan(planId: string, body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date(), deps: ChainDeps = DEFAULT_CHAIN_DEPS) {
  if (!who.userId) throw new FbaAutoError('FORBIDDEN', 'Booking is final: a signed-in person books it')
  const expect = body.expectCents
  if (typeof expect !== 'number' || !Number.isInteger(expect) || expect < 0) throw new FbaAutoError('REFUSED', 'Send { expectCents }: the € the dialog named, in cents')
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { id: true, status: true, options: true, packing: true, source: true, marketplaceId: true } })
  if (!plan || plan.source === null) throw new FbaAutoError('NOT_FOUND', 'FBA plan not found')
  if (plan.status !== 'WAITING_FOR_CHOICE') throw new FbaAutoError('WRONG_STATE', `The plan is ${plan.status}: there is nothing to book now.`)
  const card = await cardOfPlan(planId)
  const read = await readBookPick(planId, now, deps)
  if (!read.pick.found || !read.pick.choice) throw new FbaAutoError('WRONG_STATE', `${read.pick.words}. Choose in the plan window instead.`)
  // FB-18: a pallet is booked through the pallet door (both gates on, a person); gates off → the held words, nothing booked.
  if (read.pick.mode === 'PALLET') {
    const gate = await palletGate(plan.marketplaceId)
    if (!gate.ok) throw new FbaAutoError('COMES_LATER', gate.words)
    return bookPallet(planId, { expectCents: expect }, who, now)
  }
  if (read.estimateCents !== expect) throw new FbaAutoError('CONFLICT', `The price changed: it is now ${euros(read.estimateCents ?? 0)}, not ${euros(expect)}. Nothing was booked; read it again.`)
  const fee = fbaOwnerFee(plan.options as unknown as FbaPlanOptions | null, plan.packing as unknown as FbaPackingSnapshot | null, read.pick.choice.placementOptionId)
  if (fee.words && !who.isOwner) throw new FbaAutoError('FORBIDDEN', fee.words)

  const data: Prisma.FbaSendDecisionCreateManyInput = {
    runId: card?.runId ?? null, proposalId: card?.id ?? null, planRowId: planId, ruleId: card?.ruleId ?? 'person', level: 'PROPOSE', verdict: 'PASS',
    checks: json([]), decidedAt: now, decidedBy: who.actor,
    money: json({ estimateCents: read.estimateCents, carrierCents: read.pick.carrierCents, feeCents: read.pick.feeCents, voidableUntil: read.pick.voidableUntil, placementOptionId: read.pick.placementOptionId, byPerson: true, autoVerdict: read.verdict }),
    notes: `Booked by a person: ${read.pick.words}${read.verdict && read.verdict !== 'PASS' ? ` (Auto said ${read.verdict}: ${read.words})` : ''}`,
  }
  await prisma.fbaSendDecision.create({ data })
  try {
    const view = await confirmChoice(planId, read.pick.choice, { actor: who.actor, userId: who.userId, isOwner: who.isOwner },
      { agreed: { carrierCents: read.pick.carrierCents ?? 0, feeCents: read.pick.feeCents ?? 0, currency: 'EUR' }, inWindow: true })
    await auditLogService.write({
      userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: planId, action: 'fba_booked_by_person',
      after: { estimateCents: read.estimateCents, carrier: read.pick.carrier, voidableUntil: read.pick.voidableUntil }, metadata: { actor: who.actor, proposalId: card?.id ?? null },
    }).catch(() => undefined)
    return { plan: view, booking: read, words: `Booked: ${read.pick.words}. ${read.pick.voidableUntil ? `Void free until ${read.pick.voidableUntil}.` : 'Amazon named no void deadline.'}` }
  } catch (error) {
    if (error instanceof FbaSendError) throw new FbaAutoError(error.httpStatus === 404 ? 'NOT_FOUND' : error.httpStatus === 403 ? 'FORBIDDEN' : error.httpStatus === 409 ? 'CONFLICT' : 'REFUSED', error.message)
    throw error
  }
}
