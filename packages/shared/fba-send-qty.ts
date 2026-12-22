/**
 * Our own FBA send quantity (ruling R-14, plan cashflow-fba PR B) — the pure maths, ONE function for R08 "Send to FBA"
 * and Outbound's FBA automation. The reader is apps/api/src/services/replenishment/fba-send-qty.service.ts; it gathers
 * the numbers and calls `fbaSendQty` once per SKU. Nothing here reads, writes or sends.
 *
 * Words (R-14, R08's columns):
 *  - FBA available        = Amazon's sellable units in the FBA pool (one EU pool today).
 *  - FBA in transit       = the BIGGER of Amazon's shipped + receiving and the units Nexus marked shipped — never the sum
 *                           (once Amazon reads a shipment its units are in Amazon's number). Plans and drafts are never in
 *                           it. Amazon inbound older than 48 h → the SKU is skipped, with a reason.
 *  - In open plans/drafts = units in Send-to-FBA plans under way (not shipped yet) + units in draft lines. Their own
 *                           column: NOT in cover, taken off the need.
 *  - Speed v              = Amazon units a day only, over the server's window, summed over the pool's markets.
 *  - FBA cover            = floor((FBA available + FBA in transit) ÷ v); null when v is 0.
 *  - Need                 = max(0, ceil(v × (days to Amazon + safety days + target cover)) − available − in transit
 *                           − in open plans/drafts).
 *  - Warehouse free (W)   = the From warehouse's available − units in open drafts from it − keep-back
 *                           (own channels a day × keep-back days). A draft holds no stock, so its units are taken here.
 *  - Send qty             = the need, packed: case + loose (whole sealed cases biggest first, the rest loose), case only
 *                           (whole sealed cases, rounded up / down / nearest) or loose only. The warehouse cap always wins.
 */
import { sealedUnits, type CaseCount } from './stock-cases.js'
import type { FbaDemandBasis } from './fba-send-demand.js'

/* ── settings ─────────────────────────────────────────────────────────────────────────────────── */

export const FBA_ROUNDINGS = ['UP', 'DOWN', 'NEAREST'] as const
export type FbaRounding = (typeof FBA_ROUNDINGS)[number]
export const FBA_PACK_MODES = ['CASE_AND_LOOSE', 'CASE_ONLY', 'LOOSE_ONLY'] as const
export type FbaPackMode = (typeof FBA_PACK_MODES)[number]

export interface FbaSendSettings {
  /** Prep + transit + Amazon check-in, in days (L). */
  daysToAmazon: number
  /** Owner-set safety days (SD). Not ReplenishmentRule.safetyStockDays (Owner N4). */
  safetyDays: number
  /** Days of cover the send aims for once it arrives (C). */
  targetCoverDays: number
  /** Own-channel days kept back at the From warehouse. */
  keepBackDays: number
  rounding: FbaRounding
  packMode: FbaPackMode
}

/** The board numbers (review 2 F04): L 9 · SD 7 · C 35 · keep-back 14 d · round up · case + loose. Also the migration's defaults. */
export const FBA_SEND_DEFAULTS: Readonly<FbaSendSettings> = Object.freeze({
  daysToAmazon: 9,
  safetyDays: 7,
  targetCoverDays: 35,
  keepBackDays: 14,
  rounding: 'UP',
  packMode: 'CASE_AND_LOOSE',
})

/** Largest number of days any of the day settings may take. */
export const FBA_SETTING_MAX_DAYS = 365

const isDays = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= FBA_SETTING_MAX_DAYS
export const isFbaRounding = (v: unknown): v is FbaRounding => typeof v === 'string' && (FBA_ROUNDINGS as readonly string[]).includes(v)
export const isFbaPackMode = (v: unknown): v is FbaPackMode => typeof v === 'string' && (FBA_PACK_MODES as readonly string[]).includes(v)

/** Stored values with every missing or invalid one replaced by its default (a missing BrandSettings row → all defaults). */
export function fbaSendSettingsOf(stored: Partial<Record<keyof FbaSendSettings, unknown>> | null | undefined): FbaSendSettings {
  const s = stored ?? {}
  const d = FBA_SEND_DEFAULTS
  return {
    daysToAmazon: isDays(s.daysToAmazon) ? s.daysToAmazon : d.daysToAmazon,
    safetyDays: isDays(s.safetyDays) ? s.safetyDays : d.safetyDays,
    targetCoverDays: isDays(s.targetCoverDays) ? s.targetCoverDays : d.targetCoverDays,
    keepBackDays: isDays(s.keepBackDays) ? s.keepBackDays : d.keepBackDays,
    rounding: isFbaRounding(s.rounding) ? s.rounding : d.rounding,
    packMode: isFbaPackMode(s.packMode) ? s.packMode : d.packMode,
  }
}

/** A rule's own numbers (Outbound's FBA automation `FbaAutomationRule.overrides`), the valid ones only. */
export type FbaSendOverrides = Partial<FbaSendSettings>

/** The stored overrides of a rule, every invalid or unknown key dropped. */
export function fbaOverridesOf(value: unknown): FbaSendOverrides {
  const o = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const out: FbaSendOverrides = {}
  for (const key of ['daysToAmazon', 'safetyDays', 'targetCoverDays', 'keepBackDays'] as const) {
    const n = o[key]
    if (isDays(n)) out[key] = n
  }
  if (isFbaPackMode(o.packMode)) out.packMode = o.packMode
  if (isFbaRounding(o.rounding)) out.rounding = o.rounding
  return out
}

/**
 * THE numbers a rule works with: the business's, with the rule's own laid over. The daily run (apps/api run.service) and
 * the SKU window (apps/web FBA › SKUs) both call this, so the target days a screen names are the ones the run used.
 */
export function fbaRuleSettings(business: Partial<Record<keyof FbaSendSettings, unknown>> | null | undefined, overrides: unknown): FbaSendSettings {
  return fbaSendSettingsOf({ ...fbaSendSettingsOf(business), ...fbaOverridesOf(overrides) })
}

/** Target cover days: days to Amazon + safety days + target cover (L + SD + C). */
export const fbaTargetDays = (s: Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays' | 'targetCoverDays'>): number =>
  s.daysToAmazon + s.safetyDays + s.targetCoverDays

/* ── the terms ────────────────────────────────────────────────────────────────────────────────── */

const units = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)
const speedOf = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0)

/** FBA in transit: the bigger of Amazon's shipped + receiving and the units marked shipped, never the sum. */
export function fbaInTransit(i: { amazonUnits: number; markedShipped: number }): number {
  return Math.max(units(i.amazonUnits), units(i.markedShipped))
}

/** FBA cover in whole days; null when nothing sells on Amazon. Plan and draft units are never in it (R-14). */
export function fbaCover(i: { available: number; inTransit: number; speed: number }): number | null {
  const v = speedOf(i.speed)
  if (v === 0) return null
  return Math.floor((units(i.available) + units(i.inTransit)) / v)
}

/** Units FBA needs to reach target cover after the send arrives, after what is there, coming and already planned. */
export function fbaNeed(i: { speed: number; available: number; inTransit: number; inPlansOrDrafts: number; settings: FbaSendSettings }): number {
  const v = speedOf(i.speed)
  const days = fbaTargetDays(i.settings)
  // Round the product before ceil so 5.4 × 51 is 275.4, not 275.40000000000003 → 276 either way, but 1.2 × 50 stays 60.
  const wanted = Math.ceil(Math.round(v * days * 1e6) / 1e6)
  return Math.max(0, wanted - units(i.available) - units(i.inTransit) - units(i.inPlansOrDrafts))
}

/** Keep-back units at the From warehouse: own channels a day × keep-back days, rounded up. */
export function fbaKeepBack(i: { ownChannelsPerDay: number; keepBackDays: number }): number {
  return Math.ceil(Math.round(speedOf(i.ownChannelsPerDay) * Math.max(0, i.keepBackDays) * 1e6) / 1e6)
}

/** W: the From warehouse's available − units in open drafts from it − keep-back; never below 0. */
export function fbaWarehouseFree(i: { fromAvailable: number; inOpenDraftsFromHere: number; keepBack: number }): number {
  return Math.max(0, units(i.fromAvailable) - units(i.inOpenDraftsFromHere) - units(i.keepBack))
}

export type FbaBand = 'CRITICAL' | 'HIGH' | 'REORDER' | 'OK'
/** Bands (review 1 #11): Critical ≤ L/2 · High ≤ L · reorder point ≤ L + SD · else OK; null when there is no cover. */
export function fbaBand(cover: number | null, settings: Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays'>): FbaBand | null {
  if (cover === null) return null
  const L = settings.daysToAmazon
  if (cover <= L / 2) return 'CRITICAL'
  if (cover <= L) return 'HIGH'
  if (cover <= L + settings.safetyDays) return 'REORDER'
  return 'OK'
}

/* ── packing ──────────────────────────────────────────────────────────────────────────────────── */

export interface FbaPack {
  /** Whole sealed cases per size, biggest first (sizes with 0 cases left out). */
  cases: CaseCount[]
  looseUnits: number
  units: number
}

const byUnitsDesc = (a: CaseCount, b: CaseCount) => b.unitsPerCase - a.unitsPerCase
const usable = (cases: readonly CaseCount[]) =>
  cases.filter((c) => Number.isInteger(c.unitsPerCase) && c.unitsPerCase > 0 && c.cases > 0).map((c) => ({ unitsPerCase: c.unitsPerCase, cases: Math.floor(c.cases) })).sort(byUnitsDesc)

/** Whole cases biggest first, each size taking as many as fit in `target` and are free. */
function greedyCases(free: readonly CaseCount[], target: number): CaseCount[] {
  let left = target
  const out: CaseCount[] = []
  for (const c of free) {
    const n = Math.min(c.cases, Math.floor(left / c.unitsPerCase))
    if (n > 0) { out.push({ unitsPerCase: c.unitsPerCase, cases: n }); left -= n * c.unitsPerCase }
  }
  return out
}

/**
 * Every unit total reachable with whole free cases up to `cap`, with one way to make it (fewest cases, bigger sizes first).
 * A bounded knapsack over at most 5 sizes; `cap` is the warehouse cap, so this stays small.
 */
function reachableCaseTotals(free: readonly CaseCount[], cap: number): Map<number, CaseCount[]> {
  const best = new Map<number, CaseCount[]>([[0, []]])
  for (const c of free) {
    const next = new Map(best)
    for (const [total, picked] of best) {
      for (let k = 1; k <= c.cases; k++) {
        const t = total + k * c.unitsPerCase
        if (t > cap) break
        const way = [...picked, { unitsPerCase: c.unitsPerCase, cases: k }]
        const had = next.get(t)
        if (!had || way.reduce((n, w) => n + w.cases, 0) < had.reduce((n, w) => n + w.cases, 0)) next.set(t, way)
      }
    }
    best.clear()
    for (const [k, v] of next) best.set(k, v)
  }
  return best
}

/**
 * Packs `need` into what may leave the From warehouse. `cap` = W (always wins); `freeSealed` = the sealed cases free
 * there (caseSplit). Case + loose: floor(target / c) cases biggest first (only sealed cases that are free), the rest
 * loose. Case only: whole cases, the total rounded up / down / nearest to the need — up never past the cap. Loose only:
 * all loose.
 */
export function fbaPack(i: { need: number; cap: number; freeSealed: readonly CaseCount[]; packMode: FbaPackMode; rounding: FbaRounding }): FbaPack {
  const need = units(i.need)
  const cap = units(i.cap)
  const free = usable(i.freeSealed)
  if (need === 0 || cap === 0) return { cases: [], looseUnits: 0, units: 0 }
  if (i.packMode === 'LOOSE_ONLY') {
    const n = Math.min(need, cap)
    return { cases: [], looseUnits: n, units: n }
  }
  if (i.packMode === 'CASE_AND_LOOSE') {
    const target = Math.min(need, cap)
    const cases = greedyCases(free, target)
    const inCases = sealedUnits(cases)
    return { cases, looseUnits: target - inCases, units: target }
  }
  // CASE_ONLY: whole sealed cases only.
  const totals = reachableCaseTotals(free, cap)
  let down = 0
  let up: number | null = null
  for (const t of totals.keys()) {
    if (t <= need && t > down) down = t
    if (t >= need && (up === null || t < up)) up = t
  }
  let chosen: number
  if (i.rounding === 'DOWN' || up === null) chosen = down
  else if (i.rounding === 'UP') chosen = up
  else chosen = need - down < up - need ? down : up // nearest; a tie rounds up
  const cases = (totals.get(chosen) ?? []).slice().sort(byUnitsDesc)
  return { cases, looseUnits: 0, units: chosen }
}

/* ── one SKU inside a draft (Easy Send slice 1) ───────────────────────────────────────────────── */

/** The need numbers of one SKU, as the send quantity answers them (`FbaSendQtyRow` fits). */
export interface FbaNeedFacts {
  speed: number
  fbaAvailable: number
  fbaInTransit: number
  inOpenPlansOrDrafts: number
  keepBack: number
  fromAvailable?: number
  inOpenDraftsFromHere?: number
}

/** The SKU's numbers with this draft's own units given back (the server counts every open draft, this one too). */
export interface FbaSkuNeed {
  /** Units this SKU needs at Amazon, this draft left out. */
  need: number
  /** In open plans and the OTHER drafts. */
  others: number
  /** The From warehouse's free units for this send: available − the other drafts from it − the own floor. */
  free: number
  /** The From warehouse's available − the other drafts from it (before the own floor). */
  has: number
  /** Units the other drafts send from it. */
  inDrafts: number
  gross: number
}

/** `savedHere` = this SKU's units saved in this draft when the facts were counted (they are in its draft numbers). */
export function fbaSkuNeed(row: FbaNeedFacts, settings: FbaSendSettings, savedHere: number): FbaSkuNeed {
  const mine = units(savedHere)
  const others = Math.max(0, row.inOpenPlansOrDrafts - mine)
  const need = fbaNeed({ speed: row.speed, available: row.fbaAvailable, inTransit: row.fbaInTransit, inPlansOrDrafts: others, settings })
  const inDrafts = Math.max(0, (row.inOpenDraftsFromHere ?? 0) - mine)
  const has = Math.max(0, (row.fromAvailable ?? 0) - inDrafts)
  const free = fbaWarehouseFree({ fromAvailable: row.fromAvailable ?? 0, inOpenDraftsFromHere: inDrafts, keepBack: row.keepBack })
  const gross = Math.ceil(Math.round(row.speed * fbaTargetDays(settings) * 1e6) / 1e6)
  return { need, others, free, has, inDrafts, gross }
}

/**
 * "Need 25 · Use 25": the WHOLE line that fills the need, packed into what is free. A write REPLACES a draft line, so this
 * is never "what is missing". `maxUnits` = the most units of one SKU in a plan.
 */
export function fbaUse(n: Pick<FbaSkuNeed, 'need' | 'free'>, freeSealed: readonly CaseCount[], settings: Pick<FbaSendSettings, 'packMode' | 'rounding'>, maxUnits = Number.MAX_SAFE_INTEGER): FbaPack {
  return fbaPack({ need: Math.min(n.need, maxUnits), cap: Math.min(n.free, maxUnits), freeSealed, packMode: settings.packMode, rounding: settings.rounding })
}

/* ── one SKU ──────────────────────────────────────────────────────────────────────────────────── */

/**
 * Why the last Amazon FBA stock read gave a product no number to trust (apps/api amazon-inventory.service.ts):
 *   TWO_SKUS        its units come under several seller SKUs: not written, the stored number is old
 *   PART            the same, but one of those SKUs was written: the stored number is that SKU's units only
 *   SHARED_SKU      its seller SKU names more than one product: not written
 *   NOT_SAVED       the write of its FBA number failed
 *   INBOUND_NOT_SAVED  its FBA number is fine, the write of what is on the way to Amazon failed
 */
export const FBA_NOT_READ_WORDS = {
  TWO_SKUS: 'Amazon number not read: two seller SKUs',
  PART: 'Amazon number is only a part: two seller SKUs',
  SHARED_SKU: 'Amazon number not read: its seller SKU is on two products',
  NOT_SAVED: 'Amazon number not read: Nexus could not save it',
  INBOUND_NOT_SAVED: 'Units on the way to Amazon not read: Nexus could not save them',
} as const
export type FbaNotRead = keyof typeof FBA_NOT_READ_WORDS
export const isFbaNotRead = (v: unknown): v is FbaNotRead => typeof v === 'string' && Object.hasOwn(FBA_NOT_READ_WORDS, v)

export type FbaSkipCode = 'AMAZON_NOT_READ' | 'INBOUND_STALE' | 'NO_CASE_SIZE'
export const FBA_SKIP_WORDS: Record<FbaSkipCode, string> = {
  AMAZON_NOT_READ: 'Amazon number not read', // the row's skip carries the reason's own words (FBA_NOT_READ_WORDS)
  INBOUND_STALE: 'Amazon’s inbound numbers for this SKU are older than 48 h, so our send quantity is not worked out',
  NO_CASE_SIZE: 'Case only is set, but this SKU has no sealed case free at the From warehouse',
}
export type FbaFlagCode = 'SOLD_FBA_AND_FBM' | 'NO_AMAZON_SALES'
export const FBA_FLAG_WORDS: Record<FbaFlagCode, string> = {
  SOLD_FBA_AND_FBM: 'Sold both FBA and FBM on Amazon: every Amazon unit counts in the speed, so FBA may be sent too much',
  NO_AMAZON_SALES: 'No Amazon sales in the speed window: no cover and no need',
}
/** What made the send quantity smaller than the need. */
export type FbaLimit = 'WAREHOUSE' | 'CASES' | null

export interface FbaSendQtyInput {
  fbaAvailable: number
  /** Amazon's shipped + receiving (fresh rows only). */
  amazonInTransit: number
  /** True when Amazon's inbound rows for the SKU are older than 48 h. */
  amazonInTransitStale: boolean
  /** The last Amazon FBA stock read gave this product no number to trust: nothing is sent on the stored one. */
  amazonNotRead?: FbaNotRead | null
  /** Units Nexus marked shipped in plans Amazon has not started receiving. */
  markedShipped: number
  inOpenPlans: number
  inDrafts: number
  /** Amazon units a day over the pool's markets. */
  speed: number
  /** Own channels (not Amazon) a day, for the keep-back. */
  ownChannelsPerDay: number
  fromAvailable: number
  /** Units in open drafts from the From warehouse (any market). */
  inOpenDraftsFromHere: number
  freeSealed: readonly CaseCount[]
  soldFbaAndFbm: boolean
  settings: FbaSendSettings
  /**
   * FB-8: where the speed came from (fba-send-demand.ts `fbaDemand`). When given, its `fbaDailyDemand` IS the speed v
   * (forecast or season × OOS-corrected average, × FBA share) and the result carries it as `basis`. Absent → `speed`
   * as given, no `basis` (the old flat average; back-compat).
   */
  demand?: FbaDemandBasis | null
}

export interface FbaSendQtyResult {
  fbaAvailable: number
  fbaInTransit: number
  fbaInTransitStale: boolean
  inOpenPlans: number
  inDrafts: number
  inOpenPlansOrDrafts: number
  speed: number
  fbaCover: number | null
  band: FbaBand | null
  need: number
  keepBack: number
  warehouseFree: number
  /** "Ours": the send quantity; null when the SKU is skipped. */
  ours: FbaPack | null
  limitedBy: FbaLimit
  skip: { code: FbaSkipCode; words: string } | null
  /** Set only when the last Amazon FBA stock read gave this product no number to trust. */
  amazonNotRead?: FbaNotRead
  flags: Array<{ code: FbaFlagCode; words: string }>
  /** Each number in words, in order (the F04 calculator reads these). */
  steps: string[]
  /** FB-8: the speed's basis (method, forecast time, OOS days, FBA share, words); only when the input carried one. */
  basis?: FbaDemandBasis
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))

/** The send quantity of one SKU and every number behind it. */
export function fbaSendQty(i: FbaSendQtyInput): FbaSendQtyResult {
  const s = i.settings
  const v = speedOf(i.demand ? i.demand.fbaDailyDemand : i.speed)
  const available = units(i.fbaAvailable)
  const inTransit = fbaInTransit({ amazonUnits: i.amazonInTransit, markedShipped: i.markedShipped })
  const inOpenPlans = units(i.inOpenPlans)
  const inDrafts = units(i.inDrafts)
  const planned = inOpenPlans + inDrafts
  const cover = fbaCover({ available, inTransit, speed: v })
  const need = fbaNeed({ speed: v, available, inTransit, inPlansOrDrafts: planned, settings: s })
  const keepBack = fbaKeepBack({ ownChannelsPerDay: i.ownChannelsPerDay, keepBackDays: s.keepBackDays })
  const warehouseFree = fbaWarehouseFree({ fromAvailable: i.fromAvailable, inOpenDraftsFromHere: i.inOpenDraftsFromHere, keepBack })

  const flags: FbaSendQtyResult['flags'] = []
  // With a basis whose FBA share came from FBA/FBM order lines, the FBM part is already out of the speed.
  if (i.soldFbaAndFbm && !(i.demand && i.demand.fbaShareFrom === 'ORDERS')) flags.push({ code: 'SOLD_FBA_AND_FBM', words: FBA_FLAG_WORDS.SOLD_FBA_AND_FBM })
  if (v === 0) flags.push({ code: 'NO_AMAZON_SALES', words: FBA_FLAG_WORDS.NO_AMAZON_SALES })

  const days = fbaTargetDays(s)
  const steps = [
    ...(i.demand ? [`Speed = ${fmt(v)} a day: ${i.demand.words}`] : []),
    `FBA in transit = max(Amazon ${units(i.amazonInTransit)}, marked shipped ${units(i.markedShipped)}) = ${inTransit}`,
    `FBA cover = floor((${available} + ${inTransit}) ÷ ${fmt(v)}) = ${cover === null ? '—' : `${cover} d`}`,
    `Need = max(0, ceil(${fmt(v)} × (${s.daysToAmazon} + ${s.safetyDays} + ${s.targetCoverDays} = ${days} d)) − ${available} − ${inTransit} − ${planned}) = ${need}`,
    `Warehouse free = ${units(i.fromAvailable)} − ${units(i.inOpenDraftsFromHere)} in drafts − ${keepBack} kept back (${fmt(speedOf(i.ownChannelsPerDay))} a day × ${s.keepBackDays} d) = ${warehouseFree}`,
  ]
  const base = {
    fbaAvailable: available, fbaInTransit: inTransit, fbaInTransitStale: i.amazonInTransitStale, inOpenPlans, inDrafts,
    inOpenPlansOrDrafts: planned, speed: v, fbaCover: cover, band: fbaBand(cover, s), need, keepBack, warehouseFree, flags,
    ...(i.demand ? { basis: i.demand } : {}), ...(i.amazonNotRead ? { amazonNotRead: i.amazonNotRead } : {}),
  }

  if (i.amazonNotRead) {
    const words = FBA_NOT_READ_WORDS[i.amazonNotRead]
    steps.push(`Skipped: ${words}`)
    return { ...base, ours: null, limitedBy: null, skip: { code: 'AMAZON_NOT_READ', words }, steps }
  }
  if (i.amazonInTransitStale) {
    steps.push(`Skipped: ${FBA_SKIP_WORDS.INBOUND_STALE}`)
    return { ...base, ours: null, limitedBy: null, skip: { code: 'INBOUND_STALE', words: FBA_SKIP_WORDS.INBOUND_STALE }, steps }
  }
  if (s.packMode === 'CASE_ONLY' && need > 0 && usable(i.freeSealed).length === 0) {
    steps.push(`Skipped: ${FBA_SKIP_WORDS.NO_CASE_SIZE}`)
    return { ...base, ours: null, limitedBy: null, skip: { code: 'NO_CASE_SIZE', words: FBA_SKIP_WORDS.NO_CASE_SIZE }, steps }
  }
  const ours = fbaPack({ need, cap: warehouseFree, freeSealed: i.freeSealed, packMode: s.packMode, rounding: s.rounding })
  const limitedBy: FbaLimit = ours.units >= need ? null : warehouseFree < need ? 'WAREHOUSE' : 'CASES'
  const packWords = ours.cases.map((c) => `${c.cases} × ${c.unitsPerCase}`).concat(ours.looseUnits > 0 ? [`${ours.looseUnits} loose`] : [])
  steps.push(`Send qty = ${ours.units}${packWords.length ? ` (${packWords.join(' + ')})` : ''}${limitedBy === 'WAREHOUSE' ? ', capped by the warehouse' : limitedBy === 'CASES' ? ', whole cases only' : ''}`)
  return { ...base, ours, limitedBy, skip: null, steps }
}
