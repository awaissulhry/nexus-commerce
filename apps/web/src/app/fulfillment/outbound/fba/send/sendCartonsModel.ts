/**
 * Outbound › FBA — the send window's step 2 "Cartons" (FBA v3 FW-29, board F51FbaSendCartons). Pure and tested.
 *
 *   strip    Boxes · Weight · Volume · Heavy (> 15 kg) · Over a limit            (Boxes (parcel))
 *            Pallets · Boxes on pallets · Weight · Height · Over a limit        (Pallets)
 *   table    SKU · Units · Case template · Whole cases · Loose · Box limits · Edit
 *   mixed    one card per mixed box: its lines (units, kg, litres) and three bars (volume, weight, longest side)
 *   pallets  one card per pallet: the boxes on it, weight of 500 kg, height of 1.80 m
 *   footer   "15 boxes · 177.2 kg · whole cases first"; Next: pack & weigh is held by a blocking box limit first
 *
 * Every number is the server's carton plan (POST /api/fba/case-packs/plan, the shared `buildCartons` — writes nothing)
 * and the SKUs' case templates (GET /api/fba/case-packs). A mixed box's per-SKU kg and litres are the SKU's own unit
 * weight and size (the draft read), else its template's share of a case — the same fallback the builder uses.
 */
import { FBA_BOX_RULES, FBA_PALLET, type CartonBox, type CartonPlan, type CartonProblem } from '@nexus/shared/fba-cartons'
import { MIXED_BOX_FILL, lineUnits, type FbaMixedBox, type FbaSendLine, type FbaSendSku } from '@nexus/shared/fba-send'

export const CARTONS_COPY = {
  views: { boxes: 'Boxes (parcel)', pallets: 'Pallets' },
  columns: ['SKU', 'Units', 'Case template', 'Whole cases', 'Loose', 'Box limits', ''] as const,
  edit: 'Edit',
  box: 'Box',
  addMixed: 'Add a mixed box',
  back: 'Back',
  next: 'Next: pack & weigh',
  coming: 'Coming later',
  /** Nexus stores no box sizes to pick from; the draft's one box is typed in the SKUs part. */
  boxPicker: 'Coming later: Nexus does not store box sizes yet. The draft’s box is set in SKUs below.',
  mixedNote: 'Heaviest unit first, then the biggest; a box closes at 23 kg or when 85 % of its volume is filled. SKUs Amazon puts in different packing groups never share a box.',
  palletNote: 'Amazon decides the split at Placement; a pallet per shipment is rebuilt from these boxes then. Pallet labels (4 a pallet) and the bill of lading come in Labels.',
  readFailed: 'The cartons could not be worked out',
  packsFailed: 'The case templates could not be read',
  noUnits: 'No units to box yet: Back to Quantities adds them.',
  templateTitle: (sku: string) => `Case template · ${sku}`,
  templateSub: 'Saved per SKU, used by every plan.',
  weighTitle: 'Weigh one real case in Pack & weigh',
  weighText: 'The first packed case of a new SKU updates this template (you confirm).',
  save: 'Save template',
  cancel: 'Cancel',
} as const

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const n2 = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** A size or weight as typed: "60", "14.8" (no trailing zeros). */
const num = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { maximumFractionDigits: 1 })
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/* ── the reads ────────────────────────────────────────────────────────────────────────────────── */

/** GET /api/fba/case-packs → one SKU's template, as the API answers it (`CaseTemplateView`). */
export interface CaseTemplate {
  caseSizeId: string
  unitsPerCase: number
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  weightKg: number | null
  /** TEMPLATE = saved by a person; CASE_SIZE = the SKU's biggest complete case size, not saved as the template yet. */
  source: 'TEMPLATE' | 'CASE_SIZE'
  savedAt: string | null
  /** The SKU it was copied from ("Copied from … · check it"); null once saved by hand. */
  copiedFrom: string | null
  weightVerifiedAt: string | null
  complete: boolean
}
export interface CasePack { productId: string; sku: string; template: CaseTemplate | null; caseSizes: number[] }

export const casePacksUrl = (ids: readonly string[]): string => `/api/fba/case-packs?productIds=${ids.map(encodeURIComponent).join(',')}`
/** The carton plan (a read: it writes nothing and takes no key). */
export const CARTON_PLAN_PATH = '/api/fba/case-packs/plan'

const sentence = (body: unknown, status: number): string => {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  return b && typeof b.error === 'string' && b.error.trim() ? b.error : `The server answered ${status}`
}

export function readCasePacks(status: number, body: unknown): { ok: true; packs: Map<string, CasePack> } | { ok: false; message: string } {
  const list = body && typeof body === 'object' ? (body as { casePacks?: unknown }).casePacks : undefined
  if (status < 200 || status >= 300 || !Array.isArray(list)) return { ok: false, message: sentence(body, status) }
  return { ok: true, packs: new Map((list as CasePack[]).map((p) => [p.productId, p])) }
}

export function readCartonPlan(status: number, body: unknown): { ok: true; plan: CartonPlan } | { ok: false; message: string } {
  const b = body && typeof body === 'object' ? (body as Partial<CartonPlan>) : null
  if (status < 200 || status >= 300 || !b || !Array.isArray(b.boxes) || !Array.isArray(b.skus) || !b.totals || !b.pallets) {
    return { ok: false, message: sentence(body, status) }
  }
  return { ok: true, plan: b as CartonPlan }
}

/** The plan's body: the draft's SKUs with units, in the draft's order, and its box. null = nothing to box. */
export function planRequest(skus: readonly Pick<FbaSendSku, 'productId'>[], lines: Readonly<Record<string, FbaSendLine>>, mixedBox: FbaMixedBox) {
  const withUnits = skus
    .map((s) => ({ productId: s.productId, units: lines[s.productId] ? lineUnits(lines[s.productId]!) : 0 }))
    .filter((l) => l.units > 0)
    .slice(0, 200)
  return withUnits.length ? { lines: withUnits, mixedBox } : null
}

/* ── words ────────────────────────────────────────────────────────────────────────────────────── */

/** "box 5" · "boxes 5 and 6" · "boxes 5, 6 and 9" · "boxes 5–12" (a run of more than 3). */
export function boxNosWords(nos: readonly number[]): string {
  const list = [...new Set(nos)].sort((a, b) => a - b)
  if (list.length === 0) return ''
  if (list.length === 1) return `box ${list[0]}`
  const run = list.every((n, i) => i === 0 || n === list[i - 1]! + 1)
  if (run && list.length > 3) return `boxes ${list[0]}–${list[list.length - 1]}`
  return `boxes ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

const dayWords = (iso: string, now: number) => {
  const at = Date.parse(iso)
  const f = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'Europe/Rome' }).format(ms)
  return f(at, f(at, { year: 'numeric' }) === f(now, { year: 'numeric' }) ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "24 a case · 60 × 40 × 35 cm · 14.8 kg"; null without a template. */
export function templateWords(t: CaseTemplate | null | undefined): string | null {
  if (!t) return null
  const size = t.lengthCm && t.widthCm && t.heightCm ? `${num(t.lengthCm)} × ${num(t.widthCm)} × ${num(t.heightCm)} cm` : 'size not set'
  return `${t.unitsPerCase} a case · ${size} · ${t.weightKg ? `${num(t.weightKg)} kg` : 'weight not set'}`
}

/** The line under the template: saved when, copied from whom, or why the builder cannot use it. */
export function templateNote(t: CaseTemplate | null | undefined, now: number): { words: string; warn: boolean } {
  if (!t) return { words: 'No case template: every unit goes loose', warn: true }
  if (!t.complete) return { words: 'Size or weight missing: every unit goes loose', warn: true }
  if (t.copiedFrom) return { words: `Copied from ${t.copiedFrom} · check it`, warn: true }
  if (t.source === 'CASE_SIZE') return { words: 'From the case size · not saved as the template', warn: false }
  return { words: t.savedAt ? `saved ${dayWords(t.savedAt, now)}` : 'saved', warn: false }
}

/** "63.5 cm ✓ · 23 kg ✓", with ✗ where the case breaks Amazon's limit; null without a complete template. */
export function limitWords(t: CaseTemplate | null | undefined): { words: string; over: boolean } | null {
  if (!t || !t.complete || !t.lengthCm || !t.widthCm || !t.heightCm || !t.weightKg) return null
  const sideOk = Math.max(t.lengthCm, t.widthCm, t.heightCm) <= FBA_BOX_RULES.maxSideCm
  const kgOk = t.weightKg <= FBA_BOX_RULES.maxKg
  return { words: `${FBA_BOX_RULES.maxSideCm} cm ${sideOk ? '✓' : '✗'} · ${FBA_BOX_RULES.maxKg} kg ${kgOk ? '✓' : '✗'}`, over: !sideOk || !kgOk }
}

/* ── the SKU table ────────────────────────────────────────────────────────────────────────────── */

export interface CartonRow {
  id: string
  sku: string
  name: string
  imageUrl: string | null
  units: number
  template: string | null
  note: { words: string; warn: boolean }
  /** null while the plan is read. */
  wholeCases: number | null
  /** "0" · "4 → mixed box" · "4 not boxed"; null while the plan is read. */
  loose: string | null
  /** A case of this SKU is over 15 kg. */
  heavy: boolean
  limits: { words: string; over: boolean } | null
}

export function cartonRows(input: {
  skus: readonly FbaSendSku[]
  lines: Readonly<Record<string, FbaSendLine>>
  packs: ReadonlyMap<string, CasePack> | null
  plan: CartonPlan | null
  images: ReadonlyMap<string, string | null>
  now: number
}): CartonRow[] {
  const planOf = new Map((input.plan?.skus ?? []).map((s) => [s.productId, s]))
  return input.skus
    .map((sku) => ({ sku, units: input.lines[sku.productId] ? lineUnits(input.lines[sku.productId]!) : 0 }))
    .filter((x) => x.units > 0)
    .map(({ sku, units }) => {
      const t = input.packs?.get(sku.productId)?.template ?? null
      const p = planOf.get(sku.productId) ?? null
      const boxed = p ? p.loose - p.unboxed : 0
      const loose = !p ? null : p.loose === 0 ? '0' : [boxed > 0 ? `${n0(boxed)} → mixed box` : null, p.unboxed > 0 ? `${n0(p.unboxed)} not boxed` : null].filter(Boolean).join(' · ')
      return {
        id: sku.productId,
        sku: sku.sku,
        name: sku.name,
        imageUrl: input.images.get(sku.productId) ?? null,
        units,
        template: input.packs ? templateWords(t) : null,
        note: input.packs ? templateNote(t, input.now) : { words: 'Reading the template…', warn: false },
        wholeCases: p ? p.wholeCases : null,
        loose,
        heavy: !!t && t.complete && (t.weightKg ?? 0) > FBA_BOX_RULES.heavyOverKg && (p?.wholeCases ?? 0) > 0,
        limits: limitWords(t),
      }
    })
}

/* ── the strip ────────────────────────────────────────────────────────────────────────────────── */

export interface CartonMetric { id: string; label: string; value: string; hint: string; tone: 'neutral' | 'warning' | 'danger' | 'success' }

const overLimitNos = (plan: CartonPlan) => plan.boxes.filter((b) => b.overSide || b.overWeight).map((b) => b.no)

/** Boxes (parcel): Boxes · Weight · Volume · Heavy (> 15 kg) · Over a limit. */
export function boxMetrics(plan: CartonPlan | null): CartonMetric[] {
  const t = plan?.totals
  const heavy = plan ? plan.boxes.filter((b) => b.heavy).map((b) => b.no) : []
  const over = plan ? overLimitNos(plan) : []
  const unverified = plan ? plan.skus.some((s) => s.wholeCases > 0 && s.weightVerified === false) : false
  return [
    {
      id: 'boxes', label: 'Boxes', value: t ? n0(t.boxes) : '—', tone: 'neutral',
      hint: t ? [t.caseBoxes ? plural(t.caseBoxes, 'whole case') : null, t.mixedBoxes ? `${t.mixedBoxes} mixed` : null].filter(Boolean).join(' + ') : '',
    },
    { id: 'weight', label: 'Weight', value: t ? `${n1(t.kg)} kg` : '—', tone: 'neutral', hint: t ? (unverified ? 'from the templates' : t.caseBoxes ? 'weighed cases' : 'from the unit weights') : '' },
    { id: 'volume', label: 'Volume', value: t ? `${n2(t.m3)} m³` : '—', tone: 'neutral', hint: '' },
    {
      id: 'heavy', label: `Heavy (> ${FBA_BOX_RULES.heavyOverKg} kg)`, value: plan ? n0(heavy.length) : '—', tone: heavy.length ? 'warning' : 'neutral',
      hint: heavy.length ? `${boxNosWords(heavy)} · label on top and sides` : '',
    },
    {
      id: 'over', label: 'Over a limit', value: plan ? n0(over.length) : '—', tone: over.length ? 'danger' : plan ? 'success' : 'neutral',
      hint: over.length ? `${boxNosWords(over)} · ${FBA_BOX_RULES.maxSideCm} cm · ${FBA_BOX_RULES.maxKg} kg` : `${FBA_BOX_RULES.maxSideCm} cm · ${FBA_BOX_RULES.maxKg} kg`,
    },
  ]
}

/** Pallets: Pallets · Boxes on pallets · Weight · Height · Over a limit (boxes no pallet takes). */
export function palletMetrics(plan: CartonPlan | null): CartonMetric[] {
  const p = plan?.pallets
  const misfit = plan ? palletMisfits(plan) : []
  const boxesKg = plan ? plan.totals.kg : 0
  return [
    { id: 'pallets', label: 'Pallets', value: p ? n0(p.count) : '—', tone: 'neutral', hint: 'a count: Amazon splits at Placement' },
    { id: 'onPallets', label: 'Boxes on pallets', value: p ? n0(p.boxesOnPallets) : '—', tone: 'neutral', hint: p && p.list.length > 1 ? p.list.map((x) => x.boxNos.length).join(' + ') : '' },
    {
      id: 'weight', label: 'Weight', value: p ? `${n0(p.kg)} kg` : '—', tone: 'neutral',
      hint: p && p.count ? `${n0(boxesKg)} boxes + ${p.count} × ${FBA_PALLET.tareKg} pallet` : '',
    },
    {
      id: 'height', label: 'Height', value: p && p.count ? `${n2(p.maxHeightCm / 100)} m` : '—', tone: 'neutral',
      hint: `limit ${n2(FBA_PALLET.maxHeightCm / 100)} m`,
    },
    { id: 'over', label: 'Over a limit', value: plan ? n0(misfit.length) : '—', tone: misfit.length ? 'danger' : 'neutral', hint: misfit.length ? `${boxNosWords(misfit)} fit no pallet` : '' },
  ]
}

const palletMisfits = (plan: CartonPlan): number[] =>
  [...new Set(plan.problems.filter((x) => x.scope === 'pallet').flatMap((x) => x.boxNos))]

/* ── the mixed boxes ──────────────────────────────────────────────────────────────────────────── */

export interface MixedLine { productId: string; sku: string; name: string; units: number; kg: number | null; litres: number | null }
export interface MixedBoxView {
  no: number
  lines: MixedLine[]
  /** The units' litres, of the box's litres (85 % may be filled). */
  litres: number
  boxLitres: number
  fillPercent: number
  kg: number
  emptyKg: number
  maxKg: number
  longestCm: number
}

/** One unit's kg and litres: its own, else its template's share of a case (the builder's fallback). */
export function unitFacts(sku: Pick<FbaSendSku, 'unitWeightKg' | 'unit'> | undefined, t: CaseTemplate | null | undefined): { kg: number | null; litres: number | null } {
  const share = t && t.complete && t.unitsPerCase > 0 ? t : null
  const kg = sku?.unitWeightKg && sku.unitWeightKg > 0 ? sku.unitWeightKg : share ? share.weightKg! / share.unitsPerCase : null
  const u = sku?.unit
  const litres = u && u.lengthCm > 0 && u.widthCm > 0 && u.heightCm > 0 ? (u.lengthCm * u.widthCm * u.heightCm) / 1000
    : share ? (share.lengthCm! * share.widthCm! * share.heightCm!) / share.unitsPerCase / 1000 : null
  return { kg, litres }
}

export function mixedBoxes(plan: CartonPlan | null, skus: readonly FbaSendSku[], packs: ReadonlyMap<string, CasePack> | null, box: FbaMixedBox): MixedBoxView[] {
  if (!plan) return []
  const skuOf = new Map(skus.map((s) => [s.productId, s]))
  return plan.boxes.filter((b) => b.kind === 'mixed').map((b: CartonBox) => {
    const lines = b.lines.map((l) => {
      const f = unitFacts(skuOf.get(l.productId), packs?.get(l.productId)?.template)
      return {
        productId: l.productId, sku: l.sku, name: skuOf.get(l.productId)?.name ?? l.sku, units: l.units,
        kg: f.kg === null ? null : f.kg * l.units, litres: f.litres === null ? null : f.litres * l.units,
      }
    })
    const boxLitres = (b.lengthCm * b.widthCm * b.heightCm) / 1000
    const litres = lines.reduce((n, l) => n + (l.litres ?? 0), 0)
    return {
      no: b.no, lines, litres, boxLitres, fillPercent: boxLitres > 0 ? Math.round((litres / boxLitres) * 100) : 0,
      kg: b.weightKg, emptyKg: box.emptyKg, maxKg: Math.min(box.maxKg, FBA_BOX_RULES.maxKg), longestCm: Math.max(b.lengthCm, b.widthCm, b.heightCm),
    }
  })
}

/** "75 of 88 L filled (85 %)". */
export const fillWords = (m: MixedBoxView) => `${n0(m.litres)} of ${n0(m.boxLitres)} L filled (${m.fillPercent} %)`
/** "8.3 of 23 kg (box 0.9 kg incl.)". */
export const boxKgWords = (m: MixedBoxView) => `${n1(m.kg)} of ${num(m.maxKg)} kg (box ${num(m.emptyKg)} kg incl.)`
/** "55 of 63.5 cm". */
export const sideWords = (m: MixedBoxView) => `${num(m.longestCm)} of ${FBA_BOX_RULES.maxSideCm} cm`
export const MIXED_FILL_PERCENT = Math.round(MIXED_BOX_FILL * 100)
export const mixedTitle = (plan: CartonPlan | null) => {
  const loose = plan ? plan.skus.reduce((n, s) => n + (s.loose - s.unboxed), 0) : 0
  return `Mixed box builder · ${plural(loose, 'loose unit')}`
}
/** "Our box · 60 × 40 × 40 cm" — the draft's box. */
export const boxWords = (box: FbaMixedBox) => `${num(box.lengthCm)} × ${num(box.widthCm)} × ${num(box.heightCm)} cm`

/* ── pallets ──────────────────────────────────────────────────────────────────────────────────── */

export interface PalletView { no: number; boxNos: number[]; heavyNos: number[]; kg: number; heightCm: number; layers: number }
export function palletViews(plan: CartonPlan | null): PalletView[] {
  if (!plan) return []
  const heavy = new Set(plan.boxes.filter((b) => b.heavy).map((b) => b.no))
  return plan.pallets.list.map((p) => ({ no: p.no, boxNos: p.boxNos, heavyNos: p.boxNos.filter((n) => heavy.has(n)), kg: p.kg, heightCm: p.heightCm, layers: p.layers }))
}
export const palletTitle = (p: PalletView) => `Pallet ${p.no} · ${FBA_PALLET.lengthCm * 10} × ${FBA_PALLET.widthCm * 10} EPAL`
export const palletKgWords = (p: PalletView) => `${n0(p.kg)} of ${FBA_PALLET.maxKg} kg`
export const palletHeightWords = (p: PalletView) => `${n2(p.heightCm / 100)} of ${n2(FBA_PALLET.maxHeightCm / 100)} m`
export const palletLayersWords = (p: PalletView) => `${plural(p.layers, 'layer')} · the boxes on it`

/* ── the step: rail note, footer, Next ────────────────────────────────────────────────────────── */

/** The rail's note under Cartons and the footer's words: "15 boxes · 177 kg". */
export function cartonsNote(plan: CartonPlan | null): string | null {
  if (!plan || plan.totals.boxes === 0) return null
  return `${plural(plan.totals.boxes, 'box', 'boxes')} · ${n0(plan.totals.kg)} kg`
}

/** The footer: "15 boxes · 177.2 kg · whole cases first" · "2 pallets · 221 kg". */
export function footerWords(plan: CartonPlan | null, view: 'boxes' | 'pallets'): string {
  if (!plan) return ''
  if (view === 'pallets') return `${plural(plan.pallets.count, 'pallet')} · ${n0(plan.pallets.kg)} kg`
  return `${plural(plan.totals.boxes, 'box', 'boxes')} · ${n1(plan.totals.kg)} kg${plan.totals.caseBoxes ? ' · whole cases first' : ''}`
}

/** The first blocking problem in words (it holds Next before anything else). */
export function blockingWords(plan: CartonPlan | null): string | null {
  const p: CartonProblem | undefined = plan?.problems.find((x) => x.blocking)
  if (!p) return null
  const who = p.sku ? `${p.sku}: ` : ''
  const where = p.boxNos.length ? `${boxNosWords(p.boxNos)} ` : ''
  switch (p.code) {
    case 'OVERSIZE': return p.scope === 'unit'
      ? `${who}one unit does not fit the mixed box (${n0(p.units)} not boxed)`
      : `${who}${where}over ${FBA_BOX_RULES.maxSideCm} cm a side`
    case 'OVERWEIGHT': return p.scope === 'unit'
      ? `${who}one unit is over the mixed box’s weight (${n0(p.units)} not boxed)`
      : `${who}${where}over ${FBA_BOX_RULES.maxKg} kg`
    case 'NO_TEMPLATE': return `${who}no case template and no unit size or weight (${n0(p.units)} not boxed)`
    default: return `${who}a box limit is broken`
  }
}

/* ── the template dialog ──────────────────────────────────────────────────────────────────────── */

export interface TemplateForm { unitsPerCase: string; weightKg: string; lengthCm: string; widthCm: string; heightCm: string; copiedFromProductId: string | null; copiedFromSku: string | null }

const text = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))

/** The SKU in this draft a new SKU's template is copied from: same SKU but the last part ("XAVIA-HLM-WHT-M" for
 *  "XAVIA-HLM-WHT-L"), with a complete template. null = none. */
export function copySource(sku: Pick<FbaSendSku, 'productId' | 'sku'>, skus: readonly Pick<FbaSendSku, 'productId' | 'sku'>[], packs: ReadonlyMap<string, CasePack>): CasePack | null {
  const stem = (s: string) => (s.includes('-') ? s.slice(0, s.lastIndexOf('-')) : null)
  const mine = stem(sku.sku)
  if (!mine) return null
  for (const other of skus) {
    if (other.productId === sku.productId || stem(other.sku) !== mine) continue
    const pack = packs.get(other.productId)
    if (pack?.template?.complete && pack.template.source === 'TEMPLATE' && !pack.template.copiedFrom) return pack
  }
  return null
}

/** The dialog's start: the SKU's template, else a copy of its sibling's (marked), else empty. */
export function templateForm(own: CaseTemplate | null | undefined, copy: CasePack | null): TemplateForm {
  const from = own ?? (copy?.template ?? null)
  return {
    unitsPerCase: text(from?.unitsPerCase), weightKg: text(from?.weightKg), lengthCm: text(from?.lengthCm), widthCm: text(from?.widthCm), heightCm: text(from?.heightCm),
    copiedFromProductId: own ? null : copy?.productId ?? null,
    copiedFromSku: own ? null : copy?.sku ?? null,
  }
}

const parsed = (s: string) => (s.trim() === '' ? Number.NaN : Number(s.trim().replace(',', '.')))

/** Each field's problem (null = fine), and the PUT body when every field is fine. */
export function templateCheck(f: TemplateForm): {
  errors: Partial<Record<'unitsPerCase' | 'weightKg' | 'lengthCm' | 'widthCm' | 'heightCm', string>>
  body: { unitsPerCase: number; weightKg: number; lengthCm: number; widthCm: number; heightCm: number; copiedFromProductId: string | null } | null
} {
  const errors: Partial<Record<'unitsPerCase' | 'weightKg' | 'lengthCm' | 'widthCm' | 'heightCm', string>> = {}
  const units = parsed(f.unitsPerCase)
  if (!Number.isInteger(units) || units < 1) errors.unitsPerCase = 'Whole units, 1 or more'
  const v = { weightKg: parsed(f.weightKg), lengthCm: parsed(f.lengthCm), widthCm: parsed(f.widthCm), heightCm: parsed(f.heightCm) }
  for (const key of ['weightKg', 'lengthCm', 'widthCm', 'heightCm'] as const) {
    if (!Number.isFinite(v[key]) || v[key] <= 0) errors[key] = 'A number above 0'
  }
  if (Object.keys(errors).length) return { errors, body: null }
  return { errors, body: { unitsPerCase: units, ...v, copiedFromProductId: f.copiedFromProductId } }
}

/** A case over Amazon's limits still saves; the dialog says what it will do. */
export function templateWarning(f: TemplateForm): string | null {
  const { body } = templateCheck(f)
  if (!body) return null
  const side = Math.max(body.lengthCm, body.widthCm, body.heightCm) > FBA_BOX_RULES.maxSideCm
  const kg = body.weightKg > FBA_BOX_RULES.maxKg
  if (!side && !kg) return body.weightKg > FBA_BOX_RULES.heavyOverKg ? `Over ${FBA_BOX_RULES.heavyOverKg} kg: each case gets the Heavy label on top and sides.` : null
  return `Over Amazon’s ${[side ? `${FBA_BOX_RULES.maxSideCm} cm` : null, kg ? `${FBA_BOX_RULES.maxKg} kg` : null].filter(Boolean).join(' and ')}: these cases block the send until the case changes.`
}
