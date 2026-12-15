/**
 * FBA v3 FB-15 — the packing station's rules (boards design/fba-v3/F52 Pack & weigh, F52 phone, F53 Placement, F57).
 * Pure: no I/O, no clock. The API (apps/api services/fba-inbound/packing.service.ts) reads the boxes and the plan and
 * hands them in; the web shows the same words.
 *
 *   states       OPEN (being packed, locked to one person) → PACKED (closed) → WEIGHED (closed, size + weight) → SENT
 *                (Amazon has it as it is) → CHANGED (changed after it was sent: Amazon needs the boxes again).
 *   limits       FBA_BOX_RULES (fba-cartons): a side over 63.5 cm or over 23 kg is refused with words (a box of ONE unit
 *                may be bigger: Amazon allows a single oversize unit); over 15 kg = Heavy (label on top and sides).
 *   plan         the plan's boxes (`plan.packing.groups[].boxes`, FbaBoxPlan × quantity) numbered 1…n: the template a
 *                real box starts from, and what "Not in box 9: … belongs in boxes 1–4" reads.
 *   payload      setPackingInformation's packageGroupings from the REAL boxes, one Amazon box per real box. Box content
 *                source: API (default) → BOX_CONTENT_PROVIDED with the items; BARCODE_2D → BARCODE_2D (no items: the 2D
 *                barcode on the box carries them); MANUAL → MANUAL_PROCESS (Amazon counts by hand, a fee per unit) — never
 *                silent: it is the MANUAL_BOX_COUNT exception. A typed or template weight is WEIGHT_UNVERIFIED.
 *   preview      after placement: what changes per box between the real boxes and the boxes Amazon placed (a read).
 */
import { FBA_BOX_RULES } from './fba-cartons.js'
import type { FbaBoxPlan, FbaPackingSnapshot, FbaPlanBoxRow } from './fba-send.js'

/* ── words ────────────────────────────────────────────────────────────────────────────────────── */

export const FBA_PACKED_BOX_STATES = ['OPEN', 'PACKED', 'WEIGHED', 'SENT', 'CHANGED'] as const
export type FbaPackedBoxState = (typeof FBA_PACKED_BOX_STATES)[number]
export const isFbaPackedBoxState = (v: unknown): v is FbaPackedBoxState => typeof v === 'string' && (FBA_PACKED_BOX_STATES as readonly string[]).includes(v)
/** The box list's State column (F52). */
export const FBA_PACKED_BOX_STATE_WORDS: Readonly<Record<FbaPackedBoxState, string>> = Object.freeze({
  OPEN: 'Packing now', PACKED: 'Packed', WEIGHED: 'Weighed', SENT: 'Sent to Amazon', CHANGED: 'Changed since sent',
})

export const FBA_WEIGHT_SOURCES = ['SCALE', 'TYPED', 'TEMPLATE'] as const
export type FbaWeightSource = (typeof FBA_WEIGHT_SOURCES)[number]
export const isFbaWeightSource = (v: unknown): v is FbaWeightSource => typeof v === 'string' && (FBA_WEIGHT_SOURCES as readonly string[]).includes(v)

/** How box contents reach Amazon. API and BARCODE_2D come from FBA Settings (FbaMarketSetting.boxContentMode); MANUAL
 *  is a person's choice for one send and always the MANUAL_BOX_COUNT exception. */
export const FBA_PACKING_CONTENT_MODES = ['API', 'BARCODE_2D', 'MANUAL'] as const
export type FbaPackingContentMode = (typeof FBA_PACKING_CONTENT_MODES)[number]
export const FBA_PACKING_CONTENT_SOURCE: Readonly<Record<FbaPackingContentMode, FbaBoxContentSource>> = Object.freeze({
  API: 'BOX_CONTENT_PROVIDED', BARCODE_2D: 'BARCODE_2D', MANUAL: 'MANUAL_PROCESS',
})
export const FBA_PACKING_CONTENT_WORDS: Readonly<Record<FbaPackingContentMode, string>> = Object.freeze({
  API: 'Box content by API', BARCODE_2D: '2D barcode on each box', MANUAL: 'Counted by hand at Amazon (a fee per unit)',
})

/** A weighed box more than this share off the plan's weight is a difference row (F52 design note: "> 5 %"). */
export const FBA_PACKING_WEIGHT_TOLERANCE = 0.05

/* ── shapes ───────────────────────────────────────────────────────────────────────────────────── */

/** One SKU in a box (`FbaPackedBox.contents`). */
export interface FbaPackedBoxItem {
  productId: string
  /** The Nexus SKU. */
  sku: string
  /** The Amazon seller SKU in the plan's market; null = no listing there (the box cannot go to Amazon). */
  msku: string | null
  fnsku: string | null
  units: number
}

/** A real box as the rules need it (the API maps its row to this). */
export interface FbaPackedBoxFacts {
  boxNumber: number
  packingGroupId: string | null
  contents: FbaPackedBoxItem[]
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  weightKg: number | null
  weightSource: FbaWeightSource | null
  weightVerified: boolean
  state: FbaPackedBoxState
  /** When it was closed (ISO); null = open. */
  packedAt: string | null
}

/** One box of the plan, numbered (FbaBoxPlan × its quantity). */
export interface FbaPlannedBox {
  boxNumber: number
  packingGroupId: string | null
  kind: FbaBoxPlan['kind']
  lengthCm: number
  widthCm: number
  heightCm: number
  weightKg: number
  items: Array<{ productId: string; msku: string; quantity: number }>
}

/** A plan line as the payload needs it. */
export interface FbaPackingLine {
  productId: string
  sku: string
  msku: string | null
  quantity: number
  prepOwner: string | null
  labelOwner: string | null
}

export type FbaBoxContentSource = 'BOX_CONTENT_PROVIDED' | 'MANUAL_PROCESS' | 'BARCODE_2D'
export type FbaPackingOwner = 'AMAZON' | 'SELLER' | 'NONE'
/** Amazon's BoxInput (fulfillmentInbound 2024-03-20), as apps/api's client takes it. */
export interface FbaPackingBoxInput {
  contentInformationSource: FbaBoxContentSource
  dimensions: { unitOfMeasurement: 'CM'; length: number; width: number; height: number }
  weight: { unit: 'KG'; value: number }
  quantity: number
  items?: Array<{ msku: string; quantity: number; prepOwner: FbaPackingOwner; labelOwner: FbaPackingOwner }>
}
export interface FbaPackingPayload {
  packageGroupings: Array<{ packingGroupId: string; boxes: FbaPackingBoxInput[] }>
}

export type FbaPackingProblemCode =
  | 'NO_BOXES' | 'OPEN' | 'EMPTY' | 'NO_SIZE' | 'NO_WEIGHT' | 'OVERSIZE' | 'OVERWEIGHT' | 'NO_GROUP' | 'NO_MSKU'
  | 'WRONG_GROUP' | 'GROUP_MISMATCH' | 'OVER_PLAN'
/** A must-fix (F52 "Must fix … blocks Send"): the send is refused while any is left. */
export interface FbaPackingProblem {
  code: FbaPackingProblemCode
  /** null = the whole send. */
  boxNumber: number | null
  words: string
}

/* ── small helpers ────────────────────────────────────────────────────────────────────────────── */

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places
const kg = (n: number) => `${round(n, 2)} kg`
const cm = (n: number) => `${round(n, 1)}`
export const unitsIn = (box: Pick<FbaPackedBoxFacts, 'contents'>) => box.contents.reduce((sum, item) => sum + item.units, 0)
export const isHeavyBox = (weightKg: number | null | undefined): boolean => typeof weightKg === 'number' && weightKg > FBA_BOX_RULES.heavyOverKg
const owner = (v: string | null): FbaPackingOwner => (v === 'AMAZON' || v === 'SELLER' || v === 'NONE' ? v : 'SELLER')

/** "1–4", "1–4, 7, 9–10". */
export function boxRanges(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    parts.push(j > i ? `${sorted[i]}–${sorted[j]}` : `${sorted[i]}`)
    i = j
  }
  return parts.join(', ')
}

/* ── limits ───────────────────────────────────────────────────────────────────────────────────── */

/**
 * The refusals for one box's size and weight (63.5 cm a side, 23 kg), with the words a person reads. A box of ONE unit
 * may be bigger (Amazon takes a single oversize unit as it is). Unknown numbers are not checked here.
 */
export function boxLimitProblems(box: {
  boxNumber: number; lengthCm: number | null; widthCm: number | null; heightCm: number | null; weightKg: number | null; units: number
}): FbaPackingProblem[] {
  if (box.units === 1) return []
  const out: FbaPackingProblem[] = []
  const sides = [box.lengthCm, box.widthCm, box.heightCm]
  if (sides.some((s) => typeof s === 'number' && s > FBA_BOX_RULES.maxSideCm)) {
    out.push({
      code: 'OVERSIZE', boxNumber: box.boxNumber,
      words: `Box ${box.boxNumber}: size ${sides.map((s) => (s === null ? '—' : cm(s))).join(' × ')} cm is over ${FBA_BOX_RULES.maxSideCm} cm a side: repack it into a smaller box`,
    })
  }
  if (typeof box.weightKg === 'number' && box.weightKg > FBA_BOX_RULES.maxKg) {
    out.push({
      code: 'OVERWEIGHT', boxNumber: box.boxNumber,
      words: `Box ${box.boxNumber}: ${kg(box.weightKg)} is over ${FBA_BOX_RULES.maxKg} kg: split it into two boxes`,
    })
  }
  return out
}

/* ── the plan's boxes ─────────────────────────────────────────────────────────────────────────── */

/** The plan's boxes numbered 1…n in the order Amazon got them (group by group, each FbaBoxPlan × its quantity). */
export function plannedBoxesOf(packing: Pick<FbaPackingSnapshot, 'groups'> | null | undefined): FbaPlannedBox[] {
  const out: FbaPlannedBox[] = []
  for (const group of packing?.groups ?? []) {
    for (const box of group.boxes ?? []) {
      for (let i = 0; i < Math.max(0, box.quantity); i++) {
        out.push({
          boxNumber: out.length + 1, packingGroupId: box.packingGroupId ?? group.packingGroupId, kind: box.kind,
          lengthCm: box.lengthCm, widthCm: box.widthCm, heightCm: box.heightCm, weightKg: box.weightKg,
          items: box.items.map((item) => ({ ...item })),
        })
      }
    }
  }
  return out
}

/** The planned boxes nobody opened yet, as box rows: the plan's contents, size and kg; nothing weighed, `state` null. */
export function unopenedPlanBoxes(planned: readonly FbaPlannedBox[], opened: ReadonlySet<number>, skuOf: ReadonlyMap<string, string>): FbaPlanBoxRow[] {
  return planned.filter((b) => !opened.has(b.boxNumber)).map((b) => {
    const contents = b.items.map((i) => ({ productId: i.productId, sku: skuOf.get(i.productId) ?? null, msku: i.msku, units: i.quantity }))
    return {
      boxNumber: b.boxNumber, packingGroupId: b.packingGroupId, contents, units: contents.reduce((s, c) => s + c.units, 0),
      planKg: b.weightKg, weighedKg: null, weightVerified: false, lengthCm: b.lengthCm, widthCm: b.widthCm, heightCm: b.heightCm, state: null,
    }
  })
}

/**
 * A scan of a SKU the plan does not put in this box: "Not in box 9: GALE-JKT-GRY-M belongs in boxes 1–4." null = fine
 * (the box is not in the plan, or the plan puts that SKU in it).
 */
export function wrongScanWords(boxNumber: number, productId: string, sku: string, planned: readonly FbaPlannedBox[]): string | null {
  const box = planned.find((b) => b.boxNumber === boxNumber)
  if (!box || box.items.some((item) => item.productId === productId)) return null
  const home = planned.filter((b) => b.items.some((item) => item.productId === productId)).map((b) => b.boxNumber)
  return home.length
    ? `Not in box ${boxNumber}: ${sku} belongs in ${home.length === 1 ? 'box' : 'boxes'} ${boxRanges(home)}`
    : `Not in box ${boxNumber}: the plan has no box for ${sku}`
}

/** F52 "differences from the plan": a weight more than 5 % off, or other units than the plan's box. */
export interface FbaPlanDifference {
  boxNumber: number
  kind: 'WEIGHT' | 'UNITS' | 'HEAVY'
  words: string
}
export function planDifferences(boxes: readonly FbaPackedBoxFacts[], planned: readonly FbaPlannedBox[]): FbaPlanDifference[] {
  const out: FbaPlanDifference[] = []
  for (const box of [...boxes].sort((a, b) => a.boxNumber - b.boxNumber)) {
    const plan = planned.find((p) => p.boxNumber === box.boxNumber)
    if (plan && typeof box.weightKg === 'number' && plan.weightKg > 0 && Math.abs(box.weightKg - plan.weightKg) / plan.weightKg > FBA_PACKING_WEIGHT_TOLERANCE) {
      const delta = round(box.weightKg - plan.weightKg, 2)
      out.push({ boxNumber: box.boxNumber, kind: 'WEIGHT', words: `Box ${box.boxNumber} weighed ${kg(box.weightKg)} (plan ${kg(plan.weightKg)}, ${delta > 0 ? '+' : '−'}${kg(Math.abs(delta))})` })
    }
    if (isHeavyBox(box.weightKg) && !isHeavyBox(plan?.weightKg)) {
      out.push({ boxNumber: box.boxNumber, kind: 'HEAVY', words: `Box ${box.boxNumber} is over ${FBA_BOX_RULES.heavyOverKg} kg: Heavy label added to the print run` })
    }
    if (plan && box.packedAt) {
      for (const item of plan.items) {
        const real = box.contents.filter((c) => c.productId === item.productId).reduce((s, c) => s + c.units, 0)
        if (real !== item.quantity) out.push({ boxNumber: box.boxNumber, kind: 'UNITS', words: `Box ${box.boxNumber}: ${real} of ${item.quantity} ${item.msku}` })
      }
    }
  }
  return out
}

/** FW-30 — a person accepted one difference of a box: what it said then, who and when. */
export interface FbaDifferenceAccept {
  kind: FbaPlanDifference['kind']
  words: string
  by: string
  at: string
}
/** The stored accepts of a box (`FbaPackedBox.acceptedDifferences`), read defensively. */
export function differenceAcceptsOf(value: unknown): FbaDifferenceAccept[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((v) => {
    const a = (v ?? {}) as Partial<FbaDifferenceAccept>
    return (a.kind === 'WEIGHT' || a.kind === 'UNITS' || a.kind === 'HEAVY') && typeof a.words === 'string' && typeof a.by === 'string' && typeof a.at === 'string'
      ? [{ kind: a.kind, words: a.words, by: a.by, at: a.at }] : []
  })
}
/**
 * The accept that stands for this difference: the same kind with the same words. The words hold the real and the plan's
 * numbers, so an accept never covers another weight or count (the plan changed); a changed box loses its accepts at once.
 */
export const acceptFor = (accepts: readonly FbaDifferenceAccept[], difference: Pick<FbaPlanDifference, 'kind' | 'words'>): FbaDifferenceAccept | null =>
  accepts.find((a) => a.kind === difference.kind && a.words === difference.words) ?? null

/* ── the payload ──────────────────────────────────────────────────────────────────────────────── */

export interface FbaPackingPayloadInput {
  mode: FbaPackingContentMode
  boxes: readonly FbaPackedBoxFacts[]
  lines: readonly FbaPackingLine[]
  /** Amazon's packing groups and their units (`plan.packing.groups`); [] = not read yet. */
  groups: ReadonlyArray<{ packingGroupId: string; items: ReadonlyArray<{ msku: string; quantity: number }> }>
}
export interface FbaPackingPayloadAnswer {
  /** null while a must-fix is left. */
  payload: FbaPackingPayload | null
  mustFix: FbaPackingProblem[]
  /** The exception codes this send raises (FB-13 words them): MANUAL_BOX_COUNT, WEIGHT_UNVERIFIED. */
  exceptions: Array<'MANUAL_BOX_COUNT' | 'WEIGHT_UNVERIFIED'>
  /** SKUs in boxes whose weight was typed or taken from the template (WEIGHT_UNVERIFIED). */
  unverifiedSkus: string[]
  unverifiedBoxes: number[]
  heavyBoxes: number[]
  boxes: number
  units: number
  weightKg: number
  contentSource: FbaBoxContentSource
}

/**
 * setPackingInformation's body from the real boxes, or the must-fix list that blocks it. Every box must be closed,
 * sized, weighed, inside the limits, in one of Amazon's packing groups, and the boxes of a group must hold exactly the
 * units Amazon's group holds (Amazon refuses anything else).
 */
export function buildPackingPayload(input: FbaPackingPayloadInput): FbaPackingPayloadAnswer {
  const boxes = [...input.boxes].sort((a, b) => a.boxNumber - b.boxNumber)
  const mustFix: FbaPackingProblem[] = []
  const groupIds = input.groups.map((g) => g.packingGroupId)
  const groupOf = (box: FbaPackedBoxFacts): string | null => box.packingGroupId ?? (groupIds.length === 1 ? groupIds[0] : null)

  if (!boxes.length) mustFix.push({ code: 'NO_BOXES', boxNumber: null, words: 'No box is packed yet' })
  if (!groupIds.length) mustFix.push({ code: 'NO_GROUP', boxNumber: null, words: "Amazon's packing groups are not read yet: send the plan first" })
  for (const box of boxes) {
    const n = box.boxNumber
    const units = unitsIn(box)
    if (!box.packedAt || box.state === 'OPEN') mustFix.push({ code: 'OPEN', boxNumber: n, words: `Box ${n} is still open: close it first` })
    if (!units) mustFix.push({ code: 'EMPTY', boxNumber: n, words: `Box ${n} is empty` })
    if ([box.lengthCm, box.widthCm, box.heightCm].some((s) => typeof s !== 'number' || s <= 0)) mustFix.push({ code: 'NO_SIZE', boxNumber: n, words: `Box ${n} has no size` })
    if (typeof box.weightKg !== 'number' || box.weightKg <= 0) mustFix.push({ code: 'NO_WEIGHT', boxNumber: n, words: `Box ${n} is not weighed` })
    mustFix.push(...boxLimitProblems({ ...box, units }))
    const group = groupOf(box)
    if (groupIds.length && !group) mustFix.push({ code: 'NO_GROUP', boxNumber: n, words: `Box ${n} has no packing group: Amazon split this plan into ${groupIds.length}` })
    const amazonGroup = input.groups.find((g) => g.packingGroupId === group)
    for (const item of box.contents) {
      if (!item.msku) {
        mustFix.push({ code: 'NO_MSKU', boxNumber: n, words: `Box ${n}: ${item.sku} has no Amazon SKU in this market` })
      } else if (amazonGroup && !amazonGroup.items.some((i) => i.msku === item.msku)) {
        mustFix.push({ code: 'WRONG_GROUP', boxNumber: n, words: `Box ${n}: ${item.msku} is not in Amazon's packing group of this box` })
      }
    }
  }
  // Amazon's group quantities must be what the boxes hold, SKU by SKU.
  for (const group of input.groups) {
    const boxed = new Map<string, number>()
    for (const box of boxes) if (groupOf(box) === group.packingGroupId) for (const item of box.contents) if (item.msku) boxed.set(item.msku, (boxed.get(item.msku) ?? 0) + item.units)
    for (const item of group.items) {
      const held = boxed.get(item.msku) ?? 0
      if (held !== item.quantity) mustFix.push({ code: 'GROUP_MISMATCH', boxNumber: null, words: `${item.msku}: Amazon's packing group holds ${item.quantity} units; the boxes hold ${held}` })
    }
  }
  // Never more than the plan sends.
  for (const line of input.lines) {
    const packed = boxes.reduce((s, box) => s + box.contents.filter((c) => c.productId === line.productId).reduce((t, c) => t + c.units, 0), 0)
    if (packed > line.quantity) mustFix.push({ code: 'OVER_PLAN', boxNumber: null, words: `${line.sku}: ${packed} units packed; the plan sends ${line.quantity}` })
  }

  const unverified = boxes.filter((b) => !b.weightVerified)
  const unverifiedSkus = [...new Set(unverified.flatMap((b) => b.contents.map((c) => c.sku)))].sort()
  const exceptions: FbaPackingPayloadAnswer['exceptions'] = []
  if (input.mode === 'MANUAL') exceptions.push('MANUAL_BOX_COUNT')
  if (unverified.length) exceptions.push('WEIGHT_UNVERIFIED')
  const contentSource = FBA_PACKING_CONTENT_SOURCE[input.mode]
  const totals = {
    boxes: boxes.length,
    units: boxes.reduce((s, b) => s + unitsIn(b), 0),
    weightKg: round(boxes.reduce((s, b) => s + (b.weightKg ?? 0), 0), 2),
  }
  const base = {
    mustFix, exceptions, unverifiedSkus, unverifiedBoxes: unverified.map((b) => b.boxNumber),
    heavyBoxes: boxes.filter((b) => isHeavyBox(b.weightKg)).map((b) => b.boxNumber), contentSource, ...totals,
  }
  if (mustFix.length) return { payload: null, ...base }

  const owners = new Map(input.lines.map((l) => [l.productId, { prepOwner: owner(l.prepOwner), labelOwner: owner(l.labelOwner) }]))
  const payload: FbaPackingPayload = {
    packageGroupings: input.groups.map((group) => ({
      packingGroupId: group.packingGroupId,
      boxes: boxes.filter((box) => groupOf(box) === group.packingGroupId).map((box): FbaPackingBoxInput => {
        const out: FbaPackingBoxInput = {
          contentInformationSource: contentSource,
          dimensions: { unitOfMeasurement: 'CM', length: box.lengthCm!, width: box.widthCm!, height: box.heightCm! },
          weight: { unit: 'KG', value: box.weightKg! },
          quantity: 1,
        }
        // Only a box content sent by API lists the items; a 2D barcode or a hand count carries them on the box.
        if (contentSource === 'BOX_CONTENT_PROVIDED') {
          out.items = box.contents.filter((c) => c.units > 0).map((c) => ({
            msku: c.msku!, quantity: c.units, ...(owners.get(c.productId) ?? { prepOwner: 'SELLER' as const, labelOwner: 'SELLER' as const }),
          }))
        }
        return out
      }),
    })).filter((g) => g.boxes.length > 0),
  }
  return { payload, ...base }
}

/* ── the content-update preview (after placement) ─────────────────────────────────────────────── */

/** A box as Amazon placed it (`FBAShipment.boxes`, FbaShipmentBox, with its shipment). */
export interface FbaPlacedBox {
  shipmentId: string | null
  boxId: string
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  weightKg: number | null
  items: ReadonlyArray<{ msku: string; quantity: number }>
}
export interface FbaContentUpdateRow {
  /** The real box; null = Amazon has a box the station never packed. */
  boxNumber: number | null
  amazonBoxId: string | null
  shipmentId: string | null
  state: 'SAME' | 'CHANGED' | 'NEW' | 'GONE'
  /** What changes, one sentence each ([] when SAME). */
  changes: string[]
}
export interface FbaContentUpdatePreview {
  rows: FbaContentUpdateRow[]
  /** Units per Amazon SKU: what Amazon placed vs what the boxes hold. */
  skus: Array<{ msku: string; placed: number; packed: number; difference: number }>
  changed: number
  words: string
}

const itemsKey = (items: ReadonlyArray<{ msku: string; quantity: number }>) => new Map(items.map((i) => [i.msku, i.quantity]))

/**
 * What a content update would change, box by box: the real boxes in their numbers' order against Amazon's placed boxes
 * in their box ids' order (Amazon numbers a shipment's boxes as they were sent). A read: nothing is sent.
 */
export function contentUpdatePreview(real: readonly FbaPackedBoxFacts[], placed: readonly FbaPlacedBox[]): FbaContentUpdatePreview {
  const boxes = [...real].sort((a, b) => a.boxNumber - b.boxNumber)
  const amazon = [...placed].sort((a, b) => (a.shipmentId ?? '').localeCompare(b.shipmentId ?? '') || a.boxId.localeCompare(b.boxId))
  const rows: FbaContentUpdateRow[] = []
  for (let i = 0; i < Math.max(boxes.length, amazon.length); i++) {
    const box = boxes[i]
    const at = amazon[i]
    if (box && !at) {
      rows.push({ boxNumber: box.boxNumber, amazonBoxId: null, shipmentId: null, state: 'NEW', changes: [`Box ${box.boxNumber} is new: Amazon placed no box for it`] })
      continue
    }
    if (!box && at) {
      rows.push({ boxNumber: null, amazonBoxId: at.boxId, shipmentId: at.shipmentId, state: 'GONE', changes: [`Amazon's box ${at.boxId} has no packed box: it would be removed`] })
      continue
    }
    const changes: string[] = []
    const sides = (b: { lengthCm: number | null; widthCm: number | null; heightCm: number | null }) => [b.lengthCm, b.widthCm, b.heightCm].map((s) => (s === null ? '—' : cm(s))).join(' × ')
    if (sides(box) !== sides(at)) changes.push(`Size ${sides(at)} → ${sides(box)} cm`)
    if (box.weightKg !== null && (at.weightKg === null || round(box.weightKg, 2) !== round(at.weightKg, 2))) changes.push(`Weight ${at.weightKg === null ? '—' : kg(at.weightKg)} → ${kg(box.weightKg)}`)
    const was = itemsKey(at.items)
    const now = itemsKey(box.contents.filter((c) => c.msku).map((c) => ({ msku: c.msku!, quantity: c.units })))
    for (const msku of [...new Set([...was.keys(), ...now.keys()])].sort()) {
      const a = was.get(msku) ?? 0
      const b = now.get(msku) ?? 0
      if (a !== b) changes.push(`${msku} ${a} → ${b}`)
    }
    rows.push({ boxNumber: box.boxNumber, amazonBoxId: at.boxId, shipmentId: at.shipmentId, state: changes.length ? 'CHANGED' : 'SAME', changes })
  }
  const placedBySku = new Map<string, number>()
  for (const box of amazon) for (const item of box.items) placedBySku.set(item.msku, (placedBySku.get(item.msku) ?? 0) + item.quantity)
  const packedBySku = new Map<string, number>()
  for (const box of boxes) for (const item of box.contents) if (item.msku) packedBySku.set(item.msku, (packedBySku.get(item.msku) ?? 0) + item.units)
  const skus = [...new Set([...placedBySku.keys(), ...packedBySku.keys()])].sort().map((msku) => {
    const p = placedBySku.get(msku) ?? 0
    const q = packedBySku.get(msku) ?? 0
    return { msku, placed: p, packed: q, difference: q - p }
  })
  const changed = rows.filter((r) => r.state !== 'SAME').length
  const words = !amazon.length
    ? 'Amazon has placed no boxes yet: nothing to compare'
    : changed
      ? `${changed} of ${rows.length} boxes differ from what Amazon placed: a content update would send them again`
      : 'Every box is as Amazon placed it'
  return { rows, skus, changed, words }
}
