import type { Prisma } from '@nexus/factory-db'
import { arrivalDate, leadTimeWindow, orderByDate } from '@nexus/factory-domain/calendars/suppliers'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { readDecisionNote, type SetAsideReason } from '@nexus/factory-domain/planning/decisions'
import { addDays, suggestionFor, supplyRulesFor, type RoundingStep } from '@nexus/factory-domain/planning/buy'
import { whyLine } from '@nexus/factory-domain/planning/explain'
import type { CoverShare, MissingCover } from '@nexus/factory-domain/planning/readiness/missing'
import type { PartyRole, PartyStatus } from '@nexus/factory-domain/parties/rules'
import { decimalOf, QUANTITY_SCALE, toBase, type Uom } from '@nexus/factory-domain/product/units/units'
import { defaultUnitPrice, estimatedHidesOf, type PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import {
  holdOf,
  reorderNeedOf,
  reorderWhy,
  requestIdOf,
  WARNING_WORDS,
  type LotStep,
  type ReorderMethod,
  type ReorderNeed,
  type RequestHold,
  type RequestKind,
  type RequestStatus,
  type RequestWarningCode,
  type StockPosition,
} from '@nexus/factory-domain/purchasing/requests/requests'
import { RETURN_STATUSES } from '@nexus/factory-domain/purchasing/claims/rules'
import { approvedSupplierIds, buyFromSource, isApproved, priceIn, sourceFor, sourceRules, unitsBoughtIn, type Need, type SourceFacts } from '@nexus/factory-domain/purchasing/sources/sources'
import { QUEUE_STATUS_OF, readShortage, type PurchaseRequestStatus, type ShortageSeen } from '@nexus/factory-domain/purchasing/ask-to-buy/ask-to-buy'
import { supplierCalendarsFor, type LoadedSupplierCalendar } from '../../../platform/calendars/service'
import { lyingAt } from '../../inventory/stock-now/lying'
import { coversOf, whoseTurn } from '../../planning/readiness/cover'
import { livePlanOf } from '../../planning/readiness/service'
import { thereAt } from '../../planning/readiness/there'
import { readPurchases, SITE_COLUMNS, type PurchaseRead } from '../../planning/store'
import { sourcesOf } from '../../planning/views'
import { dayOf, decimal, ITEM_COLUMNS, quantityText, unitsOf, type Reader } from '../store'
import { activeSourcesOf } from '../supplier-items/store'
import { ASKED_COLUMNS, namesOf, type AskedRow } from '../ask-to-buy/store'
import { productionOrderWhere } from '../sample-orders/store'
import { newGoodsOf } from '../price-after/replacement'
import { newOrderProblem, newOrderProblemIt } from '@nexus/factory-domain/purchasing/suppliers-depth/rules'
import { standingOf } from '../suppliers-depth/store'
import { companyZones } from '../../../core/zones'
import { type GroupToday } from '../../../core/today'

/**
 * What each request to buy proposes (B-W2a-10; SCM-034, SCM-036; factory-domain purchasing/requests): one function for
 * the queue, the "Draft POs" pop-up and the conversion, so the three never disagree.
 *
 *   supplier   the one chosen (a request of the conversion, or the plan's Draft PO), else a firm planned order's, else
 *              the site's preferred supplier (ItemPlanning: its colour's row, else every colour's), else the best
 *              approved source, else the plan line's (the material's default supplier).
 *   needed     a plan line is what the plan counted then; what is still to buy of it is counted now (planning/readiness/cover, the one answer
 *              for Stock, Today and this list): not what is here and waits for its test, nor what is ordered and comes late, nor what stands
 *              on an order that did not go yet. Nothing left: it leaves the queue, and nobody orders it a second time. A firm order stays.
 *   quantity   a firm planned order's, as the planner fixed it; else from the net need (what is still to buy of a plan line, or the reorder
 *              rule's) in the chosen supplier's source unit after its minimum and steps; without a source the plan's own
 *              suggestion (the material's terms), or for a reorder row the material's terms.
 *   price      the source's (in the supplier's currency, moved to the line's unit), else the material's standard purchase
 *              price; a cost.
 *   dates      a plan row is needed by its need date (a firm order's date); its day to order by is that date less the
 *              site's safety days and the lead time (the site's, else the source's, else the supplier's), counted back
 *              around the supplier's closed days (platform/calendars). A reorder row is ordered today and needed when the
 *              goods can come: today plus the lead time, the closed days not counted.
 *   asked      B-W2b-332: a request asked in the office (PurchaseRequest, kind ASKED) is bought as asked: its quantity in the
 *              chosen supplier's source unit after its minimum and steps (else the material's terms), needed by the day
 *              asked (its day to order by as a plan row's), from the site's preferred supplier, the best approved source or
 *              the material's default; its status is the request's (QUEUE_STATUS_OF: waiting for a yes is held).
 *
 * Reads only (a scoped client or a command's tx); no money leaves here without the cost grain (the view's marked fields).
 */

const REQUIREMENT_COLUMNS = {
  id: true,
  runId: true,
  siteId: true,
  version: true,
  action: true,
  itemId: true,
  itemColourId: true,
  uom: true,
  grossQuantity: true,
  usableStock: true,
  heldStock: true,
  onOrder: true,
  netQuantity: true,
  suggestedQuantity: true,
  suggestedUom: true,
  needDate: true,
  supplierId: true,
  sources: true,
  decision: true,
  decisionNote: true,
  purchaseOrderLineId: true,
  decidedAt: true,
  firmQuantity: true,
  firmBaseQuantity: true,
  firmDate: true,
  firmSupplierId: true,
} as const satisfies Prisma.MaterialRequirementSelect
type RequirementRow = Prisma.MaterialRequirementGetPayload<{ select: typeof REQUIREMENT_COLUMNS }>

const RUN_COLUMNS = { id: true, companyId: true, siteId: true, status: true, trigger: true, startedAt: true, finishedAt: true } as const satisfies Prisma.PlanningRunSelect
type RunRow = Prisma.PlanningRunGetPayload<{ select: typeof RUN_COLUMNS }>

const RULE_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  itemId: true,
  itemColourId: true,
  method: true,
  source: true,
  supplierId: true,
  buyLeadTimeDays: true,
  safetyLeadTimeDays: true,
  reorderPoint: true,
  lotSize: true,
  minStock: true,
  maxStock: true,
  minOrderQty: true,
  orderMultiple: true,
  maxOrderQty: true,
  note: true,
  version: true,
} as const satisfies Prisma.ItemPlanningSelect
type RuleRow = Prisma.ItemPlanningGetPayload<{ select: typeof RULE_COLUMNS }>

// B-W2b-311 (SCM-008): with where the supplier stands (a supplier on hold, blocked or inactive holds its requests).
const SUPPLIER_COLUMNS = { id: true, companyId: true, code: true, legalName: true, tradeName: true, roles: true, status: true, currency: true, leadTimeDays: true, supplierStatus: true, supplierStatusReason: true, supplierStatusChangedAt: true } as const satisfies Prisma.PartySelect
type SupplierRow = Prisma.PartyGetPayload<{ select: typeof SUPPLIER_COLUMNS }>

const MATERIAL_COLUMNS = { ...ITEM_COLUMNS, sourcing: true } as const satisfies Prisma.ItemSelect
type MaterialRow = Prisma.ItemGetPayload<{ select: typeof MATERIAL_COLUMNS }>

/** A request of the conversion, or the plan's Draft PO: the supplier the buyer chose for it. */
export interface Choice {
  readonly supplierId?: string | null | undefined
}

export type SupplierFrom = 'CHOSEN' | 'FIRM' | 'SITE' | 'SOURCE' | 'DEFAULT'
export type QuantityFrom = 'FIRM' | 'SOURCE' | 'PLAN' | 'ITEM'

export interface PlanPart {
  readonly runId: string
  readonly runStatus: string
  readonly runStartedAt: Date
  readonly trigger: string
  readonly row: RequirementRow
  readonly firm: boolean
  readonly setAside: { readonly reason: SetAsideReason; readonly note: string | null } | null
  readonly purchaseOrder: { readonly id: string; readonly number: string; readonly status: PurchaseOrderStatus } | null
  /** The sales orders behind it (their numbers as they are now) and the work orders the run counted. */
  readonly orders: readonly { readonly id: string; readonly number: string }[]
  readonly workOrders: readonly string[]
  /** What of it is still to buy now, in the base unit; null: a firm order, or a line that is decided. */
  readonly toBuy: string | null
}

export interface ReorderPart {
  readonly rule: RuleRow
  readonly method: ReorderMethod
  readonly stock: { readonly usable: string; readonly waiting: string; readonly onOrder: string; readonly reserved: string }
  readonly need: ReorderNeed
  readonly why: string
  readonly onOrderLines: readonly { readonly purchaseOrderId: string; readonly number: string; readonly status: string; readonly openQuantity: string }[]
}

/** B-W2b-332: a request asked in the office, as the queue shows it. */
export interface AskedPart {
  readonly request: AskedRow
  readonly status: PurchaseRequestStatus
  readonly requestedBy: { readonly id: string; readonly name: string }
  readonly shortage: ShortageSeen | null
  /** Our orders that bring the same thing and were written after somebody asked for it: ordered with this one too, it comes twice. */
  readonly orderedSince: readonly { readonly id: string; readonly number: string }[]
  /** What the orders still miss of it now, as this supplier sells it; null: nothing (or it is decided). */
  readonly forOrders: string | null
  /** What is here of it already, in its base unit: good to use, and what only waits for its check; null: it is decided. */
  readonly here: { readonly usable: string; readonly waiting: string } | null
  /** CONVERTED: the purchase order its line is on. */
  readonly purchaseOrder: { readonly id: string; readonly number: string; readonly status: PurchaseOrderStatus } | null
}

/** One request, decided: what it proposes and why it may or may not be drafted now. */
export interface Built {
  readonly id: string
  readonly kind: RequestKind
  readonly refId: string
  readonly version: number
  readonly companyId: string
  readonly siteId: string
  readonly site: { readonly code: string; readonly name: string }
  readonly status: RequestStatus
  readonly convertedOn: BusinessDate | null
  readonly item: MaterialRow
  readonly colour: { readonly id: string; readonly code: string; readonly name: string; readonly supplierColourCode: string | null } | null
  readonly needDate: BusinessDate
  readonly orderBy: { readonly date: BusinessDate; readonly leadTimeDays: number | null; readonly passed: boolean; readonly closedDaysSkipped: number }
  readonly supplier: SupplierRow | null
  readonly supplierFrom: SupplierFrom | null
  readonly source: SourceFacts | null
  readonly approvedSupplierIds: readonly string[]
  readonly quantity: string
  readonly uom: Uom
  readonly baseQuantity: string
  readonly estimatedHides: number | null
  readonly quantityFrom: QuantityFrom
  readonly rounding: readonly (RoundingStep | LotStep)[]
  /** The supplier's currency (the order's); null without a supplier. */
  readonly currency: string | null
  /** Per `uom`, in `currency`; null: none on record. A cost. */
  readonly unitPrice: string | null
  readonly supplierArticleCode: string | null
  readonly supplierColourCode: string | null
  readonly hold: RequestHold | null
  readonly warnings: readonly { readonly code: RequestWarningCode; readonly message: string }[]
  readonly plan: PlanPart | null
  readonly reorder: ReorderPart | null
  readonly asked: AskedPart | null
  /** What stands behind the same thing for the orders of the site now; null: they miss none of it, or the row is decided. */
  readonly cover: MissingCover | null
  /** The supplier who was asked to send new ones for bad goods and did not settle it yet; null: nobody was asked, or the row is decided. */
  readonly replacement: string | null
}

// ---- reading the raw rows ---------------------------------------------------------------------------------------------

interface RawPlan {
  readonly kind: 'PLAN'
  readonly run: RunRow
  readonly row: RequirementRow
}
interface RawReorder {
  readonly kind: 'REORDER'
  readonly rule: RuleRow
}
interface RawAsked {
  readonly kind: 'ASKED'
  readonly request: AskedRow & { readonly itemId: string }
}
type Raw = RawPlan | RawReorder | RawAsked

/** B-W2b-332: the row's material, colour and site, whatever its kind. */
const itemOf = (raw: Raw): string => (raw.kind === 'PLAN' ? raw.row.itemId : raw.kind === 'REORDER' ? raw.rule.itemId : raw.request.itemId)
const colourOf = (raw: Raw): string | null => (raw.kind === 'PLAN' ? raw.row.itemColourId : raw.kind === 'REORDER' ? raw.rule.itemColourId : raw.request.itemColourId)
const siteOf = (raw: Raw): string => (raw.kind === 'PLAN' ? raw.row.siteId : raw.kind === 'REORDER' ? raw.rule.siteId : raw.request.siteId)

/** Plan lines: of these runs (the queue: the sites' latest DONE runs), or whatever their run (a conversion, a Draft PO). */
export async function planRaws(db: Reader, runs: readonly RunRow[] | null, where: Prisma.MaterialRequirementWhereInput): Promise<RawPlan[]> {
  const rows = await db.materialRequirement.findMany({
    where: { AND: [where, runs ? { runId: { in: runs.map((run) => run.id) } } : {}] },
    select: REQUIREMENT_COLUMNS,
    orderBy: [{ runId: 'asc' }, { seq: 'asc' }],
  })
  const runIds = [...new Set(rows.map((row) => row.runId))]
  const known = runs ?? (runIds.length === 0 ? [] : await db.planningRun.findMany({ where: { id: { in: runIds } }, select: RUN_COLUMNS }))
  const runOf = new Map(known.map((run) => [run.id, run]))
  return rows.map((row) => ({ kind: 'PLAN', run: runOf.get(row.runId)!, row }))
}

/** The latest DONE run of each site (one per site). */
export const latestRuns = (db: Reader, siteId?: string): Promise<RunRow[]> =>
  db.planningRun.findMany({ where: { status: 'DONE', ...(siteId ? { siteId } : {}) }, select: RUN_COLUMNS, orderBy: { siteId: 'asc' } })

/** The reorder-point and min/max rules of bought items (every rule, or these). */
export async function reorderRaws(db: Reader, where: Prisma.ItemPlanningWhereInput): Promise<RawReorder[]> {
  const rules = await db.itemPlanning.findMany({ where: { AND: [where, { method: { in: ['REORDER_POINT', 'MIN_MAX'] } }, { OR: [{ source: 'BUY' }, { source: null }] }] }, select: RULE_COLUMNS, orderBy: { id: 'asc' } })
  return rules.map((rule) => ({ kind: 'REORDER', rule }))
}

/** B-W2b-332: requests asked in the office (a material named; a cancelled one is never in the queue). */
export async function askedRaws(db: Reader, where: Prisma.PurchaseRequestWhereInput): Promise<RawAsked[]> {
  const rows = await db.purchaseRequest.findMany({ where: { AND: [where, { itemId: { not: null } }, { status: { not: 'CANCELLED' } }] }, select: ASKED_COLUMNS, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }] })
  return rows.map((request) => ({ kind: 'ASKED', request: request as AskedRow & { itemId: string } }))
}

// ---- stock positions ----------------------------------------------------------------------------------------------------

type Dec = ReturnType<typeof decimalOf>

interface SiteStock {
  readonly usable: Map<string, Dec>
  /** Here, and only waiting for a test or a check. */
  readonly waiting: Map<string, Dec>
  readonly purchases: PurchaseRead[]
  readonly reserved: { readonly itemId: string; readonly itemColourId: string | null; readonly open: Dec }[]
}

const keyOf = (itemId: string, colourId: string | null): string => `${itemId}|${colourId ?? '-'}`

/** Usable stock, open purchase lines and open reservations of these items at one site. What is on hold, or lies at a hold place, is no stock (as the plan counts). */
async function siteStock(db: Reader, siteId: string, itemIds: readonly string[]): Promise<SiteStock> {
  const usable = new Map<string, Dec>()
  const waiting = new Map<string, Dec>()
  for (const entry of await thereAt(db, siteId, itemIds)) {
    const [key, into] = [keyOf(entry.itemId, entry.itemColourId), entry.waits ? waiting : usable]
    into.set(key, (into.get(key) ?? decimalOf('0')).plus(decimalOf(entry.quantity.toString())))
  }
  const purchases = await readPurchases(db, siteId, itemIds)
  const reservations = await db.reservation.findMany({ where: { siteId, itemId: { in: [...itemIds] }, status: 'ACTIVE' }, select: { itemId: true, itemColourId: true, quantity: true, issuedQuantity: true } })
  const reserved = reservations.map((row) => {
    const open = decimalOf(row.quantity.toString()).minus(decimalOf(row.issuedQuantity.toString()))
    return { itemId: row.itemId, itemColourId: row.itemColourId, open: open.isNegative() ? decimalOf('0') : open }
  })
  return { usable, waiting, purchases, reserved }
}

/** A rule's position: its colour's stock, or every colour's for a rule of every colour. */
function positionFor(rule: RuleRow, stock: SiteStock): { position: StockPosition; lines: ReorderPart['onOrderLines'] } {
  const reaches = (colourId: string | null) => rule.itemColourId === null || colourId === rule.itemColourId
  const sumOf = (of: ReadonlyMap<string, Dec>): Dec => {
    let sum = decimalOf('0')
    for (const [key, quantity] of of) {
      const [itemId, colour = ''] = key.split('|')
      if (itemId === rule.itemId && reaches(colour === '-' || colour === '' ? null : colour)) sum = sum.plus(quantity)
    }
    return sum
  }
  const purchases = stock.purchases.filter((line) => line.itemId === rule.itemId && reaches(line.itemColourId) && decimalOf(String(line.openQuantity)).gt(0))
  const onOrder = purchases.reduce((sum, line) => sum.plus(decimalOf(String(line.openQuantity))), decimalOf('0'))
  const reserved = stock.reserved.filter((row) => row.itemId === rule.itemId && reaches(row.itemColourId)).reduce((sum, row) => sum.plus(row.open), decimalOf('0'))
  const q = (value: Dec) => value.toFixed(QUANTITY_SCALE)
  return {
    position: { usable: q(sumOf(stock.usable)), waiting: q(sumOf(stock.waiting)), onOrder: q(onOrder), reserved: q(reserved) },
    lines: purchases.map((line) => ({ purchaseOrderId: line.purchaseOrderId, number: line.purchaseOrderNumber, status: line.purchaseOrderStatus, openQuantity: q(decimalOf(String(line.openQuantity))) })),
  }
}

// ---- the facts ------------------------------------------------------------------------------------------------------------

interface Facts {
  readonly items: Map<string, MaterialRow>
  readonly colours: Map<string, { id: string; code: string; name: string; supplierColourCode: string | null }>
  readonly sites: Map<string, { id: string; companyId: string; code: string; name: string }>
  readonly rules: RuleRow[]
  readonly sources: SourceFacts[]
}

async function factsFor(db: Reader, raws: readonly Raw[], extraRules: readonly RuleRow[]): Promise<Facts> {
  const itemIds = [...new Set(raws.map(itemOf))]
  const siteIds = [...new Set(raws.map(siteOf))]
  const colourIds = [...new Set(raws.flatMap((raw) => { const id = colourOf(raw); return id ? [id] : [] }))]
  const items = itemIds.length === 0 ? [] : await db.item.findMany({ where: { id: { in: itemIds } }, select: MATERIAL_COLUMNS })
  const colours = colourIds.length === 0 ? [] : await db.itemColour.findMany({ where: { id: { in: colourIds } }, select: { id: true, code: true, name: true, supplierColourCode: true } })
  const sites = siteIds.length === 0 ? [] : await db.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, companyId: true, code: true, name: true } })
  const rules = itemIds.length === 0 ? [] : await db.itemPlanning.findMany({ where: { siteId: { in: siteIds }, itemId: { in: itemIds } }, select: RULE_COLUMNS })
  const known = new Set(rules.map((rule) => rule.id))
  return {
    items: new Map(items.map((item) => [item.id, item])),
    colours: new Map(colours.map((colour) => [colour.id, colour])),
    sites: new Map(sites.map((site) => [site.id, site])),
    rules: [...rules, ...extraRules.filter((rule) => !known.has(rule.id))],
    sources: await activeSourcesOf(db, itemIds),
  }
}

/** The site's rule for an item and colour: the colour's own row, else every colour's. */
const siteRuleOf = (facts: Facts, siteId: string, itemId: string, colourId: string | null): RuleRow | null =>
  facts.rules.find((rule) => rule.siteId === siteId && rule.itemId === itemId && rule.itemColourId === colourId && colourId !== null) ??
  facts.rules.find((rule) => rule.siteId === siteId && rule.itemId === itemId && rule.itemColourId === null) ??
  null

/** Who the request buys from, and why that one (see the module comment). */
function supplierChoice(raw: Raw, facts: Facts, need: Need, siteId: string, choice: Choice): { id: string | null; from: SupplierFrom | null } {
  if (choice.supplierId) return { id: choice.supplierId, from: 'CHOSEN' }
  if (raw.kind === 'PLAN' && raw.row.firmQuantity !== null && raw.row.firmSupplierId) return { id: raw.row.firmSupplierId, from: 'FIRM' }
  const site = siteRuleOf(facts, siteId, need.itemId, need.itemColourId)?.supplierId
  if (site) return { id: site, from: 'SITE' }
  const best = sourceFor(facts.sources, need)?.partyId
  if (best) return { id: best, from: 'SOURCE' }
  // A plan line without a supplier takes the one written on the material since the plan was counted.
  const fallback = (raw.kind === 'PLAN' ? raw.row.supplierId : null) ?? facts.items.get(need.itemId)?.defaultSupplierId
  return fallback ? { id: fallback, from: 'DEFAULT' } : { id: null, from: null }
}

// ---- what is still to buy ----------------------------------------------------------------------------------------------------

const materialKey = (raw: Raw): string => `${itemOf(raw)}|${colourOf(raw) ?? ''}`
/** A plan line whose number is counted again when it is read: open, of the newest plan, not fixed by the planner. */
const countedNow = (raw: Raw): raw is RawPlan => raw.kind === 'PLAN' && raw.run.status === 'DONE' && raw.row.decision === 'OPEN' && raw.row.firmQuantity === null

/** By site and material. */
type BySite<T> = Map<string, Map<string, T>>
/** What stands behind each missing material now, and for which order it is still to buy. One live plan for a site, whatever the number of rows. */
async function coversFor(db: Reader, raws: readonly Raw[]): Promise<{ readonly covers: BySite<MissingCover>; readonly turns: BySite<CoverShare[]> }> {
  const asked = raws.filter((raw) => countedNow(raw) || (raw.kind === 'ASKED' && raw.request.status === 'OPEN'))
  const covers: BySite<MissingCover> = new Map()
  const turns: BySite<CoverShare[]> = new Map()
  if (asked.length === 0) return { covers, turns }
  for (const site of await db.site.findMany({ where: { id: { in: [...new Set(asked.map(siteOf))] } }, select: SITE_COLUMNS, orderBy: { id: 'asc' } })) {
    const items = [...new Set(asked.filter((raw) => siteOf(raw) === site.id).map(itemOf))]
    const live = await livePlanOf(db, site)
    const found = coversOf(live, await lyingAt(db, site.id, { itemId: { in: items } }))
    covers.set(site.id, found)
    turns.set(site.id, whoseTurn(live, found))
  }
  return { covers, turns }
}

/** Of a plan line: the orders it is still to buy for, and the first day one of them needs it. What lies here for its check goes to who needs it first. */
function stillFor(raw: RawPlan, turns: BySite<CoverShare[]>): { readonly orderIds: ReadonlySet<string>; readonly day: BusinessDate } | null {
  if (!countedNow(raw)) return null
  const own = new Set(sourcesOf(raw.row.sources).map((source) => source.orderId))
  const left = (turns.get(siteOf(raw))?.get(materialKey(raw)) ?? []).filter((turn) => decimalOf(turn.toBuy).gt(0) && own.has(turn.orderId))
  const day = left.map((turn) => turn.day).sort()[0]
  return day === undefined ? null : { orderIds: new Set(left.map((turn) => turn.orderId)), day }
}

/** By request: the orders of the same thing for the same site that were written after it was asked for, and still stand. */
async function orderedSinceAsked(db: Reader, raws: readonly Raw[]): Promise<Map<string, { id: string; number: string }[]>> {
  const asked = raws.flatMap((raw) => (raw.kind === 'ASKED' && raw.request.status === 'OPEN' ? [raw.request] : []))
  if (asked.length === 0) return new Map()
  const lines = await db.purchaseOrderLine.findMany({
    where: {
      siteId: { in: [...new Set(asked.map((request) => request.siteId))] },
      itemId: { in: [...new Set(asked.map((request) => request.itemId))] },
      cancelledAt: null,
      createdAt: { gt: asked.map((request) => request.requestedAt).sort((a, b) => a.getTime() - b.getTime())[0]! },
      purchaseOrder: { status: { notIn: ['CANCELLED', 'DECLINED'] }, ...productionOrderWhere },
    },
    select: { siteId: true, itemId: true, itemColourId: true, createdAt: true, purchaseOrder: { select: { id: true, number: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return new Map(
    asked.map((request) => {
      const same = lines.filter((line) => line.siteId === request.siteId && line.itemId === request.itemId && line.itemColourId === request.itemColourId && line.createdAt > request.requestedAt)
      return [request.id, [...new Map(same.map((line) => [line.purchaseOrder.id, line.purchaseOrder])).values()]]
    }),
  )
}

/** By request: what is here already of the thing somebody asked for (every colour together when no colour was asked). */
async function hereOf(db: Reader, raws: readonly Raw[]): Promise<Map<string, { usable: string; waiting: string }>> {
  const asked = raws.flatMap((raw) => (raw.kind === 'ASKED' && raw.request.status === 'OPEN' ? [raw.request] : []))
  const here = new Map<string, { usable: string; waiting: string }>()
  for (const siteId of [...new Set(asked.map((request) => request.siteId))].sort()) {
    const mine = asked.filter((request) => request.siteId === siteId)
    const there = await thereAt(db, siteId, [...new Set(mine.map((request) => request.itemId))])
    for (const request of mine) {
      const same = there.filter((entry) => entry.itemId === request.itemId && (request.itemColourId === null || entry.itemColourId === request.itemColourId))
      const sum = (waits: boolean) => same.filter((entry) => entry.waits === waits).reduce((total, entry) => total.plus(decimalOf(entry.quantity.toString())), decimalOf('0')).toFixed(QUANTITY_SCALE)
      here.set(request.id, { usable: sum(false), waiting: sum(true) })
    }
  }
  return here
}

/** By `<site>|<item>|<colour or nothing>`: who was asked to send new ones for bad goods (a claim that went out and is not settled). */
async function replacementsAsked(db: Reader, raws: readonly Raw[]): Promise<Map<string, string>> {
  if (raws.length === 0) return new Map()
  const lines = await db.supplierClaimLine.findMany({
    where: { siteId: { in: [...new Set(raws.map(siteOf))] }, itemId: { in: [...new Set(raws.map(itemOf))] }, claim: { remedy: 'REPLACEMENT', status: { in: [...RETURN_STATUSES] } } },
    select: { claimId: true, siteId: true, itemId: true, itemColourId: true, claim: { select: { party: { select: { legalName: true, tradeName: true } } } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  // All of them here: nobody is asked for any more, also while the claim is still open.
  const came = await newGoodsOf(db, [...new Set(lines.map((line) => line.claimId))])
  return new Map(lines.filter((line) => !came.get(line.claimId)?.complete).map((line) => [`${line.siteId}|${line.itemId}|${line.itemColourId ?? ''}`, line.claim.party.tradeName ?? line.claim.party.legalName]))
}

/** The day a plan line is needed: the planner's own, else the first day of those it is still to buy for (never before the plan's). */
function neededOn(raw: RawPlan, turns: BySite<CoverShare[]>): BusinessDate {
  if (raw.row.firmDate !== null) return dayOf(raw.row.firmDate)!
  const planned = dayOf(raw.row.needDate)!
  const still = stillFor(raw, turns)?.day
  return still !== undefined && still > planned ? still : planned
}

/** What is still to buy of a material, over the plan's lines of it: what is here or comes covers the first needed first; what came on top since the plan, on the last. */
function sharesOf(raws: readonly Raw[], covers: ReadonlyMap<string, ReadonlyMap<string, MissingCover>>): Map<string, string> {
  const lines = new Map<string, RawPlan[]>()
  for (const raw of raws) if (countedNow(raw)) lines.set(`${siteOf(raw)}|${materialKey(raw)}`, [...(lines.get(`${siteOf(raw)}|${materialKey(raw)}`) ?? []), raw])
  const shares = new Map<string, string>()
  for (const rows of lines.values()) {
    const zero = decimalOf('0')
    const left = decimalOf(covers.get(siteOf(rows[0]!))?.get(materialKey(rows[0]!))?.toBuy ?? '0')
    const planned = rows.reduce((sum, raw) => sum.plus(decimalOf(raw.row.netQuantity.toString())), zero)
    let covered = planned.gt(left) ? planned.minus(left) : zero
    const onTop = left.gt(planned) ? left.minus(planned) : zero
    const byDay = [...rows].sort((a, b) => a.row.needDate.getTime() - b.row.needDate.getTime() || (a.row.id < b.row.id ? -1 : 1))
    byDay.forEach((raw, index) => {
      const own = decimalOf(raw.row.netQuantity.toString())
      const taken = covered.gt(own) ? own : covered
      covered = covered.minus(taken)
      shares.set(raw.row.id, own.minus(taken).plus(index === byDay.length - 1 ? onTop : zero).toFixed(QUANTITY_SCALE))
    })
  }
  return shares
}

// ---- building -------------------------------------------------------------------------------------------------------------

export interface BuildOptions {
  /** Each request by the day of the company it buys for. */
  readonly today: GroupToday
  /** The supplier chosen per request id; none: the queue's own choice. */
  readonly choices?: ReadonlyMap<string, Choice>
  /** Only rows that ask for an order now (the queue); a conversion builds every row it names. */
  readonly triggeredOnly: boolean
}

const stepsOf = (steps: readonly (RoundingStep | LotStep)[]): (RoundingStep | LotStep)[] => steps.map((step) => ({ rule: step.rule, quantity: step.quantity }) as RoundingStep | LotStep)

export async function buildRequests(db: Reader, raws: readonly Raw[], options: BuildOptions): Promise<Built[]> {
  const { today: days } = options
  const zoneOf = await companyZones(db)
  // Reorder rows first need their positions: per site, its stock, open purchase lines and reservations.
  const reorderParts = new Map<string, { need: ReorderNeed; position: StockPosition; lines: ReorderPart['onOrderLines'] }>()
  const bySite = new Map<string, RawReorder[]>()
  for (const raw of raws) if (raw.kind === 'REORDER') bySite.set(raw.rule.siteId, [...(bySite.get(raw.rule.siteId) ?? []), raw])
  for (const [siteId, rules] of [...bySite.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const stock = await siteStock(db, siteId, [...new Set(rules.map((raw) => raw.rule.itemId))])
    for (const { rule } of rules) {
      const { position, lines } = positionFor(rule, stock)
      const need = reorderNeedOf({ method: rule.method as ReorderMethod, reorderPoint: decimal(rule.reorderPoint), lotSize: decimal(rule.lotSize), minStock: decimal(rule.minStock), maxStock: decimal(rule.maxStock), minOrderQty: decimal(rule.minOrderQty), orderMultiple: decimal(rule.orderMultiple), maxOrderQty: decimal(rule.maxOrderQty) }, position)
      if (need) reorderParts.set(rule.id, { need, position, lines })
    }
  }
  const { covers, turns } = await coversFor(db, raws)
  const shares = sharesOf(raws, covers)
  const nothingLeft = (raw: Raw): boolean => raw.kind === 'PLAN' && shares.has(raw.row.id) && !decimalOf(shares.get(raw.row.id)!).gt(0)
  const kept = raws.filter((raw) => (raw.kind === 'REORDER' ? reorderParts.has(raw.rule.id) && (!options.triggeredOnly || reorderParts.get(raw.rule.id)!.need.triggered) : !options.triggeredOnly || !nothingLeft(raw)))
  const facts = await factsFor(db, kept, kept.flatMap((raw) => (raw.kind === 'REORDER' ? [raw.rule] : [])))
  // A made part is never bought: a rule with no source of its own follows the item's sourcing.
  const live = kept.filter((raw) => raw.kind !== 'REORDER' || raw.rule.source === 'BUY' || facts.items.get(raw.rule.itemId)?.sourcing !== 'MAKE')

  const drafts = live.map((raw) => {
    const id = raw.kind === 'PLAN' ? requestIdOf('PLAN', raw.row.id) : raw.kind === 'REORDER' ? requestIdOf('REORDER', raw.rule.id) : requestIdOf('ASKED', raw.request.id)
    const siteId = siteOf(raw)
    const site = facts.sites.get(siteId)!
    const need: Need = { companyId: site.companyId, itemId: itemOf(raw), itemColourId: colourOf(raw) }
    return { raw, id, site, need, supplier: supplierChoice(raw, facts, need, siteId, options.choices?.get(id) ?? {}) }
  })
  const partyIds = [...new Set(drafts.flatMap((draft) => (draft.supplier.id ? [draft.supplier.id] : [])))]
  const parties = new Map((partyIds.length === 0 ? [] : await db.party.findMany({ where: { id: { in: partyIds } }, select: SUPPLIER_COLUMNS })).map((party) => [party.id, party]))
  const orderLineIds = drafts.flatMap((draft) => (draft.raw.kind === 'PLAN' && draft.raw.row.purchaseOrderLineId ? [draft.raw.row.purchaseOrderLineId] : draft.raw.kind === 'ASKED' && draft.raw.request.purchaseOrderLineId ? [draft.raw.request.purchaseOrderLineId] : []))
  const ordered = new Map(
    (orderLineIds.length === 0 ? [] : await db.purchaseOrderLine.findMany({ where: { id: { in: orderLineIds } }, select: { id: true, purchaseOrder: { select: { id: true, number: true, status: true } } } })).map((line) => [line.id, line.purchaseOrder]),
  )
  const salesOrderIds = [...new Set(drafts.flatMap((draft) => (draft.raw.kind === 'PLAN' ? sourcesOf(draft.raw.row.sources).map((source) => source.orderId) : [])))].filter((id) => id !== '')
  const salesOrders = new Map((salesOrderIds.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: salesOrderIds } }, select: { id: true, number: true } })).map((order) => [order.id, order.number]))
  const since = await orderedSinceAsked(db, live)
  const replacements = await replacementsAsked(db, live)
  const here = await hereOf(db, live)
  const askers = await namesOf(db, drafts.flatMap((draft) => (draft.raw.kind === 'ASKED' ? [draft.raw.request.requestedById] : [])))

  // What each buys, its lead time and the day it is needed (or ordered by), before the calendars are read.
  const sized = drafts.map((draft) => {
    const { raw, need } = draft
    const item = facts.items.get(need.itemId)!
    const units = unitsOf(item)
    const party = draft.supplier.id ? (parties.get(draft.supplier.id) ?? null) : null
    const source = party ? sourceFor(facts.sources, need, party.id) : null
    const usableSource = source && unitsBoughtIn(units, source.purchaseUom) ? source : null
    const siteRule = siteRuleOf(facts, draft.site.id, need.itemId, need.itemColourId)
    const terms = { defaultSupplierId: item.defaultSupplierId, leadTimeDays: item.leadTimeDays, minOrderQty: decimal(item.minOrderQty), orderMultiple: decimal(item.orderMultiple) }
    const supplierTerms = party ? { id: party.id, leadTimeDays: party.leadTimeDays } : null
    const lead = siteRule?.buyLeadTimeDays ?? (usableSource ? sourceRules(usableSource, party?.leadTimeDays ?? null).leadTimeDays : supplyRulesFor(terms, supplierTerms).leadTimeDays)
    interface Buy { quantity: string; uom: Uom; baseQuantity: string; from: QuantityFrom; steps: (RoundingStep | LotStep)[] }
    /** So much in the base unit, as this supplier sells it. */
    const asSold = (net: string): Buy => {
      const fromSource = usableSource ? buyFromSource(net, units, usableSource, party?.leadTimeDays ?? null) : null
      if (fromSource) return { quantity: fromSource.quantity, uom: fromSource.uom, baseQuantity: fromSource.baseQuantity, from: 'SOURCE', steps: stepsOf(fromSource.steps) }
      const suggestion = suggestionFor(net, 'BUY', units, supplyRulesFor(terms, supplierTerms))
      return { quantity: suggestion.quantity, uom: suggestion.uom, baseQuantity: suggestion.baseQuantity, from: 'ITEM', steps: stepsOf(suggestion.steps) }
    }
    /** What the plan proposed, while nothing changed; else what is still to buy, in the plan's lots: a smaller lot stays the most, a bigger one stays. */
    const asPlanned = (row: RequirementRow, net: string): Buy => {
      const sold = asSold(net)
      if (sold.from === 'SOURCE') return sold
      const planned: Buy = { quantity: quantityText(row.suggestedQuantity), uom: row.suggestedUom as Uom, baseQuantity: toBase(row.suggestedQuantity.toString(), row.suggestedUom as Uom, units, { scale: QUANTITY_SCALE, rounding: 'HALF_UP' }).toFixed(QUANTITY_SCALE), from: 'PLAN', steps: [] }
      if (decimalOf(net).eq(row.netQuantity.toString())) return planned
      const lot = decimalOf(planned.baseQuantity).cmp(asSold(row.netQuantity.toString()).baseQuantity)
      return lot > 0 || (lot < 0 && decimalOf(planned.baseQuantity).lt(sold.baseQuantity)) ? planned : sold
    }
    let buy: Buy
    if (raw.kind === 'PLAN' && raw.row.firmQuantity !== null) {
      buy = { quantity: quantityText(raw.row.firmQuantity), uom: raw.row.suggestedUom as Uom, baseQuantity: quantityText(raw.row.firmBaseQuantity ?? raw.row.firmQuantity), from: 'FIRM', steps: [] }
    } else {
      const net =
        raw.kind === 'PLAN'
          ? (shares.get(raw.row.id) ?? raw.row.netQuantity.toString())
          : raw.kind === 'REORDER'
            ? reorderParts.get(raw.rule.id)!.need.quantity
            : toBase(raw.request.quantity.toString(), raw.request.uom as Uom, units, { scale: QUANTITY_SCALE, rounding: 'UP' }).toFixed(QUANTITY_SCALE)
      buy = raw.kind === 'PLAN' ? asPlanned(raw.row, net) : asSold(net)
      if (raw.kind === 'REORDER') buy = { ...buy, steps: [...stepsOf(reorderParts.get(raw.rule.id)!.need.steps), ...buy.steps] }
    }
    const short = raw.kind === 'ASKED' && raw.request.status === 'OPEN' ? covers.get(draft.site.id)?.get(materialKey(raw))?.toBuy : undefined
    const forOrders = short !== undefined && decimalOf(short).gt(0) ? asSold(short) : null
    const target =
      raw.kind === 'PLAN'
        ? addDays(neededOn(raw, turns), -(siteRule?.safetyLeadTimeDays ?? 0))
        : raw.kind === 'ASKED'
          ? addDays(dayOf(raw.request.needDate)!, -(siteRule?.safetyLeadTimeDays ?? 0))
          : days.of(draft.site.companyId)
    return { ...draft, item, units, party, source, usableSource, lead, buy, forOrders, target }
  })

  const windows = sized.flatMap((entry) => (entry.party && entry.lead !== null ? [leadTimeWindow(entry.target, entry.lead, entry.raw.kind === 'REORDER' ? 'forward' : 'back')] : []))
  const calendars: Map<string, LoadedSupplierCalendar> =
    windows.length === 0
      ? new Map()
      : await supplierCalendarsFor(db as Prisma.TransactionClient, [...new Set(sized.flatMap((entry) => (entry.party ? [entry.party.id] : [])))], {
          from: windows.map((window) => window.from).sort()[0]!,
          to: windows.map((window) => window.to).sort().reverse()[0]!,
        })

  return sized.map((entry) => {
    const { raw, item, units, party, source, usableSource, lead, buy, forOrders, target, need, site } = entry
    const today = days.of(site.companyId)
    const zone = zoneOf(site.companyId)
    const calendar = party ? (calendars.get(party.id)?.calendar ?? null) : null
    let needDate: BusinessDate
    let orderBy: Built['orderBy']
    if (raw.kind !== 'REORDER') {
      needDate = raw.kind === 'PLAN' ? neededOn(raw, turns) : dayOf(raw.request.needDate)!
      const walk = lead === null ? null : orderByDate(calendar, target, lead)
      const date = walk?.date ?? target
      orderBy = { date, leadTimeDays: lead, passed: date < today, closedDaysSkipped: walk?.skipped.length ?? 0 }
    } else {
      const walk = lead === null ? null : arrivalDate(calendar, today, lead)
      needDate = walk?.date ?? today
      orderBy = { date: today, leadTimeDays: lead, passed: false, closedDaysSkipped: walk?.skipped.length ?? 0 }
    }
    const currency = party?.currency ?? null
    const unitPrice =
      currency === null
        ? null
        : ((usableSource ? priceIn(usableSource, buy.uom, units, currency) : null) ?? defaultUnitPrice({ standardCost: decimal(item.standardCost), currency: item.currency, units }, buy.uom, currency))
    const colour = need.itemColourId ? (facts.colours.get(need.itemColourId) ?? null) : null
    const status: RequestStatus =
      raw.kind === 'REORDER' ? 'OPEN' : raw.kind === 'ASKED' ? (QUEUE_STATUS_OF[raw.request.status as PurchaseRequestStatus] ?? 'SET_ASIDE') : raw.row.decision === 'ORDERED' ? 'CONVERTED' : raw.row.decision === 'IGNORED' ? 'SET_ASIDE' : 'OPEN'
    const reorder = raw.kind === 'REORDER' ? reorderParts.get(raw.rule.id)! : null
    const approved = party ? isApproved(facts.sources, need, party.id) : true
    const hold = holdOf({
      status,
      latest: raw.kind !== 'PLAN' || raw.run.status === 'DONE',
      needed: reorder === null ? !nothingLeft(raw) : reorder.need.triggered,
      planned: raw.kind === 'PLAN',
      material: { code: item.code, active: item.status === 'ACTIVE' },
      supplier: party ? { name: party.tradeName ?? party.legalName, roles: party.roles as PartyRole[], status: party.status as PartyStatus, newOrderProblem: newOrderProblem(standingOf(party, zone)), newOrderProblemIt: newOrderProblemIt(standingOf(party, zone)) } : null,
      approved,
    })
    // What the buyer should know before drafting: only for what is still to buy.
    const warnings: RequestWarningCode[] = []
    if (status === 'OPEN' && hold === null) {
      if (party?.status === 'PROSPECT') warnings.push('SUPPLIER_PROSPECT')
      if (party && unitPrice === null) warnings.push('NO_PRICE')
      if (orderBy.passed) warnings.push('ORDER_BY_PASSED')
      if (party && lead === null) warnings.push('NO_LEAD_TIME')
      if (source && !usableSource) warnings.push('SOURCE_UNIT_NOT_CONVERTED')
    }
    const plan: PlanPart | null =
      raw.kind === 'PLAN'
        ? {
            runId: raw.run.id,
            runStatus: raw.run.status,
            runStartedAt: raw.run.startedAt,
            trigger: raw.run.trigger,
            row: raw.row,
            firm: raw.row.firmQuantity !== null,
            setAside: raw.row.decision === 'IGNORED' ? readDecisionNote(raw.row.decisionNote) : null,
            purchaseOrder: raw.row.purchaseOrderLineId ? ((ordered.get(raw.row.purchaseOrderLineId) as PlanPart['purchaseOrder']) ?? null) : null,
            ...planOrdersOf(raw.row, salesOrders, stillFor(raw, turns)?.orderIds ?? null),
            toBuy: shares.get(raw.row.id) ?? null,
          }
        : null
    const asked: AskedPart | null =
      raw.kind === 'ASKED'
        ? {
            request: raw.request,
            status: raw.request.status as PurchaseRequestStatus,
            requestedBy: { id: raw.request.requestedById, name: askers.get(raw.request.requestedById) ?? '' },
            shortage: readShortage(raw.request.shortage),
            orderedSince: since.get(raw.request.id) ?? [],
            forOrders: forOrders?.quantity ?? null,
            here: here.get(raw.request.id) ?? null,
            purchaseOrder: raw.request.purchaseOrderLineId ? ((ordered.get(raw.request.purchaseOrderLineId) as AskedPart['purchaseOrder']) ?? null) : null,
          }
        : null
    return {
      id: entry.id,
      kind: raw.kind,
      refId: raw.kind === 'PLAN' ? raw.row.id : raw.kind === 'REORDER' ? raw.rule.id : raw.request.id,
      version: raw.kind === 'PLAN' ? raw.row.version : raw.kind === 'REORDER' ? raw.rule.version : raw.request.version,
      companyId: site.companyId,
      siteId: site.id,
      site: { code: site.code, name: site.name },
      status,
      convertedOn: raw.kind === 'PLAN' && raw.row.decision === 'ORDERED' && raw.row.decidedAt ? businessDate(raw.row.decidedAt, zone) : raw.kind === 'ASKED' && raw.request.convertedAt ? businessDate(raw.request.convertedAt, zone) : null,
      item,
      colour,
      needDate,
      orderBy,
      supplier: party,
      supplierFrom: party ? entry.supplier.from : null,
      source: usableSource ?? source,
      approvedSupplierIds: approvedSupplierIds(facts.sources, need),
      quantity: buy.quantity,
      uom: buy.uom,
      baseQuantity: buy.baseQuantity,
      estimatedHides: estimatedHidesOf(item.kind, buy.baseQuantity, units),
      quantityFrom: buy.from,
      rounding: buy.steps,
      currency,
      unitPrice,
      supplierArticleCode: source?.supplierArticleCode ?? (party && item.defaultSupplierId === party.id ? item.supplierArticleCode : null),
      supplierColourCode: source?.supplierColourCode ?? colour?.supplierColourCode ?? null,
      hold,
      warnings: warnings.map((code) => ({ code, message: WARNING_WORDS[code] })),
      plan,
      reorder: reorder
        ? { rule: (raw as RawReorder).rule, method: reorder.need.method, stock: reorder.position as ReorderPart['stock'], need: reorder.need, why: reorderWhy(reorder.need, reorder.position, item.baseUom as Uom), onOrderLines: reorder.lines }
        : null,
      asked,
      cover: countedNow(raw) || (raw.kind === 'ASKED' && raw.request.status === 'OPEN') ? (covers.get(site.id)?.get(materialKey(raw)) ?? null) : null,
      replacement: status === 'OPEN' ? (replacements.get(`${site.id}|${materialKey(raw)}`) ?? null) : null,
    } satisfies Built
  })
}

/** A plan row's netting in one line (planning's own words). */
export const planWhy = (row: RequirementRow): string =>
  whyLine({ action: row.action, uom: row.uom, grossQuantity: quantityText(row.grossQuantity), usableStock: quantityText(row.usableStock), heldStock: quantityText(row.heldStock), onOrder: quantityText(row.onOrder), netQuantity: quantityText(row.netQuantity), needDate: dayOf(row.needDate)! })

/** A plan row's orders (their numbers now, else as the run stored them) and work orders (the stored sources). `still`: only those it is still to buy for. */
function planOrdersOf(row: RequirementRow, numbers: ReadonlyMap<string, string>, still: ReadonlySet<string> | null): { orders: { id: string; number: string }[]; workOrders: string[] } {
  const sources = sourcesOf(row.sources)
  const orders = new Map<string, string>()
  for (const source of sources) if (source.orderId !== '' && (still === null || still.has(source.orderId))) orders.set(source.orderId, numbers.get(source.orderId) ?? source.orderNumber)
  return { orders: [...orders.entries()].map(([id, number]) => ({ id, number })), workOrders: [...new Set(sources.filter((source) => still === null || still.has(source.orderId)).flatMap((source) => source.workOrders))] }
}

export type { MaterialRow, RawAsked, RequirementRow, RuleRow, RunRow, SupplierRow }
