/**
 * FBA v3 FB-17b — the capacity left this month, and whether a send fits it. Reads only; the maths is
 * @nexus/shared/fba-capacity (`fbaCapacityLeft` / `fbaCapacityFits`), which names every unknown.
 *
 * Sources:
 *   typed       market-settings `marketReadiness` (this Rome month, its 35-day staleness).
 *   at Amazon   StockLevel.quantity at the market's Amazon FBA pool (StockLocation type AMAZON_FBA serving the market,
 *               or one with no market list) — the FBA stock read fba-send-qty / the supply status use.
 *   booked      every Send-to-FBA plan to the market that is under way and not received (not DRAFT, CLOSED,
 *               CANCELLED): its packed boxes (FB-15 FbaPackedBox) when every one is measured, else the carton plan
 *               Amazon took (`plan.packing` boxes), else its line units. A plan Amazon is receiving (AT_AMAZON) counts
 *               only its units not received yet (FBAShipmentItem sent − received). Any month: Amazon counts inbound
 *               against the limit until it is received.
 *   product     Product dim* / dimUnit and weightValue / weightUnit (fba-send `lengthCm` / `unitWeightKg`). No product
 *               field carries an Amazon storage type today, so the type is worked out from the size (see shared).
 *
 * Nothing is written, nothing is sent; Amazon is never called.
 */
import { fbaCapacityFits, fbaCapacityLeft, fbaCapacityRows, type FbaCapacityBox, type FbaCapacityFit, type FbaCapacityInput, type FbaCapacityLeft, type FbaCapacityLoad, type FbaCapacityProduct, type FbaCapacityUnits } from '@nexus/shared/fba-capacity'
import { lengthCm, unitWeightKg, type FbaPackingSnapshot, type FbaPlanCapacity } from '@nexus/shared/fba-send'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { amazonMarketplaceId } from '../categories/marketplace-ids.js'
import { marketReadiness, type FbaMarketReadiness } from './market-settings.service.js'

const NOT_BOOKED = ['DRAFT', 'CLOSED', 'CANCELLED']
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
const tail = (id: string) => `…${id.slice(-6)}`

/** Products' unit size and weight in cm / kg (null when not known). */
export async function capacityProducts(ids: readonly string[]): Promise<FbaCapacityProduct[]> {
  if (!ids.length) return []
  const rows = await prisma.product.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, sku: true, dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true, weightValue: true, weightUnit: true },
  })
  return rows.map((p) => {
    const sides = [p.dimLength, p.dimWidth, p.dimHeight].map((v) => lengthCm(v?.toString() ?? null, p.dimUnit))
    return {
      productId: p.id, sku: p.sku,
      unitCm: sides.every((s): s is number => s !== null) ? { lengthCm: sides[0], widthCm: sides[1], heightCm: sides[2] } : null,
      unitKg: unitWeightKg(p.weightValue?.toString() ?? null, p.weightUnit),
    }
  })
}

/** FBA units at the market's Amazon pool; null + why when no pool serves the market. */
async function atAmazonUnits(market: string): Promise<{ units: FbaCapacityUnits[] | null; why: string | null }> {
  const pools = await prisma.stockLocation.findMany({ where: { type: 'AMAZON_FBA', isActive: true }, select: { id: true, servesMarketplaces: true }, orderBy: { code: 'asc' } })
  const pool = pools.find((p) => p.servesMarketplaces.map((m) => m.toUpperCase()).includes(market)) ?? pools.find((p) => p.servesMarketplaces.length === 0)
  if (!pool) return { units: null, why: `no Amazon FBA stock location serves ${market}` }
  const levels = await prisma.stockLevel.findMany({ where: { locationId: pool.id, quantity: { gt: 0 } }, select: { productId: true, quantity: true } })
  return { units: levels.map((l) => ({ productId: l.productId, units: l.quantity })), why: null }
}

type PlanForLoad = { id: string; status: string; packing: unknown; lines: Array<{ productId: string; quantity: number }> }

function snapshotBoxes(packing: unknown): FbaCapacityBox[] | null {
  const groups = (packing as FbaPackingSnapshot | null)?.groups
  if (!Array.isArray(groups)) return null
  const boxes = groups.flatMap((g) => (Array.isArray(g?.boxes) ? g.boxes : []))
    .map((b) => ({ lengthCm: num(b.lengthCm), widthCm: num(b.widthCm), heightCm: num(b.heightCm), count: Number(b.quantity) || 0, items: (b.items ?? []).map((i) => ({ productId: i.productId, units: Number(i.quantity) || 0 })) }))
  return boxes.length ? boxes : null
}

/** The loads of these plans (boxes, cartons or units); AT_AMAZON plans count their units not received yet. */
async function loadsOf(plans: readonly PlanForLoad[]): Promise<FbaCapacityLoad[]> {
  if (!plans.length) return []
  const ids = plans.map((p) => p.id)
  const receiving = plans.filter((p) => p.status === 'AT_AMAZON').map((p) => p.id)
  const [packed, shipped] = await Promise.all([
    prisma.fbaPackedBox.findMany({ where: { planId: { in: ids } }, select: { planId: true, lengthCm: true, widthCm: true, heightCm: true, contents: true } }),
    receiving.length
      ? prisma.fBAShipment.findMany({ where: { planRowId: { in: receiving } }, select: { planRowId: true, items: { select: { productId: true, quantitySent: true, quantityReceived: true } } } })
      : Promise.resolve([]),
  ])
  return plans.map((plan): FbaCapacityLoad => {
    const label = `plan ${tail(plan.id)}`
    if (plan.status === 'AT_AMAZON') {
      const left = new Map<string, number>()
      for (const s of shipped.filter((x) => x.planRowId === plan.id)) for (const i of s.items) left.set(i.productId, (left.get(i.productId) ?? 0) + Math.max(0, i.quantitySent - i.quantityReceived))
      // No shipment rows read yet: the plan's lines (conservative: as if nothing were received).
      const units = left.size ? [...left].map(([productId, units]) => ({ productId, units })) : plan.lines.map((l) => ({ productId: l.productId, units: l.quantity }))
      return { label, units }
    }
    const units = plan.lines.map((l) => ({ productId: l.productId, units: l.quantity }))
    const own = packed.filter((b) => b.planId === plan.id).map((b) => ({
      lengthCm: num(b.lengthCm), widthCm: num(b.widthCm), heightCm: num(b.heightCm), count: 1,
      items: (Array.isArray(b.contents) ? (b.contents as Array<{ productId?: unknown; units?: unknown }>) : [])
        .filter((i) => typeof i?.productId === 'string').map((i) => ({ productId: i.productId as string, units: Number(i.units) || 0 })),
    }))
    const measured = own.length > 0 && own.every((b) => b.lengthCm && b.widthCm && b.heightCm)
    return { label, units, boxes: measured ? own : snapshotBoxes(plan.packing) }
  })
}

export interface FbaCapacityState {
  left: FbaCapacityLeft
  products: FbaCapacityProduct[]
  /** What `left` was worked out from (a run adds the sends it already passed). */
  input: FbaCapacityInput
}

/**
 * The capacity left in `market` this Rome month. `alsoProducts`: products a send will name (read with the rest);
 * `notPlanRowId`: the plan asked about, left out of "booked" (it is the send). `readiness` saves a second read.
 */
export async function readCapacityState(market: string, now: Date, opts: { alsoProducts?: readonly string[]; notPlanRowId?: string | null; readiness?: FbaMarketReadiness } = {}): Promise<FbaCapacityState> {
  const code = market.trim().toUpperCase()
  const readiness = opts.readiness ?? await marketReadiness(workspaceIdForQuery(), code, now)
  const [amazon, plans] = await Promise.all([
    atAmazonUnits(code),
    prisma.fbaInboundPlanV2.findMany({
      where: { marketplaceId: amazonMarketplaceId(code), source: { not: null }, status: { notIn: NOT_BOOKED }, ...(opts.notPlanRowId ? { id: { not: opts.notPlanRowId } } : {}) },
      select: { id: true, status: true, packing: true, lines: { select: { productId: true, quantity: true } } },
    }),
  ])
  const booked = await loadsOf(plans)
  const ids = [...(amazon.units ?? []).map((u) => u.productId), ...booked.flatMap((b) => [...b.units.map((u) => u.productId), ...(b.boxes ?? []).flatMap((x) => x.items.map((i) => i.productId))]), ...(opts.alsoProducts ?? [])]
  const products = await capacityProducts(ids)
  const c = readiness.capacity
  const input: FbaCapacityInput = {
    market: code, month: c ? { month: c.month, m3ByType: c.m3ByType, staleDays: c.staleDays, stale: c.stale } : null,
    products, atAmazon: amazon.units, atAmazonMissing: amazon.why, booked,
  }
  return { left: fbaCapacityLeft(input), products, input }
}

/** A plan as the send asked about, and its market's capacity with the plan itself not counted as booked; null = gone. */
async function planAgainst(card: { market: string; planRowId: string }, now: Date): Promise<{ send: FbaCapacityLoad; state: FbaCapacityState } | null> {
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: card.planRowId }, select: { id: true, status: true, packing: true, lines: { select: { productId: true, quantity: true } } } })
  if (!plan) return null
  const [load] = await loadsOf([{ ...plan, status: plan.status === 'AT_AMAZON' ? 'SHIPPED' : plan.status }])
  const state = await readCapacityState(card.market, now, { alsoProducts: plan.lines.map((l) => l.productId), notPlanRowId: plan.id })
  return { send: { ...load, label: 'the send' }, state }
}

/** Does this plan (the send) fit what is left in its market? The plan itself is not counted as booked. */
export async function capacityForPlan(card: { market: string; planRowId: string }, now: Date = new Date()): Promise<FbaCapacityFit> {
  const found = await planAgainst(card, now)
  if (!found) return { fits: null, words: 'The plan is gone: capacity not known', needM3ByType: {} }
  return fbaCapacityFits(found.state.left, found.send, found.state.products)
}

/** FB-21 — the same answer with the m³ per storage type (the send window's bars, F50); null = the plan is gone. */
export async function capacityViewOfPlan(card: { market: string; planRowId: string }, now: Date = new Date()): Promise<FbaPlanCapacity | null> {
  const found = await planAgainst(card, now)
  if (!found) return null
  const { left, products } = found.state
  const { fits, words } = fbaCapacityFits(left, found.send, products)
  return { market: left.market, month: left.month, stale: left.stale, staleDays: left.staleDays, fits, words, types: fbaCapacityRows(left, found.send, products) }
}

/** A card's send (no plan yet) as a load: its line units. */
export const linesLoad = (label: string, lines: ReadonlyArray<{ productId: string; units: number }>): FbaCapacityLoad =>
  ({ label, units: lines.filter((l) => l.units > 0).map((l) => ({ productId: l.productId, units: l.units })) })

/**
 * A card's send (no plan yet): its line units × unit m³ against a state read once for the run. `passed`: sends this run
 * already let through (they are booked m³ for the next card).
 */
export function capacityForLines(state: FbaCapacityState, lines: ReadonlyArray<{ productId: string; units: number }>, passed: readonly FbaCapacityLoad[] = []): FbaCapacityFit {
  const left = passed.length ? fbaCapacityLeft({ ...state.input, booked: [...state.input.booked, ...passed] }) : state.left
  return fbaCapacityFits(left, linesLoad('the send', lines), state.products)
}
