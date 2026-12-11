/**
 * Outbound › FBA shipments › FNSKU labels (`/fulfillment/outbound/fba/labels`, plan U9 PR 2 of 3; board O26FnskuLabels)
 * — the pure part: the address (`?plan=` / `?shipmentId=`), the SKU list (seeded from an FBA plan or an inbound
 * shipment, added from the catalogue, quantities), the server's FNSKU look-up merged in, and the label preview's
 * geometry (the old designer's, so the preview is what prints). Framework-free: the tests import it in Node.
 *
 * Honest by construction: an FNSKU is shown only when the look-up for this market sent it (a typed one excepted); a
 * line without one says why and is never drawn as a barcode. A failed look-up says so, never "Amazon has none".
 */
import type { FbaPlanView } from '@nexus/shared/fba-send'

import { planName } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { needsPermission } from '../../_lib/heldWords'
import { outboundHref } from '../../_lib/outboundRoutes'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/* ── the address ──────────────────────────────────────────────────────────────────────────────── */

export interface LabelsParams {
  /** An FBA plan (FBA shipments → FNSKU labels): its lines and quantities. */
  plan: string | null
  /** An inbound shipment (the Inbound page's "Print FNSKU labels"): its items and expected quantities. */
  shipmentId: string | null
}

export function parseLabelsParams(query: string): LabelsParams {
  const q = new URLSearchParams(query)
  const plan = q.get('plan')?.trim() || null
  return { plan, shipmentId: plan ? null : q.get('shipmentId')?.trim() || null }
}

/* ── the lines ────────────────────────────────────────────────────────────────────────────────── */

/** Most labels for one SKU (the plan's own cap per SKU). */
export const MAX_LABELS = 10_000

/** One SKU on the labels. The stored part is the old designer's `LabelItem`, so a list kept in the browser carries over. */
export interface LabelLine {
  sku: string
  fnsku: string
  asin: string | null
  quantity: number
  productName: string | null
  listingTitle: string | null
  variationAttributes: Record<string, string>
  imageUrl: string | null
  /** Typed by a person on the old designer: no look-up ever replaces it. */
  manuallyEdited?: boolean
  /** The look-up is on its way. */
  loading?: boolean
  /** Why there is no FNSKU (the server's sentence, or the failed read). */
  error?: string
  /** From a plan: Amazon labels these units (AMAZON) or they need none (NONE); the line starts at 0. */
  labelOwner?: 'AMAZON' | 'NONE'
  /** Fields of a stored line this page does not use, written back as they were. */
  keep?: Record<string, unknown>
}

const clampQty = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(MAX_LABELS, Math.trunc(n))) : 0)

const bare = (sku: string, quantity: number): LabelLine => ({
  sku, fnsku: '', asin: null, quantity: clampQty(quantity), productName: null, listingTitle: null, variationAttributes: {}, imageUrl: null,
})

/** SKU → quantity pairs to lines, one line per SKU (quantities of a repeated SKU add up), in first-seen order. */
export function linesOf(pairs: ReadonlyArray<{ sku: string | null | undefined; quantity: number }>): LabelLine[] {
  const merged = new Map<string, number>()
  for (const p of pairs) {
    const sku = p.sku?.trim()
    if (!sku) continue
    merged.set(sku, (merged.get(sku) ?? 0) + Math.max(0, p.quantity || 0))
  }
  return [...merged].map(([sku, qty]) => bare(sku, qty))
}

/**
 * An FBA plan's lines: one label per unit the seller labels. A line Amazon labels (labelOwner AMAZON) or that needs no
 * label (NONE) starts at 0 with its tag; a person can still raise it.
 */
export function linesFromPlan(plan: Pick<FbaPlanView, 'lines'>): LabelLine[] {
  const lines = linesOf(plan.lines.map((l) => ({ sku: l.sku, quantity: l.quantity })))
  return lines.map((line) => {
    const owner = plan.lines.find((l) => l.sku.trim() === line.sku)?.labelOwner
    return owner === 'AMAZON' || owner === 'NONE' ? { ...line, quantity: 0, labelOwner: owner } : line
  })
}

export const OWNER_TAG: Record<'AMAZON' | 'NONE', string> = { AMAZON: 'Amazon labels these', NONE: 'No label needed' }

/** An inbound shipment's items (`GET /api/fulfillment/inbound/:id`): SKU and the quantity expected. */
export function linesFromShipment(body: unknown): LabelLine[] {
  const items = body && typeof body === 'object' && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : []
  return linesOf(items.map((i) => {
    const it = (i && typeof i === 'object' ? i : {}) as { sku?: unknown; quantityExpected?: unknown }
    return { sku: typeof it.sku === 'string' ? it.sku : null, quantity: typeof it.quantityExpected === 'number' ? it.quantityExpected : 0 }
  }))
}

/** A catalogue variant (`GET /api/products/variant-search`). */
export interface VariantHit {
  sku: string
  fnsku: string | null
  asin?: string | null
  productName: string | null
  variationAttributes: Record<string, string>
  imageUrl: string | null
}

/**
 * Adds a variant: one more label when it is already on the list, else a new line of 1 at the end. Its FNSKU is NOT
 * taken from the catalogue (the cached one may belong to another seller SKU): the look-up for the market gives it.
 */
export function addVariant(lines: readonly LabelLine[], v: VariantHit): LabelLine[] {
  if (lines.some((l) => l.sku === v.sku)) return lines.map((l) => (l.sku === v.sku ? { ...l, quantity: clampQty(l.quantity + 1) } : l))
  return [...lines, { ...bare(v.sku, 1), asin: v.asin ?? null, productName: v.productName, variationAttributes: v.variationAttributes ?? {}, imageUrl: v.imageUrl }]
}

/** A typed quantity: digits only, 0 – MAX_LABELS; anything else is 0. */
export const qtyOf = (typed: string | number): number => clampQty(typeof typed === 'number' ? typed : parseInt(typed, 10))

/** A quantity set by a person; 0 takes the SKU off the list (nothing to print), except a plan line tagged for Amazon. */
export function setQty(lines: readonly LabelLine[], sku: string, quantity: number): LabelLine[] {
  const n = clampQty(quantity)
  return lines.flatMap((l) => (l.sku !== sku ? [l] : n === 0 && !l.labelOwner ? [] : [{ ...l, quantity: n }]))
}

export const removeLine = (lines: readonly LabelLine[], sku: string): LabelLine[] => lines.filter((l) => l.sku !== sku)

/** Labels to print: the sum of the quantities. */
export const totalLabels = (lines: readonly LabelLine[]): number => lines.reduce((n, l) => n + l.quantity, 0)

/** The lines the search keeps: SKU, FNSKU, name or listing title contain it (any case). */
export function filterLines(lines: readonly LabelLine[], q: string): LabelLine[] {
  const needle = q.trim().toLowerCase()
  if (!needle) return [...lines]
  return lines.filter((l) => [l.sku, l.fnsku, l.productName ?? '', l.listingTitle ?? ''].join(' ').toLowerCase().includes(needle))
}

/** Catalogue hits not on the list yet (the list's own lines show above them). */
export const newHits = (hits: readonly VariantHit[], lines: readonly LabelLine[]): VariantHit[] =>
  hits.filter((h) => !lines.some((l) => l.sku === h.sku))

/* ── the catalogue search ─────────────────────────────────────────────────────────────────────── */

/** What the catalogue answered, for the query it was asked (an answer for an older query is not shown). */
export type CatalogueAnswer = { q: string; hits: VariantHit[] } | { q: string; failed: string }

export const SEARCH_MIN = 2

/** The answer for this query, or null (none yet, or it belongs to another query). */
export function answerFor(answer: CatalogueAnswer | null, q: string): CatalogueAnswer | null {
  const needle = q.trim()
  return answer && needle.length >= SEARCH_MIN && answer.q === needle ? answer : null
}

/** `GET /api/products/variant-search` → hits, or the failure sentence. */
export function readCatalogue(q: string, status: number | null, body: unknown): CatalogueAnswer {
  const b = body && typeof body === 'object' ? (body as { variants?: unknown }) : null
  if (status !== null && status >= 200 && status < 300 && Array.isArray(b?.variants)) return { q, hits: b.variants as VariantHit[] }
  return { q, failed: status === null ? 'The catalogue could not be searched: no answer from Nexus.' : `The catalogue could not be searched (Nexus answered ${status}).` }
}

/* ── the FNSKU look-up ────────────────────────────────────────────────────────────────────────── */

/** The SKUs the look-up should read: every line not typed by a person (an FNSKU is per market; it is read again). */
export const needsLookup = (lines: readonly LabelLine[]): string[] => lines.filter((l) => !l.manuallyEdited || !l.listingTitle).map((l) => l.sku)

/** One answer of `POST /api/fulfillment/fnsku/lookup`. */
export interface LookupHit {
  sku: string
  fnsku: string | null
  asin: string | null
  error?: string
  productName: string | null
  listingTitle: string | null
  variationAttributes: Record<string, string>
  imageUrl: string | null
}

export const NO_FNSKU = 'No FNSKU: Amazon has none for this SKU yet'
export const NO_ANSWER_FOR_SKU = 'The FNSKU could not be read: Nexus did not answer for this SKU.'
export const lookupFailed = (status: number | null): string =>
  status === null ? 'The FNSKU could not be read (no answer from Nexus).' : `The FNSKU could not be read (Nexus answered ${status}).`

/**
 * The look-up merged in. For every SKU asked the server's answer wins: its FNSKU (or none, with its sentence: a seller
 * SKU in conflict, not enrolled, SP-API not set up); never an FNSKU kept from before. A typed FNSKU stays.
 */
export function mergeLookup(lines: readonly LabelLine[], asked: readonly string[], hits: readonly LookupHit[]): LabelLine[] {
  return lines.map((l) => {
    if (!asked.includes(l.sku)) return l
    const hit = hits.find((h) => h.sku === l.sku)
    if (!hit) return { ...l, loading: false, ...(l.manuallyEdited ? {} : { fnsku: '', error: NO_ANSWER_FOR_SKU }) }
    const fnsku = l.manuallyEdited ? l.fnsku : hit.fnsku ?? ''
    return {
      ...l,
      loading: false,
      fnsku,
      asin: hit.asin ?? l.asin,
      error: fnsku ? undefined : hit.error ?? NO_FNSKU,
      productName: l.productName ?? hit.productName,
      listingTitle: hit.listingTitle ?? l.listingTitle,
      variationAttributes: Object.keys(l.variationAttributes).length > 0 ? l.variationAttributes : hit.variationAttributes ?? {},
      imageUrl: l.imageUrl ?? hit.imageUrl,
    }
  })
}

/** A look-up that failed (refused, no answer, not JSON): the asked lines say so and print nothing; a typed FNSKU stays. */
export const failLookup = (lines: readonly LabelLine[], asked: readonly string[], status: number | null): LabelLine[] =>
  lines.map((l) => (!asked.includes(l.sku) ? l : l.manuallyEdited ? { ...l, loading: false } : { ...l, loading: false, fnsku: '', error: lookupFailed(status) }))

export const markLoading = (lines: readonly LabelLine[], asked: readonly string[]): LabelLine[] =>
  lines.map((l) => (asked.includes(l.sku) ? { ...l, loading: true } : l))

/**
 * Look-ups are not aborted: each is numbered, and a SKU belongs to the newest look-up that asked for it. An answer
 * settles only the SKUs still its own (an older answer never paints over a newer one, and no SKU is left loading).
 */
export const claim = (latest: Readonly<Record<string, number>>, asked: readonly string[], id: number): Record<string, number> =>
  ({ ...latest, ...Object.fromEntries(asked.map((sku) => [sku, id])) })
export const stillOwn = (latest: Readonly<Record<string, number>>, asked: readonly string[], id: number): string[] =>
  asked.filter((sku) => latest[sku] === id)

/* ── selection ────────────────────────────────────────────────────────────────────────────────── */

/** The selected SKU after a change: kept while it is on the list, else the first. */
export const keepSelection = (lines: readonly LabelLine[], sel: string | null): string | null =>
  sel && lines.some((l) => l.sku === sel) ? sel : lines[0]?.sku ?? null

/** j / k: the next or previous of the shown lines (stops at the ends). */
export function stepSelection(shown: readonly LabelLine[], sel: string | null, by: 1 | -1): string | null {
  if (shown.length === 0) return sel
  const i = shown.findIndex((l) => l.sku === sel)
  if (i < 0) return shown[0].sku
  return shown[Math.max(0, Math.min(shown.length - 1, i + by))].sku
}

/* ── a line in words ──────────────────────────────────────────────────────────────────────────── */

/** Product attributes mix English and Italian keys ('Color' / 'Colore', 'Size' / 'Taglia'). */
const ATTR_KEYS = {
  color: ['Color', 'color', 'Colour', 'colour', 'Colore', 'colore'],
  size: ['Size', 'size', 'Taglia', 'taglia'],
  gender: ['Gender', 'gender', 'Genere', 'genere'],
} as const
export function attrOf(attrs: Readonly<Record<string, string>> | null | undefined, kind: keyof typeof ATTR_KEYS): string {
  for (const k of ATTR_KEYS[kind]) if (attrs?.[k]) return attrs[k]
  return ''
}

export interface LineWords {
  /** "GALE Touring Jacket · Black · L" (the SKU when the name is not known). */
  title: string
  sku: string
  /** The FNSKU, "Reading the FNSKU…", or why there is none. */
  fnsku: string
  /** No FNSKU (and not loading): the line prints nothing until it has one. */
  missing: boolean
  qty: number
  /** "Amazon labels these" / "No label needed" (plan lines), else null. */
  tag: string | null
}

export function lineWords(l: LabelLine): LineWords {
  const variant = [attrOf(l.variationAttributes, 'color'), attrOf(l.variationAttributes, 'size')].filter(Boolean).join(' · ')
  const name = l.productName?.trim() || l.sku
  return {
    title: variant ? `${name} · ${variant}` : name,
    sku: l.sku,
    fnsku: l.loading ? 'Reading the FNSKU…' : l.fnsku || l.error || NO_FNSKU,
    missing: !l.fnsku && !l.loading,
    qty: l.quantity,
    tag: l.labelOwner ? OWNER_TAG[l.labelOwner] : null,
  }
}

/* ── the source banner ────────────────────────────────────────────────────────────────────────── */

export interface SourceWords {
  title: string
  description: string
  back: { label: string; href: string } | null
}

/** Board O26's info banner: where the list came from, and the way back. */
export function planSource(plan: FbaPlanView, lines: readonly LabelLine[]): SourceWords {
  const conf = plan.shipments.map((s) => s.shipmentConfirmationId).find(Boolean)
  const units = plan.lines.reduce((n, l) => n + Math.max(0, l.quantity || 0), 0)
  const amazon = lines.filter((l) => l.labelOwner).length
  return {
    title: `From the FBA plan “${planName(plan)}”${conf ? ` · ${conf}` : ''}`,
    description: `${plural(lines.length, 'SKU')} and their ${plural(units, 'unit')}, read from the plan.${amazon ? ` ${plural(amazon, 'SKU')} start at 0: Amazon labels them, or they need no label.` : ''} Change a quantity to print spares.`,
    back: { label: 'Back to the plan', href: outboundHref('fbaShipments', { plan: plan.id }) },
  }
}

export function shipmentSource(body: unknown, id: string, lines: readonly LabelLine[]): SourceWords {
  const b = (body && typeof body === 'object' ? body : {}) as { reference?: unknown; name?: unknown }
  const ref = typeof b.reference === 'string' && b.reference ? b.reference : typeof b.name === 'string' && b.name ? b.name : id
  return {
    title: `From the inbound shipment “${ref}”`,
    description: `${plural(lines.length, 'SKU')} and their ${plural(totalLabels(lines), 'unit')}, read from the shipment. Change a quantity to print spares.`,
    back: null,
  }
}

/* ── the label preview ────────────────────────────────────────────────────────────────────────── */

/** A saved template's config (`/api/fulfillment/fnsku/templates`, the old designer's `TemplateConfig`), all optional. */
export interface TemplateLook {
  labelSize?: { widthMm?: number; heightMm?: number }
  columnSplitPct?: number
  paddingMm?: number
  showColumnDivider?: boolean
  logoUrl?: string
  showLogo?: boolean
  showSizeBox?: boolean
  sizeBoxLabel?: string
  barcodeHeightPct?: number
  barcodeWidthPct?: number
  showListingTitle?: boolean
  listingTitleLines?: number
  showCondition?: boolean
  condition?: string
  fontFamily?: string
  badgeFontScale?: number
  valueFontScale?: number
  labelRadiusMm?: number
  sizeValueScale?: number
  sizeHeaderScale?: number
  fnskuTextScale?: number
  listingTitleScale?: number
  conditionScale?: number
  titleTruncationMode?: 'lines' | 'smart'
  titleFirstWords?: number
  titleLastWords?: number
  logoHeightPct?: number
  rows?: Array<{ badgeText?: string; valueSource?: string; customValue?: string; show?: boolean; fontScale?: number; textTransform?: string; boldValue?: boolean }>
}

/** The old designer's default (FnskuLabelDesigner DEFAULT_TEMPLATE): what prints when the business saved none. */
export const DEFAULT_LOOK = {
  labelSize: { widthMm: 101.6, heightMm: 76.2 },
  columnSplitPct: 38,
  paddingMm: 2,
  showColumnDivider: true,
  logoUrl: '',
  showLogo: true,
  showSizeBox: true,
  sizeBoxLabel: 'SIZE',
  barcodeHeightPct: 32,
  barcodeWidthPct: 100,
  showListingTitle: true,
  listingTitleLines: 2,
  showCondition: true,
  condition: 'New',
  fontFamily: 'Helvetica',
  badgeFontScale: 1,
  valueFontScale: 1,
  labelRadiusMm: 5,
  sizeValueScale: 1,
  sizeHeaderScale: 1,
  fnskuTextScale: 1,
  listingTitleScale: 1,
  conditionScale: 1,
  logoHeightPct: 22,
  titleTruncationMode: 'lines' as 'lines' | 'smart',
  titleFirstWords: 5,
  titleLastWords: 4,
  rows: [
    { badgeText: 'MODEL', valueSource: 'productName', show: true },
    { badgeText: 'COLOR', valueSource: 'color', show: true },
    { badgeText: 'GEN.', valueSource: 'gender', show: true },
  ] as NonNullable<TemplateLook['rows']>,
}

/** The business's default saved template (else its first), from the templates read; null when it has none. */
export function defaultTemplate(body: unknown): { name: string; config: TemplateLook } | null {
  const items = body && typeof body === 'object' && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : []
  const list = items.filter((t): t is { name: string; isDefault?: boolean; config: TemplateLook } =>
    !!t && typeof t === 'object' && typeof (t as { name?: unknown }).name === 'string' && !!(t as { config?: unknown }).config)
  const pick = list.find((t) => t.isDefault) ?? list[0]
  return pick ? { name: pick.name, config: pick.config } : null
}

function rowValue(source: string | undefined, custom: string | undefined, l: LabelLine): string {
  switch (source) {
    case 'productName': return l.productName ?? ''
    case 'color': return attrOf(l.variationAttributes, 'color')
    case 'size': return attrOf(l.variationAttributes, 'size')
    case 'gender': return attrOf(l.variationAttributes, 'gender')
    case 'sku': return l.sku
    case 'asin': return l.asin ?? ''
    case 'custom': return custom ?? ''
    default: return ''
  }
}

function transform(s: string, tx: string | undefined): string {
  if (!s) return s
  if (tx === 'none') return s
  if (tx === 'capitalize') return s.charAt(0).toUpperCase() + s.slice(1)
  return s.toUpperCase()
}

const smartTitle = (title: string, first: number, last: number): string => {
  const words = title.trim().split(/\s+/)
  return words.length <= first + last ? title : `${words.slice(0, first).join(' ')} ...${words.slice(-last).join(' ')}`
}

export function fontStack(family?: string): string {
  const f = (family ?? 'Helvetica').toLowerCase()
  if (f.includes('courier') || f.includes('mono')) return "'Courier New', Courier, monospace"
  if (f.includes('times') || f.includes('roman')) return "Georgia, 'Times New Roman', serif"
  return 'Helvetica, Arial, sans-serif'
}

const MM_PER_PX = 1 / 3.7795
/** A bold capital's width in em, for the estimate below. */
const EM = 0.68
/** The largest size up to `desired` at which `text` fits `width` (estimated from its letters, never below 1 mm). */
const fitEstimate = (text: string, desired: number, width: number): number =>
  Math.max(1, Math.min(desired, width / Math.max(1, text.length * EM)))
const num = (v: number | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export interface LabelRow { badge: string; value: string; placeholder: boolean; badgeFs: number; badgeW: number; badgeH: number; valueFs: number; weight: number; first: boolean }

/**
 * The label's geometry in label millimetres — the old LabelPreview's (and the PDF service's) proportions, without its
 * text measuring: long text is cut with an ellipsis instead of shrunk to fit.
 */
export interface LabelGeometry {
  widthMm: number
  heightMm: number
  pad: number
  radius: number
  rightCol: number
  leftCol: number
  divider: boolean
  font: string
  logo: { url: string | null; height: number } | null
  rows: LabelRow[]
  colGap: number
  rowGap: number
  size: { label: string; value: string; padV: number; padH: number; hdrFs: number; hdrPadV: number; valMt: number; valFs: number } | null
  barcode: { width: number; height: number }
  fnskuFs: number
  title: { text: string; fs: number; lines: number; smart: boolean } | null
  condition: { text: string; fs: number } | null
}

export interface PreviewWords {
  /** "Preview · GALE-JKT-BLK-L". */
  heading: string
  /** "101.6 × 76.2 mm · Amazon DE". */
  meta: string
  fnsku: string | null
  /** The figure's name for a screen reader. */
  name: string
  geometry: LabelGeometry
}

const mm = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}`

export function previewWords(l: LabelLine, look: TemplateLook | null, market: string): PreviewWords {
  const t = { ...DEFAULT_LOOK, ...(look ?? {}) }
  const W = num(t.labelSize?.widthMm, DEFAULT_LOOK.labelSize.widthMm) || DEFAULT_LOOK.labelSize.widthMm
  const H = num(t.labelSize?.heightMm, DEFAULT_LOOK.labelSize.heightMm) || DEFAULT_LOOK.labelSize.heightMm
  const pad = num(t.paddingMm, 2)
  const rightCol = W * (Math.max(15, Math.min(55, num(t.columnSplitPct, 38))) / 100)
  const leftCol = W - rightCol
  const innerW = rightCol - 2 * pad
  const barcodeW = Math.min(Math.max(20 * MM_PER_PX, innerW * (num(t.barcodeWidthPct, 100) / 100)), W - 2 * pad)

  // Size box: natural, then shrunk to 60 % of the column (as the PDF does).
  const showSize = t.showSizeBox !== false
  const n = {
    padV: H * 0.01, hdrFs: H * 0.06 * num(t.sizeHeaderScale, 1), hdrPadV: H * 0.005, valMt: H * 0.01, valFs: H * 0.19 * num(t.sizeValueScale, 1),
  }
  const natural = showSize ? 2 * n.padV + n.hdrFs + 2 * n.hdrPadV + n.valMt + n.valFs : 0
  const cap = (H - 2 * pad) * 0.6
  const shrink = showSize && natural > cap ? cap / natural : 1
  const sizeValue = attrOf(l.variationAttributes, 'size')

  const titleLines = num(t.listingTitleLines, 2)
  const showTitle = t.showListingTitle !== false
  const showCond = t.showCondition !== false
  const fnskuEst = H * 0.063 * num(t.fnskuTextScale, 1) * 1.4
  const titleEst = showTitle ? H * 0.052 * num(t.listingTitleScale, 1) * 1.25 * titleLines + 6 * MM_PER_PX : 0
  const condEst = showCond ? H * 0.052 * num(t.conditionScale, 1) * 1.4 + 4 * MM_PER_PX : 0
  const maxBarH = Math.max(20 * MM_PER_PX, H - 2 * pad - natural * shrink - fnskuEst - titleEst - condEst - 8 * MM_PER_PX)
  const barcodeH = Math.min(H * (Math.min(num(t.barcodeHeightPct, 32), 55) / 100), maxBarH)

  // Rows: badge and value sizes as the PDF sets them (a badge's width estimated from its letters, not measured).
  const badgeScale = num(t.badgeFontScale, 1)
  const leftInner = leftCol - 2 * pad
  const badgeFs = H * 0.07 * badgeScale
  const badgePadH = H * 0.03
  const badgePadV = H * 0.02
  const badgeMinW = H * 0.45 * badgeScale
  const badgeMaxW = leftInner * 0.45
  const showLogo = t.showLogo !== false
  const logoH = H * (num(t.logoHeightPct, 22) / 100)
  const rows: LabelRow[] = (t.rows ?? []).filter((r) => r.show !== false).map((r, i) => {
    const first = i === 0
    const raw = rowValue(r.valueSource, r.customValue, l)
    const badge = (r.badgeText || '—').toUpperCase()
    const value = raw ? transform(raw, r.textTransform) : '—'
    // The PDF shrinks text until it fits; here its width is estimated from the letters (bold capitals ≈ 0.68 em).
    const fs = fitEstimate(badge, badgeFs, badgeMaxW - 2 * badgePadH)
    const badgeW = Math.min(badgeMaxW, Math.max(badgeMinW, badge.length * fs * EM + 2 * badgePadH))
    const desired = (first ? H * 0.13 : H * 0.1) * num(t.valueFontScale, 1) * num(r.fontScale, 1)
    return {
      badge,
      value,
      placeholder: !raw,
      badgeFs: fs,
      badgeW,
      badgeH: fs + 2 * badgePadV,
      valueFs: fitEstimate(value, desired, Math.max(8 * MM_PER_PX, leftInner - badgeW - W * 0.015)),
      weight: r.boldValue !== false ? (first ? 900 : 700) : 400,
      first,
    }
  })
  const rowGap = H * 0.025
  const rowsAvail = Math.max(0, H - 2 * pad - (showLogo ? logoH + pad : 0))
  const rowsH = rows.reduce((s, r) => s + Math.max(r.badgeH, r.valueFs * 1.1), 0) + Math.max(0, rows.length - 1) * rowGap
  const rowShrink = rowsH > rowsAvail && rowsAvail > 0 ? rowsAvail / rowsH : 1

  const listing = l.listingTitle
  const smart = t.titleTruncationMode === 'smart'
  const fnsku = l.fnsku || null
  return {
    heading: `Preview · ${l.sku}`,
    meta: `${mm(W)} × ${mm(H)} mm · Amazon ${market}`,
    fnsku,
    name: fnsku ? `Label preview for ${l.sku}, FNSKU ${fnsku}` : `Label preview for ${l.sku}, no FNSKU yet`,
    geometry: {
      widthMm: W,
      heightMm: H,
      pad,
      radius: num(t.labelRadiusMm, 5),
      rightCol,
      leftCol,
      divider: t.showColumnDivider !== false,
      font: fontStack(t.fontFamily),
      logo: showLogo ? { url: t.logoUrl || null, height: logoH } : null,
      rows: rows.map((r) => ({ ...r, badgeFs: r.badgeFs * rowShrink, badgeW: r.badgeW * rowShrink, badgeH: r.badgeH * rowShrink, valueFs: r.valueFs * rowShrink })),
      colGap: W * 0.015,
      rowGap: rowGap * rowShrink,
      size: showSize ? {
        label: t.sizeBoxLabel || 'SIZE', value: sizeValue || '—',
        padV: n.padV * shrink, padH: H * 0.015, hdrFs: n.hdrFs * shrink, hdrPadV: n.hdrPadV * shrink, valMt: n.valMt * shrink, valFs: Math.min(n.valFs * shrink, innerW * 0.85),
      } : null,
      barcode: { width: barcodeW, height: barcodeH },
      fnskuFs: Math.min(H * 0.063, barcodeW / ((fnsku ?? 'X000000000').length * 0.58 + 2)) * num(t.fnskuTextScale, 1),
      title: showTitle && listing ? { text: smart ? smartTitle(listing, num(t.titleFirstWords, 5), num(t.titleLastWords, 4)) : listing, fs: H * 0.052 * num(t.listingTitleScale, 1), lines: smart ? 1 : titleLines, smart } : null,
      condition: showCond ? { text: t.condition || 'New', fs: H * 0.052 * num(t.conditionScale, 1) } : null,
    },
  }
}

/** Largest preview width in px (the old designer's 580). */
export const PREVIEW_MAX_PX = 580

/* ── the market and the list kept in this browser ─────────────────────────────────────────────── */

/** The market the labels are for: the plan's, else the one this browser last used, else IT. */
export function marketOf(planMarket: string | null | undefined, stored: string | null | undefined): string {
  return (planMarket || stored || 'IT').toUpperCase()
}
export const MARKET_KEY = 'fnsku-label-marketplace'
export const LIST_KEY = 'fnsku-label-items'

const MODELLED = new Set(['sku', 'fnsku', 'asin', 'quantity', 'productName', 'listingTitle', 'variationAttributes', 'imageUrl', 'manuallyEdited', 'fnskuLoading'])

/**
 * The list kept in this browser (the old designer's payload: version 2, or a v1 array). Fields this page does not use
 * (`fnskuError`, …) are kept and written back. A line at 0 is no line (nothing to print).
 */
export function readStoredList(raw: string | null): LabelLine[] {
  try {
    const parsed = raw ? JSON.parse(raw) : null
    const items: unknown[] = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && Array.isArray(parsed.items) ? parsed.items : []
    return items.flatMap((i) => {
      const it = (i && typeof i === 'object' ? i : {}) as Record<string, unknown>
      if (typeof it.sku !== 'string' || !it.sku) return []
      const quantity = clampQty(typeof it.quantity === 'number' ? it.quantity : 1)
      if (quantity === 0) return []
      const keep = Object.fromEntries(Object.entries(it).filter(([k]) => !MODELLED.has(k)))
      const line: LabelLine = {
        ...bare(it.sku, quantity),
        fnsku: typeof it.fnsku === 'string' ? it.fnsku : '',
        asin: typeof it.asin === 'string' ? it.asin : null,
        productName: typeof it.productName === 'string' ? it.productName : null,
        listingTitle: typeof it.listingTitle === 'string' ? it.listingTitle : null,
        variationAttributes: it.variationAttributes && typeof it.variationAttributes === 'object' ? (it.variationAttributes as Record<string, string>) : {},
        imageUrl: typeof it.imageUrl === 'string' ? it.imageUrl : null,
      }
      if (it.manuallyEdited === true) line.manuallyEdited = true
      if (Object.keys(keep).length > 0) line.keep = keep
      return [line]
    })
  } catch {
    return []
  }
}

export function storedList(lines: readonly LabelLine[]): string {
  return JSON.stringify({
    version: 2,
    items: lines.map((l) => ({
      ...(l.keep ?? {}),
      sku: l.sku, fnsku: l.fnsku, asin: l.asin, quantity: l.quantity, productName: l.productName, listingTitle: l.listingTitle,
      variationAttributes: l.variationAttributes, imageUrl: l.imageUrl, ...(l.manuallyEdited ? { manuallyEdited: true } : {}),
    })),
  })
}

/* ── the page's words ─────────────────────────────────────────────────────────────────────────── */

export const PAGE_COPY = {
  title: 'FNSKU labels',
  subtitle: 'Amazon barcode labels for the units you send to FBA',
  a4: 'A4 sheets',
  zpl: 'ZPL',
  pdf: (total: number) => `Download PDF · ${plural(total, 'label')}`,
  /** The outputs come with U9's next step (ov2/fnsku-labels-2). */
  outputsHeld: 'Coming later: A4 sheets, ZPL and the PDF come with the next step of this page.',
  skus: 'SKUs',
  labels: (total: number) => plural(total, 'label'),
  search: 'Search variant SKU or name',
  listLabel: 'SKUs on the labels',
  addFrom: 'Add from the catalogue',
  add: (sku: string) => `Add ${sku}`,
  noHits: 'No variant in the catalogue matches.',
  searching: 'Searching the catalogue…',
  fewer: (sku: string) => `One fewer ${sku}`,
  more: (sku: string) => `One more ${sku}`,
  qty: (sku: string) => `Labels for ${sku}`,
  empty: { title: 'No SKUs yet', description: 'Search a variant SKU or name above and add it, or open this page from an FBA plan.' },
  noMatch: 'No SKU on the list matches the search.',
  pick: { title: 'No label to show', description: 'Add a SKU: its label shows here as it prints.' },
  paper: 'Close to how it prints, on white paper in light and dark; the PDF fits long text to the label.',
  readingSource: 'Reading the SKUs…',
  sourceFailed: (what: 'plan' | 'shipment') => `The ${what === 'plan' ? 'FBA plan' : 'inbound shipment'} could not be read`,
  planGone: 'This FBA plan is not there any more.',
  noPermission: needsPermission('FNSKU labels', 'print FNSKU labels'),
  forbidden: 'You cannot print FNSKU labels',
} as const

export interface KeyHintLine { keyLabel: string; label: string }
export const KEY_HINTS: readonly KeyHintLine[] = [
  { keyLabel: '/', label: 'Search' },
  { keyLabel: 'j', label: 'Next SKU' },
  { keyLabel: 'k', label: 'Previous SKU' },
  { keyLabel: 'Delete', label: 'Remove the SKU' },
]
