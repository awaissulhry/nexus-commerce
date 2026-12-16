/**
 * FBA v3 FB-17b — does a send fit the FBA capacity left this month? Pure: no I/O, no clock.
 *
 * Per storage type the Owner typed for the market this month (FbaMarketSetting.capacity, FB-10):
 *   left = typed m³ − at Amazon m³ − booked m³
 *     at Amazon = the FBA units the market's Amazon pool holds × the product's unit m³ (its own L × W × H)
 *     booked    = every open send not received yet (any month): its packed boxes' outer m³, else its carton plan's
 *                 boxes, else its units × unit m³ (a box holding several types is shared out by the units' m³)
 *   fits      = for every type the send uses, the send's m³ (same order: boxes, cartons, units) ≤ left
 *
 * A product's storage type: the one it carries, if any (`storageType`); else STANDARD only when the month has STANDARD
 * typed and the unit is inside the standard limits (FBA_CAPACITY_STANDARD: Amazon EU standard size, 45 × 34 × 26 cm, 12 kg) and
 * the month has no APPAREL / FOOTWEAR typed (Nexus cannot tell a jacket from a helmet). Anything else is NOT known.
 *
 * Unknown is never a pass: no month typed, a stale month, a type the send needs that is not typed, a SKU with no size or
 * weight, a SKU whose type Nexus cannot tell → `fits: null` with words naming what is missing (→ NEEDS_PERSON).
 * A type that is known not to fit is a "no" even when another type is unknown.
 */
import { FBA_BOX_RULES } from './fba-cartons.js'

/** Amazon's capacity storage types (Seller Central › Capacity), as FbaMarketSetting.capacity stores them. */
export const FBA_CAPACITY_TYPES = ['STANDARD', 'OVERSIZE', 'APPAREL', 'FOOTWEAR', 'EXTRA_LARGE'] as const
export type FbaCapacityType = (typeof FBA_CAPACITY_TYPES)[number]
export const isFbaCapacityType = (v: unknown): v is FbaCapacityType => typeof v === 'string' && (FBA_CAPACITY_TYPES as readonly string[]).includes(v)

/**
 * The unit limits for STANDARD: Amazon EU's largest standard-size unit (45 × 34 × 26 cm, 12 kg; sides compared longest
 * to longest). Kept tight on purpose: Auto spends money on what fits, so a unit beyond it is never called STANDARD
 * (its type is not known → a person). Lane F 12-15: stricter than the 63.5 cm / 23 kg box limits the first build used.
 */
export const FBA_CAPACITY_STANDARD = { sidesCm: [45, 34, 26] as const, maxKg: 12 } as const
const STANDARD_WORDS = `${FBA_CAPACITY_STANDARD.sidesCm.join(' × ')} cm, ${FBA_CAPACITY_STANDARD.maxKg} kg`
/** The unit's sides, longest first, fit inside the standard sides (longest to longest). */
const withinStandardSides = (d: { lengthCm: number; widthCm: number; heightCm: number }) => {
  const sides = [d.lengthCm, d.widthCm, d.heightCm].sort((a, b) => b - a)
  return sides.every((side, i) => side <= FBA_CAPACITY_STANDARD.sidesCm[i] + EPS)
}

const EPS = 1e-9
const CM3_PER_M3 = 1_000_000

export interface FbaCapacityProduct {
  productId: string
  sku: string
  /** One unit's sides in cm; null = not known. */
  unitCm: { lengthCm: number; widthCm: number; heightCm: number } | null
  /** One unit's weight in kg; null = not known. */
  unitKg: number | null
  /** The storage type the product carries; null/absent = none (worked out from its size). */
  storageType?: FbaCapacityType | null
}
/** This month's typed capacity (market-settings `marketReadiness().capacity`); null = none typed. */
export interface FbaCapacityMonth {
  month: string
  m3ByType: Partial<Record<FbaCapacityType, number>>
  staleDays: number
  stale: boolean
}
export interface FbaCapacityUnits { productId: string; units: number }
/** One box (or `count` identical boxes) with its outer size; null sides = not measured. */
export interface FbaCapacityBox {
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  count: number
  items: FbaCapacityUnits[]
}
/** A send (booked, or the one asked about): its units, and its boxes when they are known. */
export interface FbaCapacityLoad {
  /** Words for it ("plan …a1b2c3"). */
  label: string
  units: FbaCapacityUnits[]
  /** Packed boxes or the carton plan; null/[] = none → units × unit m³. */
  boxes?: FbaCapacityBox[] | null
}
export interface FbaCapacityInput {
  market: string
  month: FbaCapacityMonth | null
  /** Every product named in atAmazon, booked and the send. A product missing here is a product with no size. */
  products: readonly FbaCapacityProduct[]
  /** FBA units at Amazon for the market; null = Nexus has no Amazon stock read for it (words say why). */
  atAmazon: readonly FbaCapacityUnits[] | null
  atAmazonMissing?: string | null
  booked: readonly FbaCapacityLoad[]
}

export interface FbaCapacityTypeLeft {
  type: FbaCapacityType
  limitM3: number
  /** null = not known (`unknown` says why). m³, 2 decimals. */
  atAmazonM3: number | null
  bookedM3: number | null
  leftM3: number | null
  unknown: string | null
}
export interface FbaCapacityLeft {
  market: string
  month: string | null
  typed: boolean
  stale: boolean
  staleDays: number | null
  types: FbaCapacityTypeLeft[]
  /** Why nothing can be counted at all (no month, stale); null = see each type. */
  words: string | null
}
/** One storage type of a send next to this month's capacity: the typed types, and any other the send needs. */
export interface FbaCapacityRow {
  type: FbaCapacityType
  /** The send's m³ of this type, 2 decimals; null = a SKU of the send may be this type and Nexus cannot tell (`unknown`). */
  needM3: number | null
  /** Typed for the month; null = this type is not typed. */
  limitM3: number | null
  atAmazonM3: number | null
  bookedM3: number | null
  leftM3: number | null
  unknown: string | null
}
export type FbaCapacityFit =
  | { fits: boolean; words: string; needM3ByType: Partial<Record<FbaCapacityType, number>> }
  | { fits: null; words: string; needM3ByType: Partial<Record<FbaCapacityType, number>> }

/** `1.23 m³` (2 decimals). */
export const m3Words = (m3: number): string => `${(Math.round(m3 * 100) / 100).toFixed(2)} m³`
const round2 = (n: number) => Math.round(n * 100) / 100
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
const list = (items: readonly string[], max = 3) => (items.length <= max ? items.join(', ') : `${items.slice(0, max).join(', ')} and ${items.length - max} more`)

function unitCm3(p: FbaCapacityProduct | undefined): number | null {
  const d = p?.unitCm
  return d && positive(d.lengthCm) && positive(d.widthCm) && positive(d.heightCm) ? d.lengthCm * d.widthCm * d.heightCm : null
}

/**
 * The storage types a product may be: one = known; several = Nexus cannot tell (`why` names it). The month's typed types
 * decide whether APPAREL / FOOTWEAR are in play.
 */
export function storageTypesOf(p: FbaCapacityProduct | undefined, typed: ReadonlySet<FbaCapacityType>, sku = p?.sku ?? '?'): { types: FbaCapacityType[]; why: string | null } {
  if (p?.storageType && isFbaCapacityType(p.storageType)) return { types: [p.storageType], why: null }
  const all = [...FBA_CAPACITY_TYPES]
  const d = p?.unitCm
  if (!p || !d || unitCm3(p) === null) return { types: all, why: `${sku} has no unit size` }
  const overSide = !withinStandardSides(d)
  if (!overSide && !positive(p.unitKg)) return { types: all, why: `${sku} has no unit weight` }
  if (overSide || (p.unitKg as number) > FBA_CAPACITY_STANDARD.maxKg + EPS) {
    return { types: all.filter((t) => t !== 'STANDARD'), why: `${sku} is over the standard-size limits (${STANDARD_WORDS}) and carries no storage type` }
  }
  if (typed.has('APPAREL') || typed.has('FOOTWEAR')) {
    return { types: ['STANDARD', 'APPAREL', 'FOOTWEAR'], why: `${sku} carries no storage type and the month has APPAREL/FOOTWEAR typed: Nexus cannot tell STANDARD from APPAREL/FOOTWEAR` }
  }
  return { types: ['STANDARD'], why: null }
}

interface Tally { cm3: Map<FbaCapacityType, number>; unknown: Map<FbaCapacityType, string[]> }
const newTally = (): Tally => ({ cm3: new Map(), unknown: new Map() })
const addCm3 = (t: Tally, type: FbaCapacityType, cm3: number) => t.cm3.set(type, (t.cm3.get(type) ?? 0) + cm3)
const addUnknown = (t: Tally, types: readonly FbaCapacityType[], why: string) => {
  for (const type of types) {
    const l = t.unknown.get(type) ?? []
    if (!l.includes(why)) l.push(why)
    t.unknown.set(type, l)
  }
}

/** Units × unit m³ per type. */
function tallyUnits(t: Tally, units: readonly FbaCapacityUnits[], byId: ReadonlyMap<string, FbaCapacityProduct>, typed: ReadonlySet<FbaCapacityType>, idWords: (id: string) => string) {
  for (const u of units) {
    if (!(u.units > 0)) continue
    const p = byId.get(u.productId)
    const { types, why } = storageTypesOf(p, typed, p?.sku ?? idWords(u.productId))
    if (types.length !== 1) { addUnknown(t, types, why!); continue }
    const cm3 = unitCm3(p)
    if (cm3 === null) { addUnknown(t, types, `${p?.sku ?? idWords(u.productId)} has no unit size`); continue }
    addCm3(t, types[0], cm3 * u.units)
  }
}

/** A load's m³ per type: its boxes when every box is measured, else its units. */
function tallyLoad(t: Tally, load: FbaCapacityLoad, byId: ReadonlyMap<string, FbaCapacityProduct>, typed: ReadonlySet<FbaCapacityType>) {
  const idWords = (id: string) => `product ${id}`
  const boxes = (load.boxes ?? []).filter((b) => b.count > 0)
  const measured = boxes.length > 0 && boxes.every((b) => positive(b.lengthCm) && positive(b.widthCm) && positive(b.heightCm))
  if (!measured) return tallyUnits(t, load.units, byId, typed, idWords)
  for (const box of boxes) {
    const boxCm3 = box.lengthCm! * box.widthCm! * box.heightCm! * box.count
    const items = box.items.filter((i) => i.units > 0)
    if (!items.length) continue
    // Each item's type; a box share needs every item's type.
    const typedItems = items.map((i) => {
      const p = byId.get(i.productId)
      return { i, p, ...storageTypesOf(p, typed, p?.sku ?? idWords(i.productId)) }
    })
    const vague = typedItems.filter((x) => x.types.length !== 1)
    if (vague.length) {
      for (const x of vague) addUnknown(t, x.types, x.why!)
      // The box's other types are not known either: its m³ cannot be shared out.
      addUnknown(t, [...new Set(typedItems.flatMap((x) => x.types))], `a box of ${load.label} holds a SKU whose storage type is not known`)
      continue
    }
    const kinds = new Set(typedItems.map((x) => x.types[0]))
    if (kinds.size === 1) { addCm3(t, typedItems[0].types[0], boxCm3); continue }
    // Several types in one box: shared out by the units' m³ (by units when a size is missing).
    const weights = typedItems.map((x) => ({ type: x.types[0], w: (unitCm3(x.p) ?? NaN) * x.i.units }))
    const byUnits = weights.some((w) => !Number.isFinite(w.w))
    const total = byUnits ? typedItems.reduce((n, x) => n + x.i.units, 0) : weights.reduce((n, w) => n + w.w, 0)
    typedItems.forEach((x, k) => addCm3(t, x.types[0], boxCm3 * ((byUnits ? x.i.units : weights[k].w) / total)))
  }
}

const typedSet = (month: FbaCapacityMonth | null) =>
  new Set((month ? Object.keys(month.m3ByType) : []).filter(isFbaCapacityType).filter((k) => typeof month!.m3ByType[k] === 'number'))

/** The capacity left this month per typed storage type. */
export function fbaCapacityLeft(input: FbaCapacityInput): FbaCapacityLeft {
  const month = input.month
  const base = { market: input.market, month: month?.month ?? null, typed: month !== null, stale: month?.stale ?? false, staleDays: month?.staleDays ?? null }
  if (!month) return { ...base, types: [], words: `No capacity typed for this month in ${input.market}: type it in FBA settings` }
  const typed = typedSet(month)
  const byId = new Map(input.products.map((p) => [p.productId, p]))
  const atAmazon = newTally()
  if (input.atAmazon) tallyUnits(atAmazon, input.atAmazon, byId, typed, (id) => `product ${id}`)
  const booked = newTally()
  for (const load of input.booked) tallyLoad(booked, load, byId, typed)
  const types = FBA_CAPACITY_TYPES.filter((t) => typed.has(t)).map((type): FbaCapacityTypeLeft => {
    const limitM3 = month.m3ByType[type] as number
    const atWhy = input.atAmazon ? atAmazon.unknown.get(type) : [input.atAmazonMissing ?? `Nexus has no Amazon FBA stock read for ${input.market}`]
    const bookedWhy = booked.unknown.get(type)
    const atAmazonM3 = atWhy?.length ? null : round2((atAmazon.cm3.get(type) ?? 0) / CM3_PER_M3)
    const bookedM3 = bookedWhy?.length ? null : round2((booked.cm3.get(type) ?? 0) / CM3_PER_M3)
    const unknown = [...(atWhy?.length ? [`at Amazon: ${list(atWhy)}`] : []), ...(bookedWhy?.length ? [`booked: ${list(bookedWhy)}`] : [])]
    const leftM3 = atAmazonM3 === null || bookedM3 === null || month.stale ? null
      : round2(limitM3 - (atAmazon.cm3.get(type) ?? 0) / CM3_PER_M3 - (booked.cm3.get(type) ?? 0) / CM3_PER_M3)
    return { type, limitM3, atAmazonM3, bookedM3, leftM3, unknown: unknown.length ? unknown.join('; ') : null }
  })
  const words = month.stale ? `Capacity for ${month.month} in ${input.market} was typed ${month.staleDays} d ago (older than 35 d): type it again from Seller Central` : null
  return { ...base, types, words }
}

/** Does `send` fit what is left? null fits = not known (the words name what is missing). */
export function fbaCapacityFits(left: FbaCapacityLeft, send: FbaCapacityLoad, products: readonly FbaCapacityProduct[]): FbaCapacityFit {
  const typed = new Set(left.types.map((t) => t.type))
  const byId = new Map(products.map((p) => [p.productId, p]))
  const need = newTally()
  tallyLoad(need, send, byId, typed)
  const needM3ByType = Object.fromEntries([...need.cm3].map(([type, cm3]) => [type, round2(cm3 / CM3_PER_M3)])) as Partial<Record<FbaCapacityType, number>>
  if (left.words) return { fits: null, words: left.words, needM3ByType }

  const noes: string[] = []
  const unknown: string[] = []
  const yeses: string[] = []
  // SKUs of the send Nexus cannot place in one type: not known, whichever types they might be.
  if (need.unknown.size) unknown.push(list([...new Set([...need.unknown.values()].flat())]))
  for (const [type, cm3] of need.cm3) {
    const m3 = cm3 / CM3_PER_M3
    if (m3 <= EPS) continue
    const row = left.types.find((t) => t.type === type)
    if (!row) { unknown.push(`${type} is not typed for ${left.month} in ${left.market}: the send needs ${m3Words(m3)}`); continue }
    if (row.leftM3 === null) { unknown.push(`${type}: the send needs ${m3Words(m3)}, left not known (${row.unknown ?? 'not counted'})`); continue }
    if (m3 > row.leftM3 + EPS) noes.push(`${type}: the send needs ${m3Words(m3)}, ${m3Words(Math.max(0, row.leftM3))} left of ${m3Words(row.limitM3)}`)
    else yeses.push(`${type}: the send needs ${m3Words(m3)}, ${m3Words(row.leftM3)} left of ${m3Words(row.limitM3)}`)
  }
  if (noes.length) return { fits: false, words: `Does not fit the capacity left in ${left.market} ${left.month}: ${noes.join('; ')}`, needM3ByType }
  if (unknown.length) return { fits: null, words: `Capacity left in ${left.market} ${left.month} not known: ${unknown.join('; ')}`, needM3ByType }
  if (!yeses.length) return { fits: null, words: `The send has no m³ Nexus can count in ${left.market} ${left.month}`, needM3ByType }
  return { fits: true, words: `Fits the capacity left in ${left.market} ${left.month}: ${yeses.join('; ')}`, needM3ByType }
}

/** The send's m³ per storage type next to what is left (the bars of F50). A type the send may need but Nexus cannot tell: null. */
export function fbaCapacityRows(left: FbaCapacityLeft, send: FbaCapacityLoad, products: readonly FbaCapacityProduct[]): FbaCapacityRow[] {
  const need = newTally()
  tallyLoad(need, send, new Map(products.map((p) => [p.productId, p])), new Set(left.types.map((t) => t.type)))
  return FBA_CAPACITY_TYPES.flatMap((type): FbaCapacityRow[] => {
    const row = left.types.find((t) => t.type === type)
    const cm3 = need.cm3.get(type) ?? 0
    if (!row && cm3 <= 0) return []
    const why = need.unknown.get(type)
    const unknown = [...(why?.length ? [`the send: ${list(why)}`] : []), ...(row?.unknown ? [row.unknown] : [])]
    return [{
      type, needM3: why?.length ? null : round2(cm3 / CM3_PER_M3), limitM3: row?.limitM3 ?? null, atAmazonM3: row?.atAmazonM3 ?? null,
      bookedM3: row?.bookedM3 ?? null, leftM3: row?.leftM3 ?? null, unknown: unknown.length ? unknown.join('; ') : null,
    }]
  })
}
