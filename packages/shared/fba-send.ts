/**
 * Send to FBA (Step 4, Owner 2026-10-07) — ONE vocabulary, ONE set of wire shapes and ONE box rule for the API (send /
 * read / ship services, the runner, the routes, Claude's tools) and the web (the Matrix "Send to FBA…" dialog and the
 * FBA plans drawer), so a screen cannot promise a box, a count or a refusal the server would not keep.
 * Pure: no I/O, no clock — a `today` / `now` is passed in.
 *
 * Owner decisions (final, 2026-10-07):
 *  - Whole sealed cases go as identical case boxes, one kind per case size (a SKU may have several, Owner 2026-10-08);
 *    loose units go in MIXED boxes, first-fit within 23 kg (incl. the empty box) and 63.5 cm a side. A mixed box over
 *    those limits is never built; a case pack over them is a warning.
 *  - Units are HELD at the From warehouse at "Create plan" (StockReservation reason FBA_SEND) and released on cancel.
 *  - Confirming the placement (final at Amazon) is ONE person's click that shows Amazon's fees.
 *  - Prep / label owner is asked once in the dialog when "not set" and remembered for those SKUs.
 *
 * DRAFT (Owner 2026-10-08): the Matrix "Send to FBA" and Claude's tool fill ONE open draft per From + To; it lives only in
 * Nexus (no Amazon call, no hold) until a person clicks "Send to Amazon" on the FBA shipments page (Outbound). A draft
 * row always has a `source` (old wizard rows that default to 'DRAFT' have none, and every reader filters on it).
 *
 * The plan's states: DRAFT → QUEUED → CREATING → PACKING → BOXES → PLACING → QUOTING → WAITING_FOR_CHOICE (a person) →
 * CONFIRMING → LABELS → READY_TO_SHIP (a person packs, prints, marks each shipment Shipped) → SHIPPED → AT_AMAZON →
 * CLOSED. Side states: FAILED (a step failed; "Try again" re-runs it), HELD (writes switched off / sign-in / rate wait —
 * resumes by itself), CANCELLING → CANCELLED.
 */
import { AMAZON_EU_BOX, CASE_COPY, isCaseOwner, type CaseCount, type CaseOwner } from './stock-cases.js'
import type { FbaAmazonAhead, FbaPlanReceiving } from './fba-receiving.js'
import type { FbaPlanCard } from './fba-plan-card.js'
import type { FbaPlanSettled } from './fba-settlement.js'
import type { FbaCapacityRow } from './fba-capacity.js'

/* ── states and steps ─────────────────────────────────────────────────────────────────────────── */

export const FBA_PLAN_STATUSES = [
  'DRAFT', 'QUEUED', 'CREATING', 'PACKING', 'BOXES', 'PLACING', 'QUOTING', 'WAITING_FOR_CHOICE', 'CONFIRMING', 'LABELS',
  'READY_TO_SHIP', 'SHIPPED', 'AT_AMAZON', 'CLOSED', 'FAILED', 'HELD', 'CANCELLING', 'CANCELLED',
] as const
export type FbaPlanStatus = (typeof FBA_PLAN_STATUSES)[number]

/** Where a plan (or its draft) was made: the Matrix dialog / the FBA shipments page, Claude's request after a person
 *  approved it, or the FBA automation (a person approved its proposal; it only ever makes a DRAFT). */
export const FBA_PLAN_SOURCES = ['matrix', 'claude', 'automation'] as const
export type FbaPlanSource = (typeof FBA_PLAN_SOURCES)[number]
export const isFbaPlanSource = (value: unknown): value is FbaPlanSource => (FBA_PLAN_SOURCES as readonly unknown[]).includes(value)

/** The job moves these by itself (no person needed). */
export const FBA_JOB_STATUSES = [
  'QUEUED', 'CREATING', 'PACKING', 'BOXES', 'PLACING', 'QUOTING', 'CONFIRMING', 'LABELS', 'HELD', 'CANCELLING',
] as const satisfies readonly FbaPlanStatus[]
/** A person acts next: send the draft, pick the option, pack and mark Shipped, or "Try again" / "Cancel plan". */
export const FBA_PERSON_STATUSES = ['DRAFT', 'WAITING_FOR_CHOICE', 'READY_TO_SHIP', 'FAILED'] as const satisfies readonly FbaPlanStatus[]
/** Amazon moves these (the existing 15-min status poll, `jobs/fba-status-poll.job.ts`). */
export const FBA_AMAZON_STATUSES = ['SHIPPED', 'AT_AMAZON'] as const satisfies readonly FbaPlanStatus[]
/** Final: nothing moves any more and no hold remains. */
export const FBA_CLOSED_STATUSES = ['CLOSED', 'CANCELLED'] as const satisfies readonly FbaPlanStatus[]
/**
 * What the runner may claim (`updateMany where status in …`): the job's states, plus READY_TO_SHIP / SHIPPED for the
 * TRACKING step only (a shipment marked Shipped whose tracking has not reached Amazon yet; the plan's status does not
 * change while it runs).
 */
export const FBA_CLAIMABLE_STATUSES = [...FBA_JOB_STATUSES, 'READY_TO_SHIP', 'SHIPPED'] as const satisfies readonly FbaPlanStatus[]
/** A plan can be cancelled in these — and only while none of its shipments is marked Shipped (`fbaPlanCan`). */
export const FBA_CANCELLABLE_STATUSES = [
  'QUEUED', 'CREATING', 'PACKING', 'BOXES', 'PLACING', 'QUOTING', 'WAITING_FOR_CHOICE', 'CONFIRMING', 'LABELS',
  'READY_TO_SHIP', 'FAILED', 'HELD',
] as const satisfies readonly FbaPlanStatus[]

/**
 * The job's steps (`FbaInboundPlanV2.currentStep`). It names the step running, or the one the job runs next; in FAILED
 * / HELD the step that failed / waits ("Try again" re-runs it); in WAITING_FOR_CHOICE 'CONFIRM'; in READY_TO_SHIP
 * 'TRACKING'. TRACKING and CANCEL can follow any step.
 */
export const FBA_PLAN_STEPS = ['CREATE', 'PACK', 'BOXES', 'PLACE', 'QUOTE', 'CONFIRM', 'LABELS', 'TRACKING', 'CANCEL'] as const
export type FbaPlanStep = (typeof FBA_PLAN_STEPS)[number]
/** The status a plan shows while the job runs a step. TRACKING runs without changing the status. */
export const FBA_STEP_STATUS: Readonly<Record<Exclude<FbaPlanStep, 'TRACKING'>, FbaPlanStatus>> = {
  CREATE: 'CREATING', PACK: 'PACKING', BOXES: 'BOXES', PLACE: 'PLACING', QUOTE: 'QUOTING', CONFIRM: 'CONFIRMING',
  LABELS: 'LABELS', CANCEL: 'CANCELLING',
}

/** Amazon v2024-03-20 operations that answer with an `operationId` (the ones the step log records and resumes). */
export const FBA_AMAZON_OPERATIONS = [
  'createInboundPlan', 'generatePackingOptions', 'confirmPackingOption', 'setPackingInformation',
  'generatePlacementOptions', 'generateTransportationOptions', 'generateDeliveryWindowOptions',
  'confirmPlacementOption', 'confirmDeliveryWindowOptions', 'confirmTransportationOptions',
  'updateShipmentTrackingDetails', 'cancelInboundPlan',
] as const
export type FbaAmazonOperation = (typeof FBA_AMAZON_OPERATIONS)[number]

export function isFbaPlanStatus(value: unknown): value is FbaPlanStatus {
  return typeof value === 'string' && (FBA_PLAN_STATUSES as readonly string[]).includes(value)
}
export function isFbaPlanStep(value: unknown): value is FbaPlanStep {
  return typeof value === 'string' && (FBA_PLAN_STEPS as readonly string[]).includes(value)
}
/** Open = not CLOSED / CANCELLED: the drawer and the page's Drafts / In progress tabs show it. */
export function isFbaPlanOpen(status: string): boolean {
  return isFbaPlanStatus(status) && !(FBA_CLOSED_STATUSES as readonly string[]).includes(status)
}
/** Under way = open and sent (not a DRAFT): its unshipped units count as "planned", its holds stand. */
export function isFbaPlanUnderWay(status: string): boolean {
  return isFbaPlanOpen(status) && status !== 'DRAFT'
}

/**
 * The Matrix FBA cell's "+N" (Owner 2026-10-07): the bigger of Amazon's inbound count (`units`) and the units Nexus
 * marked Shipped in plans Amazon has not started receiving (`sent`, `MatrixFbaInbound.sent`); 0 when there is no row.
 * The bigger, never the sum: once Amazon's read includes a shipment, its units are already in `units`, and adding
 * `sent` would count them twice. So "+N" shows right after "Mark shipped" and never doubles when Amazon catches up.
 * (The shape is `Pick<MatrixFbaInbound, 'units' | 'sent'>`, written out so this file needs no import of the contract.)
 */
export function fbaInboundShown(i: { units: number; sent?: number } | null | undefined): number {
  if (!i) return 0
  return Math.max(i.units, i.sent ?? 0)
}

/* ── limits and defaults ──────────────────────────────────────────────────────────────────────── */

/** The most SKUs one plan takes (the Matrix's selection cap; Amazon allows more). */
export const FBA_SEND_MAX_SKUS = 200
/** The most units of one SKU in one plan. */
export const FBA_SEND_MAX_UNITS_PER_SKU = 10_000
/** The hold made at "Create plan" (StockReservation): reason, kind and lifetime. */
export const FBA_SEND_HOLD = { reason: 'FBA_SEND', kind: 'HARD', days: 45 } as const
/** One plan line's `productIds` in `fba.plan_changed` — the event caps the list at this. */
export const FBA_EVENT_MAX_PRODUCTS = 200

/** The box loose units go in. Sizes in cm, weights in kg; `maxKg` ≤ 23 (Amazon EU), every side ≤ 63.5 cm. */
export interface FbaMixedBox {
  lengthCm: number
  widthCm: number
  heightCm: number
  /** The empty box itself; it counts toward `maxKg`. */
  emptyKg: number
  /** The heaviest a full box may be (Amazon EU: 23 kg). */
  maxKg: number
}
/** Owner Q1: one box size per plan, 60 × 40 × 40 cm by default (a double-wall carton of that size weighs about 1.2 kg). */
export const MIXED_BOX_DEFAULT: Readonly<FbaMixedBox> = { lengthCm: 60, widthCm: 40, heightCm: 40, emptyKg: 1.2, maxKg: AMAZON_EU_BOX.maxKg }
/** Units fill at most this share of a mixed box's volume (the rest is the gaps between them). */
export const MIXED_BOX_FILL = 0.85

/* ── wire shapes: the dialog (GET /api/fba/inbound/send-draft, POST /api/fba/inbound/plans) ──────── */

/** Amazon's AddressInput (required: name, addressLine1, city, postalCode, countryCode, phoneNumber). */
export interface FbaSourceAddress {
  name: string
  companyName?: string | null
  addressLine1: string
  addressLine2?: string | null
  city: string
  stateOrProvinceCode?: string | null
  postalCode: string
  countryCode: string
  phoneNumber: string
  email?: string | null
}
export const FBA_ADDRESS_FIELDS = ['name', 'addressLine1', 'city', 'postalCode', 'countryCode', 'phoneNumber'] as const
export type FbaAddressField = (typeof FBA_ADDRESS_FIELDS)[number]
/** The ship-from check: `missing` empty = Amazon's required fields are all there. `summary` is one line to show. */
export interface FbaAddressCheck {
  missing: FbaAddressField[]
  summary: string | null
}

export interface FbaSendLocation {
  /** StockLocation.id */
  id: string
  /** StockLocation.code — what the wire names (`from`). */
  code: string
  name: string
  town: string | null
  country: string | null
  isDefault: boolean
}
export interface FbaSendMarket {
  /** 'IT', 'DE', … */
  code: string
  marketplaceId: string
  name: string
  /** The Amazon account (ChannelConnection.id) that sells there. */
  accountId: string
}

/** One case size of a SKU as the box rule needs it (`ProductCaseSize`). */
export interface FbaCaseSize {
  unitsPerCase: number
  /** The case's size and weight, when all four are set; null = not all set. */
  case: { lengthCm: number; widthCm: number; heightCm: number; weightKg: number } | null
}

/** What the box rule needs to know about one SKU. Sizes in cm, weights in kg; null = unknown. */
export interface FbaBoxSku {
  productId: string
  /** The Nexus SKU. */
  sku: string
  /** The Amazon seller SKU in the plan's market; null = no Amazon listing there. */
  msku: string | null
  /** The SKU's case sizes, biggest first; [] = no case size. */
  caseSizes: FbaCaseSize[]
  /** One unit's weight (`Product.weightValue` in kg, see `unitWeightKg`). */
  unitWeightKg: number | null
  /** One unit's size (`Product.dim*` in cm, see `lengthCm`). */
  unit: { lengthCm: number; widthCm: number; heightCm: number } | null
}

/**
 * Where one unit's weight or size comes from. PRODUCT = stored on the product: the only one the boxes are counted with.
 * AMAZON_STORED = Nexus read it from Amazon earlier; AMAZON_LISTING = read from the listing just now. The last two are
 * suggestions: a person saves them on the product (`unitFactChanges`), then they are PRODUCT.
 */
export type FbaUnitFactSource = 'PRODUCT' | 'AMAZON_STORED' | 'AMAZON_LISTING'
export interface FbaUnitWeightFact {
  kg: number
  source: FbaUnitFactSource
  /** Where it comes from, to show beside the field. */
  words: string
}
export interface FbaUnitSizeFact {
  lengthCm: number
  widthCm: number
  heightCm: number
  source: FbaUnitFactSource
  words: string
}
/** One unit's weight and size with their source. A number whose unit is missing or unknown is never used: null. */
export interface FbaUnitFacts {
  /** null = not known: the window asks for it. */
  weight: FbaUnitWeightFact | null
  /** The product holds a weight Nexus cannot read, as stored (`0.6 (no unit)`): shown, never replaced by a suggestion. */
  weightUnclear: string | null
  /** null = not known: only a warning (the mixed boxes are then counted by weight). */
  size: FbaUnitSizeFact | null
  sizeUnclear: string | null
}

/** One SKU in the dialog (a parent is never sent: the draft expands it to its variations). */
export interface FbaSendSku extends FbaBoxSku {
  /** The unit's weight and size with their source. `unitWeightKg` and `unit` stay what the PRODUCT holds. */
  unitFacts?: FbaUnitFacts
  name: string
  /** Units on hand at From (StockLevel.quantity). */
  onHand: number
  /** Units free at From (StockLevel.available: on hand − holds). */
  free: number
  /** `caseSplit` at From: sealed cases free to send per case size (biggest first), and loose units free. */
  freeSealed: CaseCount[]
  freeLoose: number
  /** `ProductPackage` owners; null = "not set" (the dialog asks once, Nexus remembers). */
  prepOwner: CaseOwner | null
  labelOwner: CaseOwner | null
  /** Units of this SKU already in open Nexus plans, not shipped yet. */
  openPlanUnits: number
}

/**
 * GET /api/fba/inbound/send-draft?productIds=a,b&from=IT-MAIN&market=IT → this. With `&readListing=1` Nexus also asks
 * Amazon's listing for the SKUs whose weight is still not known (slower; ask only when one is missing).
 */
export interface FbaSendDraft {
  /** The From warehouse (default: the business's default warehouse); null = the asked `from` is not an active warehouse. */
  from: FbaSendLocation | null
  /** Active WAREHOUSE locations (the From Select). */
  locations: FbaSendLocation[]
  /** The market chosen (default: the From country's market, else IT). */
  market: string
  /** Amazon markets with an account (the To Select). */
  markets: FbaSendMarket[]
  /** Default ready day (YYYY-MM-DD): the next working day. */
  readyToShipOn: string
  /** The server's day (YYYY-MM-DD, Europe/Rome) the checks use. */
  today: string
  /** The From warehouse's address + the company's name and phone. */
  address: FbaAddressCheck
  /** MIXED_BOX_DEFAULT unless the business set another. */
  mixedBox: FbaMixedBox
  skus: FbaSendSku[]
  /** This person may not save a weight on a product: the words to show in place of the field. null = the field works. */
  unitFactsBlocked?: string | null
  /** The open DRAFT for this From + To (`planId`), or null. With `?planId=` the draft's own From, To, day and box. */
  draftId: string | null
  /** That draft's lines for these SKUs (the dialog starts from them); [] when none. */
  lines: FbaSendLine[]
}

/** One SKU the person sends: sealed cases per case size (identical case boxes per size) and loose units (mixed boxes). */
export interface FbaSendLine {
  productId: string
  /** Whole sealed cases per case size; sizes with 0 may be left out. */
  cases: CaseCount[]
  looseUnits: number
}
/** Prep / label owner the dialog asked for the SKUs that had none ("Saved for these SKUs"). */
export interface FbaSendOwners {
  prepOwner: CaseOwner
  labelOwner: CaseOwner
}

/** POST /api/fba/inbound/plans (Idempotency-Key) → 202 FbaCreateAnswer. */
export interface FbaCreateRequest {
  /** StockLocation.code of an active WAREHOUSE. */
  from: string
  /** Market code ('IT'). */
  market: string
  /** YYYY-MM-DD, today or later. */
  readyToShipOn: string
  /** 1..FBA_SEND_MAX_SKUS lines with units; lines with 0 units are dropped. */
  lines: FbaSendLine[]
  /** null / absent = the draft's box (MIXED_BOX_DEFAULT). */
  mixedBox?: FbaMixedBox | null
  /** Required when a SKU with units has prep or labels "not set"; saved for those SKUs only. */
  owners?: FbaSendOwners | null
}
export interface FbaCreateAnswer {
  planId: string
}

/**
 * POST /api/fba/inbound/drafts — "Add to draft" (the Matrix dialog, Claude's tool): these lines go into the ONE open
 * draft for this From + To (made when none; `lines: []` makes or finds it empty — the page's "New draft"). A SKU already
 * in it takes the new numbers; a line with 0 units takes the SKU out. No Amazon call, no hold. Owners given are saved for
 * those SKUs at once (`setFbaOwnersIfUnset`). → 200 FbaCreateAnswer (the draft's planId).
 */
export interface FbaDraftAddRequest {
  from: string
  market: string
  lines: FbaSendLine[]
  readyToShipOn?: string | null
  mixedBox?: FbaMixedBox | null
  owners?: FbaSendOwners | null
}
/**
 * POST /api/fba/inbound/drafts/from-need (Idempotency-Key) — "Send 36 units": what Amazon needs now, put in the ONE open draft
 * for this From + To. A SKU already in the draft is NEVER changed (`use` = the line to write when the person wants the need).
 * No Amazon call, no hold. Safe to press again: only SKUs that are missing are added. → 200 FbaDraftFromNeedAnswer.
 */
export interface FbaDraftFromNeedRequest {
  /** StockLocation.code; absent = the business's default warehouse. */
  from?: string | null
  /** Market code; absent = IT. */
  market?: string | null
  /** Only these SKUs (a parent stands for its variations); absent = every SKU that needs units. */
  productIds?: string[] | null
}
/** One line of the draft after the press, with the need beside it. */
export interface FbaDraftNeedLine {
  productId: string
  sku: string
  /** Units in the draft now. */
  units: number
  /** Units the SKU needs at Amazon, this draft's own units given back; null = not known (`words` says why). */
  need: number | null
  /** Units that may leave From in this send: available − other drafts − kept for the own channels; null = not known. */
  free: number | null
  /** The WHOLE line to save for "Use 25" (a save replaces the line); null = the line already has that or more. */
  use: FbaSendLine | null
  /** This press put it in; false = it was there already and nothing changed on it. */
  added: boolean
  /** Loose units and no unit weight: Amazon cannot be asked for a price until the weight is set. */
  weightMissing: boolean
  words: string | null
}
export type FbaNeedLeftOutCode = 'NOT_FOUND' | 'NOT_FBA' | 'NOT_READ' | 'NO_NEED' | 'NO_LISTING' | 'NO_STOCK' | 'NO_CASE' | 'DRAFT_FULL'
/** A SKU that is not in the draft, and why. */
export interface FbaNeedLeftOut {
  productId: string
  sku: string
  /** null = not known. */
  need: number | null
  code: FbaNeedLeftOutCode
  words: string
}
export interface FbaDraftFromNeedAnswer {
  /** The draft; null = nothing can go, and no draft was made (`message` says why). */
  planId: string | null
  /** The From warehouse's code and the market's code. */
  from: string
  market: string
  /** The draft's ready day; null = the next working day at "Get Amazon's price". */
  readyToShipOn: string | null
  /** The draft's day had passed: moved to the next working day. */
  readyDayMoved: { from: string; to: string } | null
  /** Σ units in the draft now. */
  units: number
  /** Every line of the draft, the ones that were there first. */
  lines: FbaDraftNeedLine[]
  /** With no `productIds`: only the SKUs that need units (or whose Amazon number is not read). */
  leftOut: FbaNeedLeftOut[]
  message: string | null
  /** The business has more FBA SKUs than one read answers: not every SKU was looked at. */
  truncated: boolean
}
/**
 * PATCH /api/fba/inbound/plans/:id — edit a DRAFT on the page (it saves as you type). Each field absent = keep. `lines`
 * replaces every line; a 0-unit line stays in the draft (a SKU added, its numbers to come) and is left out at Send. A From
 * + To that already has another open draft → 409 DRAFT_EXISTS. → 200 FbaPlanView.
 */
export interface FbaDraftUpdateRequest {
  from?: string
  market?: string
  readyToShipOn?: string
  mixedBox?: FbaMixedBox | null
  lines?: FbaSendLine[]
  owners?: FbaSendOwners | null
}
/**
 * POST /api/fba/inbound/plans/:id/send (Idempotency-Key) — "Send to Amazon": today's Create plan on the draft's lines
 * (the checks, the holds, the Amazon SKU and owners read again, QUEUED, the job). A second send of the same draft
 * answers the same planId. DELETE /api/fba/inbound/plans/:id deletes a DRAFT (nothing at Amazon, no hold).
 */
export interface FbaDraftSendRequest {
  readyToShipOn?: string
  mixedBox?: FbaMixedBox | null
  owners?: FbaSendOwners | null
}
/** The FBA shipments page's tabs: DRAFT · open and sent · CLOSED / CANCELLED. */
export const FBA_PLAN_VIEWS = ['drafts', 'active', 'done'] as const
export type FbaPlanListView = (typeof FBA_PLAN_VIEWS)[number]
/** Which tab a status belongs to. */
export function fbaPlanViewOf(status: string): FbaPlanListView {
  if (status === 'DRAFT') return 'drafts'
  return isFbaPlanOpen(status) ? 'active' : 'done'
}
/**
 * GET /api/fba/inbound/plans?view=drafts|active|done&productId=&cursor=&limit= (newest first; `open=1` = drafts + active,
 * the Matrix drawer) → this. `next` = the cursor of the next page, null at the end. `counts` = every tab's count.
 */
export interface FbaPlanListAnswer {
  plans: FbaPlanView[]
  next: string | null
  counts: Record<FbaPlanListView, number>
  /**
   * Outbound v2 visual pass (B2) — the plans per raw status (all 18 keys, 0 when none), under the list's product filter
   * and not its view / open / cursor. Optional so older answers still type-check.
   */
  statusCounts?: Record<FbaPlanStatus, number>
  /** Plans a person acts on next: Σ statusCounts over FBA_PERSON_STATUSES (DRAFT, WAITING_FOR_CHOICE, READY_TO_SHIP, FAILED). */
  needsYou?: number
}

/** The plans per raw status as a full record (every status, 0 when absent) and the "needs you" sum. Pure. */
export function fbaPlanStatusCounts(groups: ReadonlyArray<{ status: string; count: number }>): { statusCounts: Record<FbaPlanStatus, number>; needsYou: number } {
  const statusCounts = Object.fromEntries(FBA_PLAN_STATUSES.map((status) => [status, 0])) as Record<FbaPlanStatus, number>
  for (const group of groups) if (isFbaPlanStatus(group.status)) statusCounts[group.status] += group.count
  const needsYou = FBA_PERSON_STATUSES.reduce((sum, status) => sum + statusCounts[status], 0)
  return { statusCounts, needsYou }
}

/** POST /api/fba/inbound/plans/:id/choice — the Owner's pick (stored as `plan.choice`). */
export interface FbaChoiceRequest {
  placementOptionId: string
  /** One per shipment of that placement option. */
  shipments: Array<{
    shipmentId: string
    transportationOptionId: string
    /** Own carrier: the delivery window; null for an Amazon-partnered carrier. */
    deliveryWindowOptionId: string | null
    /** FW-32: own carrier only — who carries it, what it costs and when it is picked up, as the person typed it. */
    own?: FbaOwnCarrier | null
  }>
  /** Written by the server only, never taken from a request: the price a person said yes to. The job reads Amazon's price
   *  again and books only at this one. Absent = Auto's own pick, a pallet, or a choice from before the price was kept. */
  agreed?: FbaAgreedPrice | null
}
/** The body of POST /api/fba/inbound/plans/:id/choice: the pick and the price its button showed (`fbaChoicePrice` of the
 *  plan's `options` and `packing`). Without a price, or at another one than Amazon's now, nothing is booked. */
export interface FbaBookRequest extends Omit<FbaChoiceRequest, 'agreed'> {
  shownPrice: FbaAgreedPrice
}
/** The exact price of a choice: Amazon's carrier and Amazon's fees, in cents of `currency`. */
export interface FbaAgreedPrice {
  carrierCents: number
  feeCents: number
  currency: string
}

/** FW-32 — what a person typed about their own carrier. Amazon gives none of it and is never told; all optional. */
export interface FbaOwnCarrier {
  carrierName: string | null
  /** What the carrier charges for this shipment, in cents of `currency`. */
  priceCents: number | null
  currency: string
  /** YYYY-MM-DD. */
  pickupOn: string | null
}
export const FBA_OWN_CARRIER_LIMITS = { name: 60, priceCents: 10_000_000 } as const
/** The currency Amazon's money for a placement option is in (a typed own-carrier price uses it); EUR when Amazon names none. */
export function fbaPlacementCurrency(placement: Pick<FbaPlacementOption, 'fees' | 'discounts' | 'shipments'> | null | undefined): string {
  const fee = [...(placement?.fees ?? []), ...(placement?.discounts ?? [])].find((f) => f.value)?.value
  return fee?.currency ?? placement?.shipments.flatMap((s) => s.transport).find((t) => t.quote)?.quote?.cost.currency ?? 'EUR'
}
/** The typed own-carrier facts, cleaned: null = nothing typed; `problem` = why it is refused. `today` = YYYY-MM-DD. Pure. */
export function fbaOwnCarrier(raw: unknown, currency: string, today: string): { own: FbaOwnCarrier | null; problem: string | null } {
  if (raw === null || raw === undefined) return { own: null, problem: null }
  const bad = (problem: string) => ({ own: null, problem })
  if (typeof raw !== 'object' || Array.isArray(raw)) return bad('The own-carrier details are not readable')
  const o = raw as Record<string, unknown>
  const name = o.carrierName ?? null
  if (name !== null && (typeof name !== 'string' || name.trim().length > FBA_OWN_CARRIER_LIMITS.name)) return bad(`The carrier name is text of at most ${FBA_OWN_CARRIER_LIMITS.name} characters`)
  const price = o.priceCents ?? null
  if (price !== null && (typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > FBA_OWN_CARRIER_LIMITS.priceCents)) return bad('The carrier price is an amount from 0 to 100,000')
  const day = o.pickupOn ?? null
  if (day !== null) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00.000Z`).toJSON()?.slice(0, 10) !== day) return bad('The pick-up day is a date')
    if (day < today) return bad('The pick-up day is in the past')
  }
  const carrierName = typeof name === 'string' && name.trim() ? name.trim() : null
  if (carrierName === null && price === null && day === null) return { own: null, problem: null }
  return { own: { carrierName, priceCents: price as number | null, currency, pickupOn: day as string | null }, problem: null }
}

/**
 * POST /api/fba/inbound/shipments/:id/shipped (`:id` = FBAShipment.id). Own carrier: one tracking number per box.
 * Amazon-partnered carrier (`fbaIsPartnered`): no tracking at all — Amazon's carrier gives the numbers (FB-1); rows sent
 * for a partnered shipment are ignored.
 */
export interface FbaShippedRequest {
  tracking?: Array<{ boxId: string; trackingId: string }>
}

/**
 * POST /api/fba/inbound/plans/:id/shipped (Idempotency-Key; `:id` = the plan) → 200 FbaPlanShippedAnswer. One press marks
 * every shipment of the send. Each shipment stands on its own: one that fails does not undo the others, and the next press
 * finishes only what is left. The next press needs a NEW key: the same key answers the same result again.
 */
export interface FbaPlanShippedRequest {
  /** Own carrier: one number per box, the boxes of every shipment together. Amazon's partnered carrier: leave it out. */
  tracking?: Array<{ boxId: string; trackingId: string }>
}
/** SHIPPED = marked by this press; ALREADY = it was marked before; CANCELLED = Amazon cancelled it, its units stay here;
 *  FAILED = not marked, `words` says why. */
export type FbaPlanShippedResult = 'SHIPPED' | 'ALREADY' | 'CANCELLED' | 'FAILED'
export interface FbaPlanShippedRow {
  /** FBAShipment.id. */
  id: string
  /** Amazon's shipment number (FBA15…); null = not known. */
  shipmentConfirmationId: string | null
  destinationFc: string | null
  result: FbaPlanShippedResult
  /** FAILED: the reason's code (TRACKING_INVALID, REFUSED, WRONG_STATE, …); else null. */
  code: string | null
  /** FAILED: the reason; else null. */
  words: string | null
  /** FAILED for tracking: the boxes that still need a number; else []. */
  missingBoxIds: string[]
}
export interface FbaPlanShippedAnswer {
  plan: FbaPlanView
  /** true = no shipment is left to mark. */
  done: boolean
  shipments: FbaPlanShippedRow[]
  /** The sentence to show when something is left; null when done. */
  message: string | null
}
/** GET /api/fba/inbound/shipments/:id/labels → a fresh link (never stored: it expires in minutes). */
export interface FbaLabelsAnswer {
  downloadUrl: string
}

/* ── problems ─────────────────────────────────────────────────────────────────────────────────── */

export type FbaSendProblemCode =
  | 'NOT_A_WAREHOUSE' | 'NO_ACCOUNT' | 'NO_ADDRESS' | 'READY_DATE' | 'BOX_OVER_LIMIT'
  | 'UNKNOWN_SKU' | 'INVALID_QUANTITY' | 'OVER_FREE' | 'OVER_FREE_CASES' | 'NO_LISTING' | 'NO_OWNERS'
  | 'NO_CASE_SIZE' | 'NO_CASE_DIMENSIONS' | 'CASE_OVER_LIMIT' | 'NO_UNIT_WEIGHT' | 'NO_UNIT_SIZE' | 'UNIT_TOO_BIG'
  | 'IN_OPEN_PLAN' | 'NOT_IN_GROUP' | 'NO_UNITS' | 'TOO_MANY_SKUS'
export interface FbaSendProblem {
  code: FbaSendProblemCode
  /** The operator's sentence (starts with the SKU when it is about one). */
  message: string
  /** The SKU it is about; null = the whole plan. */
  productId: string | null
  /** true = holds the Create button (and the server refuses); false = a warning. */
  blocking: boolean
}

/** Amazon's OperationProblem, shown verbatim. */
export interface FbaAmazonProblem {
  code: string
  message: string
  severity: string | null
  details: string | null
}

/* ── boxes ────────────────────────────────────────────────────────────────────────────────────── */

/** `quantity` identical boxes (Amazon's box `quantity`, 1..10,000) with this content each. */
export interface FbaBoxPlan {
  kind: 'case' | 'mixed'
  /** Amazon's packing group (the runner passes `groups`); null in the dialog. */
  packingGroupId: string | null
  quantity: number
  lengthCm: number
  widthCm: number
  heightCm: number
  /** One box: the case's weight, or the empty mixed box + its units. Never over 23 kg for a mixed box. */
  weightKg: number
  /** One box's content. */
  items: Array<{ productId: string; msku: string; quantity: number }>
}
export interface FbaBoxResult {
  boxes: FbaBoxPlan[]
  /** Box refusals (blocking) and warnings. */
  problems: FbaSendProblem[]
  /** Σ quantity. */
  boxCount: number
  caseBoxes: number
  mixedBoxes: number
  /** Σ quantity × weightKg, 2 decimals. */
  weightKg: number
  /** Units boxed. */
  units: number
}
/** Amazon's packing groups (from listPackingGroupItems): units of different groups never share a box. */
export interface FbaPackingGroupInput {
  packingGroupId: string
  mskus: readonly string[]
}

/* ── the plan as stored (Json columns) and as read ────────────────────────────────────────────── */

export interface FbaMoney {
  amount: number
  currency: string
}
/** Amazon's Incentive (a fee or a discount). */
export interface FbaFee {
  type: string | null
  target: string | null
  description: string | null
  value: FbaMoney | null
}

/** `plan.packing`. */
export interface FbaPackingSnapshot {
  /** '' = no way is picked: the send stands at a packing fee (`feeStop`). */
  packingOptionId: string
  fees: FbaFee[]
  groups: Array<{ packingGroupId: string; items: Array<{ msku: string; quantity: number }>; boxes: FbaBoxPlan[] }>
  /** When setPackingInformation was accepted; null = not yet. */
  sentAt: string | null
  /** FB-18: the pallets a person entered to ask Amazon for pallet (LTL) quotes; absent = none asked. */
  pallet?: FbaPalletInput | null
  /** Amazon had no free way to pack the send (`groups` is [] until the Owner accepts the price or a free way is there). */
  feeStop?: FbaPackingFeeStop | null
}

/**
 * Amazon has no free way to pack a send (Owner, 2026-12-17): the job stops, and only the Owner accepts the price.
 * `offered` = the cheapest way, in Amazon's currency; null = no fee can be read, or the ways name different currencies: there
 * is nothing to accept.
 */
export interface FbaPackingFeeStop {
  offered: FbaPackingFeeOffer | null
  /** The Owner accepted exactly `offered`: who and when. Absent = the send waits for the Owner. */
  accepted?: { by: string; at: string } | null
}
/** Also what POST …/plans/:id/retry `packingFee` names: the price the Owner accepts, as it stood in the window. */
export interface FbaPackingFeeOffer { packingOptionId: string; feeCents: number; currency: string }

/**
 * FB-18 — the pallet inputs of a send (F52 / F54): what Amazon's generateTransportationOptions needs for a partnered LTL
 * quote (`pallets`, `freightInformation`, the ready day). Stored on `plan.packing.pallet` (no new column).
 */
export interface FbaPalletInput {
  /** One row per kind of pallet: its size (cm, incl. the pallet), its weight (kg, one pallet incl. the pallet), how many. */
  pallets: Array<{ lengthCm: number; widthCm: number; heightCm: number; weightKg: number; quantity: number; stackable: boolean }>
  /** Amazon's freight class (FC_50 … FC_500, NONE); null = not given. */
  freightClass: string | null
  /** The goods' declared value, euro cents; null = not given. */
  declaredValueCents: number | null
  /** The day the pallets are ready (YYYY-MM-DD). */
  readyToShipOn: string
  savedAt: string
  savedBy: string
}

export interface FbaTransportOption {
  transportationOptionId: string
  shipmentId: string
  carrierName: string | null
  /** Amazon's carrier alphaCode. */
  carrierCode: string | null
  /** 'GROUND_SMALL_PARCEL' | 'FREIGHT_LTL' | … */
  shippingMode: string
  /** 'AMAZON_PARTNERED_CARRIER' | 'USE_YOUR_OWN_CARRIER' */
  shippingSolution: string
  quote: { cost: FbaMoney; expiresAt: string | null; voidableUntil: string | null } | null
  preconditions: string[]
  /** FW-32: Amazon's carrierAppointment — when its carrier takes the shipment; null / absent = Amazon named none. */
  pickup?: { start: string; end: string } | null
}
export interface FbaDeliveryWindowOption {
  deliveryWindowOptionId: string
  start: string
  end: string
  availabilityType: string | null
  validUntil: string | null
}
export interface FbaPlacementShipment {
  /** Amazon's shipment id (sh…). */
  shipmentId: string
  /** The fulfilment centre (warehouseId), e.g. MXP5. */
  destinationFc: string | null
  destinationTown: string | null
  transport: FbaTransportOption[]
  deliveryWindows: FbaDeliveryWindowOption[]
}
export interface FbaPlacementOption {
  placementOptionId: string
  /** Amazon's status: OFFERED | ACCEPTED | EXPIRED. */
  status: string
  expiresAt: string | null
  fees: FbaFee[]
  discounts: FbaFee[]
  shipments: FbaPlacementShipment[]
}
/** `plan.options` — what the Owner chooses from. */
export interface FbaPlanOptions {
  readAt: string
  /** The earliest expiry of the offered options; after it the drawer offers "Get new options". */
  expiresAt: string | null
  placements: FbaPlacementOption[]
}

/** One entry of `plan.steps`: one Amazon operation of a step (or the step itself when it has none). */
export interface FbaPlanStepEntry {
  step: FbaPlanStep
  /** The Amazon operation; null = a step with no asynchronous operation (e.g. LABELS reads the boxes). */
  call: FbaAmazonOperation | null
  /** Written BEFORE polling. An entry with an operationId and no `result` → poll it, never send again. */
  operationId: string | null
  /** The shipment a per-shipment call is for (delivery windows, transport, tracking). */
  shipmentId: string | null
  startedAt: string
  finishedAt: string | null
  result: 'IN_PROGRESS' | 'SUCCESS' | 'FAILED' | null
  problems: FbaAmazonProblem[]
  /** e.g. "adopted plan wf… found by name". */
  note: string | null
  /** setPackingInformation with the real boxes: what exactly went (a hash), so the same boxes never go twice. */
  boxes?: string
  /** Sent, but Amazon gave no clear answer: Amazon is read before anything goes again. */
  unclear?: true
}

/** `FBAShipment.boxes` — one entry per physical box (Amazon's listShipmentBoxes). */
export interface FbaShipmentBox {
  boxId: string
  kind: 'case' | 'mixed' | null
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  weightKg: number | null
  items: Array<{ msku: string; quantity: number }>
}
/** `FBAShipment.transport` — what was confirmed. */
export interface FbaShipmentTransport {
  transportationOptionId: string
  carrierName: string | null
  carrierCode: string | null
  shippingMode: string
  shippingSolution: string
  deliveryWindow: { deliveryWindowOptionId: string; start: string; end: string } | null
  quote: FbaMoney | null
  /** FW-32: own carrier — what the person typed (never from Amazon); Amazon's carrier — its appointment. */
  own?: FbaOwnCarrier | null
  pickup?: { start: string; end: string } | null
}
/**
 * `FBAShipment.tracking` — own carrier: the numbers the person typed at "Mark shipped" and when they reached Amazon;
 * Amazon-partnered carrier (FB-1): the numbers Amazon's carrier gave, as the runner read them from getShipment.
 */
export interface FbaShipmentTracking {
  boxes: Array<{ boxId: string; trackingId: string }>
  /** TYPED: null = not sent to Amazon yet (the TRACKING step sends it). AMAZON: when Nexus read them (Amazon has them). */
  sentAt: string | null
  /** Who gave the numbers; absent = TYPED (rows written before FB-1). */
  source?: FbaTrackingSource
  /** Partnered LTL / pallets: Amazon's freight numbers (no per-box ids). */
  freight?: { billOfLadingNumber: string | null; freightBillNumbers: string[] } | null
}
export type FbaTrackingSource = 'AMAZON' | 'TYPED'
export const FBA_PARTNERED_CARRIER = 'AMAZON_PARTNERED_CARRIER'
/** The confirmed transport is Amazon's partnered carrier: Amazon gives the tracking, the person types none. Pure. */
export const fbaIsPartnered = (transport: Pick<FbaShipmentTransport, 'shippingSolution'> | null | undefined): boolean =>
  transport?.shippingSolution === FBA_PARTNERED_CARRIER
/**
 * The tracking in Amazon's getShipment answer (`trackingDetails`: spdTrackingDetail per box, ltlTrackingDetail for
 * freight), or null when Amazon gives none yet. Pure.
 */
export function fbaTrackingFromAmazon(details: unknown, readAt: string): FbaShipmentTracking | null {
  if (!details || typeof details !== 'object') return null
  const d = details as { spdTrackingDetail?: { spdTrackingItems?: unknown }; ltlTrackingDetail?: { billOfLadingNumber?: unknown; freightBillNumber?: unknown } }
  const items = Array.isArray(d.spdTrackingDetail?.spdTrackingItems) ? (d.spdTrackingDetail!.spdTrackingItems as Array<Record<string, unknown>>) : []
  const boxes = items
    .map((i) => ({ boxId: typeof i?.boxId === 'string' ? i.boxId.trim() : '', trackingId: typeof i?.trackingId === 'string' ? i.trackingId.trim() : '' }))
    .filter((b) => b.boxId && b.trackingId)
  const bol = typeof d.ltlTrackingDetail?.billOfLadingNumber === 'string' && d.ltlTrackingDetail.billOfLadingNumber.trim() ? d.ltlTrackingDetail.billOfLadingNumber.trim() : null
  const bills = Array.isArray(d.ltlTrackingDetail?.freightBillNumber)
    ? (d.ltlTrackingDetail!.freightBillNumber as unknown[]).filter((n): n is string => typeof n === 'string' && n.trim().length > 0).map((n) => n.trim())
    : []
  if (!boxes.length && !bol && !bills.length) return null
  return { boxes, sentAt: readAt, source: 'AMAZON', ...(bol || bills.length ? { freight: { billOfLadingNumber: bol, freightBillNumbers: bills } } : {}) }
}

export interface FbaPlanLineView {
  productId: string
  sku: string
  /** null in a DRAFT until it is sent (read again at "Send to Amazon"). */
  msku: string | null
  quantity: number
  /** Sealed cases sent per case size (`FbaInboundPlanLine.caseCounts`). */
  cases: CaseCount[]
  looseUnits: number
  /** null in a DRAFT until it is sent. */
  prepOwner: string | null
  labelOwner: string | null
  shippedQuantity: number
  /** A hold stands for the units not shipped yet. */
  held: boolean
  // ov2 B4 — the plan read always sends the two below; optional so other builders of a line view (web fixtures) need not.
  /** Product.fnsku (the FNSKU label's code); null when Nexus has none. */
  fnsku?: string | null
  /** The product's first photo (a variant without one: its parent's); null when none. */
  imageUrl?: string | null
  // FB-17c — the plan window's SKUs tab (F58); GET /api/fba/inbound/plans/:id sends the four below. null = not known.
  /** Amazon's prep category of the SKU; Nexus does not store it yet (always null, see FbaPlanView.comingLater). */
  prepCategory?: string | null
  /** The product carries a UN number or a hazmat class (Product.hazmatUnNumber / hazmatClass). */
  dangerousGoods?: boolean | null
  /** What barcode Amazon scans: FNSKU_LABEL (labelOwner SELLER or AMAZON) or MAKER_EAN (labelOwner NONE); null = not set. */
  barcodeKind?: FbaBarcodeKind | null
  /** No FNSKU known on this server (Product.fnsku nor Amazon's shipment item): a new SKU at FBA (FB-16's rule). */
  newOnFba?: boolean | null
}
export type FbaBarcodeKind = 'FNSKU_LABEL' | 'MAKER_EAN'

/** FB-17c — one box of the plan window's Boxes tab (F58): the packed box (FbaPackedBox) and the plan's box of the same
 *  number (`packing` groups, FB-15's `plannedBoxesOf`). A planned box nobody opened yet has no weighed facts. */
export interface FbaPlanBoxRow {
  boxNumber: number
  packingGroupId: string | null
  /** The packed contents; a box not opened yet: the plan's contents. */
  contents: Array<{ productId: string; sku: string | null; msku: string | null; units: number }>
  units: number
  /** The plan's box weight (the carton plan); null = the plan has no box of this number. */
  planKg: number | null
  /** The weight on the packed box (scale, typed or template); null = not weighed or not opened. */
  weighedKg: number | null
  /** A scale reading kept as proof. */
  weightVerified: boolean
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  /** FbaPackedBox.state (OPEN | PACKED | WEIGHED | SENT | CHANGED); null = planned, not opened yet. */
  state: string | null
}
/** FB-17c — what Amazon charges for its services on the plan, in cents of the plan's currency; null = not known. */
export interface FbaPlanServiceCosts {
  prepCents: number | null
  boxContentCents: number | null
  itemLabelCents: number | null
}
/** FB-17c — the plan's booking (FB-17 `bookingOf`, the same read as GET …/plans/:id/void). */
export interface FbaPlanTransportFacts {
  booked: boolean
  bookedAt: string | null
  bookedBy: 'AUTO' | 'PERSON' | null
  /** confirmedBy as stored: the person, or 'auto:<decision id>'. */
  bookedByActor: string | null
  /** FB-21 — the display name of the person who booked; null = Auto, not booked, or no name in Nexus (never an e-mail). */
  bookedByName?: string | null
  /** Amazon's void deadline of the chosen partnered quotes; null = none stored (never assumed). */
  voidableUntil: string | null
  carrier: string | null
  amountCents: number | null
  currency: string | null
}
/** FB-21 — the latest decision record of the plan (FbaSendDecision): Auto's check, or a person's booking. */
export interface FbaPlanDecision {
  id: string
  /** WATCH | PROPOSE | AUTO, as decided. */
  level: string
  /** PASS | STOP | NEEDS_PERSON. */
  verdict: string
  /** Every check; `pass` null = not known, a person decides. A person's booking carries none. */
  checks: Array<{ code: string; words: string; value: number | null; limit: number | null; pass: boolean | null }>
  decidedAt: string
  decidedBy: 'AUTO' | 'PERSON'
  /** The display name of the person; null = Auto, or no name in Nexus (never an e-mail). */
  decidedByName: string | null
}
/** FB-23 — a person took the plan back from Auto ("Stop the run for this plan"): when, and who. */
export interface FbaPlanRunStop {
  at: string
  /** The display name; null = no name in Nexus (never an e-mail). */
  byName: string | null
}
/** FB-21 — boxes and kg of one shipment of a placement option; null = not stored (Amazon's options do not carry them). */
export interface FbaPlacementLoad {
  placementOptionId: string
  shipments: Array<{ shipmentId: string; boxes: number | null; weightKg: number | null }>
}
/** FB-21 — a draft's m³ per storage type against this Rome month's typed capacity (./fba-capacity). */
export interface FbaPlanCapacity {
  market: string
  /** YYYY-MM; null = no capacity typed for this month. */
  month: string | null
  stale: boolean
  staleDays: number | null
  /** null = not known; `words` says what is missing. */
  fits: boolean | null
  words: string
  types: FbaCapacityRow[]
}
/** A field the answer carries as null because Nexus has no stored source for it yet. */
export interface FbaComingLater {
  field: string
  words: string
}
export interface FbaShipmentView {
  /** FBAShipment.id — `:id` of the labels and shipped routes. */
  id: string
  /** Amazon's sh… id. */
  amazonShipmentId: string | null
  /** FBA15… (`FBAShipment.shipmentId`) — the id on the labels and in Seller Central. */
  shipmentConfirmationId: string
  destinationFc: string
  /** FBAShipment.status (Amazon's: WORKING, SHIPPED, IN_TRANSIT, RECEIVING, CLOSED, …). */
  status: string
  units: number
  boxes: FbaShipmentBox[]
  transport: FbaShipmentTransport | null
  tracking: FbaShipmentTracking | null
  shippedAt: string | null
  shippedBy: string | null
  // ov2 B3b receiving (types and rules in ./fba-receiving). Optional so other builders of a view need not send them.
  /** Amazon's raw status word (`FBAShipment.amazonStatus`) and when the poll read it (ISO). */
  amazonStatus?: string | null
  amazonStatusAt?: string | null
  /** Σ quantityReceived of the shipment's items; when Amazon's receipts were last read (ISO). */
  received?: number
  receivedSyncedAt?: string | null
  /** First poll that saw Amazon at SHIPPED or later while Nexus had not marked it (ISO). */
  amazonShippedSeenAt?: string | null
  /** When Amazon first counted a unit of this shipment: the earliest `FBAShipmentItem.receivedAt` with a received
   *  quantity (ISO); null when nothing is received yet. The receiving age reads this, never `amazonStatusAt`. */
  receivingSince?: string | null
}
/** What a person may do on the plan now (`fbaPlanCan`). */
export interface FbaPlanCan {
  /** DRAFT: change its SKUs, From, To, ready day, box; "Send to Amazon"; "Delete draft". */
  edit: boolean
  send: boolean
  discard: boolean
  choose: boolean
  newOptions: boolean
  /** FW-31: ask Amazon for new placement options, also while the current ones stand (they are replaced). */
  askAgain?: boolean
  retry: boolean
  cancel: boolean
}
/** GET /api/fba/inbound/plans/:id, and each item of GET /api/fba/inbound/plans?productId=&open=1. */
export interface FbaPlanView {
  /** FbaInboundPlanV2.id — "planId" everywhere on the wire. */
  id: string
  name: string
  status: FbaPlanStatus
  step: FbaPlanStep | null
  source: FbaPlanSource | null
  /** Amazon's inboundPlanId (wf…); null until created. */
  amazonPlanId: string | null
  market: string | null
  marketplaceId: string | null
  from: { locationId: string; code: string; name: string } | null
  readyToShipOn: string | null
  mixedBox: FbaMixedBox | null
  skus: number
  units: number
  shippedUnits: number
  // ov2 B6 — the plan list read always sends the four totals below; optional so other builders of an FbaPlanView
  // (the plan detail, web fixtures) need not.
  /** Σ line quantity × the product's weight (unitWeightKg), kg to 3 decimals; null when no line's product has a weight. */
  totalWeightKg?: number | null
  /** Lines whose product has no usable weight (left out of totalWeightKg). */
  weightMissingLines?: number
  /** Product.costPrice × quantity; Product stores no currency. Summed over the lines, to 2 decimals; null when no line has a cost. */
  totalCostPrice?: number | null
  /** Lines whose product has no costPrice (left out of totalCostPrice). */
  costMissingLines?: number
  // ov2 B4 — the plan read always sends the two below.
  /** Packing, placement, carrier and € per unit, per option and for the pick (`fbaPlanCosts`). */
  costs?: FbaPlanCosts
  /** Per placement option with an Amazon fee above €0 (or one that cannot be read): why only the Owner may accept it. */
  ownerFees?: Readonly<Record<string, string>>
  /** FAILED at PACK because every way to pack costs a fee: the price only the Owner accepts (`offered` null = none can be
   *  read). null = not stopped there. */
  packingFee?: Pick<FbaPackingFeeStop, 'offered'> | null
  /** When the earliest FBA_SEND hold of the lines still held ends (StockReservation.expiresAt; a hold lasts
   *  FBA_SEND_HOLD.days and is made again for what is left when a shipment ships). null = nothing held. */
  holdEndsAt?: string | null
  lines: FbaPlanLineView[]
  steps: FbaPlanStepEntry[]
  options: FbaPlanOptions | null
  /** The packing fees, a part of every price (`fbaChoicePrice`); null = no way of packing is picked yet. */
  packing?: Pick<FbaPackingSnapshot, 'fees'> | null
  choice: FbaChoiceRequest | null
  shipments: FbaShipmentView[]
  /** FAILED: Amazon's problems verbatim (the failed step's). */
  problems: FbaAmazonProblem[]
  /** HELD / FAILED: the one sentence to show (`lastError`). */
  message: string | null
  nextCheckAt: string | null
  createdAt: string
  createdBy: string | null
  confirmedAt: string | null
  confirmedBy: string | null
  cancelledAt: string | null
  can: FbaPlanCan
  // ov2 B3b receiving (./fba-receiving). Optional so other builders of a view need not send them.
  /** Sent / received / difference per SKU once anything left; null before. */
  receiving?: FbaPlanReceiving | null
  /** Amazon shows a shipment shipped that Nexus did not mark: a flag, never an automatic stock move. */
  amazonAhead?: FbaAmazonAhead | null
  /** Outbound v2 visual pass — the FBA board card's facts (`fbaPlanCard`, ./fba-plan-card); the plan list and read send it.
   *  Optional so other builders of a view need not. */
  card?: FbaPlanCard
  // FB-17c — the plan window (F58 / F59); only GET /api/fba/inbound/plans/:id sends the five below.
  /** Every box: the packed boxes, else the plan's boxes, by number. */
  boxes?: FbaPlanBoxRow[]
  /** Amazon's prep, box-content and item-label charges at placement, and once booked (null before booking). */
  serviceCosts?: { atPlacement: FbaPlanServiceCosts; booked: FbaPlanServiceCosts | null }
  transport?: FbaPlanTransportFacts
  /** When Nexus last asked Amazon about the running step's operation; null = not kept (see comingLater). */
  lastCheckedAt?: string | null
  /** The fields above answered null because Nexus does not store them yet, in plain words. */
  comingLater?: FbaComingLater[]
  /** FB-20 — what Amazon's settlement reports charged the plan, per kind, next to what Nexus expected (./fba-settlement). */
  settled?: FbaPlanSettled
  // FB-21 — the send window; only GET /api/fba/inbound/plans/:id sends the four below.
  /** The latest decision record of the plan; null = none. */
  decision?: FbaPlanDecision | null
  /** FB-23 — the last time a person stopped the run for this plan, while the plan waits for a person; else null. */
  runStopped?: FbaPlanRunStop | null
  /** Boxes and kg per shipment of each placement option, in `options` order; [] = no options. */
  placementLoads?: FbaPlacementLoad[]
  /** DRAFT only (null otherwise): the send against this month's capacity. */
  capacity?: FbaPlanCapacity | null
  /** DRAFT only (null otherwise): the business limit "Units per SKU" of Auto within limits (skuUnits). */
  skuUnitsLimit?: number | null
}

/** What a person may do on a plan. `now` (ISO) decides whether the options expired. */
export function fbaPlanCan(i: { status: string; shippedShipments: number; optionsExpireAt?: string | null; now: string; packingFee?: FbaPlanView['packingFee'] }): FbaPlanCan {
  const expired = !!i.optionsExpireAt && Date.parse(i.optionsExpireAt) <= Date.parse(i.now)
  const waiting = i.status === 'WAITING_FOR_CHOICE'
  const draft = i.status === 'DRAFT'
  return {
    edit: draft,
    send: draft,
    discard: draft,
    choose: waiting && !expired,
    newOptions: waiting && expired,
    askAgain: waiting,
    // A packing fee waits for the Owner: they accept the price, or the send is cancelled. "Try again" is neither.
    retry: i.status === 'FAILED' && !i.packingFee,
    cancel: i.shippedShipments === 0 && (FBA_CANCELLABLE_STATUSES as readonly string[]).includes(i.status),
  }
}

/* ── stop the run for one plan (FW-32, board F54 fifth state) ─────────────────────────────────── */

/** The start of `lastError` of a plan a person took back from Auto after Amazon had its placement. */
export const FBA_AUTO_STOPPED = 'The run was stopped for this plan'
export const fbaAutoStopped = (plan: { status: string; message: string | null }): boolean => plan.status === 'FAILED' && !!plan.message?.startsWith(FBA_AUTO_STOPPED)

/**
 * May a person stop Auto's booking of this plan now? `stage` PICK = Amazon has nothing yet: it goes back to the pick.
 * PLACED = the placement went to Amazon (final there) but no carrier: it waits for a person. `held` = why it is too late.
 * The job writes its intent in the step log BEFORE it sends either confirm, so this never says "not booked" of a booking.
 */
export function fbaAutoStop(plan: { status: string; step: string | null; confirmedBy: string | null; steps: readonly FbaPlanStepEntry[] }): { stage: 'PICK' | 'PLACED'; held: null } | { stage: null; held: string } {
  const booking = plan.status === 'CONFIRMING' || (plan.status === 'HELD' && plan.step === 'CONFIRM')
  if (!booking || !plan.confirmedBy?.startsWith('auto:')) return { stage: null, held: 'The run is not booking this plan now' }
  const sent = (call: FbaAmazonOperation) => plan.steps.some((e) => e.call === call && e.result !== 'FAILED')
  if (sent('confirmTransportationOptions')) return { stage: null, held: 'Too late to stop: the carrier is being booked at Amazon. Use Void now when the booking shows here' }
  return { stage: sent('confirmPlacementOption') ? 'PLACED' : 'PICK', held: null }
}

/* ── the plan's costs (ov2 B4) ────────────────────────────────────────────────────────────────── */

/** One placement option's costs, as the plan window's option cards and their bars (one scale) show them. */
export interface FbaPlanOptionCosts {
  placementOptionId: string
  /** Amazon's shipments in this option (one per fulfilment centre). */
  shipments: number
  /** Σ the option's fees; null = mixed currencies. */
  placementFees: number | null
  /** Σ the option's discounts (taken off). */
  placementDiscounts: number | null
  /** Σ per shipment of its cheapest quoted carrier; a shipment with no quote counts 0 (own carrier, `ownCarrierShipments`). */
  carrierCheapest: number | null
  /** packing + placementFees − placementDiscounts + carrierCheapest. */
  total: number | null
  /** total / the plan's units, 2 decimals; null when no units. */
  perUnit: number | null
  /** Shipments with no carrier quote: counted 0 (own carrier — its cost is not known to Nexus). */
  ownCarrierShipments: number
  expiresAt: string | null
  /** The lowest total, and lower than another option's (never on a lone option or when all tie). */
  cheapest: boolean
  /** The fewest shipments, and fewer than another option's. */
  fewestShipments: boolean
}

/**
 * `FbaPlanView.costs` — ONE maths for the plan window, the list card and Claude. Amounts in the plan's currency (major
 * units, 2 decimals), summed in cents. Mixed currencies are never summed: every amount is null and `mixedCurrency` true.
 * `basis`: CONFIRMED = Amazon confirmed the pick (carrier = the shipments' confirmed quotes); CHOICE = a pick stored, not
 * confirmed yet; NONE = no pick (only `options` may have numbers; the top amounts are null).
 */
export interface FbaPlanCosts {
  currency: string | null
  mixedCurrency: boolean
  basis: 'CONFIRMED' | 'CHOICE' | 'NONE'
  /** Σ the packing option's fees minus its discounts (Amazon's type DISCOUNT); null when no packing was chosen. */
  packing: number | null
  placementFees: number | null
  placementDiscounts: number | null
  carrier: number | null
  /** packing + placementFees − placementDiscounts + carrier; null when the pick's placement is unknown. */
  total: number | null
  units: number
  perUnit: number | null
  /** A shipment of the pick has no carrier quote (own carrier): counted at the price a person typed, else 0. */
  ownCarrier: boolean
  options: FbaPlanOptionCosts[]
}

export interface FbaPlanCostsInput {
  /** The plan's units (Σ line quantity). */
  units: number
  packing: (Pick<FbaPackingSnapshot, 'fees'> & Partial<Pick<FbaPackingSnapshot, 'packingOptionId'>>) | null
  options: FbaPlanOptions | null
  choice: FbaChoiceRequest | null
  /** Amazon confirmed the pick (the plan's `confirmedAt`). */
  confirmed: boolean
  /** The plan's FBAShipment rows: Amazon's sh… id and the confirmed transport. */
  shipments: ReadonlyArray<{ amazonShipmentId: string | null; transport: FbaShipmentTransport | null }>
}

const cents = (amount: number) => Math.round(amount * 100)
const major = (c: number | null) => (c === null ? null : c / 100)
const perUnitOf = (c: number | null, units: number) => (c === null || units <= 0 ? null : Math.round(c / units) / 100)
const isDiscount = (fee: FbaFee) => (fee.type ?? '').toUpperCase() === 'DISCOUNT'

/** The plan's costs, per placement option and for the pick. Pure. Amazon's fee `target` / `type` words vary: fees are
 *  summed as they come; only the packing list (fees and discounts in one list) is split by `type` DISCOUNT. */
export function fbaPlanCosts(i: FbaPlanCostsInput): FbaPlanCosts {
  const currencies = new Set<string>()
  const see = (money: FbaMoney | null | undefined) => { if (money) currencies.add(money.currency) }
  const sum = (fees: readonly FbaFee[] | null | undefined) => (fees ?? []).reduce((s, f) => { see(f.value); return s + (f.value ? cents(f.value.amount) : 0) }, 0)

  // No way is picked yet (a packing fee waits for the Owner): its cost is not known, never 0.
  const packingFees = i.packing && i.packing.packingOptionId !== '' ? i.packing.fees ?? [] : null
  const packing = packingFees === null ? null : sum(packingFees.filter((f) => !isDiscount(f))) - sum(packingFees.filter(isDiscount))
  const placements = i.options?.placements ?? []
  const quoteOf = (transportationOptionId: string): { cost: number; own: boolean } | null => {
    for (const p of placements) for (const s of p.shipments) for (const t of s.transport) {
      if (t.transportationOptionId !== transportationOptionId) continue
      if (!t.quote) return { cost: 0, own: true }
      see(t.quote.cost)
      return { cost: cents(t.quote.cost.amount), own: false }
    }
    return null
  }

  /** FW-32: an own carrier's typed price, else 0. */
  const typed = (o: FbaOwnCarrier | null | undefined): number => {
    if (!o || o.priceCents === null) return 0
    currencies.add(o.currency)
    return o.priceCents
  }

  const optionRaw = placements.map((p) => {
    const fees = sum(p.fees)
    const discounts = sum(p.discounts)
    let carrier = 0, own = 0
    for (const s of p.shipments) {
      const quoted = s.transport.filter((t) => t.quote).map((t) => { see(t.quote!.cost); return cents(t.quote!.cost.amount) })
      if (quoted.length === 0) own++
      else carrier += Math.min(...quoted)
    }
    return { p, fees, discounts, carrier, own, total: (packing ?? 0) + fees - discounts + carrier }
  })

  // The pick: placement of the chosen option; carrier from the confirmed shipments, else the chosen quotes.
  let basis: FbaPlanCosts['basis'] = 'NONE'
  let pick: { fees: number | null; discounts: number | null; carrier: number; own: boolean } | null = null
  if (i.choice || i.confirmed) {
    basis = i.confirmed ? 'CONFIRMED' : 'CHOICE'
    const chosen = i.choice ? placements.find((p) => p.placementOptionId === i.choice!.placementOptionId) : undefined
    let carrier = 0, own = false
    const confirmedOf = (amazonShipmentId: string) => (i.confirmed ? i.shipments.find((s) => s.amazonShipmentId === amazonShipmentId && s.transport) : undefined)
    if (i.choice) {
      for (const s of i.choice.shipments) {
        const shipment = confirmedOf(s.shipmentId)
        if (shipment?.transport) {
          if (shipment.transport.quote) { see(shipment.transport.quote); carrier += cents(shipment.transport.quote.amount) } else { own = true; carrier += typed(shipment.transport.own ?? s.own) }
          continue
        }
        const quote = quoteOf(s.transportationOptionId)
        if (!quote || quote.own) { own = true; carrier += typed(s.own) }
        else carrier += quote.cost
      }
    } else {
      for (const s of i.shipments) {
        if (s.transport?.quote) { see(s.transport.quote); carrier += cents(s.transport.quote.amount) } else { own = true; carrier += typed(s.transport?.own) }
      }
    }
    pick = { fees: chosen ? sum(chosen.fees) : null, discounts: chosen ? sum(chosen.discounts) : null, carrier, own }
  }

  const mixedCurrency = currencies.size > 1
  const known = (c: number | null) => (mixedCurrency ? null : c)
  const totals = optionRaw.map((o) => o.total)
  const counts = optionRaw.map((o) => o.p.shipments.length)
  const lowest = (values: number[], v: number) => values.length > 1 && v === Math.min(...values) && Math.min(...values) < Math.max(...values)
  const options: FbaPlanOptionCosts[] = optionRaw.map((o) => ({
    placementOptionId: o.p.placementOptionId,
    shipments: o.p.shipments.length,
    placementFees: major(known(o.fees)),
    placementDiscounts: major(known(o.discounts)),
    carrierCheapest: major(known(o.carrier)),
    total: major(known(o.total)),
    perUnit: perUnitOf(known(o.total), i.units),
    ownCarrierShipments: o.own,
    expiresAt: o.p.expiresAt,
    cheapest: !mixedCurrency && lowest(totals, o.total),
    fewestShipments: lowest(counts, o.p.shipments.length),
  }))
  const total = pick && pick.fees !== null && pick.discounts !== null ? (packing ?? 0) + pick.fees - pick.discounts + pick.carrier : null
  return {
    currency: mixedCurrency ? null : [...currencies][0] ?? null,
    mixedCurrency,
    basis,
    packing: major(known(packing)),
    placementFees: major(known(pick?.fees ?? null)),
    placementDiscounts: major(known(pick?.discounts ?? null)),
    carrier: major(known(pick ? pick.carrier : null)),
    total: major(known(total)),
    units: i.units,
    perUnit: perUnitOf(known(total), i.units),
    ownCarrier: pick?.own ?? false,
    options,
  }
}

/* ── the operator's words ─────────────────────────────────────────────────────────────────────── */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const ADDRESS_LABEL: Record<FbaAddressField, string> = {
  name: 'company name', addressLine1: 'street', city: 'town', postalCode: 'postal code', countryCode: 'country', phoneNumber: 'phone',
}
/** Company fields live in Settings › Company; the rest is the warehouse's address (Locations). */
const COMPANY_FIELDS: readonly FbaAddressField[] = ['name', 'phoneNumber']
const sizeText = (b: { lengthCm: number; widthCm: number; heightCm: number }) => `${b.lengthCm} × ${b.widthCm} × ${b.heightCm} cm`

export const FBA_SEND_COPY = {
  open: 'Send to FBA…',
  title: (skus: number) => `Send to FBA · ${plural(skus, 'SKU', 'SKUs')}`,
  from: 'From',
  to: 'To',
  ready: 'Ready',
  prepBy: 'Prep by',
  labelsBy: 'Labels by',
  owner: { AMAZON: 'Amazon', SELLER: 'Seller' } as Record<CaseOwner, string>,
  ownersHint: 'Saved for these SKUs',
  columns: { sku: 'SKU', free: 'Free', cases: 'Cases', units: 'Units', boxes: 'Boxes', check: 'Check' },
  /** `48`, `48 · 4 cases` (one size), `48 · 2×12 + 1×6` (several sizes). */
  free: (free: number, freeSealed: readonly CaseCount[]) =>
    (freeSealed.some(c => c.cases > 0) ? `${free} · ${CASE_COPY.cases(freeSealed)}` : `${free}`),
  mixedLine: (boxes: number, box: FbaMixedBox) => `Loose units go in ${plural(boxes, 'mixed box', 'mixed boxes')} · ${sizeText(box)}`,
  changeBox: 'Change box size',
  metrics: { skus: 'SKUs', units: 'Units', boxes: 'Boxes', weight: 'Weight' },
  weight: (kg: number) => `${kg.toFixed(1)} kg`,
  unitFacts: {
    product: 'Stored on the product',
    /** Shown beside a suggested value (`FbaUnitFactSource`). */
    packageOf: { AMAZON_STORED: 'From Amazon: package', AMAZON_LISTING: 'From your Amazon listing: package' },
    itemOf: { AMAZON_STORED: 'From Amazon: item without its package', AMAZON_LISTING: 'From your Amazon listing: item without its package' },
    noUnit: 'no unit',
    askEditor: 'Ask someone who may edit products',
  },
  primary: (units: number) => `Create plan · ${plural(units, 'unit', 'units')}`,
  /** The Matrix dialog's button (Owner 2026-10-08): the SKUs go into the open draft. */
  addToDraft: (units: number) => `Add to draft · ${plural(units, 'unit', 'units')}`,
  addedToDraft: 'Added to draft',
  /** The page's draft button: today's Create plan. */
  sendToAmazon: (units: number) => `Send to Amazon · ${plural(units, 'unit', 'units')}`,
  deleteDraft: 'Delete draft',
  newDraft: 'New draft',
  addSkus: 'Add SKUs',
  removeSku: (sku: string) => `Remove ${sku}`,
  draftExists: (from: string, market: string) => `There is already a draft from ${from} to Amazon ${market}`,
  /** The FBA shipments page (Fulfillment › Outbound). */
  pageTitle: 'FBA shipments',
  views: { drafts: 'Drafts', active: 'In progress', done: 'Done' } as Record<FbaPlanListView, string>,
  openPage: 'Open in FBA shipments',
  /** The Matrix footer link: a draft holds this family's SKUs / shipments under way. */
  draftLink: (units: number) => `FBA draft · ${plural(units, 'unit', 'units')}`,
  shipmentLink: (count: number, status: string) => (count === 1 ? `FBA shipment · ${status}` : `FBA shipments · ${count}`),
  done: 'Plan sent to Amazon. Next: pick where it goes — about 2–5 minutes.',
  follow: 'Follow it',
  undo: 'Undo',
  doneButton: 'Done',
  undoHint: 'Free until you confirm with Amazon',
  drawerTitle: 'FBA shipments',
  status: {
    DRAFT: 'Draft', QUEUED: 'Queued', CREATING: 'Creating at Amazon', PACKING: 'Packing', BOXES: 'Sending boxes', PLACING: 'Getting placement',
    QUOTING: 'Getting carriers', WAITING_FOR_CHOICE: 'Pick where it goes', CONFIRMING: 'Confirming', LABELS: 'Getting labels',
    READY_TO_SHIP: 'Ready to ship', SHIPPED: 'Shipped', AT_AMAZON: 'At Amazon', CLOSED: 'Closed', FAILED: 'Failed',
    HELD: 'On hold', CANCELLING: 'Cancelling', CANCELLED: 'Cancelled',
  } as Record<FbaPlanStatus, string>,
  /** The drawer's Timeline, in order. PLACE and QUOTE together are "Options ready". */
  timeline: [
    { key: 'CREATE', label: 'Created' },
    { key: 'PACK', label: 'Packed' },
    { key: 'BOXES', label: 'Boxes sent' },
    { key: 'QUOTE', label: 'Options ready' },
    { key: 'CONFIRM', label: 'Confirmed' },
    { key: 'LABELS', label: 'Labels' },
    { key: 'SHIPPED', label: 'Shipped' },
    { key: 'AT_AMAZON', label: 'At Amazon' },
  ] as ReadonlyArray<{ key: FbaPlanStep | 'SHIPPED' | 'AT_AMAZON'; label: string }>,
  option: (shipments: number, fcs: readonly string[], fees: string) =>
    `${plural(shipments, 'shipment', 'shipments')} · ${fcs.join(', ')} · Amazon fees ${fees}`,
  ownCarrier: 'Own carrier',
  arrive: (start: string, end: string) => `arrive ${start}–${end}`,
  confirm: 'Confirm with Amazon',
  confirmFinal: 'Final at Amazon: the shipments and fulfilment centres cannot change after this.',
  newOptions: 'Get new options',
  optionsExpired: 'Amazon\'s options expired. Get new options to choose again.',
  /** A booking that does not name the price its button showed: a browser tab from before the change. */
  noShownPrice: 'Reload the page: this booking came without the price you saw. Nothing was booked.',
  tryAgain: 'Try again',
  cancelPlan: 'Cancel plan',
  cancelConfirmed: 'Amazon may charge for a cancel outside the void window (partnered carrier only).',
  labels: 'Labels (PDF)',
  tracking: 'Tracking',
  markShipped: 'Mark shipped',
  shippedConfirm: (units: number, from: string) => `${plural(units, 'unit leaves', 'units leave')} ${from}`,
  shippedLine: (time: string) => `Shipped ${time} · tracking sent`,
  held: {
    writesOff: 'Amazon writes are off for this account',
    signIn: 'The Amazon account needs a new sign-in (Settings › Channels)',
    rate: 'Amazon asked Nexus to slow down; it tries again by itself',
  },
  /** The 410 answer of the retired wizard / v0 routes. */
  movedToMatrix: 'Send to FBA runs from the Matrix now',
  /** Claude's tool when a SKU's owners are not set. */
  ownersForClaude: 'Set Prep by / Labels by in the Matrix Case column first',
  inbound: (units: number) => `+${units}`,
  inboundDetail: (units: number, working: number, shipped: number, receiving: number) =>
    `inbound ${units} (working ${working}, shipped ${shipped}, receiving ${receiving})`,
  inPlan: (units: number, plan: string) => `${units} in Nexus plan ${plan}`,
  /** "Send 36 units" (`FbaDraftFromNeedAnswer`): why a SKU is not in the draft, and why there is no draft. */
  fromNeed: {
    notFound: 'Product not found',
    notFba: (sku: string) => `${sku}: not sold on FBA`,
    notRead: (sku: string, why: string) => `${sku}: ${why}`,
    noNeed: (sku: string, planned: number) => `${sku}: no units needed now${planned > 0 ? `, ${planned} already in other sends` : ''}`,
    noSales: (sku: string) => `${sku}: no Amazon sales, so the need is not worked out. Type the units yourself`,
    noStock: (sku: string, from: string) => `${sku}: no stock at ${from}`,
    noneFree: (sku: string, units: number, from: string) => `${sku}: ${units} at ${from}, none free: kept for your own channels or in another draft`,
    noCase: (sku: string, from: string) => `${sku}: no whole case fits: only whole cases are sent (Settings › FBA), and the free ones at ${from} do not fit the need`,
    draftFull: (sku: string) => `${sku}: the draft is full (${FBA_SEND_MAX_SKUS} SKUs). Send this one first`,
    nothing: 'No SKU needs units at Amazon now. No draft was made.',
    noneCanGo: (skus: number) => `${plural(skus, 'SKU', 'SKUs')} cannot go now. No draft was made.`,
  },
  /** The FBA cell's tooltip when Nexus's shipped units are more than Amazon's inbound count (`fbaInboundShown`). */
  sentNotCounted: (units: number) => `${units} shipped by Nexus — Amazon has not counted them yet`,
  /** One Banner title per kind of problem. */
  problemTitle: {
    NOT_A_WAREHOUSE: 'From is not an active warehouse',
    NO_ACCOUNT: 'No Amazon account in this market',
    NO_ADDRESS: 'Ship-from address incomplete',
    READY_DATE: 'Ready day in the past',
    BOX_OVER_LIMIT: 'Mixed box over Amazon\'s limit',
    UNKNOWN_SKU: 'SKU not in this send',
    INVALID_QUANTITY: 'Cases or units not valid',
    OVER_FREE: 'More units than free',
    OVER_FREE_CASES: 'More cases than free',
    NO_LISTING: 'No Amazon listing in this market',
    NO_OWNERS: 'Prep by / Labels by not set',
    NO_CASE_SIZE: 'No case size',
    NO_CASE_DIMENSIONS: 'Case size or weight missing',
    CASE_OVER_LIMIT: 'Case over Amazon\'s box limit',
    NO_UNIT_WEIGHT: 'No unit weight for loose units',
    NO_UNIT_SIZE: 'No unit size',
    UNIT_TOO_BIG: 'Unit does not fit the mixed box',
    IN_OPEN_PLAN: 'Already in an open plan',
    NOT_IN_GROUP: 'Not in an Amazon packing group',
    NO_UNITS: 'Nothing to send',
    TOO_MANY_SKUS: 'Too many SKUs',
  } as Record<FbaSendProblemCode, string>,
  problem: {
    notWarehouse: 'Choose one of your active warehouses as From',
    noAccount: (market: string) => `No Amazon account sells in ${market}`,
    noAddress: (missing: readonly FbaAddressField[], fromCode: string | null) => {
      const where: string[] = []
      if (missing.some(f => !COMPANY_FIELDS.includes(f))) where.push(fromCode ? `Locations › ${fromCode}` : 'Locations')
      if (missing.some(f => COMPANY_FIELDS.includes(f))) where.push('Settings › Company')
      return `The ship-from address needs: ${missing.map(f => ADDRESS_LABEL[f]).join(', ')}. Fill ${where.join(' and ')}.`
    },
    readyDate: 'The ready day must be today or later',
    boxOverLimit: `The mixed box must be more than 0 and at most ${AMAZON_EU_BOX.maxSideCm} cm a side, and hold at most ${AMAZON_EU_BOX.maxKg} kg with the box`,
    unknownSku: (id: string) => `${id}: not one of the SKUs of this send`,
    invalidQuantity: (sku: string) => `${sku}: cases and units must be whole numbers, 0 or more`,
    tooManyUnits: (sku: string) => `${sku}: at most ${FBA_SEND_MAX_UNITS_PER_SKU} units per SKU in one plan`,
    listedTwice: (sku: string) => `${sku}: listed twice`,
    overFree: (sku: string, asked: number, free: number, from: string) => `${sku}: ${asked} units asked; ${free} free at ${from}`,
    overFreeCases: (sku: string, unitsPerCase: number, asked: number, free: number, from: string) =>
      `${sku}: ${plural(asked, 'sealed case', 'sealed cases')} of ${unitsPerCase} asked; ${free} free at ${from}`,
    noListing: (sku: string, market: string) => `${sku}: no Amazon listing in ${market}`,
    noOwners: (sku: string) => `${sku}: choose who preps and labels (Prep by / Labels by)`,
    noCaseSize: (sku: string, unitsPerCase: number) => `${sku}: ${CASE_COPY.noSizeOf(unitsPerCase)}`,
    noCaseDimensions: (sku: string, unitsPerCase: number) =>
      `${sku}: the ${unitsPerCase} / case size needs its case size and weight — set them in the Matrix (Case column)`,
    caseOverLimit: (sku: string) => `${sku}: ${CASE_COPY.boxLimit} Amazon may refuse this case.`,
    noUnitWeight: (sku: string) => `${sku}: no unit weight — loose units need it to fill mixed boxes. Send whole cases, or set the weight.`,
    noUnitSize: (sku: string) => `${sku}: no unit size — the mixed boxes are counted by weight only`,
    unitTooBig: (sku: string, box: FbaMixedBox) => `${sku}: one unit does not fit the mixed box (${sizeText(box)}, ${box.maxKg} kg)`,
    inOpenPlan: (sku: string, units: number) => `${sku}: ${plural(units, 'unit is', 'units are')} already in an open FBA plan`,
    notInGroup: (sku: string) => `${sku}: Amazon put it in no packing group`,
    noUnits: 'Add units to send',
    tooManySkus: `One plan takes up to ${FBA_SEND_MAX_SKUS} SKUs`,
  },
} as const

/* ── small pure helpers ───────────────────────────────────────────────────────────────────────── */

const KG_PER: Record<string, number> = {
  kg: 1, kgs: 1, kilogram: 1, kilograms: 1,
  g: 0.001, gr: 0.001, gram: 0.001, grams: 0.001,
  lb: 0.45359237, lbs: 0.45359237, pound: 0.45359237, pounds: 0.45359237,
  oz: 0.028349523125, ounce: 0.028349523125, ounces: 0.028349523125,
}
const CM_PER: Record<string, number> = {
  cm: 1, centimeter: 1, centimeters: 1, centimetre: 1, centimetres: 1,
  mm: 0.1, millimeter: 0.1, millimeters: 0.1, millimetre: 0.1, millimetres: 0.1,
  m: 100, meter: 100, meters: 100, metre: 100, metres: 100,
  in: 2.54, inch: 2.54, inches: 2.54,
}
function convert(table: Record<string, number>, value: unknown, unit: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  if (!Number.isFinite(n) || n <= 0 || typeof unit !== 'string') return null
  const factor = table[unit.trim().toLowerCase()]
  return factor === undefined ? null : n * factor
}
/** `Product.weightValue` + `weightUnit` in kg (kg, g, lb, oz in any spelling or case). Unknown unit or ≤ 0 → null, never a guess. */
export function unitWeightKg(value: unknown, unit: unknown): number | null {
  return convert(KG_PER, value, unit)
}
/** `Product.dim*` + `dimUnit` in cm (cm, mm, m, in in any spelling or case). Unknown unit or ≤ 0 → null, never a guess. */
export function lengthCm(value: unknown, unit: unknown): number | null {
  return convert(CM_PER, value, unit)
}

/** Kilograms and centimetres as `Product` stores them (3 and 2 decimals); null = nothing is left after rounding. */
export function storedKg(kg: number | null | undefined): number | null {
  const n = typeof kg === 'number' && Number.isFinite(kg) ? Math.round(kg * 1000) / 1000 : 0
  return n > 0 ? n : null
}
export function storedCm(cm: number | null | undefined): number | null {
  const n = typeof cm === 'number' && Number.isFinite(cm) ? Math.round(cm * 100) / 100 : 0
  return n > 0 ? n : null
}
/** One change of `PATCH /api/products/bulk`. */
export interface FbaUnitFactChange {
  id: string
  field: 'weightValue' | 'weightUnit' | 'dimLength' | 'dimWidth' | 'dimHeight' | 'dimUnit'
  value: number | string
}
/**
 * The `changes` of `PATCH /api/products/bulk` that save a weight (kg) and a size (cm) on these products: the number always
 * goes with its unit. A size needs its three sides; what is not known is left out, never sent as 0.
 */
export function unitFactChanges(
  productIds: readonly string[],
  facts: { weightKg?: number | null; size?: { lengthCm: number; widthCm: number; heightCm: number } | null },
): FbaUnitFactChange[] {
  const kg = storedKg(facts.weightKg)
  const sides = [facts.size?.lengthCm, facts.size?.widthCm, facts.size?.heightCm].map(storedCm)
  const [length, width, height] = sides
  return [...new Set(productIds)].flatMap((id): FbaUnitFactChange[] => [
    ...(kg !== null ? [{ id, field: 'weightValue' as const, value: kg }, { id, field: 'weightUnit' as const, value: 'kg' }] : []),
    ...(length !== null && width !== null && height !== null
      ? [{ id, field: 'dimLength' as const, value: length }, { id, field: 'dimWidth' as const, value: width }, { id, field: 'dimHeight' as const, value: height }, { id, field: 'dimUnit' as const, value: 'cm' }]
      : []),
  ])
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}
/** The next Monday–Friday after `today` (YYYY-MM-DD). */
export function nextWorkingDay(today: string): string {
  const d = new Date(`${today}T00:00:00Z`)
  do {
    d.setUTCDate(d.getUTCDate() + 1)
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6)
  return d.toISOString().slice(0, 10)
}
/**
 * The plan's name at Amazon: `Nexus IT 2026-10-08 #a1b2c3` (the last 6 of the plan row id). The runner finds a plan
 * Amazon created before a crash by this name (listInboundPlans), so it is FROZEN.
 */
export function fbaAmazonPlanName(market: string, day: string, planRowId: string): string {
  return `Nexus ${market} ${day} #${planRowId.slice(-6)}`
}
/** Which of Amazon's required ship-from fields are empty. */
export function addressMissing(address: Partial<FbaSourceAddress> | null | undefined): FbaAddressField[] {
  return FBA_ADDRESS_FIELDS.filter(field => {
    const value = address?.[field]
    return typeof value !== 'string' || value.trim() === ''
  })
}
/** Sealed cases of a line, all sizes together. */
export function lineCases(line: Pick<FbaSendLine, 'cases'>): number {
  return (line.cases ?? []).reduce((n, c) => n + (Number.isFinite(c.cases) ? c.cases : 0), 0)
}
/** Units of one line: Σ cases × unitsPerCase + looseUnits. */
export function lineUnits(line: Pick<FbaSendLine, 'cases' | 'looseUnits'>): number {
  const sealed = (line.cases ?? []).reduce((n, c) => {
    const size = Number.isInteger(c.unitsPerCase) && c.unitsPerCase >= 1 ? c.unitsPerCase : 0
    return n + (Number.isFinite(c.cases) ? c.cases : 0) * size
  }, 0)
  return sealed + (Number.isFinite(line.looseUnits) ? line.looseUnits : 0)
}
/** A line's case counts are valid: whole numbers ≥ 0, each size named once. */
function validCases(cases: unknown): cases is CaseCount[] {
  if (!Array.isArray(cases)) return false
  const seen = new Set<number>()
  for (const c of cases) {
    if (!c || typeof c !== 'object') return false
    const { unitsPerCase, cases: n } = c as CaseCount
    if (!Number.isInteger(unitsPerCase) || unitsPerCase < 1 || seen.has(unitsPerCase)) return false
    if (!Number.isInteger(n) || n < 0) return false
    seen.add(unitsPerCase)
  }
  return true
}
/** The SKU's owners for the plan: its own, else the dialog's answer; null when still not set. */
export function effectiveOwners(sku: Pick<FbaSendSku, 'prepOwner' | 'labelOwner'>, owners: FbaSendOwners | null | undefined):
  { prepOwner: CaseOwner; labelOwner: CaseOwner } | null {
  const prepOwner = sku.prepOwner ?? (owners && isCaseOwner(owners.prepOwner) ? owners.prepOwner : null)
  const labelOwner = sku.labelOwner ?? (owners && isCaseOwner(owners.labelOwner) ? owners.labelOwner : null)
  return prepOwner && labelOwner ? { prepOwner, labelOwner } : null
}
/** Why this mixed box cannot be used, or null: 0 < side ≤ 63.5 cm; 0 ≤ empty < max ≤ 23 kg. */
export function mixedBoxProblem(box: FbaMixedBox): string | null {
  const sides = [box.lengthCm, box.widthCm, box.heightCm]
  const sidesOk = sides.every(side => Number.isFinite(side) && side > 0 && side <= AMAZON_EU_BOX.maxSideCm)
  const weightOk = Number.isFinite(box.emptyKg) && Number.isFinite(box.maxKg) && box.emptyKg >= 0
    && box.maxKg > box.emptyKg && box.maxKg <= AMAZON_EU_BOX.maxKg
  return sidesOk && weightOk ? null : FBA_SEND_COPY.problem.boxOverLimit
}

/** One of the business's own box sizes (F51 "Our box M · 55 × 40 × 40 cm"): a name on a mixed box. */
export interface BoxSizeFields extends FbaMixedBox { name: string }
export interface BoxSizeView extends BoxSizeFields { id: string; version: number }
export const BOX_SIZE_NAME_MAX = 60
/** Why this box size cannot be kept, or null: a name of 1–60 characters and a box a mixed box may be. */
export function boxSizeProblem(box: BoxSizeFields): string | null {
  const name = box.name.trim()
  if (!name) return 'Give the box a name'
  if (name.length > BOX_SIZE_NAME_MAX) return `The name is at most ${BOX_SIZE_NAME_MAX} characters`
  return mixedBoxProblem(box)
}

/* ── planBoxes ────────────────────────────────────────────────────────────────────────────────── */

const grams = (kg: number) => Math.round(kg * 1000)
const kgOf = (g: number) => Math.round(g / 10) / 100
const sorted3 = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y)

interface OpenBox { groupId: string | null; usedG: number; usedV: number; items: Map<string, { productId: string; msku: string; quantity: number }> }

/**
 * The boxes for these lines.
 * - Whole cases → ONE `FbaBoxPlan` per SKU and case size with `quantity` = cases (identical boxes): that case's size
 *   and weight, content = its unitsPerCase. A size the SKU does not have → NO_CASE_SIZE; no case size/weight →
 *   NO_CASE_DIMENSIONS (both blocking).
 *   A case over 63.5 cm / 23 kg → CASE_OVER_LIMIT, a WARNING (Amazon may refuse it; the case box is still planned).
 * - Loose units → MIXED boxes of `mixedBox`, first-fit decreasing (heaviest units first): a unit goes in the first open
 *   box (of its packing group) whose weight stays ≤ maxKg including the empty box and whose units' volume stays
 *   ≤ MIXED_BOX_FILL × the box volume; else a new box. A unit with no weight → NO_UNIT_WEIGHT (blocking, not boxed);
 *   no size → NO_UNIT_SIZE (warning, counted by weight only); a unit that cannot go in an empty box → UNIT_TOO_BIG
 *   (blocking). A mixed box over Amazon's limits → BOX_OVER_LIMIT (blocking) and no mixed box is built: NEVER a mixed
 *   box over the limits.
 * - `groups` (the runner, after Amazon's packing): units of different groups never share a box; a SKU in no group →
 *   NOT_IN_GROUP (blocking). Without `groups` every box has `packingGroupId: null`.
 * Identical mixed boxes are folded into one entry with `quantity` > 1. Lines with unknown SKUs or invalid counts are
 * skipped here (`sendProblems` names them). A SKU with no Amazon listing (`msku` null) is boxed under its Nexus SKU;
 * `sendProblems` refuses it (NO_LISTING) before anything is sent.
 */
export function planBoxes(
  lines: ReadonlyArray<FbaSendLine>,
  skus: ReadonlyArray<FbaBoxSku>,
  mixedBox: FbaMixedBox,
  groups?: ReadonlyArray<FbaPackingGroupInput>,
): FbaBoxResult {
  const bySku = new Map(skus.map(s => [s.productId, s]))
  const problems: FbaSendProblem[] = []
  const caseBoxes: FbaBoxPlan[] = []
  const add = (code: FbaSendProblemCode, message: string, productId: string | null, blocking: boolean) =>
    problems.push({ code, message, productId, blocking })
  const groupOf = (msku: string): string | null | undefined => {
    if (!groups) return null
    return groups.find(g => g.mskus.includes(msku))?.packingGroupId
  }

  const boxProblem = mixedBoxProblem(mixedBox)
  const capG = grams(mixedBox.maxKg) - grams(mixedBox.emptyKg)
  const capV = mixedBox.lengthCm * mixedBox.widthCm * mixedBox.heightCm * MIXED_BOX_FILL
  const boxSides = sorted3(mixedBox.lengthCm, mixedBox.widthCm, mixedBox.heightCm)
  const loose: Array<{ sku: FbaBoxSku; msku: string; groupId: string | null; units: number; g: number; v: number; order: number }> = []

  lines.forEach((line, order) => {
    const sku = bySku.get(line.productId)
    if (!sku) return
    const whole = (n: number) => Number.isInteger(n) && n >= 0
    if (!validCases(line.cases) || !whole(line.looseUnits)) return
    if (lineCases(line) === 0 && line.looseUnits === 0) return
    const msku = sku.msku ?? sku.sku
    const groupId = groupOf(msku)
    if (groupId === undefined) {
      add('NOT_IN_GROUP', FBA_SEND_COPY.problem.notInGroup(sku.sku), sku.productId, true)
      return
    }

    // Biggest case first, so the boxes read in the same order everywhere.
    for (const count of [...line.cases].sort((a, b) => b.unitsPerCase - a.unitsPerCase)) {
      if (count.cases === 0) continue
      const size = (sku.caseSizes ?? []).find(s => s.unitsPerCase === count.unitsPerCase)
      if (!size) {
        add('NO_CASE_SIZE', FBA_SEND_COPY.problem.noCaseSize(sku.sku, count.unitsPerCase), sku.productId, true)
      } else if (!size.case) {
        add('NO_CASE_DIMENSIONS', FBA_SEND_COPY.problem.noCaseDimensions(sku.sku, count.unitsPerCase), sku.productId, true)
      } else {
        const c = size.case
        if ([c.lengthCm, c.widthCm, c.heightCm].some(side => side > AMAZON_EU_BOX.maxSideCm) || c.weightKg > AMAZON_EU_BOX.maxKg) {
          add('CASE_OVER_LIMIT', FBA_SEND_COPY.problem.caseOverLimit(sku.sku), sku.productId, false)
        }
        caseBoxes.push({
          kind: 'case', packingGroupId: groupId, quantity: count.cases,
          lengthCm: c.lengthCm, widthCm: c.widthCm, heightCm: c.heightCm, weightKg: c.weightKg,
          items: [{ productId: sku.productId, msku, quantity: size.unitsPerCase }],
        })
      }
    }

    if (line.looseUnits > 0) {
      if (sku.unitWeightKg === null || !(sku.unitWeightKg > 0)) {
        add('NO_UNIT_WEIGHT', FBA_SEND_COPY.problem.noUnitWeight(sku.sku), sku.productId, true)
        return
      }
      if (boxProblem) return // reported once below; no mixed box is ever built over the limits
      const g = Math.max(1, grams(sku.unitWeightKg))
      let v = 0
      if (sku.unit) {
        const unitSides = sorted3(sku.unit.lengthCm, sku.unit.widthCm, sku.unit.heightCm)
        if (unitSides.some((side, i) => side > boxSides[i])) {
          add('UNIT_TOO_BIG', FBA_SEND_COPY.problem.unitTooBig(sku.sku, mixedBox), sku.productId, true)
          return
        }
        v = sku.unit.lengthCm * sku.unit.widthCm * sku.unit.heightCm
      } else {
        add('NO_UNIT_SIZE', FBA_SEND_COPY.problem.noUnitSize(sku.sku), sku.productId, false)
      }
      if (g > capG || v > capV) {
        add('UNIT_TOO_BIG', FBA_SEND_COPY.problem.unitTooBig(sku.sku, mixedBox), sku.productId, true)
        return
      }
      loose.push({ sku, msku, groupId, units: line.looseUnits, g, v, order })
    }
  })

  if (boxProblem && lines.some(l => bySku.has(l.productId) && Number.isInteger(l.looseUnits) && l.looseUnits > 0)) {
    add('BOX_OVER_LIMIT', boxProblem, null, true)
  }

  // First-fit decreasing: heaviest units first, then the biggest, then line order (deterministic).
  loose.sort((a, b) => b.g - a.g || b.v - a.v || a.order - b.order)
  const open: OpenBox[] = []
  const EPS = 1e-9
  for (const entry of loose) {
    let left = entry.units
    const room = (box: OpenBox) => {
      const byWeight = Math.floor((capG - box.usedG) / entry.g)
      const byVolume = entry.v > 0 ? Math.floor((capV - box.usedV) / entry.v + EPS) : Number.POSITIVE_INFINITY
      return Math.max(0, Math.min(byWeight, byVolume))
    }
    const put = (box: OpenBox, n: number) => {
      box.usedG += n * entry.g
      box.usedV += n * entry.v
      const item = box.items.get(entry.sku.productId)
      if (item) item.quantity += n
      else box.items.set(entry.sku.productId, { productId: entry.sku.productId, msku: entry.msku, quantity: n })
      left -= n
    }
    for (const box of open) {
      if (left === 0) break
      if (box.groupId !== entry.groupId) continue
      const n = Math.min(left, room(box))
      if (n > 0) put(box, n)
    }
    while (left > 0) {
      const box: OpenBox = { groupId: entry.groupId, usedG: 0, usedV: 0, items: new Map() }
      open.push(box)
      put(box, Math.min(left, room(box)))
    }
  }

  // Fold identical mixed boxes (same group, same content, same weight) into one entry with a quantity.
  const mixed: FbaBoxPlan[] = []
  const byKey = new Map<string, FbaBoxPlan>()
  for (const box of open) {
    const items = [...box.items.values()].sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0))
    const weightKg = kgOf(grams(mixedBox.emptyKg) + box.usedG)
    const key = JSON.stringify([box.groupId, weightKg, items.map(i => [i.productId, i.quantity])])
    const same = byKey.get(key)
    if (same) { same.quantity += 1; continue }
    const plan: FbaBoxPlan = {
      kind: 'mixed', packingGroupId: box.groupId, quantity: 1,
      lengthCm: mixedBox.lengthCm, widthCm: mixedBox.widthCm, heightCm: mixedBox.heightCm, weightKg, items,
    }
    byKey.set(key, plan)
    mixed.push(plan)
  }

  const boxes = [...caseBoxes, ...mixed]
  const count = (list: FbaBoxPlan[]) => list.reduce((n, b) => n + b.quantity, 0)
  return {
    boxes,
    problems,
    boxCount: count(boxes),
    caseBoxes: count(caseBoxes),
    mixedBoxes: count(mixed),
    weightKg: Math.round(boxes.reduce((kg, b) => kg + b.quantity * b.weightKg, 0) * 100) / 100,
    units: boxes.reduce((n, b) => n + b.quantity * b.items.reduce((u, i) => u + i.quantity, 0), 0),
  }
}

/* ── sendProblems / sendSummary ───────────────────────────────────────────────────────────────── */

/** What the person chose in the dialog (the create request minus where it goes, which the draft already carries). */
export type FbaSendChoice = Pick<FbaCreateRequest, 'lines' | 'readyToShipOn' | 'mixedBox' | 'owners'>

export interface FbaSendSummary {
  /** SKUs with units. */
  skus: number
  units: number
  cases: number
  looseUnits: number
  boxes: number
  caseBoxes: number
  mixedBoxes: number
  weightKg: number
  /** The boxes (the dialog's estimate; Amazon's packing groups may split them — the drawer shows the final ones). */
  plan: FbaBoxResult
  problems: FbaSendProblem[]
  blocking: FbaSendProblem[]
  warnings: FbaSendProblem[]
  /** "Create plan · 120 units". */
  primary: string
  /** Why the primary button is held (the first blocking problem); null = ready. */
  held: string | null
  /** "Loose units go in 2 mixed boxes · 60 × 40 × 40 cm"; null = no loose units. */
  mixedLine: string | null
}

function evaluate(draft: FbaSendDraft, choice: FbaSendChoice): FbaSendSummary {
  const problems: FbaSendProblem[] = []
  const add = (code: FbaSendProblemCode, message: string, productId: string | null, blocking: boolean) =>
    problems.push({ code, message, productId, blocking })
  const bySku = new Map(draft.skus.map(s => [s.productId, s]))
  const fromCode = draft.from?.code ?? null
  const mixedBox = choice.mixedBox ?? draft.mixedBox

  // The whole plan.
  if (!draft.from) add('NOT_A_WAREHOUSE', FBA_SEND_COPY.problem.notWarehouse, null, true)
  if (!draft.markets.some(m => m.code === draft.market)) add('NO_ACCOUNT', FBA_SEND_COPY.problem.noAccount(draft.market), null, true)
  if (draft.address.missing.length) add('NO_ADDRESS', FBA_SEND_COPY.problem.noAddress(draft.address.missing, fromCode), null, true)
  if (!isDay(choice.readyToShipOn) || choice.readyToShipOn < draft.today) add('READY_DATE', FBA_SEND_COPY.problem.readyDate, null, true)
  const boxProblem = mixedBoxProblem(mixedBox)
  if (boxProblem && choice.lines.some(l => Number.isInteger(l.looseUnits) && l.looseUnits > 0)) add('BOX_OVER_LIMIT', boxProblem, null, true)

  // Each line.
  const seen = new Set<string>()
  const counted: FbaSendLine[] = []
  let units = 0
  let cases = 0
  let looseUnits = 0
  let withUnits = 0
  for (const line of choice.lines) {
    const sku = bySku.get(line.productId)
    if (!sku) { add('UNKNOWN_SKU', FBA_SEND_COPY.problem.unknownSku(line.productId), line.productId, true); continue }
    if (seen.has(line.productId)) { add('INVALID_QUANTITY', FBA_SEND_COPY.problem.listedTwice(sku.sku), sku.productId, true); continue }
    seen.add(line.productId)
    const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0
    if (!validCases(line.cases) || !whole(line.looseUnits)) { add('INVALID_QUANTITY', FBA_SEND_COPY.problem.invalidQuantity(sku.sku), sku.productId, true); continue }
    // Cases of a size the SKU does not have still count their units here; planBoxes refuses them (NO_CASE_SIZE).
    const lineTotal = lineUnits(line)
    const lineCaseCount = lineCases(line)
    if (lineCaseCount === 0 && line.looseUnits === 0) continue
    withUnits += 1
    counted.push(line)
    units += lineTotal
    cases += lineCaseCount
    looseUnits += line.looseUnits
    if (lineTotal > FBA_SEND_MAX_UNITS_PER_SKU) add('INVALID_QUANTITY', FBA_SEND_COPY.problem.tooManyUnits(sku.sku), sku.productId, true)
    if (sku.msku === null) add('NO_LISTING', FBA_SEND_COPY.problem.noListing(sku.sku, draft.market), sku.productId, true)
    if (!effectiveOwners(sku, choice.owners)) add('NO_OWNERS', FBA_SEND_COPY.problem.noOwners(sku.sku), sku.productId, true)
    for (const count of line.cases) {
      if (count.cases === 0 || !(sku.caseSizes ?? []).some(s => s.unitsPerCase === count.unitsPerCase)) continue
      const free = (sku.freeSealed ?? []).find(f => f.unitsPerCase === count.unitsPerCase)?.cases ?? 0
      if (count.cases > free) {
        add('OVER_FREE_CASES', FBA_SEND_COPY.problem.overFreeCases(sku.sku, count.unitsPerCase, count.cases, free, fromCode ?? '—'), sku.productId, true)
      }
    }
    if (lineTotal > sku.free) add('OVER_FREE', FBA_SEND_COPY.problem.overFree(sku.sku, lineTotal, sku.free, fromCode ?? '—'), sku.productId, true)
    if (sku.openPlanUnits > 0) add('IN_OPEN_PLAN', FBA_SEND_COPY.problem.inOpenPlan(sku.sku, sku.openPlanUnits), sku.productId, false)
  }

  // The boxes (only for the lines that passed the count checks).
  const plan = planBoxes(counted, draft.skus, mixedBox)
  problems.push(...plan.problems)
  if (withUnits === 0) add('NO_UNITS', FBA_SEND_COPY.problem.noUnits, null, true)
  if (withUnits > FBA_SEND_MAX_SKUS) add('TOO_MANY_SKUS', FBA_SEND_COPY.problem.tooManySkus, null, true)

  // One entry per code and SKU, in the order found.
  const unique: FbaSendProblem[] = []
  const keys = new Set<string>()
  for (const p of problems) {
    const key = `${p.code}|${p.productId ?? ''}`
    if (keys.has(key)) continue
    keys.add(key)
    unique.push(p)
  }
  const blocking = unique.filter(p => p.blocking)
  return {
    skus: withUnits, units, cases, looseUnits,
    boxes: plan.boxCount, caseBoxes: plan.caseBoxes, mixedBoxes: plan.mixedBoxes, weightKg: plan.weightKg,
    plan,
    problems: unique,
    blocking,
    warnings: unique.filter(p => !p.blocking),
    primary: FBA_SEND_COPY.primary(units),
    held: blocking[0]?.message ?? null,
    mixedLine: plan.mixedBoxes > 0 ? FBA_SEND_COPY.mixedLine(plan.mixedBoxes, mixedBox) : null,
  }
}

/**
 * Every problem of this send, blocking ones and warnings, in the order a screen shows them: the whole plan first
 * (From, account, address, ready day, mixed box), then each SKU in line order, then "nothing to send" / "too many
 * SKUs". The dialog shows one Banner per `code`; the server refuses the create while any is `blocking`.
 */
export function sendProblems(draft: FbaSendDraft, choice: FbaSendChoice): FbaSendProblem[] {
  return evaluate(draft, choice).problems
}

/** The dialog's MetricStrip, primary button and mixed-box line — and the same verdict the server re-checks. */
export function sendSummary(draft: FbaSendDraft, choice: FbaSendChoice): FbaSendSummary {
  return evaluate(draft, choice)
}
