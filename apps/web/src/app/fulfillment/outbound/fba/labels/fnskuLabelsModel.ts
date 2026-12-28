/**
 * Outbound › FBA shipments › FNSKU labels (`/fulfillment/outbound/fba/labels`, plan U9; board O26FnskuLabels)
 * — the pure part: the address (`?plan=` / `?shipmentId=`), the SKU list (seeded from an FBA plan or an inbound
 * shipment, added from the catalogue, quantities), the server's FNSKU look-up merged in, and the label preview's
 * geometry (the old designer's, so the preview is what prints), the Template card and the outputs (A4 sheets, ZPL, PDF).
 * Framework-free: the tests import it in Node.
 *
 * Honest by construction: an FNSKU is shown only when the look-up for this market sent it (a typed one excepted); a
 * line without one says why and is never drawn as a barcode. A failed look-up says so, never "Amazon has none".
 */
import type { FbaPlanView } from '@nexus/shared/fba-send'
import {
  CODE128_QUIET_MODULES, barcodeSlot, dpiOf, maxSafeCols, sheetLayout, encodeCode128, layoutFor, layoutOf, placeBarcode, stackedLayout,
  type BarcodePlacement, type LabelLayoutKind, type PrinterDpi, type StackedLayout,
} from '@nexus/shared/barcode'

import { planName } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { needsPermission } from '../../../_lib/heldWords'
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
      // The title is per market: the answer's wins, none included (an Italian title never prints under Amazon DE).
      listingTitle: hit.listingTitle ?? null,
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

/** A saved template's config (the templates read, the old designer's `TemplateConfig`), all optional. */
export interface TemplateLook {
  labelSize?: { widthMm?: number; heightMm?: number; preset?: string }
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
  rows?: Array<{ id?: string; badgeText?: string; valueSource?: string; customValue?: string; show?: boolean; fontScale?: number; textTransform?: string; boldValue?: boolean }>
  sheetCols?: number
  sheetMarginMm?: number
  sheetGapMm?: number
  showCropMarks?: boolean
  /** The printer's resolution (plan D2): 203 or 300 dpi; a template without one prints at 203. */
  dpi?: PrinterDpi
  /** Plan D1: 'stacked' (barcode across the full width) or 'two-column' (a template without one keeps two columns). */
  layout?: LabelLayoutKind
  /** The market whose listing title goes on the label (kept with a template saved on this page). */
  marketplace?: string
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
  dpi: 203 as PrinterDpi,
  rows: [
    { id: '1', badgeText: 'MODEL', valueSource: 'productName', customValue: '', show: true, fontScale: 1, textTransform: 'uppercase', boldValue: true },
    { id: '2', badgeText: 'COLOR', valueSource: 'color', customValue: '', show: true, fontScale: 1, textTransform: 'uppercase', boldValue: true },
    { id: '3', badgeText: 'GEN.', valueSource: 'gender', customValue: '', show: true, fontScale: 1, textTransform: 'uppercase', boldValue: true },
  ] as NonNullable<TemplateLook['rows']>,
}

/** A saved template (the templates read), shared by everyone in the business. */
export interface SavedTemplate { id: string; name: string; isDefault: boolean; config: TemplateLook }

/** The templates read, in the server's order (the default first); anything without an id, a name or a config is left out. */
export function readTemplates(body: unknown): SavedTemplate[] {
  const items = body && typeof body === 'object' && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : []
  return items.flatMap((i) => {
    const t = (i && typeof i === 'object' ? i : {}) as { id?: unknown; name?: unknown; isDefault?: unknown; config?: unknown }
    if (typeof t.id !== 'string' || typeof t.name !== 'string' || !t.config || typeof t.config !== 'object') return []
    return [{ id: t.id, name: t.name, isDefault: t.isDefault === true, config: t.config as TemplateLook }]
  })
}

/** The business's default saved template (else its first), from the templates read; null when it has none. */
export function defaultTemplate(body: unknown): SavedTemplate | null {
  const list = readTemplates(body)
  return list.find((t) => t.isDefault) ?? list[0] ?? null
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
  /** The barcode's slot (from the label's left edge) and height, in mm: the same slot the PDF and the ZPL use. */
  barcode: { x: number; width: number; height: number }
  /** The layout drawn: the old two columns, or stacked (plan D1) with its geometry from the shared `stackedLayout`. */
  layout: LabelLayoutKind
  stacked: StackedLayout | null
  /** The printer's dpi and the bars on its dot grid (null without an FNSKU, or one Code 128 cannot carry). */
  dpi: PrinterDpi
  bars: (BarcodePlacement & { totalModules: number }) | null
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
  const layout = layoutOf(t.layout)
  const dpi = dpiOf(t.dpi)
  const slot = barcodeSlot({ ...t, widthMm: W, layout })
  const barcodeW = slot.widthMm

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
  const enc = fnsku ? encodeCode128(fnsku) : null
  const bars = enc ? { ...placeBarcode({ encoding: enc, slotXmm: slot.xMm, slotMm: slot.widthMm, dpi }), totalModules: enc.modules + 2 * CODE128_QUIET_MODULES } : null
  const stacked = layout === 'stacked'
    ? stackedLayout({ ...t, widthMm: W, heightMm: H, rowCount: (t.rows ?? []).filter((r) => r.show !== false).length, hasTitle: !!listing })
    : null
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
      barcode: { x: slot.xMm, width: barcodeW, height: stacked ? stacked.bars.h : barcodeH },
      layout,
      stacked,
      dpi,
      bars,
      fnskuFs: Math.min(H * 0.063, barcodeW / ((fnsku ?? 'X000000000').length * 0.58 + 2)) * num(t.fnskuTextScale, 1),
      title: showTitle && listing ? { text: smart ? smartTitle(listing, num(t.titleFirstWords, 5), num(t.titleLastWords, 4)) : listing, fs: H * 0.052 * num(t.listingTitleScale, 1), lines: smart ? 1 : titleLines, smart } : null,
      condition: showCond ? { text: t.condition || 'New', fs: H * 0.052 * num(t.conditionScale, 1) } : null,
    },
  }
}

/** One module in mm, at most 2 decimals ("0.25", "0.13"). */
const mm2 = (n: number) => String(Math.round(n * 100) / 100)

/** The module the dpi needs to reach our 0.25 mm floor: 2 dots at 203, 3 at 300. */
const safeDots = (dpi: number) => Math.ceil(0.25 / (25.4 / dpi) - 1e-9)

export interface BarsReadout {
  /** "Bars 0.25 mm (2 dots @203) · 41 mm wide". */
  text: string
  /** "Bars shown to scale; the printer draws them at 2 dots each." */
  caption: string
  /** Why these bars may not scan, with the fix in words; null when they are fine. */
  warn: string | null
}

/** The live barcode readout under the preview (plan §2 Barcode): the module, the dots, the width, and the warning. */
export function barsReadout(g: LabelGeometry): BarsReadout | null {
  const b = g.bars
  if (!b) return null
  const n = b.dotsPerModule
  const text = `Bars ${mm2(b.moduleMm)} mm (${n} ${n === 1 ? 'dot' : 'dots'} @${g.dpi}) · ${Math.round(b.symbolMm)} mm wide`
  const caption = `Bars shown to scale; the printer draws them at ${n} ${n === 1 ? 'dot' : 'dots'} each.`
  if (!b.fits || b.warn) {
    const fixes: string[] = []
    if (g.layout === 'two-column') {
      fixes.push('use Stacked')
      const innerRight = g.rightCol - 2 * g.pad
      const need = (b.totalModules * safeDots(g.dpi) * 25.4) / g.dpi
      const pct = Math.ceil((need / innerRight) * 100 / 5) * 5
      if (pct <= 200 && need <= g.widthMm - 2 * g.pad) fixes.unshift(`raise Width to ${pct} %`)
    }
    fixes.push('pick a bigger label')
    const fix = `${fixes.join(', ').replace(/, ([^,]*)$/, ' or $1')}.`
    const Fix = fix.charAt(0).toUpperCase() + fix.slice(1)
    const warn = !b.fits
      ? `The barcode does not fit this label at ${g.dpi} dpi: it needs ${mm2(b.symbolMm)} mm with its quiet zones, the label gives it ${mm2(g.barcode.width)} mm. ${Fix}`
      : `Bars of ${mm2(b.moduleMm)} mm are too thin to scan reliably (under 0.25 mm${n < 2 ? ', 1 printer dot' : ''}). ${Fix}`
    return { text, caption, warn }
  }
  return { text, caption, warn: null }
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

/* ── the Template card ────────────────────────────────────────────────────────────────────────── */

/** Label sizes: the board's three, then the old designer's. A template's own size, when none of these, is added. */
export const SIZE_PRESETS: ReadonlyArray<{ preset: string; widthMm: number; heightMm: number; label: string }> = [
  { preset: '50x25mm', widthMm: 50, heightMm: 25, label: '50 × 25 mm' },
  { preset: '62x29mm', widthMm: 62, heightMm: 29, label: '62 × 29 mm' },
  { preset: '70x30mm', widthMm: 70, heightMm: 30, label: '70 × 30 mm' },
  { preset: '4x2in', widthMm: 101.6, heightMm: 50.8, label: '4 × 2 in (101.6 × 50.8 mm)' },
  { preset: '4x3in', widthMm: 101.6, heightMm: 76.2, label: '4 × 3 in (101.6 × 76.2 mm)' },
  { preset: '100x50mm', widthMm: 100, heightMm: 50, label: '100 × 50 mm' },
  { preset: '100x70mm', widthMm: 100, heightMm: 70, label: '100 × 70 mm' },
]

/** The size of a look, in label millimetres (the default when it names none). */
export function sizeOf(look: TemplateLook | null): { widthMm: number; heightMm: number } {
  const w = num(look?.labelSize?.widthMm, DEFAULT_LOOK.labelSize.widthMm) || DEFAULT_LOOK.labelSize.widthMm
  const h = num(look?.labelSize?.heightMm, DEFAULT_LOOK.labelSize.heightMm) || DEFAULT_LOOK.labelSize.heightMm
  return { widthMm: w, heightMm: h }
}
export const sizeWords = (look: TemplateLook | null): string => { const z = sizeOf(look); return `${mm(z.widthMm)} × ${mm(z.heightMm)} mm` }
const sizeKey = (w: number, h: number) => `${w}x${h}`

/** The size select: the presets, and the look's own size first when it is none of them. Values are "W x H" in mm. */
export function sizeOptions(look: TemplateLook | null): Array<{ value: string; label: string }> {
  const z = sizeOf(look)
  const own = SIZE_PRESETS.some((p) => p.widthMm === z.widthMm && p.heightMm === z.heightMm)
  return [
    ...(own ? [] : [{ value: sizeKey(z.widthMm, z.heightMm), label: `${sizeWords(look)} (this template)` }]),
    ...SIZE_PRESETS.map((p) => ({ value: sizeKey(p.widthMm, p.heightMm), label: p.label })),
  ]
}
export const sizeValue = (look: TemplateLook | null): string => { const z = sizeOf(look); return sizeKey(z.widthMm, z.heightMm) }

/** A size picked in the select, set on the look (other settings kept). */
export function withSize(look: TemplateLook | null, value: string): TemplateLook {
  const [w, h] = value.split('x').map(Number)
  const preset = SIZE_PRESETS.find((p) => p.widthMm === w && p.heightMm === h)?.preset ?? 'custom'
  // A look that names no layout yet takes the size's (plan D1: under 75 mm wide starts stacked); a chosen one stays.
  const layout = look?.layout ?? layoutFor(w)
  return { ...(look ?? {}), layout, labelSize: { ...(look?.labelSize ?? {}), widthMm: w, heightMm: h, preset } as TemplateLook['labelSize'] }
}

/** The three switches of the board: Listing title, Size box, Condition (New). */
export type LookSwitch = 'showListingTitle' | 'showSizeBox' | 'showCondition'
export const SWITCHES: ReadonlyArray<{ key: LookSwitch; label: string }> = [
  { key: 'showListingTitle', label: 'Listing title' },
  { key: 'showSizeBox', label: 'Size box' },
  { key: 'showCondition', label: 'Condition (New)' },
]
export const switchOn = (look: TemplateLook | null, key: LookSwitch): boolean => look?.[key] !== false
export const withSwitch = (look: TemplateLook | null, key: LookSwitch, on: boolean): TemplateLook => ({ ...(look ?? {}), [key]: on })

/** Amazon EU markets the look-up reads a listing title for (the old designer's list). */
export const MARKETS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'IT', label: 'Amazon IT' }, { code: 'DE', label: 'Amazon DE' }, { code: 'FR', label: 'Amazon FR' }, { code: 'ES', label: 'Amazon ES' },
  { code: 'NL', label: 'Amazon NL' }, { code: 'BE', label: 'Amazon BE' }, { code: 'PL', label: 'Amazon PL' }, { code: 'SE', label: 'Amazon SE' },
  { code: 'IE', label: 'Amazon IE' }, { code: 'UK', label: 'Amazon UK' },
]

/** The name a save goes under: the one typed, else the picked template's, else one made from the size. */
export function saveName(typed: string, active: SavedTemplate | null, look: TemplateLook | null): string {
  return typed.trim() || active?.name || `Labels ${sizeWords(look)}`
}

/** A save under a name a template already has updates that template (PUT); a new name makes one (POST). */
export const sameName = (templates: readonly SavedTemplate[], name: string): SavedTemplate | null =>
  templates.find((t) => t.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null

/** What the PDF and ZPL services read: the full config, every row and size filled (a saved template may omit parts). */
export function outputTemplate(look: TemplateLook | null): TemplateLook {
  const t = { ...DEFAULT_LOOK, ...(look ?? {}) }
  const z = sizeOf(look)
  const rowDefault = { customValue: '', show: true, fontScale: 1, textTransform: 'uppercase', boldValue: true }
  // The layout is sent as drawn (a new small custom template would else come back Stacked from the server), and a saved
  // column count the barcode cannot take comes down to the safe count the Columns select offers.
  const safe = maxSafeCols({ ...t, layout: t.layout, dpi: dpiOf(t.dpi) })
  return {
    ...t,
    layout: layoutOf(t.layout),
    ...(t.sheetCols && t.sheetCols > safe ? { sheetCols: safe } : {}),
    labelSize: { ...(look?.labelSize ?? {}), widthMm: z.widthMm, heightMm: z.heightMm },
    rows: (t.rows ?? []).map((r, i) => ({ id: String(i + 1), ...rowDefault, ...r })),
  }
}

/** The config a template is saved with: the look as the page shows it, and the market. */
export const templateConfig = (look: TemplateLook | null, market: string): TemplateLook => ({ ...outputTemplate(look), marketplace: market })

/* ── the Template card's sections (plan §2: every old option, plan D3) ───────────────────────────── */

/** A change to the look (other settings kept). */
export const withLook = (look: TemplateLook | null, patch: Partial<TemplateLook>): TemplateLook => ({ ...(look ?? {}), ...patch })

/** The size select's "Custom…" value: two steppers for W and H in mm. */
export const CUSTOM_SIZE = 'custom'
export const SIZE_MIN_MM = 20
export const SIZE_MAX_MM = 300
/** The look's size is none of the presets. */
export const isCustomSize = (look: TemplateLook | null): boolean => {
  const z = sizeOf(look)
  return !SIZE_PRESETS.some((p) => p.widthMm === z.widthMm && p.heightMm === z.heightMm)
}
/** A width or height typed in the custom steppers: 20–300 mm, to 0.5 mm. */
export function withCustomSize(look: TemplateLook | null, side: 'widthMm' | 'heightMm', mmValue: number): TemplateLook {
  const z = sizeOf(look)
  const v = Math.max(SIZE_MIN_MM, Math.min(SIZE_MAX_MM, Math.round((Number.isFinite(mmValue) ? mmValue : z[side]) * 2) / 2))
  const next = { ...z, [side]: v }
  return withSize(look, `${next.widthMm}x${next.heightMm}`)
}

export const LAYOUTS: ReadonlyArray<{ value: LabelLayoutKind; label: string }> = [
  { value: 'two-column', label: 'Two columns' },
  { value: 'stacked', label: 'Stacked' },
]
export const DPIS: ReadonlyArray<{ value: PrinterDpi; label: string }> = [
  { value: 203, label: '203 dpi (8 dots/mm)' },
  { value: 300, label: '300 dpi (12 dots/mm)' },
]
export const FONTS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Helvetica', label: 'Helvetica (sans)' },
  { value: 'Courier', label: 'Courier (mono)' },
  { value: 'Times-Roman', label: 'Times (serif)' },
]
/** The look's font as one of the three (the PDF has them built in). */
export const fontOf = (look: TemplateLook | null): string => {
  const f = (look?.fontFamily ?? 'Helvetica').toLowerCase()
  return f.includes('courier') || f.includes('mono') ? 'Courier' : f.includes('times') || f.includes('roman') ? 'Times-Roman' : 'Helvetica'
}

/** Amazon FBA's condition words, exact (the old designer's list); "Custom…" takes any text. */
export const FBA_CONDITIONS: readonly string[] = [
  'New', 'Used - Like New', 'Used - Very Good', 'Used - Good', 'Used - Acceptable',
  'Collectible - Like New', 'Collectible - Very Good', 'Collectible - Good', 'Collectible - Acceptable', 'Refurbished',
]
export const CUSTOM_CONDITION = '__custom__'
export const conditionChoice = (look: TemplateLook | null): string => {
  const c = look?.condition ?? 'New'
  return FBA_CONDITIONS.includes(c) ? c : CUSTOM_CONDITION
}

/** A scale (0.5–2.0) as the percent a stepper shows (50–200), and back. */
export const pctOf = (scale: number | undefined): number => Math.round((typeof scale === 'number' && Number.isFinite(scale) ? scale : 1) * 100)
export const scaleOf = (pct: number): number => Math.max(0.5, Math.min(2, Math.round(pct) / 100))

/** The look's value for a setting, else the old designer's default. */
export function lookValue<K extends keyof typeof DEFAULT_LOOK>(look: TemplateLook | null, key: K): (typeof DEFAULT_LOOK)[K] {
  const v = (look as Record<string, unknown> | null)?.[key]
  return (v === undefined || v === null ? DEFAULT_LOOK[key] : v) as (typeof DEFAULT_LOOK)[K]
}

/** The old designer's warning beside a switch Amazon needs. */
export const AMAZON_ASKS = 'Amazon asks for it on the label.'

export const SECTION_COPY = {
  sizeLayout: 'Size & layout',
  text: 'Text & fonts',
  rows: 'Rows',
  barcode: 'Barcode',
  logo: 'Logo',
  sheets: 'A4 sheets',
  manage: 'Manage templates',
  custom: 'Custom…',
  width: 'Width',
  height: 'Height',
  layout: 'Layout',
  split: 'Right column',
  padding: 'Padding',
  radius: 'Corner radius',
  divider: 'Divider line',
  printer: 'Printer',
  printerHint: 'The barcode is drawn on this printer\'s dots (PDF and ZPL).',
  font: 'Font',
  badgeSize: 'Badge size',
  valueSize: 'Value size',
  fnskuSize: 'FNSKU text size',
  sizeBox: 'Size box',
  sizeBoxLabel: 'Size box text',
  sizeHeader: 'Size box header size',
  sizeValue: 'Size box value size',
  title: 'Listing title',
  titleLines: 'Lines',
  titleSize: 'Title size',
  truncation: 'Long titles',
  truncLines: 'Lines',
  truncSmart: 'First + last words',
  firstWords: 'First words',
  lastWords: 'Last words',
  condition: 'Condition',
  conditionWord: 'Condition word',
  customCondition: 'Your condition word',
  conditionSize: 'Condition size',
  barHeight: 'Bar height',
  barWidth: 'Bar width',
  barWidthHint: 'Above 100 % the barcode grows into the left column.',
  logoShow: 'Logo',
  logoUrl: 'Image URL',
  logoUrlHint: 'Empty: a LOGO placeholder. The ZPL file always prints the placeholder (Zebra cannot fetch an image).',
  logoHeight: 'Logo height',
  rowsLabel: 'Rows on the label, top to bottom',
  badge: 'Badge',
  source: 'Shows',
  customText: 'Custom text',
  rowSize: 'Size',
  rowCase: 'Case',
  bold: 'Bold',
  showRow: 'Show',
  addRow: 'Add row',
  removeRow: (name: string) => `Remove ${name}`,
  sheetCols: 'Columns',
  sheetColsHint: 'Auto fits the label size; more columns narrow the labels, up to the most that keep the bars scannable.',
  sheetMargin: 'Margin',
  sheetGap: 'Gap',
  cropMarks: 'Crop marks',
  fillN: 'Sheets to fill',
  fill: (n: number) => `Fill ${n} ${n === 1 ? 'sheet' : 'sheets'}`,
  fillHeld: 'No SKU with an FNSKU to fill the sheets with.',
} as const

/* ── Rows (plan §2 Rows: the old per-row editor) ───────────────────────────────────────────────── */

export type TemplateRowLook = NonNullable<TemplateLook['rows']>[number]
export const ROW_SOURCES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'productName', label: 'Product name' }, { value: 'color', label: 'Colour' }, { value: 'size', label: 'Size' },
  { value: 'gender', label: 'Gender' }, { value: 'sku', label: 'SKU' }, { value: 'asin', label: 'ASIN' }, { value: 'custom', label: 'Custom text' },
]
export const ROW_CASES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'uppercase', label: 'UPPER' }, { value: 'none', label: 'As typed' }, { value: 'capitalize', label: 'Capitalised' },
]

/** The look's rows, every one with an id (a saved row without one gets its place), the defaults filled. */
export function rowsOf(look: TemplateLook | null): Array<Required<Pick<TemplateRowLook, 'id'>> & TemplateRowLook> {
  const rows = look?.rows ?? DEFAULT_LOOK.rows
  const seen = new Set<string>()
  return rows.map((r, i) => {
    let id = r.id && !seen.has(r.id) ? r.id : `row-${i + 1}`
    while (seen.has(id)) id = `${id}x`
    seen.add(id)
    return { badgeText: '', valueSource: 'productName', customValue: '', show: true, fontScale: 1, textTransform: 'uppercase', boldValue: true, ...r, id }
  })
}
export const withRows = (look: TemplateLook | null, rows: TemplateLook['rows']): TemplateLook => ({ ...(look ?? {}), rows })
export function addRow(look: TemplateLook | null): TemplateLook {
  const rows = rowsOf(look)
  const next = Math.max(0, ...rows.map((r) => Number(r.id) || 0)) + 1
  let id = String(next)
  while (rows.some((r) => r.id === id)) id = `${id}x`
  return withRows(look, [...rows, { id, badgeText: 'NEW', valueSource: 'custom', customValue: '', show: true, fontScale: 1, textTransform: 'uppercase', boldValue: true }])
}
export const removeRow = (look: TemplateLook | null, id: string): TemplateLook => withRows(look, rowsOf(look).filter((r) => r.id !== id))
export const updateRow = (look: TemplateLook | null, id: string, patch: Partial<TemplateRowLook>): TemplateLook =>
  withRows(look, rowsOf(look).map((r) => (r.id === id ? { ...r, ...patch, id } : r)))
/** The rows in a new order (the OrderedList's ids). */
export function reorderRows(look: TemplateLook | null, ids: readonly string[]): TemplateLook {
  const rows = rowsOf(look)
  return withRows(look, ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is (typeof rows)[number] => !!r))
}
/** A row in words, for the list's names ("MODEL · Product name"). */
export const rowName = (r: TemplateRowLook): string =>
  `${(r.badgeText || '—').toUpperCase()} · ${ROW_SOURCES.find((s) => s.value === r.valueSource)?.label ?? 'Custom text'}`

/* ── A4 sheets (plan §2 A4 sheets) ─────────────────────────────────────────────────────────────── */

/** The column choices: Auto, or 1 to the most that keep the bars at 0.25 mm (the ONE formula's cap). */
export function sheetColChoices(look: TemplateLook | null): Array<{ value: string; label: string }> {
  const safe = maxSafeCols({ ...(look ?? {}), layout: look?.layout, dpi: dpiOf(look?.dpi) })
  return [{ value: '', label: 'Auto' }, ...Array.from({ length: safe }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))]
}
export const sheetColsValue = (look: TemplateLook | null): string => {
  if (!look?.sheetCols || look.sheetCols <= 0) return ''
  return String(Math.min(look.sheetCols, maxSafeCols({ ...look, layout: look.layout, dpi: dpiOf(look.dpi) })))
}
export const perSheetWords = (look: TemplateLook | null): string => `${perSheet(look)} labels per sheet`

/**
 * "Fill N sheets": every quantity scaled so the labels fill exactly N sheets, the ratios kept (a SKU with 10 × the
 * labels of another keeps 10 ×), at least 1 each; what rounding leaves over goes on the last line. Only lines that print
 * (an FNSKU, not reading) are counted and changed.
 */
export function fillSheets(lines: readonly LabelLine[], look: TemplateLook | null, sheets: number): LabelLine[] {
  const n = Math.max(1, Math.floor(sheets))
  const ready = lines.filter((l) => l.fnsku && !l.loading)
  if (ready.length === 0) return [...lines]
  const target = Math.min(MAX_LABELS_PER_FILE, perSheet(look) * n)
  const current = ready.reduce((sum, l) => sum + Math.max(1, l.quantity), 0)
  const factor = target / current
  const scaled = new Map(ready.map((l) => [l.sku, Math.max(1, Math.round(Math.max(1, l.quantity) * factor))]))
  const diff = target - [...scaled.values()].reduce((a, b) => a + b, 0)
  const last = ready[ready.length - 1].sku
  scaled.set(last, Math.max(1, scaled.get(last)! + diff))
  return lines.map((l) => (scaled.has(l.sku) ? { ...l, quantity: clampQty(scaled.get(l.sku)!) } : l))
}

/* ── the outputs: A4 sheets, ZPL, PDF, Print ──────────────────────────────────────────────────── */

/** Labels that will print: the lines with an FNSKU (not still being read). */
export const printableLabels = (lines: readonly LabelLine[]): number => totalLabels(lines.filter((l) => l.fnsku && !l.loading))

/**
 * The SKUs card's tag: the labels asked for, and, when not all of them print, how many do, so it never disagrees with
 * the "Download PDF · N labels" count in the header ("7 labels · 0 printable").
 */
export function skusTag(lines: readonly LabelLine[]): string {
  const total = totalLabels(lines)
  const printing = printableLabels(lines)
  return printing === total ? plural(total, 'label') : `${plural(total, 'label')} · ${printing} printable`
}

/**
 * The output keys (board: ⌘D PDF, ⌘⇧D A4 sheets, ⌘P Print): ⌘ alone on a Mac, so Ctrl+D / Ctrl+P keep their own
 * meaning in a field there; Ctrl alone elsewhere. A held key's repeats are not new presses.
 */
export function outputKey(e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; repeat: boolean }, mac: boolean): OutputKind | null {
  if (e.repeat || e.altKey) return null
  if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return null
  const key = e.key.toLowerCase()
  if (key === 'd') return e.shiftKey ? 'a4' : 'pdf'
  return key === 'p' && !e.shiftKey ? 'print' : null
}

/** Most labels in one file (the old designer's cap: a bigger PDF crashes a browser). */
export const MAX_LABELS_PER_FILE = 5000

export type OutputKind = 'pdf' | 'a4' | 'zpl' | 'print' | 'preview'

/** Amazon FNSKUs: X and 9 letters or digits. */
const FNSKU_RE = /^X[A-Z0-9]{9}$/
const skuList = (skus: readonly string[]) => (skus.length <= 3 ? skus.join(', ') : `${skus.slice(0, 3).join(', ')} and ${skus.length - 3} more`)

export type OutputPlan =
  | { ok: true; items: Array<Record<string, unknown>>; total: number; notes: string[] }
  | { ok: false; reason: string }

/**
 * What an output sends: one item per label (the services print one label per item), only lines that have an FNSKU and
 * a quantity. A line without an FNSKU is left out and named; nothing is printed without a barcode.
 */
const READING_FNSKUS = 'Reading the FNSKUs from Amazon: wait for them.'
const NO_LABELS = 'No labels to print: add a SKU, or raise a quantity above 0.'
const noFnsku = (left: readonly string[]) => `No SKU on the list has an FNSKU yet (${skuList(left)}).`
const tooMany = (total: number) =>
  `${total.toLocaleString('en-GB')} labels is more than one file holds (${MAX_LABELS_PER_FILE.toLocaleString('en-GB')}). Lower the quantities, or print in parts.`

/**
 * Why A4 sheets, ZPL and Download PDF are held (the DS Button's `heldReason`), else undefined: they are held only when
 * no file could be made, with the reason the output itself would give, never a live button that answers with a danger
 * notice. While the FNSKUs are still being read and none is in yet, it says so (not "no FNSKU yet").
 */
export function outputHold(lines: readonly LabelLine[], look?: TemplateLook | null): string | undefined {
  const counted = lines.filter((l) => l.quantity > 0)
  if (counted.length === 0) return NO_LABELS
  const ready = counted.filter((l) => l.fnsku && !l.loading)
  if (ready.length === 0) {
    return counted.some((l) => l.loading) ? READING_FNSKUS : noFnsku(counted.map((l) => l.sku))
  }
  const total = totalLabels(ready)
  if (total > MAX_LABELS_PER_FILE) return tooMany(total)
  return look === undefined ? undefined : barcodeHold(ready, look)
}

/**
 * Why the label cannot carry these barcodes (the PDF and ZPL routes refuse with 422): an FNSKU Code 128 cannot carry,
 * or bars that do not fit the label's slot even at one printer dot per module. Else undefined.
 */
export function barcodeHold(lines: readonly LabelLine[], look: TemplateLook | null): string | undefined {
  for (const l of lines) {
    if (!l.fnsku) continue
    if (!encodeCode128(l.fnsku)) return `The FNSKU of ${l.sku} holds a character a barcode cannot carry: correct it first.`
    const g = previewWords(l, look, '').geometry
    if (g.bars && !g.bars.fits) return barsReadout(g)?.warn ?? undefined
  }
  return undefined
}
export function outputPlan(lines: readonly LabelLine[], look: TemplateLook | null): OutputPlan {
  const counted = lines.filter((l) => l.quantity > 0)
  if (counted.length === 0) return { ok: false, reason: NO_LABELS }
  const ready = counted.filter((l) => l.fnsku && !l.loading)
  const left = counted.filter((l) => !ready.includes(l)).map((l) => l.sku)
  if (ready.length === 0) return { ok: false, reason: noFnsku(left) }
  const total = totalLabels(ready)
  if (total > MAX_LABELS_PER_FILE) return { ok: false, reason: tooMany(total) }
  const notes: string[] = []
  if (left.length > 0) notes.push(`Left out, no FNSKU yet: ${skuList(left)}.`)
  const untitled = switchOn(look, 'showListingTitle') ? ready.filter((l) => !l.listingTitle).map((l) => l.sku) : []
  if (untitled.length > 0) notes.push(`No listing title for ${skuList(untitled)}: Amazon asks for one on the label.`)
  const odd = ready.filter((l) => !FNSKU_RE.test(l.fnsku.trim().toUpperCase())).map((l) => l.sku)
  if (odd.length > 0) notes.push(`The FNSKU of ${skuList(odd)} does not look like Amazon's (X and 9 letters or digits).`)
  const items = ready.flatMap((l) => {
    const item = { sku: l.sku, fnsku: l.fnsku, asin: l.asin, quantity: l.quantity, productName: l.productName, listingTitle: l.listingTitle, variationAttributes: l.variationAttributes, imageUrl: l.imageUrl }
    return Array.from({ length: l.quantity }, () => item)
  })
  return { ok: true, items, total, notes }
}

/** The request of an output: its route and body (PDF and Print one label per page, A4 on sheets, ZPL at the template's dpi). */
export function outputRequest(kind: OutputKind, items: ReadonlyArray<Record<string, unknown>>, look: TemplateLook | null): { path: string; body: Record<string, unknown> } {
  const template = outputTemplate(look)
  if (kind === 'zpl') return { path: '/api/fulfillment/fnsku/zpl', body: { items, template, dpi: dpiOf(template.dpi) } }
  return { path: '/api/fulfillment/fnsku/pdf', body: { items, template, mode: kind === 'a4' ? 'a4' : 'label' } }
}

/** Labels on one A4 sheet: the ONE sheet formula the PDF service lays them out with (`@nexus/shared/barcode`). */
export function perSheet(look: TemplateLook | null): number {
  const { widthMm, heightMm } = sizeOf(look)
  return sheetLayout(widthMm, heightMm, outputTemplate(look)).total
}

/** The file's name: the plan or shipment it came from, the day, the kind. */
export function outputFileName(kind: OutputKind, source: string | null, day: string, dpi: PrinterDpi = 203): string {
  const from = source ? `${source.replace(/[^\w-]/g, '_')}-` : ''
  return kind === 'zpl' ? `fnsku-${from}${day}-${dpi}dpi.zpl` : `fnsku-${from}${day}-${kind === 'a4' ? 'a4' : 'label'}.pdf`
}

export interface Notice { tone: 'success' | 'danger'; title: string; description: string }

/** The board's success notices, and what really happened to the file (downloaded, or opened in a new tab). */
export function outputDone(kind: OutputKind, total: number, look: TemplateLook | null, notes: readonly string[], opened: boolean): Notice {
  const size = sizeWords(look)
  const where = opened ? 'It opens in a new tab.' : 'It is in your downloads.'
  const extra = notes.length > 0 ? ` ${notes.join(' ')}` : ''
  if (kind === 'a4') {
    const each = perSheet(look)
    const sheets = Math.max(1, Math.ceil(total / each))
    return { tone: 'success', title: `A4 sheets ready: ${plural(sheets, 'sheet')}`, description: `${plural(total, 'label')}, ${each} to a sheet, for a regular printer. ${where}${extra}` }
  }
  if (kind === 'zpl') return { tone: 'success', title: 'ZPL file ready', description: `${plural(total, 'label')} in Zebra ZPL II at ${dpiOf(look?.dpi)} dpi. ${where}${extra}` }
  if (kind === 'preview') return { tone: 'success', title: `PDF preview: ${plural(total, 'label')}`, description: `One label per page at ${size}. ${opened ? 'It opens in a new tab: nothing is downloaded.' : 'It is in your downloads.'}${extra}` }
  if (kind === 'print') return { tone: 'success', title: `Ready to print: ${plural(total, 'label')}`, description: `One label per page at ${size}. ${opened ? 'It opens in a new tab: print it from there at 100 % (Actual size), never “Fit to page”.' : 'It is in your downloads: print it at 100 % (Actual size), never “Fit to page”.'}${extra}` }
  return { tone: 'success', title: `PDF ready: ${plural(total, 'label')}`, description: `One label per page at ${size}, for a thermal printer. ${where}${extra}` }
}

const OUTPUT_NAME: Record<OutputKind, string> = { pdf: 'The PDF', a4: 'The A4 sheets', zpl: 'The ZPL file', print: 'The labels to print', preview: 'The PDF preview' }
export const outputFailed = (kind: OutputKind, reason: string): Notice =>
  ({ tone: 'danger', title: `${OUTPUT_NAME[kind]} could not be made`, description: `${reason} Nothing was printed.` })

export const templateSaved = (name: string, updated: boolean): Notice => ({
  tone: 'success',
  title: updated ? 'Template updated' : 'Template saved',
  description: `“${name}” is saved for everyone in this business, with every setting of the label.`,
})
/** A refused save changed nothing; a save whose answer never came may or may not have happened (`unknown`). */
export const templateFailed = (reason: string, unknown = false): Notice => (unknown
  ? { tone: 'danger', title: 'The template may or may not be saved', description: `${reason} Look in Saved template before you save again: the list is read again now.` }
  : { tone: 'danger', title: 'The template could not be saved', description: `${reason} Nothing was changed.` })

/* ── The SKU tools (plan §2 SKUs card, PR 7) ───────────────────────────────────────────────────── */

const ASIN_RE = /^B0[A-Z0-9]{8}$/
/** The old designer's format hint for a typed FNSKU, or null when it looks right (or is empty). */
export function fnskuHint(value: string): string | null {
  const v = value.trim().toUpperCase()
  if (!v || FNSKU_RE.test(v)) return null
  if (ASIN_RE.test(v)) return 'Looks like an ASIN: an FNSKU starts with X.'
  if (v.length !== 10) return `An FNSKU has 10 letters and digits; this has ${v.length}.`
  if (!v.startsWith('X')) return 'An FNSKU starts with X.'
  return 'Only the letters A–Z and the digits 0–9.'
}

/** An FNSKU typed by a person: it locks the line (no look-up replaces it); cleared, it unlocks and is read again. */
export function setFnsku(lines: readonly LabelLine[], sku: string, typed: string): LabelLine[] {
  const v = typed.trim().toUpperCase()
  return lines.map((l) => (l.sku !== sku ? l : v ? { ...l, fnsku: v, manuallyEdited: true, error: undefined } : { ...l, fnsku: '', manuallyEdited: false, error: undefined }))
}

/** The SKUs in pasted text: one per line or comma, trimmed, each once. */
export const pastedSkus = (text: string): string[] => [...new Set(text.split(/[\n,;\t]+/).map((t) => t.trim()).filter(Boolean))]

/** Pasted SKUs added at 1 label each (the look-up fills them in); one already on the list is skipped. */
export function addPasted(lines: readonly LabelLine[], skus: readonly string[]): { next: LabelLine[]; added: string[]; skipped: number } {
  const have = new Set(lines.map((l) => l.sku))
  const added = skus.filter((k) => !have.has(k))
  return { next: [...lines, ...added.map((k) => bare(k, 1))], added, skipped: skus.length - added.length }
}
export const pastedWords = (added: number, skipped: number): string =>
  `Added ${added}${skipped > 0 ? `, skipped ${skipped} already on the list` : ''}.`

/**
 * A scan: an FNSKU (X and 9) adds a label for it, or one more if a line has it; any other code is a SKU, added (and
 * read) or one more. Returns the list, the SKU to select, the SKU to read (or null) and what the field says.
 */
export function scanned(lines: readonly LabelLine[], raw: string): { next: LabelLine[]; sku: string; read: string | null; words: string } | null {
  const v = raw.trim()
  if (!v) return null
  const up = v.toUpperCase()
  if (FNSKU_RE.test(up)) {
    const had = lines.find((l) => l.fnsku === up)
    if (had) return { next: lines.map((l) => (l === had ? { ...l, quantity: clampQty(l.quantity + 1) } : l)), sku: had.sku, read: null, words: `${up}: one more label.` }
    return { next: [...lines, { ...bare(up, 1), fnsku: up, manuallyEdited: true }], sku: up, read: null, words: `${up}: added as a label of its own.` }
  }
  const had = lines.find((l) => l.sku === v)
  if (had) return { next: lines.map((l) => (l === had ? { ...l, quantity: clampQty(l.quantity + 1) } : l)), sku: v, read: null, words: `${v}: one more label.` }
  return { next: [...lines, bare(v, 1)], sku: v, read: v, words: `${v}: added; reading its FNSKU.` }
}

/** The list in a new order: `order` is the shown SKUs (a search may hide some); the hidden ones keep their places. */
export function reorderLines(lines: readonly LabelLine[], order: readonly string[]): LabelLine[] {
  const moved = new Set(order)
  const queue = order.map((k) => lines.find((l) => l.sku === k)).filter((l): l is LabelLine => !!l)
  return lines.map((l) => (moved.has(l.sku) ? queue.shift() ?? l : l))
}

export const removeLines = (lines: readonly LabelLine[], skus: ReadonlySet<string>): LabelLine[] => lines.filter((l) => !skus.has(l.sku))

/** The SKUs a re-read asks for: every line not typed by a person. */
export const refetchable = (lines: readonly LabelLine[]): string[] => lines.filter((l) => !l.manuallyEdited).map((l) => l.sku)

/**
 * What the outputs ask before they print (plan §2: "a malformed FNSKU or a missing title asks first"): one sentence per
 * kind of doubt, or none. Only lines that print count.
 */
export function outputDoubts(lines: readonly LabelLine[], look: TemplateLook | null): string[] {
  const ready = lines.filter((l) => l.quantity > 0 && l.fnsku && !l.loading)
  const odd = ready.filter((l) => !FNSKU_RE.test(l.fnsku)).map((l) => l.sku)
  const titleOn = (look?.showListingTitle ?? true) !== false
  const untitled = titleOn ? ready.filter((l) => !(l.listingTitle ?? '').trim() && !(l.productName ?? '').trim()).map((l) => l.sku) : []
  const out: string[] = []
  if (odd.length) out.push(`${plural(odd.length, 'FNSKU')} ${odd.length === 1 ? 'does' : 'do'} not look like Amazon's (X and 9 letters or digits): ${skuList(odd)}. A wrong barcode sends the units to the wrong listing.`)
  if (untitled.length) out.push(`${plural(untitled.length, 'label')} ${untitled.length === 1 ? 'has' : 'have'} no title: ${skuList(untitled)}. Amazon asks for one.`)
  return out
}

export const SKU_TOOLS_COPY = {
  addMode: 'Add SKUs by',
  search: 'Search',
  paste: 'Paste',
  scan: 'Scan',
  pasteLabel: 'SKUs, one per line or comma',
  pasteAdd: 'Add SKUs',
  pasteEmpty: 'Paste or type at least one SKU.',
  scanLabel: 'Scan a SKU or an FNSKU',
  scanHint: 'A scanner types the code and Enter. An FNSKU adds a label of its own; a SKU is read from Amazon.',
  fnsku: 'FNSKU',
  fnskuLocked: 'Typed: no look-up replaces it. Clear it to read it again.',
  locked: 'Typed',
  selectAll: 'Select all',
  select: (sku: string) => `Select ${sku}`,
  deleteSelected: (n: number) => `Delete ${n} selected`,
  noneSelected: 'Select SKUs first.',
  refetch: 'Read FNSKUs again',
  refetchHeld: 'No SKU to read: every FNSKU on the list was typed.',
  clear: 'Clear all',
  clearHeld: 'The list is empty.',
  more: 'More',
  moreLabel: 'More outputs',
  print: 'Print',
  printHint: 'Print at 100 % (Actual size), never “Fit to page”.',
  svg: 'SVG file',
  preview: 'Preview PDF',
} as const

/* ── Manage templates (plan PR 6) ─────────────────────────────────────────────────────────────── */

export type ManageVerb = 'new' | 'copy' | 'default' | 'rename' | 'delete'

/** A name no template has yet: "Name (copy)", then "Name (copy 2)", … */
export function copyName(templates: readonly SavedTemplate[], base: string): string {
  const root = base.trim().replace(/ \(copy(?: \d+)?\)$/, '') || 'Labels'
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${root} (copy)` : `${root} (copy ${n})`
    if (!sameName(templates, name)) return name
  }
}

/** Why a manage button waits, else undefined (the button stays live and says why on focus, R-held). */
export function manageHeld(verb: ManageVerb, active: SavedTemplate | null, typed: string, templates: readonly SavedTemplate[], busy: string | undefined): string | undefined {
  if (busy) return busy
  if (verb !== 'new' && !active) return 'Pick a saved template first.'
  if (verb === 'default' && active?.isDefault) return 'This template is the default already.'
  if (verb === 'rename') {
    const name = typed.trim()
    if (!name) return 'Type the new name in Template name first.'
    const other = sameName(templates, name)
    if (other && other.id !== active?.id) return `A template is called “${other.name}” already.`
    if (other && other.id === active?.id && other.name === name) return 'That is its name already.'
  }
  if (verb === 'new') {
    const other = typed.trim() ? sameName(templates, typed) : null
    if (other) return `A template is called “${other.name}” already: Save as template saves over it.`
  }
  return undefined
}

export const MANAGE_COPY = {
  saveNew: 'Save as new',
  copy: 'Duplicate',
  setDefault: 'Set as default',
  rename: 'Rename',
  remove: 'Delete',
  keep: 'Keep template',
  hint: 'Template name names a new template or a renamed one; the default is what the page opens with.',
  done: {
    new: (n: string) => ({ tone: 'success', title: 'Template saved', description: `“${n}” is a new template, with every setting of the label.` }),
    copy: (n: string) => ({ tone: 'success', title: 'Template duplicated', description: `“${n}” is a copy of the saved template.` }),
    default: (n: string) => ({ tone: 'success', title: 'Default template set', description: `The page opens with “${n}” for everyone in this business.` }),
    rename: (n: string) => ({ tone: 'success', title: 'Template renamed', description: `It is called “${n}” now.` }),
    delete: (n: string) => ({ tone: 'success', title: 'Template deleted', description: `“${n}” is gone. The label keeps its settings until you pick another template.` }),
  } satisfies Record<ManageVerb, (n: string) => Notice>,
  failed: {
    new: 'The template could not be saved', copy: 'The template could not be duplicated', default: 'The default could not be set',
    rename: 'The template could not be renamed', delete: 'The template could not be deleted',
  } satisfies Record<ManageVerb, string>,
} as const

/** The Delete question (R7 exception: the dismiss keeps the template). */
export const deleteQuestion = (t: SavedTemplate) => ({
  level: 'confirm' as const,
  title: `Delete “${t.name}”?`,
  confirmLabel: 'Delete template',
  consequences: [
    `The template is deleted for everyone in this business.${t.isDefault ? ' It is the default: the page then opens with the Nexus default.' : ''}`,
    'Labels already printed or downloaded do not change.',
  ],
})

/** Where the saved templates stand: being read, read, or the read failed. */
export type TemplatesRead = 'reading' | 'read' | 'failed'

/**
 * What a press of Save as template does. Never a twin: while the templates are being read it waits; when the read
 * failed, or the last save's outcome is not known (no answer, or still running), it reads them again first; then a
 * name a template has saves over it (PUT) and a new name makes one (POST).
 */
export function saveStep(read: TemplatesRead, unsure: boolean, templates: readonly SavedTemplate[], name: string):
  { kind: 'wait' } | { kind: 'read' } | { kind: 'put'; target: SavedTemplate } | { kind: 'post' } {
  if (read === 'reading') return { kind: 'wait' }
  if (read === 'failed' || unsure) return { kind: 'read' }
  const target = sameName(templates, name)
  return target ? { kind: 'put', target } : { kind: 'post' }
}

/** The server's words for a refusal: its JSON `error`, else its text, else the status. */
export function refusal(status: number | null, text: string): string {
  if (status === null) return 'No answer from Nexus.'
  try {
    const body = JSON.parse(text) as { error?: unknown }
    if (typeof body?.error === 'string' && body.error) return /[.!?]$/.test(body.error) ? body.error : `${body.error}.`
  } catch { /* not JSON */ }
  const plain = text.trim()
  return plain && plain.length <= 200 ? (/[.!?]$/.test(plain) ? plain : `${plain}.`) : `Nexus answered ${status}.`
}

/* ── the page's words ─────────────────────────────────────────────────────────────────────────── */

export const PAGE_COPY = {
  title: 'FNSKU labels',
  subtitle: 'Amazon barcode labels for the units you send to FBA',
  a4: 'A4 sheets',
  zpl: 'ZPL',
  pdf: (total: number) => `Download PDF · ${plural(total, 'label')}`,
  /** Lines without an FNSKU, said beside the button's count (they are not in the file). */
  notPrinting: (labels: number) => `${plural(labels, 'label')} without an FNSKU will not print`,
  making: 'Making the file: wait for it.',
  template: 'Template',
  savedTemplate: 'Saved template',
  noTemplate: 'Nexus default (not saved)',
  size: 'Label size',
  market: 'Marketplace',
  marketHint: 'Which listing title goes on the label',
  name: 'Template name',
  nameHint: 'A name a template already has saves over it; a new name makes a new one.',
  save: 'Save as template',
  saving: 'Saving the template: wait for it.',
  readingTemplates: 'Reading the saved templates…',
  cannotDetach: 'This browser does not let the page keep the list, so Detach would lose it: the list stays on the plan.',
  detach: 'Detach',
  skus: 'SKUs',
  search: 'Search variant SKU or name',
  /** In the box: short enough for a phone. */
  searchShort: 'SKU or name',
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
  { keyLabel: 'j / ↓', label: 'Next SKU' },
  { keyLabel: 'k / ↑', label: 'Previous SKU' },
  { keyLabel: 'Delete', label: 'Remove the SKU' },
  { keyLabel: '⌘D', label: 'Download PDF' },
  { keyLabel: '⌘⇧D', label: 'A4 sheets' },
  { keyLabel: '⌘P', label: 'Print' },
  { keyLabel: '?', label: 'These keys' },
]
