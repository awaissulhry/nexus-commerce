/**
 * MCP full control 08 S13 — sending stock into Amazon FBA (decided S-3, Owner 2026-10-01): Claude asks to plan the
 * shipment (plan-fba-shipment) and reads where it stands and what Amazon offers (fba-shipment-options). Confirming at
 * Amazon — the shipments, fulfilment centres, carriers and fees — stays a person's click in Nexus: no tool here reaches it.
 *
 * Step 4 Send to FBA (2026-10-07): both tools run on the SAME services as the Matrix "Send to FBA…" dialog
 * (services/fba-inbound/, through its contract): one rule for the boxes and the refusals, one job that talks to Amazon
 * outside any request. Drafts (Owner 2026-10-08): plan-fba-shipment puts the SKUs into the ONE open DRAFT for that
 * warehouse and market, exactly as the dialog's "Add to draft" does — nothing is held, nothing reaches Amazon. A person
 * sends the draft from Fulfillment › Outbound › FBA shipments ("Send to Amazon": the checks again, the holds, Amazon's
 * steps). FBA stock is Amazon's number: nothing here writes it.
 *
 * Plan mcp-tools PR 5 (Owner 2026-12-15) — also the mixed box, the prep and label owner of SKUs that have none (as the
 * dialog asks for them; one that is set is never changed here: set-case-sizes), the day alone, and deleting a draft. A
 * delete cannot be undone, so a person always decides it (person-locks.ts).
 */

import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { FBA_SEND_COPY, lineCases, lineUnits, sendSummary, type FbaDraftAddRequest, type FbaMixedBox, type FbaPlanView, type FbaSendDraft, type FbaSendLine, type FbaSendOwners } from '@nexus/shared/fba-send'
import { CASE_COPY, type CaseCount } from '@nexus/shared/stock-cases'
import prisma from '../../../db.js'
import type { AgentTool, ToolRequest, ToolResult, ToolUndo } from '../tool-types.js'
import { personLockOf, personLocked } from '../person-locks.js'
import { amazonSkusInMarket } from '../../listings/reported-sku.js'
import { addToDraft, deleteDraft, FbaSendError, readPlan, readPlanDetail, readPlanList, readSendDraft } from '../../fba-inbound/contract.js'
import { FbaPackingError, listBoxes } from '../../fba-inbound/packing.service.js'
import { openDraftOf } from '../../fba-inbound/read.service.js'
import { defaultStockLocation } from '../../default-stock-location.js'
import { FbaLabelsError, readLabels } from '../../fba-inbound/labels.service.js'
import { readPallets } from '../../fba-inbound/pallets.service.js'
import { readBooking } from '../../fba-inbound/booking.service.js'
import { FbaAutoError } from '../../fba-automation/common.js'
import { FBA_MONEY, forClaude } from './fba-answer.js'

const PLAN_MAX_SKUS = 50
const NOT_YET = 'Nothing changes until a person approves this in Nexus.'
const PERSON_CONFIRMS = 'Where it goes (shipments, fulfilment centres, carrier, Amazon\'s fees) and the price are asked for with confirm-fba-placement; a person always approves them in Nexus.'
const PERSON_SENDS = `The draft goes to Amazon with send-fba-shipment, which a person always approves in Nexus, or from Fulfillment › Outbound › ${FBA_SEND_COPY.pageTitle} ("Send to Amazon"): Nexus checks it again, holds the units and starts Amazon's steps.`
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value)
type Refusal = { error: string }
/** One sentence, ending with its full stop. */
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)
const refused = (r: unknown): r is Refusal => !!r && typeof r === 'object' && 'error' in r

// ── plan-fba-shipment ─────────────────────────────────────────────────────────────────────────────────

interface Prepared {
  request: FbaDraftAddRequest
  draft: FbaSendDraft
  lines: FbaSendLine[]
  /** What "Send to Amazon" would refuse today (the shared rule): the draft keeps the SKUs, a person fixes these first. */
  beforeSending: string[]
  /** The open draft these lines go into, as it is now; null = a new one is made. */
  now: FbaPlanView | null
}

/** The open draft of a warehouse (its code, else the default one) and a market, for a change that names no SKU. */
async function openDraft(from: string | undefined, market: string): Promise<string | null> {
  const [location, place] = await Promise.all([
    from ? prisma.stockLocation.findFirst({ where: { code: from, type: 'WAREHOUSE', isActive: true }, select: { id: true } }) : defaultStockLocation(),
    prisma.marketplace.findFirst({ where: { channel: 'AMAZON', code: market, marketplaceId: { not: null } }, select: { marketplaceId: true } }),
  ])
  return location && place?.marketplaceId ? openDraftOf(prisma, location.id, place.marketplaceId) : null
}

/** The lines the dialog's "Add to draft" would send, and what the shared rule says about sending them. Writes nothing. */
async function prepare(args: Record<string, unknown>): Promise<Prepared | Refusal> {
  const asked = (args.lines ?? []) as Array<{ productId: string; cases?: number | CaseCount[]; units?: number; quantity?: number }>
  if (args.planId) return { error: 'planId is only for action delete: the draft is found by its warehouse and market.' }
  if (!args.marketplace) return { error: 'marketplace is required: the Amazon market, e.g. IT.' }
  const mixedBox = (args.mixedBox as FbaMixedBox | undefined) ?? null
  const owners = (args.owners as FbaSendOwners | undefined) ?? null
  if (!asked.length && !mixedBox && !args.readyToShipOn) return { error: 'Give lines, or a new day or mixed box for the open draft.' }
  if (!asked.length && owners) return { error: 'owners are for the SKUs in lines: name them.' }
  const ids = asked.map((line) => line.productId)
  if (new Set(ids).size !== ids.length) return { error: 'A product is on two lines: give each product one line.' }
  let draft: FbaSendDraft
  try {
    const openId = ids.length ? null : await openDraft(args.from as string | undefined, String(args.marketplace))
    if (!ids.length && !openId) return { error: 'There is no open draft for this warehouse and market yet: give lines to make one.' }
    draft = await readSendDraft(openId ? { productIds: [], planId: openId } : { productIds: ids, from: (args.from as string | undefined) ?? null, market: String(args.marketplace) })
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
  if (!draft.from) return { error: `${FBA_SEND_COPY.problem.notWarehouse}. Nothing was changed.` }
  if (!draft.markets.some((m) => m.code === draft.market)) return { error: `${FBA_SEND_COPY.problem.noAccount(draft.market)}. Nothing was changed.` }
  // Sealed cases per case size. A plain number stands for the SKU's ONE case size; a SKU with several names each size.
  const lines: FbaSendLine[] = []
  for (const line of asked) {
    const sku = draft.skus.find((s) => s.productId === line.productId)
    const looseUnits = line.units ?? line.quantity ?? 0
    if (Array.isArray(line.cases) || line.cases === undefined || line.cases === 0) {
      lines.push({ productId: line.productId, cases: Array.isArray(line.cases) ? line.cases : [], looseUnits })
      continue
    }
    const sizes = sku?.caseSizes ?? []
    if (sizes.length !== 1) {
      const name = sku?.sku ?? line.productId
      return {
        error: sizes.length === 0
          ? `${name}: ${CASE_COPY.noSize}. Nothing was changed.`
          : `${name} has ${CASE_COPY.sizes(sizes.map((size) => size.unitsPerCase))}: give the cases of each size as [{ unitsPerCase, cases }]. Nothing was changed.`,
      }
    }
    lines.push({ productId: line.productId, cases: [{ unitsPerCase: sizes[0].unitsPerCase, cases: line.cases }], looseUnits })
  }
  // Without a new day an open draft keeps its own.
  const now = draft.draftId ? await readPlan(draft.draftId) : null
  const day = typeof args.readyToShipOn === 'string' && args.readyToShipOn ? args.readyToShipOn : null
  const readyToShipOn = day ?? now?.readyToShipOn ?? draft.readyToShipOn
  const summary = sendSummary(draft, { lines, readyToShipOn, mixedBox, owners })
  // A SKU whose listing has no single seller SKU reads "no listing" in the shared rule; Claude gets the exact reason.
  const conflicts = summary.blocking.some((problem) => problem.code === 'NO_LISTING')
    ? await amazonSkusInMarket(prisma as never, { accountId: draft.markets.find((m) => m.code === draft.market)!.accountId, marketplace: draft.market, products: draft.skus.map((sku) => ({ id: sku.productId, sku: sku.sku })) })
    : new Map()
  const beforeSending = !asked.length ? [] : [...new Set(summary.blocking.filter((problem) => problem.code !== 'NO_UNITS').map((problem) => {
    if (problem.code === 'NO_OWNERS') return sentence(`${problem.message} — ${FBA_SEND_COPY.ownersForClaude}`)
    const conflict = problem.code === 'NO_LISTING' && problem.productId ? conflicts.get(problem.productId) : undefined
    return sentence(conflict && conflict.ok === false && conflict.code === 'CONFLICT' ? conflict.sentence : problem.message)
  }))]
  return {
    request: { from: draft.from.code, market: draft.market, readyToShipOn, lines, mixedBox, owners },
    draft,
    lines,
    beforeSending,
    now,
  }
}

/** The draft a delete names, or why it cannot go. */
async function draftToDelete(args: Record<string, unknown>): Promise<FbaPlanView | Refusal> {
  const others = ['lines', 'from', 'marketplace', 'readyToShipOn', 'mixedBox', 'owners'].filter((key) => args[key] !== undefined)
  if (others.length) return { error: `${others.join(', ')}: not for action delete. Give only planId.` }
  if (!args.planId) return { error: 'planId is required to delete a draft: fba-shipment-options lists the drafts.' }
  const plan = await readPlan(String(args.planId))
  if (!plan) return { error: 'FBA plan not found' }
  if (plan.status !== 'DRAFT') return { error: `This send is "${FBA_SEND_COPY.status[plan.status]}": only a draft can be deleted.` }
  return plan
}

/** The draft's own numbers for these SKUs (0 = not in it), its day and its box. */
function draftState(plan: FbaPlanView | null, productIds: readonly string[]) {
  return {
    lines: productIds.map((productId) => {
      const line = plan?.lines.find((l) => l.productId === productId)
      return { productId, cases: (line?.cases ?? []).filter((c) => c.cases > 0), units: line?.looseUnits ?? 0 }
    }),
    readyToShipOn: plan?.readyToShipOn ?? null,
    mixedBox: plan?.mixedBox ?? null,
  }
}
type DraftState = ReturnType<typeof draftState>

const DRAFT_UNDO: ToolUndo = {
  async current(change) {
    const after = (change.after ?? {}) as Partial<DraftState> & { planId?: string }
    const plan = after.planId ? await readPlan(after.planId) : null
    if (!plan || plan.status !== 'DRAFT') return { planId: after.planId, gone: true }
    return { planId: plan.id, ...draftState(plan, (after.lines ?? []).map((line) => line.productId)) }
  },
  request(change): ToolRequest | { refusal: string } {
    const before = (change.before ?? {}) as Partial<DraftState> & { action?: string; marketplace?: string; from?: string; existed?: boolean }
    const after = (change.after ?? {}) as Partial<DraftState>
    if (before.action === 'delete') return { refusal: 'A deleted draft does not come back: fill a new one.' }
    if (!before.lines || !before.marketplace) return { refusal: 'This change does not keep the old lines: change the draft in Nexus.' }
    if (before.existed && !before.mixedBox && after.mixedBox) return { refusal: 'The draft had no mixed box of its own before: set it back in Nexus.' }
    const day = before.readyToShipOn && before.readyToShipOn !== after.readyToShipOn ? { readyToShipOn: before.readyToShipOn } : {}
    const box = before.mixedBox && JSON.stringify(before.mixedBox) !== JSON.stringify(after.mixedBox) ? { mixedBox: before.mixedBox } : {}
    return { tool: 'plan-fba-shipment', args: { marketplace: before.marketplace, from: before.from, ...(before.lines.length ? { lines: before.lines } : {}), ...day, ...box } }
  },
}

const planFbaShipment: AgentTool = {
  name: 'plan-fba-shipment',
  title: 'Plan an FBA shipment',
  input: z.object({
    action: z.enum(['add', 'delete']).default('add').describe('add (default): put SKUs, the day or the mixed box in the draft; delete: delete a whole draft (planId)'),
    planId: z.string().trim().min(1).max(64).optional().describe('delete: the draft, from fba-shipment-options'),
    marketplace: z.preprocess(upper, z.string().min(2).max(20)).optional().describe('add: the Amazon market the stock goes to, e.g. IT'),
    lines: z.array(z.object({
      productId: z.string().trim().min(1).max(64).describe('Nexus product id of a SKU (a parent stands for its variations: name them)'),
      cases: z.union([
        z.array(z.object({
          unitsPerCase: z.coerce.number().int().min(1).max(10_000).describe('the case size: units in one sealed case'),
          cases: z.coerce.number().int().min(0).max(10_000).describe('sealed cases of that size'),
        })).max(5),
        z.coerce.number().int().min(0).max(10_000),
      ]).optional().describe('sealed cases to send, as identical case boxes per case size: [{ unitsPerCase, cases }], or a number when the SKU has one case size (needs each case size\'s dimensions and weight)'),
      units: z.coerce.number().int().min(0).max(10_000).optional().describe('loose units to send, packed in mixed boxes (needs the SKU\'s unit weight)'),
      quantity: z.coerce.number().int().min(0).max(10_000).optional().describe('older name for units'),
    })).min(1).max(PLAN_MAX_SKUS).optional().describe(`add: the SKUs, 1 to ${PLAN_MAX_SKUS}; a SKU with no cases and no units is taken out of the draft`),
    from: z.string().trim().min(1).max(40).optional().describe('the warehouse the boxes leave from, by its code (default: the default warehouse)'),
    readyToShipOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('the day the boxes are ready, YYYY-MM-DD (default: the draft\'s day, else the next working day)'),
    mixedBox: z.object({
      lengthCm: z.coerce.number().positive().max(1_000), widthCm: z.coerce.number().positive().max(1_000), heightCm: z.coerce.number().positive().max(1_000),
      emptyKg: z.coerce.number().min(0).max(1_000), maxKg: z.coerce.number().positive().max(1_000),
    }).strict().optional().describe('the box for loose units: its size in cm, the empty weight and the most it may weigh, in kg'),
    owners: z.object({ prepOwner: z.enum(['AMAZON', 'SELLER']), labelOwner: z.enum(['AMAZON', 'SELLER']) }).strict().optional()
      .describe('who preps and who labels, only for the SKUs in lines that have none; Nexus keeps it for these SKUs. Ask the person, never choose'),
  }),
  requires: [F.inboundManage],
  category: 'fulfillment',
  riskTier: 'medium',
  readOnly: false,
  requiresApprovalDefault: true,
  openWorld: false,
  // The old lines come back; an owner that was set, and an empty draft that was made, stay.
  reversibility: 'partial',
  maxClaudeTrust: 'confirm',
  alwaysPersonFor: personLockOf('plan-fba-shipment'),
  // A deleted draft does not come back: never by code in Claude, a person approves it in Nexus.
  trustCeilingFor: (args) => (personLocked('plan-fba-shipment', args) ? { level: 'ask', why: 'a deleted draft does not come back: a person approves it in Nexus' } : null),
  undo: DRAFT_UNDO,
  description:
    'Put SKUs into the FBA shipment draft for a warehouse and an Amazon market, exactly as the Matrix "Send to FBA…" '
    + 'dialog\'s "Add to draft" does: sealed cases per case size and loose units. There is ONE open draft per warehouse '
    + 'and market; a SKU already in it takes the new numbers, a SKU with no cases and no units is taken out. Nothing is '
    + 'held and nothing reaches Amazon: send-fba-shipment asks for that, or a person presses "Send to '
    + 'Amazon" in Nexus; then Nexus checks it again, holds the units at the warehouse and creates the plan at Amazon. '
    + 'Where it goes and the price come after that, with confirm-fba-placement. The answer lists what "Send to Amazon" would refuse today (no Amazon listing in the market, Prep by / '
    + 'Labels by not set, more than free, an incomplete ship-from address, …) so it can be fixed first. FBA stock is '
    + 'Amazon\'s number and never changes here. It can also set the day, the mixed box and the prep and label owner of SKUs '
    + 'that have none, or delete a draft. Waits for a person: approved in Nexus, or confirmed in Claude with the asker\'s '
    + 'authenticator code when the business set it so; a person always approves a delete.',
  async handler(args): Promise<ToolResult> {
    if (args.action === 'delete') {
      const gone = await draftToDelete(args)
      if (refused(gone)) return { ok: false, error: gone.error }
      return { ok: true, preview: {
        action: 'delete', summary: `Delete the draft ${gone.name}: ${gone.units} units of ${gone.skus} SKUs. Nothing was sent or held.`,
        draft: { planId: gone.id, existing: true }, marketplace: gone.market, from: { code: gone.from?.code ?? null }, readyToShipOn: gone.readyToShipOn,
        lines: gone.lines.map((line) => ({ sku: line.sku, quantity: line.quantity })), totals: { skus: gone.skus, units: gone.units },
        warning: 'A deleted draft does not come back.', note: NOT_YET,
      } }
    }
    const plan = await prepare(args)
    if (refused(plan)) return { ok: false, error: plan.error }
    const { draft, lines } = plan
    const { mixedBox, owners } = plan.request
    const summary = sendSummary(draft, { lines, readyToShipOn: plan.request.readyToShipOn ?? draft.readyToShipOn, mixedBox: mixedBox ?? null, owners: owners ?? null })
    const skuOf = new Map(draft.skus.map((sku) => [sku.productId, sku]))
    const inDraft = new Map(draft.lines.map((line) => [line.productId, lineUnits(line)]))
    const from = draft.from!
    return {
      ok: true,
      preview: {
        summary: lines.length
          ? `Add ${summary.units} units of ${summary.skus} SKUs to the FBA draft from ${from.code} to Amazon ${draft.market}. Nothing is held or sent to Amazon.`
          : `Change the ${mixedBox && args.readyToShipOn ? 'day and the mixed box' : mixedBox ? 'mixed box' : 'day'} of the FBA draft from ${from.code} to Amazon ${draft.market}. Nothing is held or sent to Amazon.`,
        marketplace: draft.market,
        from: { code: from.code, town: from.town, address: draft.address.summary },
        readyToShipOn: plan.request.readyToShipOn,
        draft: draft.draftId ? { planId: draft.draftId, existing: true } : { existing: false },
        lines: lines.map((line) => {
          const sku = skuOf.get(line.productId)!
          const out = lineCases(line) === 0 && line.looseUnits === 0
          return {
            sku: sku.msku ?? sku.sku,
            ...(sku.msku && sku.msku !== sku.sku ? { productSku: sku.sku } : {}),
            ...(out ? { takenOut: true } : { cases: line.cases.filter((c) => c.cases > 0), units: line.looseUnits, quantity: lineUnits(line) }),
            ...(inDraft.has(line.productId) ? { inDraftNow: inDraft.get(line.productId) } : {}),
            freeNow: sku.free,
            prepBy: sku.prepOwner,
            labelsBy: sku.labelOwner,
          }
        }),
        ...(mixedBox ? { mixedBox: { from: plan.now?.mixedBox ?? null, to: mixedBox } } : {}),
        ...(owners ? { owners: { ...owners, savedFor: lines.filter((line) => lineUnits(line) > 0).map((line) => skuOf.get(line.productId)!).filter((sku) => !sku.prepOwner || !sku.labelOwner).map((sku) => sku.sku) } } : {}),
        totals: { skus: summary.skus, units: summary.units, boxes: summary.boxes, caseBoxes: summary.caseBoxes, mixedBoxes: summary.mixedBoxes, weightKg: summary.weightKg },
        ...(plan.beforeSending.length ? { beforeSending: plan.beforeSending } : {}),
        ...(summary.warnings.length ? { warnings: summary.warnings.map((warning) => warning.message) } : {}),
        note: `${NOT_YET} ${PERSON_SENDS} ${PERSON_CONFIRMS}`,
      },
    }
  },
  async execute(args, ctx): Promise<ToolResult> {
    if (args.action === 'delete') {
      const gone = await draftToDelete(args)
      if (refused(gone)) return { ok: false, error: gone.error }
      try {
        await deleteDraft(gone.id, { actor: ctx.userId ?? 'claude', userId: ctx.userId ?? null })
      } catch (error) {
        if (error instanceof FbaSendError) return { ok: false, error: `${sentence(error.message)} Nothing was changed.` }
        throw error
      }
      return { ok: true, data: { planId: gone.id, deleted: true }, change: { before: { action: 'delete', name: gone.name, units: gone.units }, after: { planId: gone.id, gone: true } } }
    }
    const plan = await prepare(args)
    if (refused(plan)) return { ok: false, error: plan.error }
    try {
      const { planId } = await addToDraft(plan.request, { actor: ctx.userId ?? 'claude', userId: ctx.userId ?? null }, 'claude')
      const ids = plan.lines.map((line) => line.productId)
      const before = { action: 'add', marketplace: plan.request.market, from: plan.request.from, existed: !!plan.now, ...draftState(plan.now, ids) }
      return {
        ok: true,
        data: {
          planId,
          draft: true,
          units: plan.lines.reduce((n, l) => n + lineUnits(l), 0),
          ...(plan.beforeSending.length ? { beforeSending: plan.beforeSending } : {}),
          next: `${PERSON_SENDS} ${PERSON_CONFIRMS}`,
        },
        change: { before, after: { planId, ...draftState(await readPlan(planId), ids) } },
      }
    } catch (error) {
      if (error instanceof FbaSendError) {
        const extra = error.problems.filter((problem) => problem.message !== error.message).map((problem) => problem.message)
        return { ok: false, error: `${[error.message, ...extra].map(sentence).join(' ')} Nothing was changed.` }
      }
      return { ok: false, error: `The draft was not changed: ${error instanceof Error ? error.message : String(error)}` }
    }
  },
}

// ── fba-shipment-options ──────────────────────────────────────────────────────────────────────────────

/** What the plan stands at and what Amazon offered, from the snapshot the job stored — Amazon is not called. */
function optionsView(plan: FbaPlanView) {
  return {
    plan: { id: plan.id, name: plan.name, status: plan.status, statusText: FBA_SEND_COPY.status[plan.status], step: plan.step, market: plan.market, from: plan.from?.code ?? null, units: plan.units, skus: plan.skus },
    ...(plan.message ? { message: plan.message } : {}),
    ...(plan.problems.length ? { amazonProblems: plan.problems } : {}),
    options: plan.options
      ? {
          readAt: plan.options.readAt,
          expiresAt: plan.options.expiresAt,
          placements: plan.options.placements.map((placement) => ({
            placementOptionId: placement.placementOptionId,
            status: placement.status,
            expiresAt: placement.expiresAt,
            fees: placement.fees,
            discounts: placement.discounts,
            shipments: placement.shipments.map((shipment) => ({
              shipmentId: shipment.shipmentId,
              fulfilmentCentre: shipment.destinationFc,
              town: shipment.destinationTown,
              transport: shipment.transport.map((t) => ({ transportationOptionId: t.transportationOptionId, carrier: t.carrierName ?? t.carrierCode, shippingMode: t.shippingMode, shippingSolution: t.shippingSolution, quote: t.quote })),
              deliveryWindows: shipment.deliveryWindows.map((w) => ({ deliveryWindowOptionId: w.deliveryWindowOptionId, start: w.start, end: w.end })),
            })),
          })),
        }
      : null,
    ...(plan.choice ? { choice: plan.choice } : {}),
    shipments: plan.shipments.map((shipment) => ({ id: shipment.id, shipmentConfirmationId: shipment.shipmentConfirmationId, fulfilmentCentre: shipment.destinationFc, status: shipment.status, units: shipment.units, boxes: shipment.boxes.length, shippedAt: shipment.shippedAt })),
    steps: plan.steps.map((step) => ({ step: step.step, call: step.call, result: step.result, startedAt: step.startedAt, finishedAt: step.finishedAt, ...(step.problems.length ? { problems: step.problems } : {}) })),
    can: plan.can,
    note: PERSON_CONFIRMS,
  }
}

/** What each `show` adds to a plan: the send window's own reads. */
const SHOW = ['details', 'boxes', 'labels', 'booking', 'pallets'] as const
type Show = (typeof SHOW)[number]
async function shown(planId: string, show: Show): Promise<unknown> {
  if (show === 'boxes') return listBoxes(planId)
  if (show === 'labels') return readLabels(planId)
  if (show === 'booking') return readBooking(planId)
  if (show === 'pallets') return readPallets(planId)
  const plan = await readPlanDetail(planId)
  if (!plan) return null
  return {
    lines: plan.lines, readyToShipOn: plan.readyToShipOn, mixedBox: plan.mixedBox, holdEndsAt: plan.holdEndsAt ?? null, totalWeightKg: plan.totalWeightKg ?? null,
    placementLoads: plan.placementLoads ?? [], transport: plan.transport ?? null, costs: plan.costs ? { currency: plan.costs.currency, packing: plan.costs.packing, placementFees: plan.costs.placementFees, placementDiscounts: plan.costs.placementDiscounts, carrier: plan.costs.carrier, total: plan.costs.total, perUnit: plan.costs.perUnit } : null,
    serviceCosts: plan.serviceCosts ?? null, settled: plan.settled ?? null,
    stoppedByAPerson: plan.runStopped ?? null, limitChecks: plan.decision ?? null, spaceAtAmazon: plan.capacity ?? null, receiving: plan.receiving ?? null,
    notKnownYet: plan.comingLater ?? [],
  }
}

const planRow = (plan: FbaPlanView) => ({
  id: plan.id, name: plan.name, status: plan.status, statusText: FBA_SEND_COPY.status[plan.status], market: plan.market, from: plan.from?.code ?? null,
  units: plan.units, skus: plan.skus, shippedUnits: plan.shippedUnits, readyToShipOn: plan.readyToShipOn, createdAt: plan.createdAt, createdBy: plan.createdBy,
  ...(plan.message ? { message: plan.message } : {}),
  shipments: plan.shipments.map((shipment) => ({ id: shipment.id, shipmentConfirmationId: shipment.shipmentConfirmationId, fulfilmentCentre: shipment.destinationFc, status: shipment.status, units: shipment.units })),
  receiving: plan.receiving ? { sent: plan.receiving.sent, received: plan.receiving.received, missing: plan.receiving.missing } : null,
})

const fbaShipmentOptions: AgentTool = {
  name: 'fba-shipment-options',
  title: 'FBA shipments',
  input: z.object({
    planId: z.string().trim().min(1).max(64).optional().describe('one Send to FBA plan in Nexus (the planId plan-fba-shipment answered); leave it out for the list of plans'),
    show: z.array(z.enum(SHOW)).max(SHOW.length).default([]).describe('with planId, also: details (lines, loads per placement, a stop by a person, limit checks), boxes (what is packed), labels (what is ready to print), booking (carrier and until when it can be voided), pallets'),
    list: z.enum(['drafts', 'active', 'done']).optional().describe('the list: only drafts, only plans in progress, or only done (default: all)'),
    productId: z.string().trim().min(1).max(64).optional().describe('the list: only plans with this product'),
    limit: z.coerce.number().int().min(1).max(50).optional().describe('the list: plans per page (default 25, max 50)'),
    cursor: z.string().trim().min(1).max(200).optional().describe('the list: nextCursor from the previous page, with the same filters'),
  }),
  requires: [F.inboundManage],
  restrictedFields: FBA_MONEY,
  category: 'fulfillment',
  riskTier: 'low',
  readOnly: true,
  openWorld: false,
  description:
    'Without planId: the Send to FBA plans, with their shipments and what Amazon has received. With planId: where that plan stands — its status and steps '
    + '(with Amazon\'s own problems when a step failed), and the options Amazon offered: each placement with its shipments, fulfilment centres, carriers, '
    + 'quotes, delivery windows, fees and expiry. show adds the boxes, the labels, the booking with its void time, the pallets or the details. All as Nexus '
    + 'stored it (Amazon is not called). Reading changes nothing. '
    + PERSON_CONFIRMS,
  async handler(args, ctx): Promise<ToolResult> {
    const a = args as { planId?: string; show: Show[]; list?: 'drafts' | 'active' | 'done'; productId?: string; limit?: number; cursor?: string }
    try {
      if (!a.planId) {
        if (a.show.length) return { ok: false, error: 'show needs a planId: first read the list.' }
        const found = await readPlanList({ view: a.list ?? null, productId: a.productId ?? null, limit: a.limit ?? null, cursor: a.cursor ?? null })
        return { ok: true, data: await forClaude({ plans: found.plans.map(planRow), counts: found.counts, needsAPerson: found.needsYou ?? null, nextCursor: found.next }, ctx) }
      }
      const plan = await readPlan(a.planId)
      if (!plan) return { ok: false, error: 'FBA plan not found' }
      const more: Record<string, unknown> = {}
      for (const part of new Set(a.show)) more[part] = await shown(plan.id, part)
      return { ok: true, data: await forClaude({ ...optionsView(plan), ...more }, ctx) }
    } catch (error) {
      if (error instanceof FbaSendError || error instanceof FbaAutoError || error instanceof FbaPackingError || error instanceof FbaLabelsError) return { ok: false, error: error.message }
      throw error
    }
  },
}

export const FBA_INBOUND_TOOLS: AgentTool[] = [planFbaShipment, fbaShipmentOptions]
