/**
 * FBA v3 FB-18 — pallets (partnered LTL) for a send (boards design/fba-v3/F52 Pack & weigh, F54 Transport, F55 Labels).
 * Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-18, plan.md "Safety (binding)": pallets always a
 * person.
 *
 * Everything here sits behind the pallet gate (pallet-gate.ts): the server switch NEXUS_ENABLE_FBA_PALLET_QUOTES=1
 * (default off) AND the market's pallet path confirmed by the Owner (FbaMarketSetting.palletPcpConfirmed). Either off →
 * the read says `held` with the words, a write answers 409 COMES_LATER with the held words, nothing is saved and nothing
 * calls Amazon.
 *
 *   read    `readPallets`: the pallets entered, Amazon's cheapest partnered pallet option (€, carrier, pallets, its own
 *           void deadline) as `fbaBookingPick(…, 'PALLET')` reads it from the plan's options. No Amazon call.
 *   ask     `askPalletQuotes` (a person, keyed): checks the pallets (`parseFbaPalletInput`), keeps them on
 *           `plan.packing.pallet` and sends the plan back to QUOTING: the runner asks Amazon's generateTransportationOptions
 *           again WITH the pallets (through the client → the channel gateway, or the fake Amazon) and stops at
 *           WAITING_FOR_CHOICE again. Amazon writes off (NEXUS_ENABLE_FBA_INBOUND_SEND) → the runner HOLDS, nothing sent.
 *   book    `bookPallet` (a person, keyed, `{ expectCents }`): the pallet pick must still cost the € the window named
 *           (another € → 409 CONFLICT, nothing booked); an Amazon fee above €0 needs the Owner; ONE FbaSendDecision PASS
 *           by the person is written first, then send.service `confirmChoice` (the person's own door). Never Auto: the
 *           Auto chain refuses pallets (auto-chain.service `bookingCheck`, send.service `autoConfirmChoice`).
 *   void    the void window is the booking's (booking.service `readBooking` / `voidPlan`, FB-17): Amazon's
 *           voidableUntil of the pallet quote (about 1 h), read from the quote, never assumed.
 *
 * Never: an FBA quantity written, a booking without a person, a call to Amazon from here.
 */
import type { Prisma } from '@prisma/client'
import {
  FBA_PALLET_BOOK_HELD_WORDS, FBA_VOID_HOURS, fbaBookingPick, fbaPalletCount, fbaVoidState, parseFbaPalletInput,
  type FbaBookingPick,
} from '@nexus/shared/fba-booking'
import { euros } from '@nexus/shared/fba-limits'
import type { FbaPackingSnapshot, FbaPalletInput, FbaPlanOptions, FbaPlanView } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import { FbaAutoError, type FbaAutoActor } from '../fba-automation/common.js'
import { FbaSendError } from './contract.js'
import { palletGate, type FbaPalletGate } from './pallet-gate.js'
import { planViewIn } from './read.service.js'
import { confirmChoice, dispatchSoon, lockPlan, publishPlanChanged, romeToday } from './send.service.js'

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const json = (v: unknown) => v as Prisma.InputJsonValue

export interface FbaPalletsView {
  planId: string
  status: string
  /** The gate: both on → `held: false`. */
  held: boolean
  gate: Pick<FbaPalletGate, 'env' | 'confirmed' | 'market'>
  /** The pallets entered (plan.packing.pallet); null = none. */
  input: FbaPalletInput | null
  pallets: number
  /** Amazon was asked with these pallets and answered (its options are newer than the pallets). */
  quoted: boolean
  pick: FbaBookingPick | null
  /** Carrier + Amazon fees above 0, euro cents: what "Book the pallet" must name. */
  estimateCents: number | null
  /** The void window a pallet booking gets (shown only; the deadline is the quote's). */
  voidHours: number
  words: string
}

function sendErrorToAuto(error: unknown): never {
  if (error instanceof FbaSendError) throw new FbaAutoError(error.httpStatus === 404 ? 'NOT_FOUND' : error.httpStatus === 403 ? 'FORBIDDEN' : error.httpStatus === 409 ? 'CONFLICT' : 'REFUSED', error.message)
  throw error
}

const packingOf = (plan: { packing: unknown }) => plan.packing as unknown as FbaPackingSnapshot | null

async function planOf(planId: string) {
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { id: true, status: true, options: true, packing: true, source: true, marketplaceId: true } })
  if (!plan || plan.source === null) throw new FbaAutoError('NOT_FOUND', 'FBA plan not found')
  return plan
}

/** F54 "Amazon partnered · pallet (Kuehne-Nagel)": the pallets entered, not the pick's count of freight shipments. */
function pickWords(pick: FbaBookingPick, entered: number): string {
  const n = entered > 0 ? entered : pick.pallets
  return `${pick.carrier ?? 'Amazon partnered'} · pallet · ${n} pallet${n === 1 ? '' : 's'} · ${euros(pick.carrierCents ?? 0)}${(pick.feeCents ?? 0) > 0 ? ` + Amazon fee ${euros(pick.feeCents!)}` : ''}`
}

const estimateOf = (pick: FbaBookingPick) => (pick.found && pick.carrierCents !== null ? pick.carrierCents + Math.max(0, pick.feeCents ?? 0) : null)

/** The plan window's pallet read (F54 "Amazon partnered · pallet"). No Amazon call. */
export async function readPallets(planId: string, now: Date = new Date()): Promise<FbaPalletsView> {
  const plan = await planOf(planId)
  const gate = await palletGate(plan.marketplaceId)
  const packing = plan.packing as unknown as FbaPackingSnapshot | null
  const options = plan.options as unknown as FbaPlanOptions | null
  const input = packing?.pallet ?? null
  const base = { planId, status: plan.status, gate: { env: gate.env, confirmed: gate.confirmed, market: gate.market }, input, pallets: fbaPalletCount(input), voidHours: FBA_VOID_HOURS.PALLET }
  if (!gate.ok) return { ...base, held: true, quoted: false, pick: null, estimateCents: null, words: `${FBA_PALLET_BOOK_HELD_WORDS} ${gate.words}` }
  const quoted = !!input && !!options?.readAt && options.readAt >= input.savedAt && plan.status === 'WAITING_FOR_CHOICE'
  const pick = fbaBookingPick(options, packing, now.toISOString(), 'PALLET')
  const estimateCents = estimateOf(pick)
  const words = !input
    ? 'Enter the pallets (size, weight, stackable, ready day) to ask Amazon for a pallet quote.'
    : !quoted
      ? 'Amazon is asked for a pallet quote with these pallets.'
      : pick.found
        ? `${pickWords(pick, fbaPalletCount(input))}. A pallet can be voided for only ${FBA_VOID_HOURS.PALLET} hour. The run never books a pallet by itself.`
        : pick.words
  return { ...base, held: false, quoted, pick, estimateCents, words }
}

/**
 * "Get the pallet quote" (POST …/plans/:id/pallets): the pallets kept on the plan, the plan back to QUOTING so the runner
 * asks Amazon with them. Only at WAITING_FOR_CHOICE (Amazon's placement is known; nothing booked yet).
 */
export async function askPalletQuotes(planId: string, body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date()): Promise<{ plan: FbaPlanView; pallets: FbaPalletsView; words: string }> {
  const plan = await planOf(planId)
  const gate = await palletGate(plan.marketplaceId)
  if (!gate.ok) throw new FbaAutoError('COMES_LATER', `${FBA_PALLET_BOOK_HELD_WORDS} ${gate.words}`)
  if (!who.userId) throw new FbaAutoError('FORBIDDEN', 'A signed-in person asks for a pallet quote')
  const parsed = parseFbaPalletInput(body, romeToday(now), who.actor, now.toISOString())
  if ('words' in parsed) throw new FbaAutoError('REFUSED', parsed.words)
  const input = parsed.input

  const view = await prisma.$transaction(async (tx) => {
    const locked = await lockPlan(tx, planId)
    if (locked.status !== 'WAITING_FOR_CHOICE') throw new FbaAutoError('WRONG_STATE', `The plan is ${locked.status}: pallets are asked for while it waits for a choice.`)
    const options = locked.options as unknown as FbaPlanOptions | null
    if (!options?.placements?.some((p) => p.shipments.length === 1)) {
      throw new FbaAutoError('REFUSED', 'Pallet quotes are asked for a placement option of one shipment: Amazon offered none for this plan.')
    }
    const row = await tx.fbaInboundPlanV2.findUnique({ where: { id: planId }, select: { packing: true } })
    const packing = row?.packing as unknown as FbaPackingSnapshot | null
    if (!packing) throw new FbaAutoError('WRONG_STATE', 'The plan has no packing yet: pallets are asked for once Amazon has the boxes.')
    const moved = await tx.fbaInboundPlanV2.updateMany({
      where: { id: planId, status: 'WAITING_FOR_CHOICE' },
      data: { status: 'QUOTING', currentStep: 'QUOTE', packing: json({ ...packing, pallet: input }), nextCheckAt: null, lastError: null, lastErrorAt: null },
    })
    if (moved.count !== 1) throw new FbaAutoError('CONFLICT', 'The plan changed meanwhile: read it again.')
    await publishPlanChanged(tx, planId, 'QUOTING', 'QUOTE', locked.lines.map((l) => l.productId))
    return planViewIn(tx, planId)
  }, TX_OPTIONS)
  await dispatchSoon(planId)
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: planId, action: 'fba_pallet_quote_asked',
    after: { pallets: input.pallets, freightClass: input.freightClass, declaredValueCents: input.declaredValueCents, readyToShipOn: input.readyToShipOn },
    metadata: { actor: who.actor },
  }).catch(() => undefined)
  return { plan: view!, pallets: await readPallets(planId, now), words: `Amazon is asked for a pallet quote: ${fbaPalletCount(input)} pallet${fbaPalletCount(input) === 1 ? '' : 's'}, ready ${input.readyToShipOn}. Nothing is booked.` }
}

/**
 * "Book the pallet" by a person (POST …/plans/:id/pallets/book { expectCents }). Never Auto. Gate off → 409 COMES_LATER
 * with the held words; another € → 409 CONFLICT; nothing booked in either case.
 */
export async function bookPallet(planId: string, body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date()) {
  const plan = await planOf(planId)
  const gate = await palletGate(plan.marketplaceId)
  if (!gate.ok) throw new FbaAutoError('COMES_LATER', `${FBA_PALLET_BOOK_HELD_WORDS} ${gate.words}`)
  if (!who.userId) throw new FbaAutoError('FORBIDDEN', 'Booking a pallet is final: a signed-in person books it')
  const expect = body.expectCents
  if (typeof expect !== 'number' || !Number.isInteger(expect) || expect < 0) throw new FbaAutoError('REFUSED', 'Send { expectCents }: the € the window named, in cents')
  if (plan.status !== 'WAITING_FOR_CHOICE') throw new FbaAutoError('WRONG_STATE', `The plan is ${plan.status}: there is nothing to book now.`)
  const pick = fbaBookingPick(plan.options as unknown as FbaPlanOptions | null, plan.packing as unknown as FbaPackingSnapshot | null, now.toISOString(), 'PALLET')
  if (!pick.found || !pick.choice) throw new FbaAutoError('WRONG_STATE', `${pick.words} Nothing was booked.`)
  const estimateCents = estimateOf(pick)
  if (estimateCents !== expect) throw new FbaAutoError('CONFLICT', `The price changed: it is now ${euros(estimateCents ?? 0)}, not ${euros(expect)}. Nothing was booked; read it again.`)
  if ((pick.feeCents ?? 0) > 0 && !who.isOwner) throw new FbaAutoError('FORBIDDEN', `Amazon charges ${euros(pick.feeCents!)} on this send: only the Owner accepts a fee once`)

  const card = await prisma.fbaAutomationProposal.findFirst({ where: { planId, status: 'APPROVED' }, select: { id: true, runId: true, ruleId: true } })
  await prisma.fbaSendDecision.create({
    data: {
      runId: card?.runId ?? null, proposalId: card?.id ?? null, planRowId: planId, ruleId: card?.ruleId ?? 'person', level: 'PROPOSE', verdict: 'PASS',
      checks: json([]), decidedAt: now, decidedBy: who.actor,
      money: json({ estimateCents, carrierCents: pick.carrierCents, feeCents: pick.feeCents, carrier: pick.carrier, voidableUntil: pick.voidableUntil, placementOptionId: pick.placementOptionId, mode: 'PALLET', pallets: pick.pallets, byPerson: true }),
      notes: `Pallet booked by a person: ${pickWords(pick, fbaPalletCount(packingOf(plan)?.pallet))}`,
    },
  })
  let view: FbaPlanView
  try {
    view = await confirmChoice(planId, pick.choice, { actor: who.actor, userId: who.userId })
  } catch (error) {
    sendErrorToAuto(error)
  }
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: planId, action: 'fba_pallet_booked_by_person',
    after: { estimateCents, carrier: pick.carrier, pallets: pick.pallets, voidableUntil: pick.voidableUntil }, metadata: { actor: who.actor, proposalId: card?.id ?? null },
  }).catch(() => undefined)
  const voidState = fbaVoidState(pick.voidableUntil, now.toISOString(), estimateCents)
  return {
    plan: view, booking: { pick, estimateCents, void: voidState },
    words: `Pallet booked: ${pickWords(pick, fbaPalletCount(packingOf(plan)?.pallet))}. ${pick.voidableUntil ? `Void free until ${pick.voidableUntil} (a pallet: about ${FBA_VOID_HOURS.PALLET} h).` : 'Amazon named no void deadline.'}`,
  }
}
