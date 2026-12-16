/**
 * FBA v3 FB-9 — the carton and pallet builder: how many boxes a send is, what each weighs, and how they stack on pallets.
 * Pure: no I/O, no clock. Boards F51 (Cartons), F52 (Pack & weigh), F40 (SKU window, case pack), F35 (the codes only).
 *
 * Amazon's rules as read here (notes/B-amazon-api.md §3, C-benchmark.md; re-check `boxRequirements` per packing option):
 *   - Box: every side ≤ 63.5 cm and ≤ 23 kg (a box of ONE unit may be bigger: Amazon allows a single oversize unit, so a
 *     1-unit case over a limit is a non-blocking problem). A box over 15 kg is "Heavy" (label on top and sides).
 *   - Case pack: Amazon has no template object; a case pack is a one-SKU box × the number of identical boxes. Nexus keeps
 *     the template (units, cm, kg) on ProductCaseSize. In ONE plan a SKU is either case-packed or individual units, so a
 *     SKU is declared CASE_PACK only when it ships as whole identical cases with no loose units AND as ≥ 5 identical
 *     boxes (the "Amazon-optimised split" needs ≥ 5 identical cartons per item; fewer = a hint, never a blocker). Any
 *     other SKU is declared INDIVIDUAL — its sealed cases still travel as their own one-SKU boxes (never opened), and
 *     its loose units go into mixed boxes.
 *   - Mixed boxes: the loose units, packed first-fit decreasing (heaviest unit first, then the biggest), a box closes at
 *     its weight cap (≤ 23 kg incl. the empty box) or at MIXED_BOX_FILL of its volume. SKUs of different packing groups
 *     never share a box (Amazon decides the groups; without them every SKU may share).
 *   - Pallets: EPAL 1200 × 800, ≤ 500 kg incl. the pallet, ≤ 180 cm high incl. the deck. Stacking here is simple and
 *     conservative: boxes stand on their stored L × W (never tipped), tallest first, in flat layers; a layer is shelf
 *     packed in rows along the 120 cm side (each box turned 90° when that fits better, no overhang), its height is its
 *     tallest box. A layer that would break 500 kg or 180 cm starts the next pallet. Real pallets fit at least this many
 *     boxes, so the count never under-promises. Pallets are a capacity count: Amazon splits shipments at Placement and a
 *     pallet per shipment is rebuilt from these boxes then.
 *
 * Problems are CODES only (the exception engine FB-13 words them): NO_TEMPLATE, OVERSIZE, OVERWEIGHT, WEIGHT_UNVERIFIED.
 */
import { AMAZON_EU_BOX } from './stock-cases.js'
import { MIXED_BOX_DEFAULT, MIXED_BOX_FILL, type FbaMixedBox } from './fba-send.js'

/** Amazon EU box limits as the builder uses them; "Heavy" label above `heavyOverKg`. */
export const FBA_BOX_RULES = { maxSideCm: AMAZON_EU_BOX.maxSideCm, maxKg: AMAZON_EU_BOX.maxKg, heavyOverKg: 15 } as const
/** The fewest identical case boxes of one SKU that Amazon counts for its optimised (no-fee) split. */
export const FBA_CASE_PACK_MIN_BOXES = 5
/** EPAL pallet: base 120 × 80 cm; ≤ 500 kg and ≤ 180 cm high, both including the pallet itself (deck ~15 cm, 22 kg). */
export const FBA_PALLET = { lengthCm: 120, widthCm: 80, maxKg: 500, maxHeightCm: 180, deckHeightCm: 15, tareKg: 22 } as const
export type FbaPalletSpec = { lengthCm: number; widthCm: number; maxKg: number; maxHeightCm: number; deckHeightCm: number; tareKg: number }

/** A SKU's case-pack template (ProductCaseSize with fbaTemplate, or its one complete case size). cm and kg. */
export interface CartonTemplate {
  unitsPerCase: number
  lengthCm: number
  widthCm: number
  heightCm: number
  /** One full case. */
  weightKg: number
  /** A real case was weighed (ProductCaseSize.weightVerifiedAt set). */
  weightVerified: boolean
}

export interface CartonSkuInput {
  productId: string
  sku: string
  /** Units to send (whole, ≥ 0; anything else counts as 0). */
  units: number
  template: CartonTemplate | null
  /** One unit's size; null = unknown (with a template: the case volume ÷ units per case). */
  unit?: { lengthCm: number; widthCm: number; heightCm: number } | null
  /** One unit's weight; null = unknown (with a template: the case weight ÷ units per case). */
  unitWeightKg?: number | null
  /** Amazon's packing group; units of different groups never share a mixed box. Absent = one group for all. */
  packingGroupId?: string | null
}

export interface CartonOptions {
  /** The box loose units go in (MIXED_BOX_DEFAULT). Its weight cap never goes above 23 kg. */
  mixedBox?: FbaMixedBox
  pallet?: Partial<FbaPalletSpec>
}

export type CartonProblemCode = 'NO_TEMPLATE' | 'OVERSIZE' | 'OVERWEIGHT' | 'WEIGHT_UNVERIFIED'
export interface CartonProblem {
  code: CartonProblemCode
  productId: string | null
  sku: string | null
  /** The boxes it concerns (numbers in `boxes`); [] = the SKU's units, not a box. */
  boxNos: number[]
  /** Units that could not be boxed because of it (0 = they were boxed). */
  units: number
  /** 'box' = an Amazon box limit; 'unit' = one unit does not fit the mixed box; 'pallet' = a box does not fit a pallet. */
  scope: 'box' | 'unit' | 'pallet' | 'sku'
  blocking: boolean
}

export interface CartonBoxLine { productId: string; sku: string; units: number }
export interface CartonBox {
  /** 1-based, case boxes first (in SKU order), then mixed boxes. */
  no: number
  kind: 'case' | 'mixed'
  packingGroupId: string | null
  lines: CartonBoxLine[]
  lengthCm: number
  widthCm: number
  heightCm: number
  weightKg: number
  volumeM3: number
  /** > 15 kg: "Heavy" label on top and sides. */
  heavy: boolean
  overSide: boolean
  overWeight: boolean
  /** How the box goes to Amazon: a case pack line (identical boxes) or a box of individual units. */
  declareAs: 'CASE_PACK' | 'INDIVIDUAL'
}

export interface CartonSkuPlan {
  productId: string
  sku: string
  units: number
  /** The template's units per case; null = no template. */
  unitsPerCase: number | null
  wholeCases: number
  /** Units that go to mixed boxes. */
  loose: number
  /** Loose units that could not be boxed (no unit data, a unit too big). */
  unboxed: number
  declareAs: 'CASE_PACK' | 'INDIVIDUAL'
  /** ≥ 5 identical case boxes: Amazon's optimised split applies (a hint, F51). */
  optimisedSplit: boolean
  weightVerified: boolean | null
}

export interface CartonPallet { no: number; boxNos: number[]; kg: number; heightCm: number; layers: number }

export interface CartonPlan {
  boxes: CartonBox[]
  skus: CartonSkuPlan[]
  totals: {
    units: number
    boxes: number
    caseBoxes: number
    mixedBoxes: number
    kg: number
    m3: number
    heavyBoxes: number
    overLimitBoxes: number
    unboxedUnits: number
  }
  pallets: { count: number; kg: number; maxHeightCm: number; boxesOnPallets: number; list: CartonPallet[] }
  problems: CartonProblem[]
}

/* ── helpers ──────────────────────────────────────────────────────────────────────────────────── */

const grams = (kg: number) => Math.round(kg * 1000)
const kgOf = (g: number) => Math.round(g / 10) / 100
const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
const sorted3 = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y)
const m3Of = (l: number, w: number, h: number) => (l * w * h) / 1_000_000

/** A template the builder can use: whole units per case ≥ 1 and every size and the weight above 0. */
export function usableTemplate(t: CartonTemplate | null | undefined): t is CartonTemplate {
  return !!t && Number.isInteger(t.unitsPerCase) && t.unitsPerCase >= 1
    && positive(t.lengthCm) && positive(t.widthCm) && positive(t.heightCm) && positive(t.weightKg)
}

/* ── boxes ────────────────────────────────────────────────────────────────────────────────────── */

interface Loose { sku: CartonSkuInput; group: string | null; units: number; g: number; v: number; order: number }
interface OpenBox { group: string | null; usedG: number; usedV: number; items: Map<string, CartonBoxLine> }

export function buildCartons(input: ReadonlyArray<CartonSkuInput>, options: CartonOptions = {}): CartonPlan {
  const mixedBox = options.mixedBox ?? MIXED_BOX_DEFAULT
  const pallet: FbaPalletSpec = { ...FBA_PALLET, ...(options.pallet ?? {}) }
  const problems: CartonProblem[] = []
  const boxes: CartonBox[] = []
  const skus: CartonSkuPlan[] = []
  const loose: Loose[] = []
  const unboxedOf = new Map<string, number>()
  const skuPlanOf = new Map<string, CartonSkuPlan>()

  const mixedSides = sorted3(mixedBox.lengthCm, mixedBox.widthCm, mixedBox.heightCm)
  const capG = Math.max(0, grams(Math.min(mixedBox.maxKg, FBA_BOX_RULES.maxKg)) - grams(mixedBox.emptyKg))
  const capV = mixedBox.lengthCm * mixedBox.widthCm * mixedBox.heightCm * MIXED_BOX_FILL

  input.forEach((sku, order) => {
    const units = Number.isInteger(sku.units) && sku.units > 0 ? sku.units : 0
    const template = usableTemplate(sku.template) ? sku.template : null
    const group = sku.packingGroupId ?? null
    const wholeCases = template ? Math.floor(units / template.unitsPerCase) : 0
    const left = units - wholeCases * (template?.unitsPerCase ?? 0)
    const optimisedSplit = wholeCases >= FBA_CASE_PACK_MIN_BOXES
    const declareAs: CartonSkuPlan['declareAs'] = optimisedSplit && left === 0 ? 'CASE_PACK' : 'INDIVIDUAL'
    const plan: CartonSkuPlan = {
      productId: sku.productId, sku: sku.sku, units, unitsPerCase: template?.unitsPerCase ?? null, wholeCases, loose: left,
      unboxed: 0, declareAs, optimisedSplit, weightVerified: template ? template.weightVerified === true : null,
    }
    skus.push(plan)
    skuPlanOf.set(sku.productId, plan)
    if (units === 0) return

    if (template && wholeCases > 0) {
      const sides = [template.lengthCm, template.widthCm, template.heightCm]
      const overSide = sides.some((side) => side > FBA_BOX_RULES.maxSideCm)
      const overWeight = template.weightKg > FBA_BOX_RULES.maxKg
      const first = boxes.length + 1
      for (let k = 0; k < wholeCases; k++) {
        boxes.push({
          no: boxes.length + 1, kind: 'case', packingGroupId: group,
          lines: [{ productId: sku.productId, sku: sku.sku, units: template.unitsPerCase }],
          lengthCm: template.lengthCm, widthCm: template.widthCm, heightCm: template.heightCm, weightKg: round(template.weightKg, 2),
          volumeM3: round(m3Of(template.lengthCm, template.widthCm, template.heightCm), 4),
          heavy: template.weightKg > FBA_BOX_RULES.heavyOverKg, overSide, overWeight, declareAs,
        })
      }
      const boxNos = Array.from({ length: wholeCases }, (_, k) => first + k)
      // One unit alone in a box may be bigger or heavier (Amazon): a warning then, never a blocker.
      const single = template.unitsPerCase === 1
      if (overSide) problems.push({ code: 'OVERSIZE', productId: sku.productId, sku: sku.sku, boxNos, units: 0, scope: 'box', blocking: !single })
      if (overWeight) problems.push({ code: 'OVERWEIGHT', productId: sku.productId, sku: sku.sku, boxNos, units: 0, scope: 'box', blocking: !single })
      if (!template.weightVerified) problems.push({ code: 'WEIGHT_UNVERIFIED', productId: sku.productId, sku: sku.sku, boxNos, units: 0, scope: 'sku', blocking: false })
    }

    if (left === 0) {
      if (!template) problems.push({ code: 'NO_TEMPLATE', productId: sku.productId, sku: sku.sku, boxNos: [], units: 0, scope: 'sku', blocking: false })
      return
    }
    // One loose unit: its own data, else the template's share of the case.
    const unitKg = positive(sku.unitWeightKg) ? sku.unitWeightKg : template ? template.weightKg / template.unitsPerCase : null
    const unitDims = sku.unit && positive(sku.unit.lengthCm) && positive(sku.unit.widthCm) && positive(sku.unit.heightCm) ? sku.unit : null
    const unitV = unitDims ? unitDims.lengthCm * unitDims.widthCm * unitDims.heightCm
      : template ? (template.lengthCm * template.widthCm * template.heightCm) / template.unitsPerCase : null
    const refuse = (code: CartonProblemCode, scope: CartonProblem['scope']) => {
      plan.unboxed = left
      unboxedOf.set(sku.productId, left)
      problems.push({ code, productId: sku.productId, sku: sku.sku, boxNos: [], units: left, scope, blocking: true })
    }
    if (!template && (unitKg === null || unitV === null)) return refuse('NO_TEMPLATE', 'sku')
    if (!template) problems.push({ code: 'NO_TEMPLATE', productId: sku.productId, sku: sku.sku, boxNos: [], units: 0, scope: 'sku', blocking: false })
    const g = Math.max(1, grams(unitKg!))
    const v = unitV!
    if (unitDims && sorted3(unitDims.lengthCm, unitDims.widthCm, unitDims.heightCm).some((side, i) => side > mixedSides[i])) return refuse('OVERSIZE', 'unit')
    if (v > capV) return refuse('OVERSIZE', 'unit')
    if (g > capG) return refuse('OVERWEIGHT', 'unit')
    loose.push({ sku, group, units: left, g, v, order })
  })

  // Mixed boxes, first-fit decreasing: heaviest unit first, then the biggest, then SKU order (deterministic).
  loose.sort((a, b) => b.g - a.g || b.v - a.v || a.order - b.order)
  const open: OpenBox[] = []
  const EPS = 1e-9
  for (const entry of loose) {
    let left = entry.units
    const room = (box: OpenBox) => Math.max(0, Math.min(
      Math.floor((capG - box.usedG) / entry.g),
      Math.floor((capV - box.usedV) / entry.v + EPS),
    ))
    const put = (box: OpenBox, n: number) => {
      box.usedG += n * entry.g
      box.usedV += n * entry.v
      const line = box.items.get(entry.sku.productId)
      if (line) line.units += n
      else box.items.set(entry.sku.productId, { productId: entry.sku.productId, sku: entry.sku.sku, units: n })
      left -= n
    }
    for (const box of open) {
      if (left === 0) break
      if (box.group !== entry.group) continue
      const n = Math.min(left, room(box))
      if (n > 0) put(box, n)
    }
    while (left > 0) {
      const box: OpenBox = { group: entry.group, usedG: 0, usedV: 0, items: new Map() }
      open.push(box)
      put(box, Math.min(left, room(box)))
    }
  }
  const mixedOverSide = [mixedBox.lengthCm, mixedBox.widthCm, mixedBox.heightCm].some((side) => side > FBA_BOX_RULES.maxSideCm)
  const mixedNos: number[] = []
  for (const box of open) {
    const weightKg = kgOf(grams(mixedBox.emptyKg) + box.usedG)
    const no = boxes.length + 1
    mixedNos.push(no)
    boxes.push({
      no, kind: 'mixed', packingGroupId: box.group, lines: [...box.items.values()],
      lengthCm: mixedBox.lengthCm, widthCm: mixedBox.widthCm, heightCm: mixedBox.heightCm, weightKg,
      volumeM3: round(m3Of(mixedBox.lengthCm, mixedBox.widthCm, mixedBox.heightCm), 4),
      heavy: weightKg > FBA_BOX_RULES.heavyOverKg, overSide: mixedOverSide, overWeight: weightKg > FBA_BOX_RULES.maxKg, declareAs: 'INDIVIDUAL',
    })
  }
  if (mixedOverSide && mixedNos.length) problems.push({ code: 'OVERSIZE', productId: null, sku: null, boxNos: mixedNos, units: 0, scope: 'box', blocking: true })

  const pallets = stackPallets(boxes, pallet, problems)
  const sumG = boxes.reduce((n, b) => n + grams(b.weightKg), 0)
  return {
    boxes,
    skus,
    totals: {
      units: skus.reduce((n, s) => n + s.units, 0),
      boxes: boxes.length,
      caseBoxes: boxes.filter((b) => b.kind === 'case').length,
      mixedBoxes: boxes.filter((b) => b.kind === 'mixed').length,
      kg: kgOf(sumG),
      m3: round(boxes.reduce((n, b) => n + m3Of(b.lengthCm, b.widthCm, b.heightCm), 0), 3),
      heavyBoxes: boxes.filter((b) => b.heavy).length,
      overLimitBoxes: boxes.filter((b) => b.overSide || b.overWeight).length,
      unboxedUnits: [...unboxedOf.values()].reduce((n, u) => n + u, 0),
    },
    pallets,
    problems,
  }
}

/* ── pallets ──────────────────────────────────────────────────────────────────────────────────── */

interface Row { used: number; depth: number }

/** Can a box of base a × b go into this layer's rows (along = the pallet's long side)? Places it when so. */
function placeInLayer(rows: Row[], a: number, b: number, along: number, across: number, preferDeep: boolean): boolean {
  const turns: Array<[number, number]> = a === b ? [[a, b]] : [[a, b], [b, a]]
  for (const row of rows) {
    for (const [x, y] of turns) {
      if (row.used + x <= along && y <= row.depth) { row.used += x; return true }
    }
  }
  const usedDepth = rows.reduce((n, r) => n + r.depth, 0)
  // A new row: the shallow turn first (more rows fit), or the deep one (more boxes per row); the caller tries both.
  const order = [...turns].sort((p, q) => (preferDeep ? q[1] - p[1] : p[1] - q[1]))
  for (const [x, y] of order) {
    if (x <= along && usedDepth + y <= across) { rows.push({ used: x, depth: y }); return true }
  }
  return false
}

function stackPallets(boxes: CartonBox[], spec: FbaPalletSpec, problems: CartonProblem[]): CartonPlan['pallets'] {
  const along = Math.max(spec.lengthCm, spec.widthCm)
  const across = Math.min(spec.lengthCm, spec.widthCm)
  const maxStack = spec.maxHeightCm - spec.deckHeightCm
  const maxG = grams(spec.maxKg) - grams(spec.tareKg)
  const fits = (b: CartonBox) => {
    const [s, l] = [Math.min(b.lengthCm, b.widthCm), Math.max(b.lengthCm, b.widthCm)]
    return s <= across && l <= along && b.heightCm <= maxStack && grams(b.weightKg) <= maxG
  }
  const misfits = boxes.filter((b) => !fits(b))
  if (misfits.length) {
    problems.push({ code: 'OVERSIZE', productId: null, sku: null, boxNos: misfits.map((b) => b.no), units: 0, scope: 'pallet', blocking: false })
  }
  // Tallest first, then the biggest base, then the box number.
  let left = boxes.filter(fits).sort((a, b) => b.heightCm - a.heightCm || b.lengthCm * b.widthCm - a.lengthCm * a.widthCm || a.no - b.no)
  const list: CartonPallet[] = []
  while (left.length > 0) {
    let usedG = 0
    let usedH = 0
    let layers = 0
    const on: number[] = []
    for (;;) {
      // One layer, two ways of opening rows; keep the one that takes more boxes.
      const tryLayer = (preferDeep: boolean) => {
        const rows: Row[] = []
        const taken: CartonBox[] = []
        let g = 0
        let h = 0
        for (const box of left) {
          if (usedH + Math.max(h, box.heightCm) > maxStack) continue
          if (usedG + g + grams(box.weightKg) > maxG) continue
          if (placeInLayer(rows, box.lengthCm, box.widthCm, along, across, preferDeep)) {
            taken.push(box)
            g += grams(box.weightKg)
            h = Math.max(h, box.heightCm)
          }
        }
        return { taken, g, h }
      }
      const a = tryLayer(false)
      const b = tryLayer(true)
      const layer = b.taken.length > a.taken.length ? b : a
      if (layer.taken.length === 0) break
      const ids = new Set(layer.taken.map((box) => box.no))
      left = left.filter((box) => !ids.has(box.no))
      on.push(...layer.taken.map((box) => box.no))
      usedG += layer.g
      usedH += layer.h
      layers += 1
      if (left.length === 0) break
    }
    if (on.length === 0) break // cannot happen: every box left fits an empty pallet
    list.push({ no: list.length + 1, boxNos: on.sort((x, y) => x - y), kg: kgOf(usedG + grams(spec.tareKg)), heightCm: round(usedH + spec.deckHeightCm, 1), layers })
  }
  return {
    count: list.length,
    kg: kgOf(list.reduce((n, p) => n + grams(p.kg), 0)),
    maxHeightCm: list.reduce((n, p) => Math.max(n, p.heightCm), 0),
    boxesOnPallets: list.reduce((n, p) => n + p.boxNos.length, 0),
    list,
  }
}

/** The short summary a proposal card shows: boxes and kg (F51 "15 boxes · 177 kg"), plus the problem codes. */
export interface CartonSummary {
  boxes: number
  kg: number
  m3: number
  heavyBoxes: number
  pallets: number
  problems: CartonProblemCode[]
  blocking: boolean
}
export function cartonSummary(plan: CartonPlan): CartonSummary {
  return {
    boxes: plan.totals.boxes, kg: plan.totals.kg, m3: plan.totals.m3, heavyBoxes: plan.totals.heavyBoxes, pallets: plan.pallets.count,
    problems: [...new Set(plan.problems.map((p) => p.code))],
    blocking: plan.problems.some((p) => p.blocking),
  }
}
