/**
 * Claude tools for fulfilment, PR 9 — what goes to Amazon for an FBA send (plan: mcp-tools/plan.md):
 *
 *   send-fba-shipment      send the draft, try a failed step again, ask for new options, send the real boxes, cancel, stop Auto
 *   confirm-fba-placement  book Amazon's placement and carrier at the exact price, or void that booking
 *   ship-fba-shipment      make the labels, or mark a shipment shipped (own stock goes down)
 *
 * They write through the services the FBA pages use. A person decides every request in Nexus (`alwaysPerson`): no switch,
 * rule, plan or undo goes around it.
 *
 *   price    the approval shows Amazon's exact price. At the run it is read again at Amazon (price-now.ts): another price,
 *            currency or option, or an ended one, books nothing. The job reads it once more before Amazon's final confirm.
 *            An Amazon fee above 0 is the Owner's alone.
 *   twice    the same boxes never go twice; after an unclear answer Amazon is read first (boxes-once.ts).
 *   pallets  read only here: a person asks for the quote and books.
 *   never    FBA Auto is no argument, and no FBA quantity changes.
 */
import { z } from 'zod'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { FBA_CANCEL_UNKNOWN_WORDS, fbaChoicePrice, fbaPackingFeeWords, fbaUnknownConfirm, type FbaChoicePrice } from '@nexus/shared/fba-booking'
import {
  FBA_OWN_CARRIER_LIMITS, FBA_SEND_COPY, fbaAutoStop, fbaIsPartnered, fbaPlanCan,
  type FbaAgreedPrice, type FbaChoiceRequest, type FbaPackingSnapshot, type FbaPlanOptions, type FbaPlanStepEntry, type FbaPlanView, type FbaShipmentBox,
  type FbaShipmentTransport,
} from '@nexus/shared/fba-send'
import prisma from '../../../db.js'
import { inboundWritesEnabled } from '../../../clients/amazon-fba-inbound-v2.client.js'
import { auditLogService } from '../../audit-log.service.js'
import { readBookPick } from '../../fba-automation/auto-chain.service.js'
import { FbaAutoError } from '../../fba-automation/common.js'
import { bookingUnclearWords, openBookingOf } from '../../fba-inbound/booking-once.js'
import { boxesStanding, FBA_BOXES_UNCLEAR_WORDS } from '../../fba-inbound/boxes-once.js'
import { readBooking, voidPlan } from '../../fba-inbound/booking.service.js'
import { FbaSendError, readPlan } from '../../fba-inbound/contract.js'
import { prepareDraft, sendDraft } from '../../fba-inbound/draft.service.js'
import { buildLabels, FbaLabelsError, readLabels } from '../../fba-inbound/labels.service.js'
import { checkPacking, FbaPackingError, sendPacking } from '../../fba-inbound/packing.service.js'
import { agreedPriceAtAmazon, money, priceWords } from '../../fba-inbound/price-now.js'
import { cancelPlan, confirmChoice, retryPlan, stopAutoPlan } from '../../fba-inbound/send.service.js'
import { markShipped, trackingOf } from '../../fba-inbound/ship.service.js'
import type { AgentTool, ToolContext, ToolRequest, ToolResult, ToolUndo } from '../tool-types.js'
import { FBA_MONEY, forClaude } from './fba-answer.js'
import { staleRefusal } from './stale-preview.js'

/* ── shared ───────────────────────────────────────────────────────────────────────────────────── */

/** A refusal in plain words: nothing was changed. */
class Wrong extends Error {}
const known = (error: unknown): error is Error =>
  error instanceof Wrong || error instanceof FbaSendError || error instanceof FbaPackingError || error instanceof FbaAutoError || error instanceof FbaLabelsError

async function answer(ctx: ToolContext, work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work()
  } catch (error) {
    if (!known(error)) throw error
    const more = error instanceof FbaSendError ? error.problems.map((p) => p.message).filter((m) => m !== error.message) : []
    return { ok: false, error: await forClaude([error.message, ...more].join(' · '), ctx) }
  }
}

/** The person who approved, as the page names them. */
async function personOf(ctx: ToolContext): Promise<{ actor: string; userId: string; isOwner: boolean }> {
  if (!ctx.userId) throw new Wrong('A signed-in person approves this in Nexus. Nothing was done.')
  const user = await prisma.userProfile.findFirst({ where: { id: ctx.userId }, select: { email: true } })
  return { actor: user?.email || ctx.userId, userId: ctx.userId, isOwner: ctx.isOwner === true }
}

/** The run stands on the approval: the dry run once more, and nothing that decides may differ from what was approved. */
function unchanged(ctx: ToolContext, fresh: Record<string, unknown>, fields: readonly string[], what: string): void {
  if (!ctx.approvedPreview || ctx.approvedByPerson !== true) throw new Wrong('This runs only after a person approved it in Nexus. Nothing was done.')
  const stale = staleRefusal(ctx.approvedPreview, fresh, fields, what)
  if (stale) throw new Wrong(stale)
}

const planArg = z.string().trim().min(1).max(64).describe('the send: planId from fba-shipment-options')
const idArg = z.string().trim().min(1).max(64)
const NOT_YET = 'Nothing happens until a person approves this in Nexus.'
const WRITES_OFF = 'Sending to Amazon is switched off on this server'
const PALLET = 'This send goes on pallets: a person asks for the quote and books it in Nexus. Claude only reads pallets.'
/** True of every step before the booking: a packing option with a fee goes only when the Owner accepted that fee. */
const PACKING_COST = 'This step books no carrier and no placement. Nexus packs only in a way that is free, or whose fee the Owner accepted. If Amazon has no free way, the send stops and the Owner decides on the page of this send. An accepted fee is in the price shown before the booking.'
const contract = {
  category: 'fulfillment' as const, riskTier: 'high' as const, readOnly: false, alwaysAsk: true, alwaysPerson: true as const, openWorld: true,
  maxClaudeTrust: 'ask' as const, restrictedFields: FBA_MONEY,
}

async function planNow(planId: string): Promise<FbaPlanView> {
  const plan = await readPlan(planId)
  if (!plan) throw new Wrong('FBA plan not found. Nothing was queued.')
  return plan
}
const planFacts = (plan: FbaPlanView) => ({ planId: plan.id, name: plan.name, status: plan.status, step: plan.step, market: plan.market, from: plan.from?.code ?? null, skus: plan.skus, units: plan.units })
const sentAtAmazon = (steps: readonly FbaPlanStepEntry[], call: FbaPlanStepEntry['call']) => steps.some((e) => e.call === call && e.result !== 'FAILED')

/* ── send-fba-shipment ────────────────────────────────────────────────────────────────────────── */

const SEND_ACTIONS = ['send', 'retry', 'options', 'boxes', 'cancel', 'stop'] as const
interface SendArgs { action: (typeof SEND_ACTIONS)[number]; planId: string; accept?: string[] }
const SEND_FIELDS = ['action', 'plan', 'lines', 'boxes'] as const
/** An approved "costs nothing" never runs when the cost is not known now. */
const CANCEL_FIELDS = [...SEND_FIELDS, 'cost'] as const

async function previewSend(a: SendArgs): Promise<Record<string, unknown>> {
  if (a.accept && a.action !== 'boxes') throw new Wrong('accept is only for action boxes. Nothing was queued.')
  const plan = await planNow(a.planId)
  const warnings: string[] = []
  const writesOn = inboundWritesEnabled()
  const out = (summary: string, atAmazon: string, cost: string, takenBack: string, more: Record<string, unknown> = {}) => {
    if (!writesOn && a.action !== 'stop') warnings.push(`${WRITES_OFF}: the step waits, and runs by itself when it is switched on.`)
    return { action: a.action, summary, plan: planFacts(plan), ...more, atAmazon, cost, takenBack, ...(warnings.length ? { warnings } : {}), note: NOT_YET }
  }
  if (a.action === 'send') {
    if (plan.status !== 'DRAFT') throw new Wrong(`This send is "${FBA_SEND_COPY.status[plan.status]}": only a draft can be sent. Nothing was queued.`)
    const { prepared } = await prepareDraft(a.planId)
    if (!prepared) throw new Wrong('The draft was sent meanwhile. Nothing was queued.')
    const units = prepared.sending.reduce((n, s) => n + s.quantity, 0)
    return out(
      `Send the draft ${plan.name} to Amazon ${prepared.market.code}: ${units} units of ${prepared.sending.length} SKUs from ${prepared.from.code}, ready on ${prepared.readyToShipOn}.`,
      'Amazon gets the plan with these SKUs and units, and works out the packing and where the boxes can go. Nothing is booked.',
      PACKING_COST,
      'Yes: it can be cancelled until a shipment is marked shipped.',
      {
        lines: prepared.sending.map((s) => ({ sku: s.sku.msku ?? s.sku.sku, units: s.quantity, cases: s.caseCounts, looseUnits: s.line.looseUnits, prepBy: s.owners.prepOwner, labelsBy: s.owners.labelOwner })),
        readyToShipOn: prepared.readyToShipOn, ownStock: `${units} units are held at ${prepared.from.code}. They leave the stock only when the shipment is marked shipped.`,
      },
    )
  }
  if (a.action === 'retry') {
    if (plan.status !== 'FAILED') throw new Wrong(`This send is "${FBA_SEND_COPY.status[plan.status]}": only a failed step can be tried again. Nothing was queued.`)
    if (plan.step === 'CONFIRM') throw new Wrong('The step that failed books the placement and the carrier: a person tries it again on the page of this send, where the price stands. Nothing was queued.')
    if (plan.packingFee) throw new Wrong(`${fbaPackingFeeWords(plan.packingFee.offered)}${plan.packingFee.offered ? ' The Owner does it on the page of this send, not here.' : ''} Nothing was queued.`)
    return out(
      `Try the failed step "${plan.step}" of ${plan.name} again.`, 'Nexus reads first what Amazon has, then does only what is missing.', PACKING_COST,
      'Yes: the send can be cancelled until a shipment is marked shipped.', { failed: { step: plan.step, message: plan.message, problems: plan.problems.map((p) => p.message) } },
    )
  }
  if (a.action === 'options') {
    if (plan.status !== 'WAITING_FOR_CHOICE') throw new Wrong(`This send is "${FBA_SEND_COPY.status[plan.status]}": new options can be asked only while it waits for a choice. Nothing was queued.`)
    return out(`Ask Amazon for new options for ${plan.name}.`, 'Amazon works out the places and carriers again. The options of now are replaced.', 'Nothing: nothing is booked.', 'The old options do not come back.')
  }
  if (a.action === 'boxes') {
    if (!writesOn) throw new Wrong(`${WRITES_OFF}: the boxes cannot go. Nothing was queued.`)
    const check = await checkPacking(a.planId, { accept: a.accept })
    if (check.newOptions) warnings.push('Amazon works out new places and carriers for these boxes: the options of now are replaced.')
    if (check.readsAmazonFirst) warnings.push('The last send of the boxes had no clear answer. Nexus reads Amazon first, and sends only when Amazon does not have them.')
    if (check.accepted.includes('WEIGHT_UNVERIFIED')) warnings.push('A weight was typed, not read from a scale: Amazon can charge for a wrong weight.')
    if (check.alreadyThere) {
      return out(
        `Mark the ${check.boxes} real boxes of ${plan.name} as sent: ${check.units} units, ${check.weightKg} kg.`, 'Nothing goes: Amazon has exactly these boxes from the plan. Its options stay.', 'Nothing.', 'Not needed: nothing changes at Amazon.',
        { boxes: { count: check.boxes, units: check.units, weightKg: check.weightKg, accepted: check.accepted, contents: check.fingerprint, alreadyAtAmazon: true } },
      )
    }
    return out(
      `Send the ${check.boxes} real boxes of ${plan.name} to Amazon: ${check.units} units, ${check.weightKg} kg.`, 'Amazon gets the size, the weight and the contents of each box. The same boxes never go twice.',
      PACKING_COST, 'No. Changed boxes can be sent again until the placement is confirmed.',
      { boxes: { count: check.boxes, units: check.units, weightKg: check.weightKg, accepted: check.accepted, contents: check.fingerprint } },
    )
  }
  if (a.action === 'stop') {
    const stop = fbaAutoStop({ status: plan.status, step: plan.step, confirmedBy: plan.confirmedBy, steps: plan.steps })
    if (stop.stage === null) throw new Wrong(`${stop.held}. Nothing was queued.`)
    return out(
      `Stop the automatic booking of ${plan.name}. Every other send goes on.`,
      stop.stage === 'PICK' ? 'Nothing: Amazon has no booking yet. The send waits for a person\'s choice.' : 'Amazon keeps the placement it has. The carrier is not booked: a person books it in Nexus, or cancels the send.',
      'Nothing new is booked.', 'This send does not go back to the automatic booking.', { stage: stop.stage },
    )
  }
  if (!fbaPlanCan({ status: plan.status, shippedShipments: plan.shipments.filter((s) => s.shippedAt).length, now: new Date().toISOString() }).cancel) {
    throw new Wrong(`This send is "${FBA_SEND_COPY.status[plan.status]}", or a shipment is marked shipped: it cannot be cancelled. Nothing was queued.`)
  }
  const booking = await readBooking(a.planId)
  if (booking.booked && booking.partnered) {
    throw new Wrong(booking.voidable && booking.mode === 'PARCEL'
      ? 'Amazon\'s carrier is booked: use confirm-fba-placement with action void, which shows what comes back. Nothing was queued.'
      : 'Amazon\'s carrier is booked and Amazon may keep the money: a person decides it on the page of this send. Nothing was queued.')
  }
  const open = openBookingOf(plan.steps, new Date())
  if (open?.mayBeLate) throw new Wrong(`${bookingUnclearWords(plan.status)} Nothing was queued.`)
  if (!open && (plan.status === 'CONFIRMING' || (!booking.booked && sentAtAmazon(plan.steps, 'confirmTransportationOptions')))) throw new Wrong('The booking is going to Amazon now: wait until it is clear, then read the send again. Nothing was queued.')
  const placed = sentAtAmazon(plan.steps, 'confirmPlacementOption')
  if (placed) warnings.push('Amazon has the placement already. When it took a placement fee, Amazon decides if it gives it back.')
  return out(
    `Cancel the send ${plan.name}: ${plan.units} units of ${plan.skus} SKUs.`, plan.amazonPlanId ? 'Amazon is asked to cancel the plan.' : 'Amazon has no plan for it yet.',
    fbaUnknownConfirm(plan.steps) ? FBA_CANCEL_UNKNOWN_WORDS : 'Cancelling costs nothing.', 'No. Make a new draft to send the units later.', { ownStock: 'The held units are free again at once.' },
  )
}

type SendState = { planId: string; state: 'SENT' | 'CANCELLED' | 'SHIPPED' | 'DRAFT' }
async function sendState(planId: string): Promise<SendState | null> {
  const plan = await readPlan(planId)
  if (!plan) return null
  const state = plan.status === 'DRAFT' ? 'DRAFT' : plan.status === 'CANCELLING' || plan.status === 'CANCELLED' ? 'CANCELLED' : plan.shipments.some((s) => s.shippedAt) ? 'SHIPPED' : 'SENT'
  return { planId, state }
}
const SEND_UNDO: ToolUndo = {
  async current(change) {
    const { planId } = (change.after ?? {}) as { planId?: string }
    return planId ? sendState(planId) : null
  },
  request(change): ToolRequest | { refusal: string } {
    const { action } = (change.before ?? {}) as { action?: string }
    const after = (change.after ?? {}) as Partial<SendState>
    if (action === 'send' && after.planId && after.state === 'SENT') return { tool: 'send-fba-shipment', args: { action: 'cancel', planId: after.planId } }
    return { refusal: 'Only a sent draft can be taken back, by cancelling it. This step stays at Amazon.' }
  },
}

const sendFbaShipment: AgentTool = {
  ...contract,
  name: 'send-fba-shipment',
  title: 'Send an FBA draft to Amazon',
  input: z.object({
    action: z.enum(SEND_ACTIONS).describe('send (the draft goes to Amazon), retry (a failed step once more), options (ask Amazon for new options), boxes (the real, packed and weighed boxes), cancel (the whole send) or stop (the automatic booking of this one send)'),
    planId: planArg,
    accept: z.array(z.enum(['WEIGHT_UNVERIFIED'])).min(1).max(1).optional().describe('boxes: WEIGHT_UNVERIFIED sends weights that were typed, not read from a scale; only when the person says so'),
  }),
  requires: [F.inboundManage],
  reversibility: 'partial',
  undo: SEND_UNDO,
  description:
    'One FBA send of this business, as the FBA pages do it: send its draft to Amazon, try a failed step again, ask for new options, send the real boxes, cancel it, or stop its automatic '
    + 'booking. It never books a placement or a carrier (confirm-fba-placement does), and never changes an FBA quantity. The same boxes never go twice: after an unclear answer Nexus reads '
    + 'Amazon first. Read fba-shipment-options before and after. Every request waits for a person to approve it in Nexus. Undo of a sent draft is a cancel; the other steps have no undo.',
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: await previewSend(args as unknown as SendArgs) })),
  execute: (args, ctx) => answer(ctx, async () => {
    const a = args as unknown as SendArgs
    const fresh = await previewSend(a)
    unchanged(ctx, fresh, a.action === 'cancel' ? CANCEL_FIELDS : SEND_FIELDS, 'the send')
    const who = await personOf(ctx)
    let result: Record<string, unknown> = {}
    if (a.action === 'send') await sendDraft(a.planId, null, who)
    else if (a.action === 'retry' || a.action === 'options') await retryPlan(a.planId, who, { neverBook: true })
    else if (a.action === 'stop') await stopAutoPlan(a.planId, who)
    else if (a.action === 'cancel') await cancelPlan(a.planId, who)
    else {
      const sent = await sendPacking(a.planId, { accept: a.accept }, who)
      if (!sent.sent) throw new Wrong(sent.words)
      result = { boxes: sent.boxes, units: sent.units, weightKg: sent.weightKg, words: sent.words }
    }
    const plan = await planNow(a.planId)
    return {
      ok: true,
      data: await forClaude({ action: a.action, ...planFacts(plan), ...result, next: 'Amazon works on it for some minutes. Read fba-shipment-options with this planId for the answer.' }, ctx),
      change: { before: { action: a.action, status: (fresh.plan as { status: string }).status }, after: await sendState(a.planId) },
    }
  }),
}

/* ── confirm-fba-placement ────────────────────────────────────────────────────────────────────── */

interface ConfirmArgs {
  action: 'book' | 'void'
  planId: string
  placementOptionId?: string
  shipments?: Array<{ shipmentId: string; transportationOptionId: string; deliveryWindowOptionId?: string; carrierName?: string; priceCents?: number; pickupOn?: string }>
}
const CONFIRM_FIELDS = ['action', 'plan', 'choice', 'price', 'refund'] as const
type StoredPlan = { options: FbaPlanOptions | null; packing: FbaPackingSnapshot | null; steps: unknown; accountId: string | null; amazonPlanId: string | null }

async function storedPlan(planId: string): Promise<StoredPlan> {
  const row = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { options: true, packing: true, steps: true, channelConnectionId: true, planId: true } })
  if (!row) throw new Wrong('FBA plan not found. Nothing was queued.')
  return { options: row.options as unknown as FbaPlanOptions | null, packing: row.packing as unknown as FbaPackingSnapshot | null, steps: row.steps, accountId: row.channelConnectionId, amazonPlanId: row.planId }
}

/** The options the person named, or Nexus's own pick (the cheapest offer, as "Book now" takes it). */
async function choiceOf(a: ConfirmArgs): Promise<{ choice: FbaChoiceRequest; warnings: string[] }> {
  if (!a.placementOptionId !== !a.shipments) throw new Wrong('Name placementOptionId and shipments together, or none of them for the pick of Nexus. Nothing was queued.')
  if (a.placementOptionId) {
    return {
      warnings: [],
      choice: {
        placementOptionId: a.placementOptionId,
        shipments: a.shipments!.map((s) => {
          const typed = s.carrierName !== undefined || s.priceCents !== undefined || s.pickupOn !== undefined
          return {
            shipmentId: s.shipmentId, transportationOptionId: s.transportationOptionId, deliveryWindowOptionId: s.deliveryWindowOptionId ?? null,
            ...(typed ? { own: { carrierName: s.carrierName ?? null, priceCents: s.priceCents ?? null, currency: 'EUR', pickupOn: s.pickupOn ?? null } } : {}),
          }
        }),
      },
    }
  }
  const { pick, verdict, words } = await readBookPick(a.planId)
  if (pick.mode === 'PALLET') throw new Wrong(`${PALLET} Nothing was queued.`)
  if (!pick.found || !pick.choice) throw new Wrong(`${pick.words}. Name placementOptionId and shipments from fba-shipment-options. Nothing was queued.`)
  return { choice: pick.choice, warnings: verdict && verdict !== 'PASS' ? [`The limits of this business say: ${words}`] : [] }
}

async function previewConfirm(a: ConfirmArgs): Promise<{ preview: Record<string, unknown>; choice: FbaChoiceRequest | null; price: FbaChoicePrice | null; stored: StoredPlan | null }> {
  const plan = await planNow(a.planId)
  if (a.action === 'void') {
    if (a.placementOptionId || a.shipments) throw new Wrong('placementOptionId and shipments are only for action book. Nothing was queued.')
    const booking = await readBooking(a.planId)
    if (booking.mode === 'PALLET') throw new Wrong(`${PALLET} Nothing was queued.`)
    if (!booking.voidable || booking.amountCents === null) throw new Wrong(`This booking cannot be voided: ${booking.booked ? booking.void.words : 'nothing is booked'} Nothing was queued.`)
    if (!booking.writesOn) throw new Wrong(`${WRITES_OFF}: a void could miss its time. Nothing was queued.`)
    return {
      choice: null, price: null, stored: null,
      preview: {
        action: 'void', summary: `Void the booking of ${plan.name} (${booking.carrier ?? 'Amazon\'s carrier'}, ${money(booking.amountCents, booking.currency ?? 'EUR')}) and cancel the send.`, plan: planFacts(plan),
        refund: { refundCents: booking.amountCents, currency: booking.currency, voidableUntil: booking.void.voidableUntil },
        atAmazon: 'Amazon cancels the plan and the carrier.', cost: 'Amazon gives the carrier price back when the void is in time.',
        takenBack: 'No. To send the units later, make a new draft.', ownStock: 'The held units are free again at once.', note: NOT_YET,
      },
    }
  }
  if (plan.status !== 'WAITING_FOR_CHOICE') throw new Wrong(`This send is "${FBA_SEND_COPY.status[plan.status]}": there is nothing to book now. Nothing was queued.`)
  if (!inboundWritesEnabled()) throw new Wrong(`${WRITES_OFF}: nothing can be booked. Nothing was queued.`)
  const stored = await storedPlan(a.planId)
  const now = new Date()
  if (['GOING', 'UNCLEAR'].includes(boxesStanding(stored.steps, null, now).state)) throw new Wrong(FBA_BOXES_UNCLEAR_WORDS)
  const { choice, warnings } = await choiceOf(a)
  const read = fbaChoicePrice(stored.options, stored.packing, choice, now.toISOString())
  if (read.ok === false) throw new Wrong(`${read.words}. Nothing was queued.`)
  const { price } = read
  if (price.mode === 'PALLET') throw new Wrong(`${PALLET} Nothing was queued.`)
  const placement = stored.options!.placements.find((p) => p.placementOptionId === choice.placementOptionId)!
  if (price.feeCents > 0) warnings.push('Amazon takes a fee for this choice: only the Owner can approve it.')
  if (!price.partnered) warnings.push('Your own carrier: Amazon books no carrier and does not know its price. You book and pay it yourself.')
  else if (!price.voidableUntil) warnings.push('Amazon names no time until which this booking can be voided.')
  return {
    choice, price, stored,
    preview: {
      action: 'book',
      summary: `Book ${plan.name} at Amazon: ${price.shipments} shipment${price.shipments === 1 ? '' : 's'}, ${price.partnered ? `Amazon's carrier ${price.carrier ?? ''}`.trim() : 'your own carrier'}, for exactly ${priceWords(price)}.`,
      plan: planFacts(plan), choice,
      goesTo: choice.shipments.map((pick) => {
        const s = placement.shipments.find((x) => x.shipmentId === pick.shipmentId)!
        const w = s.deliveryWindows.find((x) => x.deliveryWindowOptionId === pick.deliveryWindowOptionId)
        return { fulfilmentCentre: s.destinationFc, town: s.destinationTown, carrier: s.transport.find((t) => t.transportationOptionId === pick.transportationOptionId)?.carrierName ?? null, window: w ? { start: w.start, end: w.end } : null }
      }),
      price: { carrierCents: price.carrierCents, feeCents: price.feeCents, totalCents: price.totalCents, currency: price.currency },
      priceEndsAt: price.expiresAt, voidableUntil: price.voidableUntil,
      atAmazon: 'The placement is final at Amazon, and the carrier is booked.',
      cost: 'Amazon charges exactly the price shown here. When Amazon names another price at the run, nothing is booked.',
      takenBack: price.partnered && price.voidableUntil ? 'The carrier can be voided until voidableUntil; this cancels the whole send. The placement alone cannot be changed.' : 'No. The whole send can be cancelled until a shipment is marked shipped.',
      ...(warnings.length ? { warnings } : {}), note: NOT_YET,
    },
  }
}

async function book(a: ConfirmArgs, ctx: ToolContext): Promise<ToolResult> {
  const { preview, choice, price, stored } = await previewConfirm(a)
  unchanged(ctx, preview, CONFIRM_FIELDS, 'the price or the send')
  const who = await personOf(ctx)
  if (a.action === 'void') {
    const gone = await voidPlan(a.planId, who)
    return {
      ok: true, data: await forClaude({ action: 'void', planId: a.planId, status: gone.plan.status, words: gone.words }, ctx),
      change: { before: { action: 'void', refund: preview.refund }, after: { planId: a.planId, status: gone.plan.status } },
    }
  }
  if (price!.feeCents > 0 && ctx.isOwner !== true) throw new Wrong('Amazon takes a fee for this choice: only the Owner can approve it. Nothing was booked.')
  if (!stored!.accountId || !stored!.amazonPlanId) throw new Wrong('Amazon has no plan for this send. Nothing was booked.')
  const agreed: FbaAgreedPrice = { carrierCents: price!.carrierCents, feeCents: price!.feeCents, currency: price!.currency }
  let now: Awaited<ReturnType<typeof agreedPriceAtAmazon>>
  try {
    now = await agreedPriceAtAmazon({ accountId: stored!.accountId, amazonPlanId: stored!.amazonPlanId, options: stored!.options!, packing: stored!.packing, now: new Date() }, choice!, agreed)
  } catch (error) {
    throw new Wrong(`Amazon's price could not be read again (${error instanceof Error ? error.message : String(error)}). Nothing was booked.`)
  }
  if (now.ok === false) throw new Wrong(`${now.words}. Nothing was booked: ask Amazon for new options (send-fba-shipment, action options).`)
  if (now.placed) throw new Wrong('Amazon shows this placement as confirmed already. Nothing was booked: a person looks at the send in Nexus.')
  const plan = await confirmChoice(a.planId, choice!, who, { agreed })
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: a.planId, action: 'fba_booked_by_person',
    after: { ...agreed, carrier: price!.carrier, voidableUntil: price!.voidableUntil }, metadata: { actor: who.actor, askedBy: 'claude', approvalId: ctx.approvalId ?? null },
  }).catch(() => undefined)
  return {
    ok: true,
    data: await forClaude({
      action: 'book', ...planFacts(plan), price: preview.price, voidableUntil: price!.voidableUntil,
      next: 'Nexus confirms it at Amazon in the next minutes, after it read the price once more. It is booked only when fba-shipment-options (show booking) says so.',
    }, ctx),
    change: { before: { action: 'book', choice, price: preview.price }, after: { planId: a.planId, status: plan.status } },
  }
}

const ownText = z.string().trim().min(1)
const confirmFbaPlacement: AgentTool = {
  ...contract,
  name: 'confirm-fba-placement',
  title: 'Book an FBA placement and carrier',
  input: z.object({
    action: z.enum(['book', 'void']).describe('book (the placement and the carrier, at the exact price shown) or void (give a booked Amazon carrier back in time; the send is cancelled)'),
    planId: planArg,
    placementOptionId: idArg.optional().describe('book: the placement, from fba-shipment-options; leave it out with shipments for the cheapest offer, which Nexus picks'),
    shipments: z.array(z.object({
      shipmentId: idArg, transportationOptionId: idArg, deliveryWindowOptionId: idArg.optional(),
      carrierName: ownText.max(FBA_OWN_CARRIER_LIMITS.name).optional(), priceCents: z.number().int().min(0).max(FBA_OWN_CARRIER_LIMITS.priceCents).optional(),
      pickupOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).strict()).min(1).max(20).optional().describe('book: every shipment of the placement with its carrier option; your own carrier also needs deliveryWindowOptionId, and can carry carrierName, priceCents and pickupOn as the person told you'),
  }),
  // The approval shows a price: who may not see it can neither ask nor approve.
  requires: [F.inboundManage, FIELDS.financialsFeesView],
  reversibility: 'none',
  description:
    'Book where one FBA send goes and its carrier at Amazon, or void that booking in time. The placement is final at Amazon. The approval shows the exact price; at the run Nexus reads it again '
    + 'at Amazon, and another price, currency or option books nothing. A choice with an Amazon fee above 0 is approved by the Owner only. Pallets are refused: a person books them. Show the '
    + 'person the options of fba-shipment-options and ask which one. Every request waits for a person to approve it in Nexus; it cannot be undone, only voided while Amazon allows it.',
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: (await previewConfirm(args as unknown as ConfirmArgs)).preview })),
  execute: (args, ctx) => answer(ctx, () => book(args as unknown as ConfirmArgs, ctx)),
}

/* ── ship-fba-shipment ────────────────────────────────────────────────────────────────────────── */

const LABEL_KINDS = ['ITEM', 'BOX', 'HEAVY'] as const
interface ShipArgs {
  action: 'labels' | 'shipped'
  planId?: string
  kinds?: Array<(typeof LABEL_KINDS)[number]>
  shipmentId?: string
  tracking?: Array<{ boxId: string; trackingId: string }>
}
const SHIP_FIELDS = ['action', 'plan', 'labels', 'shipment', 'lines', 'tracking'] as const

async function previewShip(a: ShipArgs): Promise<Record<string, unknown>> {
  if (a.action === 'labels') {
    if (!a.planId) throw new Wrong('labels needs planId. Nothing was queued.')
    if (a.shipmentId || a.tracking) throw new Wrong('shipmentId and tracking are only for action shipped. Nothing was queued.')
    const plan = await planNow(a.planId)
    const kinds = a.kinds ?? [...LABEL_KINDS]
    const view = await readLabels(a.planId)
    const rows = view.rows.filter((r) => (kinds as readonly string[]).includes(r.kind))
    const ready = rows.filter((r) => r.state === 'READY' && r.count > 0)
    if (!view.totals.canPrint || !ready.length) throw new Wrong('No label of this send is ready to print yet. Nothing was queued.')
    return {
      action: 'labels', summary: `Make the labels of ${plan.name} as one PDF.`, plan: { planId: plan.id, name: plan.name, market: plan.market },
      labels: ready.map((r) => ({ kind: r.kind, count: r.count })), waiting: rows.filter((r) => !ready.includes(r)).map((r) => r.kind),
      atAmazon: 'Amazon gives the box labels, and the item labels of new SKUs. Nothing changes at Amazon.', cost: 'Nothing.', takenBack: 'Not needed: the PDF stays in Nexus, and can be made again.',
      note: `${NOT_YET} A person prints the PDF in Nexus.`,
    }
  }
  if (!a.shipmentId) throw new Wrong('shipped needs shipmentId: the id of the shipment in fba-shipment-options. Nothing was queued.')
  if (a.planId || a.kinds) throw new Wrong('planId and kinds are only for action labels. Nothing was queued.')
  const row = await prisma.fBAShipment.findFirst({
    where: { id: a.shipmentId, planRowId: { not: null } },
    select: {
      id: true, shipmentId: true, destinationFC: true, shippedAt: true, boxes: true, transport: true, sourceLocationId: true, planRowId: true,
      items: { select: { productId: true, quantitySent: true } },
    },
  })
  if (!row) throw new Wrong('FBA shipment not found. Nothing was queued.')
  if (row.shippedAt) throw new Wrong('This shipment is marked shipped already. Nothing was queued.')
  const plan = await planNow(row.planRowId!)
  if (plan.status !== 'READY_TO_SHIP') throw new Wrong(`This send is "${FBA_SEND_COPY.status[plan.status]}": mark it shipped when the labels are ready. Nothing was queued.`)
  const booking = await readBooking(plan.id)
  if (booking.mode === 'PALLET') throw new Wrong(`${PALLET} Nothing was queued.`)
  const boxes = (Array.isArray(row.boxes) ? row.boxes : []) as unknown as FbaShipmentBox[]
  const partnered = fbaIsPartnered(row.transport as unknown as FbaShipmentTransport | null)
  if (partnered && a.tracking) throw new Wrong('Amazon\'s carrier gives the tracking numbers itself: leave tracking out. Nothing was queued.')
  const tracking = trackingOf({ tracking: a.tracking }, boxes, partnered, row.id)
  // What markShipped takes: Amazon's shipment items, else the contents of the boxes.
  const units = new Map<string, number>()
  for (const item of row.items) units.set(item.productId, (units.get(item.productId) ?? 0) + item.quantitySent)
  if (!units.size) for (const item of boxes.flatMap((b) => b.items)) {
    const line = plan.lines.find((l) => l.msku === item.msku)
    if (line) units.set(line.productId, (units.get(line.productId) ?? 0) + item.quantity)
  }
  const from = row.sourceLocationId ?? plan.from?.locationId
  if (!from || !units.size) throw new Wrong('This shipment names no units or no warehouse: a person looks at it in Nexus. Nothing was queued.')
  const levels = await prisma.stockLevel.findMany({ where: { locationId: from, productId: { in: [...units.keys()] }, variationId: null }, select: { productId: true, quantity: true } })
  const skuOf = (productId: string) => plan.lines.find((l) => l.productId === productId)?.sku ?? productId
  const stock = [...units].map(([productId, out]) => {
    const now = levels.find((l) => l.productId === productId)?.quantity ?? 0
    if (now < out) throw new Wrong(`${skuOf(productId)}: ${now} units in stock, but ${out} are in this shipment. Nothing was queued.`)
    return { sku: skuOf(productId), from: now, to: now - out }
  })
  const total = [...units.values()].reduce((n, u) => n + u, 0)
  const warnings = booking.voidable ? ['The carrier cannot be voided any more after this.'] : []
  return {
    action: 'shipped', summary: `Mark shipment ${row.shipmentId} to ${row.destinationFC} as shipped: ${boxes.length} boxes, ${total} units leave ${plan.from?.code ?? 'the warehouse'}.`,
    shipment: { shipmentId: row.id, shipmentConfirmationId: row.shipmentId, fulfilmentCentre: row.destinationFC, boxes: boxes.length, partnered },
    lines: [...units].map(([productId, n]) => ({ sku: skuOf(productId), units: n })), ...(tracking ? { tracking } : {}), ownStock: stock,
    atAmazon: partnered ? 'Nothing is sent. Nexus reads the tracking numbers of Amazon\'s carrier.' : 'Amazon gets one tracking number per box.',
    cost: 'Amazon charges nothing for this step.', takenBack: 'No. The own stock goes down at once, and the send cannot be cancelled any more.',
    ...(warnings.length ? { warnings } : {}), note: `${NOT_YET} Only when the boxes left the warehouse. The FBA quantity is Amazon's own number and is not changed.`,
  }
}

const shipFbaShipment: AgentTool = {
  ...contract,
  name: 'ship-fba-shipment',
  title: 'FBA labels, and mark shipped',
  input: z.object({
    action: z.enum(['labels', 'shipped']).describe('labels (make the PDF of a send) or shipped (the boxes of one shipment left the warehouse)'),
    planId: planArg.optional(),
    kinds: z.array(z.enum(LABEL_KINDS)).min(1).max(LABEL_KINDS.length).optional().describe('labels: only ITEM, BOX or HEAVY labels (default: all that are ready)'),
    shipmentId: idArg.optional().describe('shipped: the id of one shipment, from fba-shipment-options'),
    tracking: z.array(z.object({ boxId: idArg, trackingId: z.string().trim().min(1).max(100) }).strict()).min(1).max(250).optional()
      .describe('shipped, your own carrier only: one tracking number for each box, as the person gave them'),
  }),
  requires: [F.inboundManage],
  reversibility: 'none',
  description:
    'Make the labels of one FBA send as a PDF in Nexus, or mark one of its shipments as shipped. Shipped lowers the stock of the own warehouse by the units in the boxes and sends your own '
    + 'carrier\'s tracking numbers to Amazon; the FBA quantity is never changed. Say shipped only when the person told you that the boxes left. Pallets are refused: a person does them. '
    + 'Every request waits for a person to approve it in Nexus, and a shipped shipment cannot be undone.',
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: await previewShip(args as unknown as ShipArgs) })),
  execute: (args, ctx) => answer(ctx, async () => {
    const a = args as unknown as ShipArgs
    const fresh = await previewShip(a)
    unchanged(ctx, fresh, SHIP_FIELDS, 'the shipment')
    const who = await personOf(ctx)
    if (a.action === 'labels') {
      const made = await buildLabels(a.planId!, { kinds: (fresh.labels as Array<{ kind: string }>).map((l) => l.kind) }, who)
      return {
        ok: true, data: await forClaude({ action: 'labels', planId: a.planId, labels: made.printed?.labels ?? null, next: 'A person prints the PDF on the page of this send in Nexus.' }, ctx),
        change: { before: { action: 'labels' }, after: { planId: a.planId, labels: fresh.labels } },
      }
    }
    const plan = await markShipped(a.shipmentId!, { tracking: a.tracking }, who)
    return {
      ok: true, data: await forClaude({ action: 'shipped', ...planFacts(plan), shipment: fresh.shipment, ownStock: fresh.ownStock }, ctx),
      change: { before: { action: 'shipped', lines: fresh.lines }, after: { shipmentId: a.shipmentId, shipped: true } },
    }
  }),
}

export const FBA_AMAZON_TOOLS: AgentTool[] = [sendFbaShipment, confirmFbaPlacement, shipFbaShipment]
