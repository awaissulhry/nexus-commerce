/**
 * Step 4 Send to FBA (Owner 2026-10-07) — the dialog's facts, "Create plan", the Owner's choice, cancel and "Try again".
 * Signatures and rules: `contract.ts` (Part C). Wire shapes, words and the box rule: `@nexus/shared/fba-send`.
 * Drafts (Owner 2026-10-08) live in draft.service.ts; their "Send to Amazon" is `prepareSend` + `commitSend` here, the
 * same checks, holds and job as a plan made at once (`createSendPlan`, kept for the tests and as the one send path).
 *
 * Owner decisions kept here:
 *  - Units are HELD at the From warehouse at "Create plan" (StockReservation FBA_SEND, HARD, 45 days) and released AT
 *    THE CLICK on cancel. A hold lowers `available`, so following FBM listings advertise the lower number at once
 *    (recascade after the commit, as the stock page's holds do).
 *  - Prep / label owner is asked once in the dialog when a SKU has it "not set" and remembered (`setFbaOwnersIfUnset`).
 *  - Confirming at Amazon is final: `confirmChoice` is the ONLY door to CONFIRMING, and only a person passes it
 *    (`who.userId`, recorded as `confirmedBy`). Claude's confirm-fba-placement comes
 *    here only after a person approved it in Nexus, and with the exact price (`approved`): another price books nothing.
 *  - The ship-from address is the From warehouse + the company's name and phone (address.ts); a gap refuses the plan.
 *
 * Nothing here calls Amazon: the job (Part B, through `dispatchFbaPlan`) does. Nexus never writes an FBA quantity: the
 * holds are at the From WAREHOUSE; the units leave it only at "Mark shipped" (ship.service.ts).
 * Every move of a plan publishes `fba.plan_changed` in its own transaction.
 */
import { Prisma } from '@prisma/client'
import {
  FBA_SEND_COPY, FBA_SEND_HOLD, FBA_SEND_MAX_SKUS, FBA_STEP_STATUS, FBA_EVENT_MAX_PRODUCTS,
  MIXED_BOX_DEFAULT, effectiveOwners, fbaAmazonPlanName, fbaAutoStop, fbaAutoStopped, FBA_AUTO_STOPPED, fbaIsPartnered, fbaOwnCarrier, fbaPlacementCurrency, fbaPlanCan, isFbaPlanSource, isFbaPlanStep, lineCases, lineUnits, nextWorkingDay,
  sendProblems,
  type FbaAgreedPrice, type FbaPackingFeeOffer, type FbaPackingSnapshot, type FbaChoiceRequest, type FbaCreateAnswer, type FbaCreateRequest, type FbaMixedBox, type FbaPlanOptions,
  type FbaPlanStatus, type FbaPlanStep, type FbaPlanStepEntry, type FbaPlanView, type FbaSendDraft, type FbaSendLine,
  type FbaSendLocation, type FbaSendMarket, type FbaSendOwners, type FbaSendSku,
} from '@nexus/shared/fba-send'
import { caseSplit, countsFor, isCaseOwner, type CaseCount, type CaseOwner } from '@nexus/shared/stock-cases'
import { FBA_MIXED_CARRIERS_WORDS, FBA_PARTNERED, fbaChoicePrice, fbaOwnerFee, fbaPackingFeePrice, fbaPackingFeeStop, fbaUnknownConfirm, isFbaFreightMode } from '@nexus/shared/fba-booking'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { logger } from '../../utils/logger.js'
import { auditLogService, type AuditWriteInput } from '../audit-log.service.js'
import { defaultStockLocation } from '../default-stock-location.js'
import { amazonAccountIdFor, amazonSkusInMarket } from '../listings/reported-sku.js'
import { lockProductStock } from '../stock-lock.js'
import { releaseReservationInTx, reserveStockInTx, StockLevelMissingError } from '../stock-level.service.js'
import { InsufficientStockError } from '../stock-movement.service.js'
import { caseSizesOf, sealedByLevel, setFbaOwnersIfUnset } from '../stock/stock-cases.service.js'
import { requireShipFromAddress, shipFromAddress, type WarehouseAddress } from './address.js'
import { lineCaseCounts, openDraftOf, openPlanUnits, planViewIn } from './read.service.js'
import { FbaSendError, type FbaActor, type FbaPerson, type FbaPlanSource, type FbaSendDraftQuery } from './contract.js'
import { boxesStanding, FBA_BOXES_UNCLEAR_WORDS } from './boxes-once.js'
import { FBA_BOOKING_UNCLEAR_WORDS, bookingUnclearWords, openBookingOf, readOpenBooking } from './booking-once.js'
import { priceWords, samePrice } from './price-now.js'
import { amazonUnitFacts, listingUnitFacts, productUnitFacts, withSuggestion, type AmazonUnitFacts } from './unit-facts.js'
import { recheckSupply } from '../supply/supply-change.service.js'

type Tx = Prisma.TransactionClient

/** The plan's hold lifetime: FBA_SEND_HOLD.days. */
export const FBA_SEND_HOLD_TTL_MS = FBA_SEND_HOLD.days * 24 * 60 * 60 * 1000
const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }

/* ── small helpers shared with ship.service.ts ────────────────────────────────────────────────── */

/** Today in Italy (YYYY-MM-DD): the day the dialog's checks use. */
export function romeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** Run the job soon (Part B's `dispatchFbaPlan`, through the contract). A failure never undoes the person's click:
 *  the plan waits with `nextCheckAt` null and the resume cron picks it up. */
export async function dispatchSoon(planId: string): Promise<void> {
  try {
    const { dispatchFbaPlan } = await import('./contract.js')
    await dispatchFbaPlan(planId)
  } catch (error) {
    logger.warn('[fba-send] dispatch failed; the resume cron runs the plan', { planId, error: error instanceof Error ? error.message : String(error) })
  }
}

/** Follow the hold: listings that follow the warehouse advertise the new available number at once. */
export function recascadeSoon(productIds: readonly string[], planId: string, actor: string): void {
  if (productIds.length === 0) return
  void (async () => {
    const { recascadeProduct } = await import('../stock-movement.service.js')
    for (const productId of productIds) {
      try {
        await recascadeProduct(productId, { reason: 'MANUAL_ADJUSTMENT', referenceType: 'FbaInboundPlan', referenceId: planId, actor })
      } catch (error) {
        logger.warn('[fba-send] recascade after a hold failed (non-fatal)', { productId, planId, error: error instanceof Error ? error.message : String(error) })
      }
    }
  })()
}

/** `fba.plan_changed` inside the transaction that moved the plan. */
export async function publishPlanChanged(tx: Tx, planId: string, status: FbaPlanStatus, step: FbaPlanStep | null, productIds: readonly string[]): Promise<void> {
  await publishEvent(tx, 'fba.plan_changed', { planId, status, step, productIds: [...new Set(productIds)].slice(0, FBA_EVENT_MAX_PRODUCTS) })
  // FBA v3 FB-4 — asked inside the plan's transaction, but the recheck runs ≥ 5 s later outside it (debounced; never throws).
  recheckSupply(productIds, 'fba_plan')
}

/** Lock the plan row for this transaction (cancel, choice, retry and Shipped serialize on it), then read it. */
export async function lockPlan(tx: Tx, planId: string) {
  await tx.$queryRaw`SELECT id FROM "FbaInboundPlanV2" WHERE id = ${planId} FOR UPDATE`
  const row = await tx.fbaInboundPlanV2.findUnique({
    where: { id: planId },
    select: {
      id: true, name: true, status: true, currentStep: true, source: true, planId: true, steps: true, options: true, packing: true, choice: true,
      nextCheckAt: true, sourceLocationId: true, marketplaceId: true, confirmedBy: true, lastError: true,
      lines: { select: { id: true, productId: true, msku: true, quantity: true, caseCounts: true, shippedQuantity: true, reservationId: true } },
    },
  })
  if (!row || row.source === null) throw new FbaSendError('NOT_FOUND', 'FBA plan not found')
  return row
}

export const words = (status: string) => (FBA_SEND_COPY.status as Record<string, string>)[status] ?? status

/* ── readSendDraft ────────────────────────────────────────────────────────────────────────────── */

const PRODUCT_SELECT = {
  id: true, sku: true, name: true, isParent: true, parentId: true,
  weightValue: true, weightUnit: true, dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true,
} satisfies Prisma.ProductSelect
type DraftProduct = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>

/** Ticked rows → the SKUs that are sent: a parent is never sent, it stands for its variations (by SKU). */
export async function sendableProducts(productIds: readonly string[]): Promise<DraftProduct[]> {
  const [found, children] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: [...productIds] }, deletedAt: null }, select: PRODUCT_SELECT }),
    prisma.product.findMany({ where: { parentId: { in: [...productIds] }, deletedAt: null }, select: PRODUCT_SELECT, orderBy: [{ sku: 'asc' }, { id: 'asc' }] }),
  ])
  const byId = new Map(found.map((product) => [product.id, product]))
  const out: DraftProduct[] = []
  const seen = new Set<string>()
  const push = (product: DraftProduct) => { if (!seen.has(product.id)) { seen.add(product.id); out.push(product) } }
  for (const id of productIds) {
    const own = children.filter((child) => child.parentId === id)
    if (own.length > 0) { own.forEach(push); continue }
    const product = byId.get(id)
    if (product && !product.isParent) push(product)
  }
  return out
}

interface DraftFacts {
  draft: FbaSendDraft
  /** The From warehouse's address (null without a From or a Warehouse row). */
  warehouse: WarehouseAddress | null
}

/** `allowEmpty`: a draft with no SKU yet still has its From, To, day and box (the FBA shipments page). */
async function draftFacts(query: FbaSendDraftQuery, opts: { allowEmpty?: boolean } = {}): Promise<DraftFacts> {
  const asked = [...new Set((Array.isArray(query.productIds) ? query.productIds : []).filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))]
  if (asked.length === 0 && !opts.allowEmpty) throw new FbaSendError('NOT_FOUND', 'Choose the SKUs to send')
  const products = asked.length > 0 ? await sendableProducts(asked) : []
  if (products.length === 0 && !opts.allowEmpty) throw new FbaSendError('NOT_FOUND', 'Product not found')
  if (products.length > FBA_SEND_MAX_SKUS) {
    throw new FbaSendError('REFUSED', FBA_SEND_COPY.problem.tooManySkus, [{ code: 'TOO_MANY_SKUS', message: FBA_SEND_COPY.problem.tooManySkus, productId: null, blocking: true }])
  }

  // From: the business's active warehouses; the asked code, else the default warehouse.
  const rows = await prisma.stockLocation.findMany({
    where: { type: 'WAREHOUSE', isActive: true },
    select: { id: true, code: true, name: true, warehouse: { select: { addressLine1: true, addressLine2: true, city: true, postalCode: true, country: true } } },
    orderBy: [{ code: 'asc' }, { id: 'asc' }],
  })
  const defaultId = await defaultStockLocation().then((location) => location?.id ?? null, () => null)
  const locations: FbaSendLocation[] = rows.map((row) => ({
    id: row.id, code: row.code, name: row.name, town: row.warehouse?.city ?? null, country: row.warehouse?.country ?? null, isDefault: row.id === defaultId,
  }))
  const askedFrom = typeof query.from === 'string' ? query.from.trim() : ''
  const from = askedFrom ? locations.find((location) => location.code === askedFrom) ?? null : locations.find((location) => location.id === defaultId) ?? null
  const fromRow = from ? rows.find((row) => row.id === from.id) : undefined
  const warehouse: WarehouseAddress | null = fromRow?.warehouse ?? null

  // To: the Amazon markets of the business's Amazon account.
  const accountId = await amazonAccountIdFor()
  const marketRows = accountId
    ? await prisma.marketplace.findMany({ where: { channel: 'AMAZON', isActive: true, marketplaceId: { not: null } }, select: { code: true, marketplaceId: true, name: true }, orderBy: { code: 'asc' } })
    : []
  const markets: FbaSendMarket[] = marketRows.map((row) => ({ code: row.code, marketplaceId: row.marketplaceId!, name: row.name, accountId: accountId! }))
  const askedMarket = typeof query.market === 'string' ? query.market.trim().toUpperCase() : ''
  const fromCountry = (from?.country ?? '').trim().toUpperCase()
  const market = askedMarket || (markets.some((m) => m.code === fromCountry) ? fromCountry : 'IT')

  const today = romeToday()
  const { check } = await shipFromAddress(warehouse)

  // Per SKU at From: units, holds, sealed cases per size, the case sizes, unit weight and size, owners, the Amazon SKU,
  // open plans.
  const ids = products.map((product) => product.id)
  const [levels, packs, sizesOf, inPlans, amazon] = await Promise.all([
    prisma.stockLevel.findMany({ where: { locationId: from?.id ?? '', productId: { in: from ? ids : [] }, variationId: null }, select: { id: true, productId: true, quantity: true, reserved: true, available: true } }),
    prisma.productPackage.findMany({ where: { productId: { in: ids } }, select: { productId: true, fbaPrepOwner: true, fbaLabelOwner: true } }),
    caseSizesOf(prisma, ids),
    openPlanUnits(prisma, ids),
    markets.some((m) => m.code === market)
      ? amazonSkusInMarket(prisma as unknown as Tx, { accountId, marketplace: market, products: products.map((product) => ({ id: product.id, sku: product.sku })) })
      : Promise.resolve(new Map()),
  ])
  const sealed = await sealedByLevel(prisma, levels)
  const levelOf = new Map(levels.map((level) => [level.productId, level]))
  const packOf = new Map(packs.map((pack) => [pack.productId, pack]))

  const skus: FbaSendSku[] = products.map((product) => {
    const level = levelOf.get(product.id)
    const pack = packOf.get(product.id)
    const sizes = sizesOf.get(product.id) ?? []
    const stored = (level ? sealed.get(level.id) : undefined) ?? countsFor(sizes.map((size) => size.unitsPerCase), [])
    const split = caseSplit({ quantity: level?.quantity ?? 0, reserved: level?.reserved ?? 0, cases: stored })
    const unitFacts = productUnitFacts(product)
    const listing = (amazon as Map<string, { ok: boolean; sku?: string }>).get(product.id)
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      msku: listing && listing.ok ? listing.sku ?? null : null,
      caseSizes: sizes.map((size) => ({
        unitsPerCase: size.unitsPerCase,
        case: size.caseLengthCm !== null && size.caseWidthCm !== null && size.caseHeightCm !== null && size.caseWeightKg !== null
          ? { lengthCm: size.caseLengthCm, widthCm: size.caseWidthCm, heightCm: size.caseHeightCm, weightKg: size.caseWeightKg }
          : null,
      })),
      unitWeightKg: unitFacts.weight?.kg ?? null,
      unit: unitFacts.size && { lengthCm: unitFacts.size.lengthCm, widthCm: unitFacts.size.widthCm, heightCm: unitFacts.size.heightCm },
      unitFacts,
      onHand: level?.quantity ?? 0,
      free: Math.max(0, level?.available ?? 0),
      freeSealed: split.freeSealed,
      freeLoose: split.freeLoose,
      prepOwner: pack && isCaseOwner(pack.fbaPrepOwner) ? pack.fbaPrepOwner : null,
      labelOwner: pack && isCaseOwner(pack.fbaLabelOwner) ? pack.fbaLabelOwner : null,
      openPlanUnits: inPlans.get(product.id) ?? 0,
    }
  })

  return {
    draft: {
      from, locations, market, markets, readyToShipOn: nextWorkingDay(today), today, address: check, mixedBox: { ...MIXED_BOX_DEFAULT }, skus,
      draftId: null, lines: [],
    },
    warehouse,
  }
}

/** A draft line as the dialog's line: its sealed cases per size and its loose units. */
export const draftLineOf = (line: { productId: string; caseCounts: unknown; looseUnits: number }): FbaSendLine =>
  ({ productId: line.productId, cases: lineCaseCounts(line.caseCounts), looseUnits: line.looseUnits })

const DRAFT_LINE_SELECT = { productId: true, caseCounts: true, looseUnits: true, quantity: true } as const
const draftDay = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null)
const draftBox = (value: unknown): FbaMixedBox | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as FbaMixedBox) : null)

/** The market code of a stored marketplaceId (null when unknown). */
async function marketCodeOf(marketplaceId: string | null): Promise<string | null> {
  if (!marketplaceId) return null
  const row = await prisma.marketplace.findFirst({ where: { channel: 'AMAZON', marketplaceId }, select: { code: true } })
  return row?.code ?? null
}

/**
 * The dialog's facts for the ticked SKUs (contract.ts), with the open DRAFT for that From + To and its lines for these
 * SKUs (the dialog starts from them). With `planId`: the draft's own From, To, day, box, SKUs and lines (the page).
 * A SKU whose product holds no unit weight or size gets what Amazon says as a suggestion (`unitFacts`, unit-facts.ts).
 * Reads only.
 */
export async function readSendDraft(query: FbaSendDraftQuery): Promise<FbaSendDraft> {
  const draft = await sendDraftFacts(query)
  const suggest = (sku: FbaSendSku, amazon: AmazonUnitFacts | undefined): FbaSendSku =>
    (sku.unitFacts && amazon ? { ...sku, unitFacts: withSuggestion(sku.unitFacts, amazon) } : sku)
  let skus = draft.skus
  const empty = skus.filter((sku) => !sku.unitFacts?.weight || !sku.unitFacts.size)
  if (empty.length > 0) {
    const rows = await prisma.product.findMany({ where: { id: { in: empty.map((sku) => sku.productId) } }, select: { id: true, categoryAttributes: true } })
    const stored = new Map(rows.map((row) => [row.id, amazonUnitFacts(row.categoryAttributes, 'AMAZON_STORED')]))
    skus = skus.map((sku) => suggest(sku, stored.get(sku.productId)))
  }
  const market = draft.markets.find((m) => m.code === draft.market)
  if (query.readListing && market) {
    const ask = skus.flatMap((sku) => (sku.msku && !sku.unitFacts?.weight && !sku.unitFacts?.weightUnclear ? [{ productId: sku.productId, msku: sku.msku }] : []))
    const live = await listingUnitFacts(ask, market)
    skus = skus.map((sku) => suggest(sku, live.get(sku.productId)))
  }
  return { ...draft, skus }
}

async function sendDraftFacts(query: FbaSendDraftQuery): Promise<FbaSendDraft> {
  const planId = typeof query.planId === 'string' && query.planId.trim() ? query.planId.trim() : null
  if (planId) {
    const row = await prisma.fbaInboundPlanV2.findFirst({
      where: { id: planId, source: { not: null } },
      select: {
        id: true, status: true, sourceLocationId: true, marketplaceId: true, readyToShipOn: true, mixedBox: true,
        lines: { select: DRAFT_LINE_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    })
    if (!row) throw new FbaSendError('NOT_FOUND', 'FBA plan not found')
    if (row.status !== 'DRAFT') throw new FbaSendError('WRONG_STATE', `The plan is "${words(row.status)}": it is no longer a draft.`)
    const [location, market] = await Promise.all([
      row.sourceLocationId ? prisma.stockLocation.findUnique({ where: { id: row.sourceLocationId }, select: { code: true } }) : null,
      marketCodeOf(row.marketplaceId),
    ])
    // A From or market that is gone names nothing (the shared rule then says so) — never the default warehouse.
    const { draft } = await draftFacts({ productIds: row.lines.map((line) => line.productId), from: location?.code ?? '-', market: market ?? '-' }, { allowEmpty: true })
    return {
      ...draft,
      readyToShipOn: draftDay(row.readyToShipOn) ?? draft.readyToShipOn,
      mixedBox: draftBox(row.mixedBox) ?? draft.mixedBox,
      draftId: row.id,
      lines: row.lines.map(draftLineOf),
    }
  }
  const { draft } = await draftFacts(query)
  const market = draft.markets.find((m) => m.code === draft.market)
  const ids = draft.skus.map((sku) => sku.productId)
  const draftId = draft.from && market ? await openDraftOf(prisma, draft.from.id, market.marketplaceId, ids) : null
  if (!draftId) return draft
  const lines = await prisma.fbaInboundPlanLine.findMany({
    where: { planRowId: draftId, productId: { in: ids } },
    select: DRAFT_LINE_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return { ...draft, draftId, lines: lines.map(draftLineOf) }
}

/* ── createSendPlan ───────────────────────────────────────────────────────────────────────────── */

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

/** The request's shape (the route parsed JSON; Claude's tool built it). Malformed → REFUSED, nothing read. */
function parseCreate(req: FbaCreateRequest): { lines: FbaSendLine[]; mixedBox: FbaMixedBox | null; owners: FbaSendOwners | null } {
  const bad = (message: string) => new FbaSendError('REFUSED', message)
  if (!req || typeof req !== 'object') throw bad('Send the plan: from, market, readyToShipOn and lines')
  if (typeof req.from !== 'string' || !req.from.trim()) throw bad('`from` must name one of your warehouses (its code)')
  if (typeof req.market !== 'string' || !req.market.trim()) throw bad('`market` must name an Amazon market, e.g. IT')
  if (typeof req.readyToShipOn !== 'string') throw bad('`readyToShipOn` must be a day, YYYY-MM-DD')
  if (!Array.isArray(req.lines) || req.lines.length === 0) throw bad(FBA_SEND_COPY.problem.noUnits)
  if (req.lines.length > FBA_SEND_MAX_SKUS) throw new FbaSendError('REFUSED', FBA_SEND_COPY.problem.tooManySkus, [{ code: 'TOO_MANY_SKUS', message: FBA_SEND_COPY.problem.tooManySkus, productId: null, blocking: true }])
  const lines: FbaSendLine[] = req.lines.map((line) => {
    if (!line || typeof line !== 'object' || typeof line.productId !== 'string' || !line.productId.trim()) throw bad('Every line names a productId')
    // Sealed cases per case size: [{ unitsPerCase, cases }]. Anything else is kept as sent, and the shared rule refuses
    // it (INVALID_QUANTITY) — never read as "no cases".
    const cases = line.cases == null ? [] : Array.isArray(line.cases)
      ? line.cases.map((c) => ({ unitsPerCase: (c as { unitsPerCase?: unknown })?.unitsPerCase as number, cases: (c as { cases?: unknown })?.cases as number }))
      : line.cases
    return { productId: line.productId.trim(), cases, looseUnits: line.looseUnits ?? 0 }
  })
  return { lines, mixedBox: req.mixedBox == null ? null : parseMixedBox(req.mixedBox), owners: req.owners == null ? null : parseOwners(req.owners) }
}

/** A mixed box as sent: five numbers (the shared rule checks the limits). */
export function parseMixedBox(box: unknown): FbaMixedBox {
  const keys = ['lengthCm', 'widthCm', 'heightCm', 'emptyKg', 'maxKg'] as const
  const b = box as Record<string, unknown> | null
  if (!b || typeof b !== 'object' || keys.some((key) => typeof b[key] !== 'number')) {
    throw new FbaSendError('REFUSED', '`mixedBox` needs lengthCm, widthCm, heightCm, emptyKg and maxKg as numbers')
  }
  return { lengthCm: b.lengthCm as number, widthCm: b.widthCm as number, heightCm: b.heightCm as number, emptyKg: b.emptyKg as number, maxKg: b.maxKg as number }
}

/** Prep by / Labels by as sent: both AMAZON or SELLER. */
export function parseOwners(owners: unknown): FbaSendOwners {
  const o = owners as Partial<FbaSendOwners> | null
  if (!o || typeof o !== 'object' || !isCaseOwner(o.prepOwner) || !isCaseOwner(o.labelOwner)) throw new FbaSendError('REFUSED', 'Prep by and Labels by must be AMAZON or SELLER')
  return { prepOwner: o.prepOwner, labelOwner: o.labelOwner }
}

/** A send checked by the shared rule and ready to commit (`commitSend`). */
export interface PreparedSend {
  draft: FbaSendDraft
  from: FbaSendLocation
  market: FbaSendMarket
  readyToShipOn: string
  mixedBox: FbaMixedBox
  sourceAddress: unknown
  owners: FbaSendOwners | null
  sending: Array<{ line: FbaSendLine; sku: FbaSendSku; caseCounts: CaseCount[]; owners: { prepOwner: CaseOwner; labelOwner: CaseOwner }; quantity: number }>
  /** The SKUs that send (units > 0). */
  productIds: string[]
  /** The SKUs whose prep / label owner the person's answer fills. */
  ownersToSave: string[]
}

/** Re-checks everything with the shared rule (the facts read again now) and the ship-from address. Writes nothing. */
export async function prepareSend(input: {
  lines: FbaSendLine[]; from: string; market: string; readyToShipOn: string; mixedBox: FbaMixedBox | null; owners: FbaSendOwners | null
}): Promise<PreparedSend> {
  const { draft, warehouse } = await draftFacts({ productIds: input.lines.map((line) => line.productId), from: input.from, market: input.market })
  const choice = { lines: input.lines, readyToShipOn: input.readyToShipOn, mixedBox: input.mixedBox, owners: input.owners }
  const blocking = sendProblems(draft, choice).filter((problem) => problem.blocking)
  if (blocking.length > 0) throw new FbaSendError('REFUSED', blocking[0].message, blocking)

  let sourceAddress
  try {
    sourceAddress = await requireShipFromAddress(warehouse)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new FbaSendError('REFUSED', message, [{ code: 'NO_ADDRESS', message, productId: null, blocking: true }])
  }

  const skuOf = new Map(draft.skus.map((sku) => [sku.productId, sku]))
  const sending = input.lines
    .filter((line) => lineCases(line) > 0 || line.looseUnits > 0)
    .map((line) => {
      const sku = skuOf.get(line.productId)!
      const caseCounts = line.cases.filter((c) => c.cases > 0).sort((a, b) => b.unitsPerCase - a.unitsPerCase)
      return { line, sku, caseCounts, owners: effectiveOwners(sku, input.owners)!, quantity: lineUnits(line) }
    })
  return {
    draft,
    from: draft.from!,
    market: draft.markets.find((m) => m.code === draft.market)!,
    readyToShipOn: input.readyToShipOn,
    mixedBox: input.mixedBox ?? draft.mixedBox,
    sourceAddress,
    owners: input.owners,
    sending,
    productIds: sending.map((s) => s.sku.productId),
    ownersToSave: input.owners ? sending.filter((s) => s.sku.prepOwner === null || s.sku.labelOwner === null).map((s) => s.sku.productId) : [],
  }
}

/**
 * In the caller's transaction: the owners remembered, the plan row → QUEUED with the frozen Amazon name, its lines
 * replaced by the sending ones (a draft's 0-unit lines go) each with its FBA_SEND hold at From, `fba.plan_changed`.
 * `alsoChanged` = more SKUs whose screens re-read (a draft's lines that did not send). Never calls Amazon.
 */
export async function commitSend(tx: Tx, planId: string, p: PreparedSend, who: FbaActor, source: FbaPlanSource, alsoChanged: readonly string[] = []) {
  await lockProductStock(tx, p.productIds)
  const owners = p.owners && p.ownersToSave.length > 0
    ? await setFbaOwnersIfUnset(tx, { productIds: p.ownersToSave, prepOwner: p.owners.prepOwner, labelOwner: p.owners.labelOwner, actor: who.actor })
    : []
  await tx.fbaInboundPlanV2.update({
    where: { id: planId },
    data: {
      status: 'QUEUED', currentStep: 'CREATE', source,
      channelConnectionId: p.market.accountId, marketplaceId: p.market.marketplaceId, sourceLocationId: p.from.id,
      sourceAddress: p.sourceAddress as Prisma.InputJsonValue, readyToShipOn: new Date(`${p.readyToShipOn}T00:00:00.000Z`),
      mixedBox: p.mixedBox as unknown as Prisma.InputJsonValue, steps: [] as unknown as Prisma.InputJsonValue, nextCheckAt: null,
      // The plan's name at Amazon (FROZEN: a crashed create finds its plan again by it).
      name: fbaAmazonPlanName(p.draft.market, p.draft.today, planId),
    },
  })
  await tx.fbaInboundPlanLine.deleteMany({ where: { planRowId: planId } })
  for (const s of p.sending) {
    const hold = await reserveStockInTx(tx, {
      productId: s.sku.productId, locationId: p.from.id, quantity: s.quantity, reason: 'FBA_SEND', kind: 'HARD',
      ttlMs: FBA_SEND_HOLD_TTL_MS, actor: who.actor,
    })
    await tx.fbaInboundPlanLine.create({
      data: {
        planRowId: planId, productId: s.sku.productId, msku: s.sku.msku!, quantity: s.quantity,
        caseCounts: s.caseCounts as unknown as Prisma.InputJsonValue, looseUnits: s.line.looseUnits, prepOwner: s.owners.prepOwner, labelOwner: s.owners.labelOwner,
        reservationId: hold.id,
      },
    })
  }
  await publishPlanChanged(tx, planId, 'QUEUED', 'CREATE', [...p.productIds, ...alsoChanged])
  return owners
}

/** Not enough free units when the holds were made (a sale came first) → the shared OVER_FREE refusal. */
export function sendRefusal(error: unknown, p: PreparedSend): unknown {
  if (error instanceof InsufficientStockError || error instanceof StockLevelMissingError) {
    const sku = p.draft.skus.find((s) => s.productId === error.productId)
    const asked = p.sending.find((s) => s.sku.productId === error.productId)?.quantity ?? 0
    const free = error instanceof InsufficientStockError ? Math.max(0, error.have) : 0
    const message = FBA_SEND_COPY.problem.overFree(sku?.sku ?? error.productId, asked, free, p.from.code)
    return new FbaSendError('REFUSED', message, [{ code: 'OVER_FREE', message, productId: error.productId, blocking: true }])
  }
  return error
}

/** After the commit: the owners audited, the held products re-advertised, the job dispatched. */
export async function afterSend(planId: string, owners: Awaited<ReturnType<typeof setFbaOwnersIfUnset>>, p: PreparedSend, who: FbaActor): Promise<void> {
  await auditOwners(owners, who, planId)
  recascadeSoon(p.productIds, planId, who.actor)
  await dispatchSoon(planId)
}

/** The owners a send or a draft filled, audited after the commit (auditing never rolls a save back). */
export async function auditOwners(owners: Awaited<ReturnType<typeof setFbaOwnersIfUnset>>, who: FbaActor, planId: string): Promise<void> {
  if (owners.length === 0) return
  const audit: AuditWriteInput[] = owners.map((changed) => ({
    userId: who.userId, entityType: 'ProductPackage', entityId: changed.productId, action: 'update',
    before: changed.before, after: changed.after, metadata: { actor: who.actor, via: 'fba-send', planId },
  }))
  await auditLogService.writeMany(audit)
}

/** "Create plan" at once (contract.ts): `prepareSend`, then ONE transaction (a new plan row, `commitSend`), then the job
 *  is dispatched. Never calls Amazon. The Matrix and Claude now fill a draft and send it (draft.service.ts). */
export async function createSendPlan(req: FbaCreateRequest, who: FbaActor, source: FbaPlanSource): Promise<FbaCreateAnswer> {
  if (!isFbaPlanSource(source)) throw new FbaSendError('REFUSED', 'Unknown plan source')
  const parsed = parseCreate(req)
  const prepared = await prepareSend({ lines: parsed.lines, from: req.from, market: req.market, readyToShipOn: req.readyToShipOn, mixedBox: parsed.mixedBox, owners: parsed.owners })
  let outcome: { planId: string; owners: Awaited<ReturnType<typeof setFbaOwnersIfUnset>> }
  try {
    outcome = await prisma.$transaction(async (tx) => {
      const plan = await tx.fbaInboundPlanV2.create({
        data: { status: 'QUEUED', currentStep: 'CREATE', source, createdBy: who.actor, steps: [] as unknown as Prisma.InputJsonValue },
        select: { id: true },
      })
      return { planId: plan.id, owners: await commitSend(tx, plan.id, prepared, who, source) }
    }, TX_OPTIONS)
  } catch (error) {
    throw sendRefusal(error, prepared)
  }
  await afterSend(outcome.planId, outcome.owners, prepared, who)
  return { planId: outcome.planId }
}

/* ── confirmChoice ────────────────────────────────────────────────────────────────────────────── */

/** The Owner's pick checked against Amazon's offer: every shipment of the option once, its transport and window. */
function choiceProblem(choice: FbaChoiceRequest, options: FbaPlanOptions | null): string | null {
  if (!choice || typeof choice !== 'object' || typeof choice.placementOptionId !== 'string' || !Array.isArray(choice.shipments)) {
    return 'Choose one placement option and a transport for each of its shipments'
  }
  const placement = options?.placements?.find((p) => p.placementOptionId === choice.placementOptionId)
  if (!placement) return 'This placement option is not one Amazon offered for the plan'
  const named = choice.shipments.map((s) => s?.shipmentId)
  if (new Set(named).size !== named.length || named.length !== placement.shipments.length || placement.shipments.some((s) => !named.includes(s.shipmentId))) {
    return 'Choose a transport for every shipment of this placement option, once each'
  }
  const partnered = new Set<boolean>()
  for (const pick of choice.shipments) {
    const shipment = placement.shipments.find((s) => s.shipmentId === pick.shipmentId)!
    const transport = shipment.transport.find((t) => t.transportationOptionId === pick.transportationOptionId)
    if (!transport) return `Shipment ${pick.shipmentId}: this transport is not one Amazon offered`
    partnered.add(transport.shippingSolution === FBA_PARTNERED)
    const window = pick.deliveryWindowOptionId ?? null
    if (window !== null && !shipment.deliveryWindows.some((w) => w.deliveryWindowOptionId === window)) {
      return `Shipment ${pick.shipmentId}: this delivery window is not one Amazon offered`
    }
    if (window === null && transport.shippingSolution !== 'AMAZON_PARTNERED_CARRIER' && shipment.deliveryWindows.length > 0) {
      return `Shipment ${pick.shipmentId}: choose a delivery window for your own carrier`
    }
  }
  if (partnered.size > 1) return `${FBA_MIXED_CARRIERS_WORDS}. Nothing was booked.`
  return null
}

/** FW-32: the typed own-carrier facts of one shipment's pick; only for a carrier that is not Amazon's. */
function ownOf(choice: FbaChoiceRequest, pick: FbaChoiceRequest['shipments'][number], options: FbaPlanOptions | null, now: Date) {
  const placement = options?.placements?.find((p) => p.placementOptionId === choice.placementOptionId)
  const transport = placement?.shipments.find((s) => s.shipmentId === pick.shipmentId)?.transport.find((t) => t.transportationOptionId === pick.transportationOptionId)
  if (fbaIsPartnered(transport)) return { own: null, problem: pick.own ? 'A price and a carrier name are typed for your own carrier only' : null }
  return fbaOwnCarrier(pick.own, fbaPlacementCurrency(placement), romeToday(now))
}

/** FW-30: the packing station holds the plan while its boxes go to Amazon (packing.service `sendPacking`): nothing is
 *  picked and no new options are asked meanwhile. */
function assertFree(plan: { nextCheckAt: Date | null }, now: Date): void {
  if (plan.nextCheckAt && plan.nextCheckAt.getTime() > now.getTime()) {
    throw new FbaSendError('WRONG_STATE', 'The weighed boxes are going to Amazon now: wait a moment and read the plan again.')
  }
}

/** The same boxes never go twice, and nothing is booked while it is not known which boxes Amazon has (boxes-once.ts). */
function assertBoxesKnown(plan: { steps: unknown }, now: Date): void {
  const { state } = boxesStanding(plan.steps, null, now)
  if (state === 'GOING' || state === 'UNCLEAR') throw new FbaSendError('WRONG_STATE', FBA_BOXES_UNCLEAR_WORDS)
}

function optionsExpired(choice: FbaChoiceRequest, options: FbaPlanOptions | null, now: Date): boolean {
  const placement = options?.placements?.find((p) => p.placementOptionId === choice.placementOptionId)
  const dates = [options?.expiresAt ?? null, placement?.expiresAt ?? null].filter((d): d is string => typeof d === 'string')
  return placement?.status === 'EXPIRED' || dates.some((d) => Date.parse(d) <= now.getTime())
}

/** The price a person said yes to: booked at exactly this price, or not at all. `inWindow` = their own press on the button
 *  that showed it; else an approval from elsewhere (Claude's, in Nexus), which never books a pallet. */
export interface FbaApprovedPrice { agreed: FbaAgreedPrice; inWindow?: boolean }

/** Only the Owner accepts an Amazon fee above €0 (Owner, 2026-12-16): every way to book asks here. */
function assertFeeAccepted(plan: { options: unknown; packing: unknown }, placementOptionId: string, isOwner: boolean): void {
  const { words: fee } = fbaOwnerFee(plan.options as FbaPlanOptions | null, plan.packing as FbaPackingSnapshot | null, placementOptionId)
  if (fee && !isOwner) throw new FbaSendError('NEEDS_PERSON', `${fee}. Nothing was booked.`)
}

/** The Owner's pick → CONFIRMING (contract.ts). A door to Amazon's final confirms: a person's click (Auto's door is
 *  `autoConfirmChoice`, FB-17, only after a PASS decision). */
export async function confirmChoice(planId: string, choice: FbaChoiceRequest, who: FbaPerson, approved?: FbaApprovedPrice): Promise<FbaPlanView> {
  if (!who || typeof who.userId !== 'string' || who.userId.trim() === '') {
    throw new FbaSendError('NEEDS_PERSON', 'Confirming with Amazon is final: a person confirms it in Nexus.')
  }
  const view = await prisma.$transaction(async (tx) => {
    const plan = await lockPlan(tx, planId)
    if (plan.status !== 'WAITING_FOR_CHOICE') {
      throw new FbaSendError('WRONG_STATE', `The plan is "${words(plan.status)}": there is nothing to choose now.`)
    }
    const options = (plan.options && typeof plan.options === 'object' ? plan.options : null) as unknown as FbaPlanOptions | null
    const problem = choiceProblem(choice, options)
    if (problem) throw new FbaSendError('OPTION_UNKNOWN', problem)
    const now = new Date()
    assertFree(plan, now)
    for (const pick of choice.shipments) {
      const typed = ownOf(choice, pick, options, now).problem
      if (typed) throw new FbaSendError('REFUSED', typed)
    }
    if (optionsExpired(choice, options, now)) throw new FbaSendError('OPTIONS_EXPIRED', FBA_SEND_COPY.optionsExpired)
    assertBoxesKnown(plan, now)
    if (approved) {
      const read = fbaChoicePrice(options, plan.packing as unknown as FbaPackingSnapshot | null, choice, now.toISOString())
      if (read.ok === false) throw new FbaSendError('WRONG_STATE', `${read.words}. Nothing was booked.`)
      if (read.price.mode === 'PALLET' && !approved.inWindow) throw new FbaSendError('NEEDS_PERSON', 'A person books a pallet in Nexus. Nothing was booked.')
      if (!samePrice(read.price, approved.agreed)) throw new FbaSendError('WRONG_STATE', `The price is now ${priceWords(read.price)}, not the approved ${priceWords(approved.agreed)}. Nothing was booked.`)
    }
    assertFeeAccepted(plan, choice.placementOptionId, who.isOwner === true)
    const stored: FbaChoiceRequest = {
      placementOptionId: choice.placementOptionId,
      ...(approved ? { agreed: { carrierCents: approved.agreed.carrierCents, feeCents: approved.agreed.feeCents, currency: approved.agreed.currency } } : {}),
      shipments: choice.shipments.map((s) => {
        const own = ownOf(choice, s, options, now).own
        return { shipmentId: s.shipmentId, transportationOptionId: s.transportationOptionId, deliveryWindowOptionId: s.deliveryWindowOptionId ?? null, ...(own ? { own } : {}) }
      }),
    }
    const moved = await tx.fbaInboundPlanV2.updateMany({
      where: { id: planId, status: 'WAITING_FOR_CHOICE' },
      data: {
        status: 'CONFIRMING', currentStep: 'CONFIRM', choice: stored as unknown as Prisma.InputJsonValue,
        confirmedBy: who.userId, confirmedAt: now, nextCheckAt: null, lastError: null, lastErrorAt: null,
      },
    })
    if (moved.count !== 1) throw new FbaSendError('WRONG_STATE', 'The plan changed meanwhile: read it again.')
    await publishPlanChanged(tx, planId, 'CONFIRMING', 'CONFIRM', plan.lines.map((line) => line.productId))
    return planViewIn(tx, planId)
  }, TX_OPTIONS)
  await dispatchSoon(planId)
  return view!
}

/**
 * FB-17 — Auto's pick → CONFIRMING: the one other door to Amazon's final confirms. Only with an FbaSendDecision of this
 * plan that is a PASS at level AUTO, written before (`decisionId`); `confirmedBy` = 'auto:<decisionId>' so the runner
 * asks the Auto gate again before it confirms anything, and an emergency stop takes the plan back to a person.
 */
export async function autoConfirmChoice(planId: string, choice: FbaChoiceRequest, decisionId: string, at: Date = new Date()): Promise<FbaPlanView> {
  const view = await prisma.$transaction(async (tx) => {
    const decision = await tx.fbaSendDecision.findFirst({ where: { id: decisionId, planRowId: planId }, select: { verdict: true, level: true } })
    if (!decision || decision.verdict !== 'PASS' || decision.level !== 'AUTO') {
      throw new FbaSendError('NEEDS_PERSON', 'Auto books only after a PASS decision at Auto within limits: a person confirms it.')
    }
    const plan = await lockPlan(tx, planId)
    if (plan.status !== 'WAITING_FOR_CHOICE') throw new FbaSendError('WRONG_STATE', `The plan is "${words(plan.status)}": there is nothing to choose now.`)
    const options = (plan.options && typeof plan.options === 'object' ? plan.options : null) as unknown as FbaPlanOptions | null
    const problem = choiceProblem(choice, options)
    if (problem) throw new FbaSendError('OPTION_UNKNOWN', problem)
    // FB-18: pallets always a person — Auto's door never confirms a freight (LTL / FTL) carrier.
    const placement = options?.placements?.find((p) => p.placementOptionId === choice.placementOptionId)
    const freight = choice.shipments.some((pick) => isFbaFreightMode(placement?.shipments.find((sh) => sh.shipmentId === pick.shipmentId)?.transport.find((t) => t.transportationOptionId === pick.transportationOptionId)?.shippingMode))
    if (freight) throw new FbaSendError('NEEDS_PERSON', 'A pallet always goes to a person: Auto never books a pallet.')
    assertFeeAccepted(plan, choice.placementOptionId, false)
    const now = at
    assertFree(plan, now)
    if (optionsExpired(choice, options, now)) throw new FbaSendError('OPTIONS_EXPIRED', FBA_SEND_COPY.optionsExpired)
    assertBoxesKnown(plan, now)
    const stored: FbaChoiceRequest = {
      placementOptionId: choice.placementOptionId,
      shipments: choice.shipments.map((s) => ({ shipmentId: s.shipmentId, transportationOptionId: s.transportationOptionId, deliveryWindowOptionId: s.deliveryWindowOptionId ?? null })),
    }
    const moved = await tx.fbaInboundPlanV2.updateMany({
      where: { id: planId, status: 'WAITING_FOR_CHOICE' },
      data: {
        status: 'CONFIRMING', currentStep: 'CONFIRM', choice: stored as unknown as Prisma.InputJsonValue,
        confirmedBy: `auto:${decisionId}`, confirmedAt: now, nextCheckAt: null, lastError: null, lastErrorAt: null,
      },
    })
    if (moved.count !== 1) throw new FbaSendError('WRONG_STATE', 'The plan changed meanwhile: read it again.')
    await publishPlanChanged(tx, planId, 'CONFIRMING', 'CONFIRM', plan.lines.map((line) => line.productId))
    return planViewIn(tx, planId)
  }, TX_OPTIONS)
  await dispatchSoon(planId)
  return view!
}

/* ── cancelPlan ───────────────────────────────────────────────────────────────────────────────── */

/** Cancel (contract.ts): the holds are released AT THE CLICK; Amazon's cancel (when Amazon has the plan) is the job's. */
export async function cancelPlan(planId: string, who: FbaActor): Promise<FbaPlanView> {
  // A booking whose result is not known (booking-once.ts): nobody cancels inside the wait. After it Amazon is read, also when
  // the job read it before and it was not there (it can come very late): it has the carrier → that is a void, with its money
  // and its deadline. Amazon has nothing, or cannot be read → the cancel goes.
  const before = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { steps: true, status: true } })
  const open = openBookingOf(before?.steps, new Date())
  if (open?.mayBeLate) throw new FbaSendError('WRONG_STATE', `${bookingUnclearWords(before?.status)} Nothing was cancelled.`)
  const unknown = fbaUnknownConfirm(before?.steps)
  if (unknown && await readOpenBooking(planId, unknown) === 'BOOKED' && unknown.call === 'confirmTransportationOptions') {
    const { bookingOf } = await import('./booking.service.js')
    const plan = await prisma.fbaInboundPlanV2.findFirstOrThrow({ where: { id: planId }, select: { id: true, status: true, choice: true, options: true, steps: true, confirmedBy: true, confirmedAt: true } })
    const booking = bookingOf(plan, 0, new Date())
    if (booking.partnered) throw new FbaSendError('WRONG_STATE', `Amazon did book the carrier. ${booking.words} Nothing was cancelled: read the plan again and use Void now (in the send's window or on Today).`)
  }
  const outcome = await prisma.$transaction(async (tx) => {
    const plan = await lockPlan(tx, planId)
    const shipped = await tx.fBAShipment.count({ where: { planRowId: planId, shippedAt: { not: null } } })
    const now = new Date()
    if (!fbaPlanCan({ status: plan.status, shippedShipments: shipped, now: now.toISOString() }).cancel) {
      throw new FbaSendError('WRONG_STATE', shipped > 0
        ? 'A shipment of this plan is marked Shipped: the plan can no longer be cancelled.'
        : `The plan is "${words(plan.status)}": it cannot be cancelled now.`)
    }
    // The job may have sent a confirm since the look above: only what was judged there may be cancelled.
    const going = openBookingOf(plan.steps, now)
    if (going && going.entry.startedAt !== open?.entry.startedAt) throw new FbaSendError('WRONG_STATE', `${FBA_BOOKING_UNCLEAR_WORDS} Nothing was cancelled.`)
    // Amazon may hold the plan (or a create may be in flight under a runner's lease): the job sends Amazon's cancel.
    const steps = Array.isArray(plan.steps) ? (plan.steps as unknown as FbaPlanStepEntry[]) : []
    const leased = !!plan.nextCheckAt && plan.nextCheckAt.getTime() > now.getTime()
    const atAmazon = !!plan.planId || plan.status === 'CREATING' || leased || steps.some((step) => step.call === 'createInboundPlan')

    const held = plan.lines.filter((line) => line.reservationId)
    await lockProductStock(tx, plan.lines.map((line) => line.productId))
    for (const line of held) {
      await releaseReservationInTx(tx, line.reservationId!, { actor: who.actor, reason: `FBA plan ${plan.name ?? plan.id} cancelled` })
      await tx.fbaInboundPlanLine.update({ where: { id: line.id }, data: { reservationId: null } })
    }
    const status: FbaPlanStatus = atAmazon ? 'CANCELLING' : 'CANCELLED'
    await tx.fbaInboundPlanV2.update({
      where: { id: planId },
      // CANCELLING keeps nextCheckAt: a runner holding the lease finishes its call, sees CANCELLING and cancels.
      data: atAmazon ? { status, currentStep: 'CANCEL', cancelledAt: now } : { status, currentStep: 'CANCEL', cancelledAt: now, nextCheckAt: null },
    })
    await publishPlanChanged(tx, planId, status, 'CANCEL', plan.lines.map((line) => line.productId))
    return { view: await planViewIn(tx, planId), status, released: held.map((line) => line.productId) }
  }, TX_OPTIONS)
  recascadeSoon(outcome.released, planId, who.actor)
  if (outcome.status === 'CANCELLING') await dispatchSoon(planId)
  return outcome.view!
}

/* ── retryPlan ────────────────────────────────────────────────────────────────────────────────── */

/** "Try again" / "Get new options" (contract.ts). FW-31: new options may be asked while the current ones stand; they are
 *  replaced, and nothing is confirmed. `neverBook`: a door that only asks Amazon for options (a card's "Ask Amazon again"); a
 *  failed booking is not tried again from there. `packingFee`: the Owner accepts exactly this price of a send that stands at a
 *  packing fee. Without it a retry there only asks Amazon again: it never accepts. */
export async function retryPlan(planId: string, who: FbaActor, opts: { book?: boolean; neverBook?: boolean; packingFee?: FbaPackingFeeOffer } = {}): Promise<FbaPlanView> {
  if (opts.packingFee && (who.isOwner !== true || !who.userId)) throw new FbaSendError('NEEDS_PERSON', 'Only the Owner accepts an Amazon fee. Nothing was accepted.')
  const view = await prisma.$transaction(async (tx) => {
    const plan = await lockPlan(tx, planId)
    const now = new Date()
    let status: FbaPlanStatus
    let step: FbaPlanStep
    let takeOver: { confirmedBy: string; confirmedAt: Date } | null = null
    let packing: { packing: Prisma.InputJsonValue | typeof Prisma.DbNull } | null = null
    const feeStop = fbaPackingFeeStop({ status: plan.status, step: plan.currentStep, packing: plan.packing })
    if (opts.packingFee) {
      const offered = feeStop?.offered
      if (!offered) throw new FbaSendError('WRONG_STATE', 'This send does not wait for a packing fee now: read it again. Nothing was accepted.')
      if (offered.packingOptionId !== opts.packingFee.packingOptionId || offered.feeCents !== opts.packingFee.feeCents || offered.currency !== opts.packingFee.currency) {
        throw new FbaSendError('WRONG_STATE', `The packing fee is ${fbaPackingFeePrice(offered)} now, not the one that was accepted: read the send again. Nothing was accepted.`)
      }
      packing = { packing: { ...(plan.packing as object), feeStop: { offered, accepted: { by: who.userId, at: now.toISOString() } } } as unknown as Prisma.InputJsonValue }
    } else if (feeStop) {
      // Nobody accepted the fee: Amazon is asked from new.
      packing = { packing: Prisma.DbNull }
    }
    if (plan.status === 'FAILED') {
      const failed = plan.currentStep
      if (failed === 'TRACKING') {
        const unshipped = await tx.fBAShipment.count({ where: { planRowId: planId, shippedAt: null } })
        status = unshipped === 0 ? 'SHIPPED' : 'READY_TO_SHIP'
        step = 'TRACKING'
      } else if (isFbaPlanStep(failed)) {
        status = FBA_STEP_STATUS[failed]
        step = failed
        if (failed === 'CONFIRM' && opts.neverBook) throw new FbaSendError('WRONG_STATE', 'This send has a choice already and its booking failed. Open the send: a person tries the booking again there, or cancels it. Nothing was sent to Amazon from here.')
        // Trying a failed booking again books the stored choice: its fee is the Owner's to accept here too.
        const choice = plan.choice as unknown as FbaChoiceRequest | null
        if (failed === 'CONFIRM' && choice) assertFeeAccepted(plan, choice.placementOptionId, who.isOwner === true)
        if (failed === 'CONFIRM' && plan.confirmedBy?.startsWith('auto:') && fbaAutoStopped({ status: plan.status, message: plan.lastError })) {
          // FW-32: a person stopped Auto here; going on books the carrier, so it is that person's booking.
          if (!who.userId) throw new FbaSendError('NEEDS_PERSON', 'Going on books the carrier: a signed-in person does it.')
          // It spends money: only the window's own ask, which names the €, says `book` (never a card's plain Try again).
          if (opts.book !== true) throw new FbaSendError('WRONG_STATE', 'The run was stopped for this plan: open the plan and book the carrier there, or cancel it.')
          takeOver = { confirmedBy: who.userId, confirmedAt: now }
        }
      } else {
        throw new FbaSendError('WRONG_STATE', 'The failed step is not known: cancel the plan and make a new one.')
      }
    } else if (plan.status === 'WAITING_FOR_CHOICE') {
      assertFree(plan, now)
      status = 'PLACING'
      step = 'PLACE'
    } else {
      throw new FbaSendError('WRONG_STATE', `The plan is "${words(plan.status)}": there is nothing to try again.`)
    }
    const moved = await tx.fbaInboundPlanV2.updateMany({
      where: { id: planId, status: plan.status },
      data: { status, currentStep: step, lastError: null, lastErrorAt: null, nextCheckAt: null, ...(takeOver ?? {}), ...(packing ?? {}) },
    })
    if (moved.count !== 1) throw new FbaSendError('WRONG_STATE', 'The plan changed meanwhile: read it again.')
    await publishPlanChanged(tx, planId, status, step, plan.lines.map((line) => line.productId))
    return planViewIn(tx, planId)
  }, TX_OPTIONS)
  if (opts.packingFee) {
    await auditLogService.write({
      userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: planId, action: 'fba_packing_fee_accepted',
      after: { packingOptionId: opts.packingFee.packingOptionId, feeCents: opts.packingFee.feeCents, currency: opts.packingFee.currency }, metadata: { actor: who.actor },
    }).catch(() => undefined)
  }
  await dispatchSoon(planId)
  return view!
}

/* ── stopAutoPlan ─────────────────────────────────────────────────────────────────────────────── */

/**
 * FW-32 — "Stop the run for this plan" (F54): a person takes one plan back from Auto while it is booking; every other plan
 * goes on (the emergency stop stops them all). Nothing at Amazon yet → back to WAITING_FOR_CHOICE. The placement already at
 * Amazon (final there) → FAILED at CONFIRM with the words; "Book" in the window (retry with `book`) then books the carrier as THAT person's booking, or
 * the plan is cancelled. The carrier on its way → 409: Void now is the way. The plan's card leaves Auto for good.
 */
export async function stopAutoPlan(planId: string, who: FbaActor): Promise<FbaPlanView> {
  if (!who.userId) throw new FbaSendError('NEEDS_PERSON', 'A signed-in person stops the run for a plan.')
  const outcome = await prisma.$transaction(async (tx) => {
    const plan = await lockPlan(tx, planId)
    const steps = Array.isArray(plan.steps) ? (plan.steps as unknown as FbaPlanStepEntry[]) : []
    const stop = fbaAutoStop({ status: plan.status, step: plan.currentStep, confirmedBy: plan.confirmedBy, steps })
    if (stop.stage === null) throw new FbaSendError('WRONG_STATE', `${stop.held}.`)
    const status: FbaPlanStatus = stop.stage === 'PICK' ? 'WAITING_FOR_CHOICE' : 'FAILED'
    const now = new Date()
    await tx.fbaInboundPlanV2.update({
      where: { id: planId },
      data: {
        status, currentStep: 'CONFIRM', nextCheckAt: null,
        ...(stop.stage === 'PICK'
          ? { confirmedBy: null, confirmedAt: null, choice: Prisma.DbNull, lastError: null, lastErrorAt: null }
          : { lastError: `${FBA_AUTO_STOPPED}: Amazon ${openBookingOf(steps, now) ? 'may have' : 'has'} the placement, but no carrier is booked. Book the carrier the run picked, or cancel the plan`, lastErrorAt: now }),
      },
    })
    await tx.fbaAutomationProposal.updateMany({ where: { planId, decidedBy: 'auto' }, data: { decidedBy: who.actor } })
    await publishPlanChanged(tx, planId, status, 'CONFIRM', plan.lines.map((line) => line.productId))
    return { view: await planViewIn(tx, planId), stage: stop.stage, was: plan.confirmedBy }
  }, TX_OPTIONS)
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: planId, action: 'fba_auto_stopped_for_plan',
    after: { stage: outcome.stage, was: outcome.was }, metadata: { actor: who.actor },
  }).catch(() => undefined)
  return outcome.view!
}
