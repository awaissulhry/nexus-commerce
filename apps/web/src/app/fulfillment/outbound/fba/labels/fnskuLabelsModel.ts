/**
 * Outbound › FBA shipments › FNSKU labels (`/fulfillment/outbound/fba/labels`, plan U9 PR 2 of 3; board O26FnskuLabels)
 * — the pure part: the address (`?plan=` / `?shipmentId=`), the SKU list (seeded from an FBA plan or an inbound
 * shipment, added from the catalogue, quantities), the server's FNSKU look-up merged in, and the label preview in words.
 * Framework-free: the tests import it in Node.
 *
 * Honest by construction: an FNSKU, a listing title or a size is shown only when the server sent it. A line without an
 * FNSKU says so; it is never drawn as a barcode.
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
  /** The FNSKU look-up is on its way. */
  loading?: boolean
  /** The look-up's sentence when it found no FNSKU (SP-API not set up, not enrolled in FBA). */
  error?: string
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

/** An FBA plan's lines: the SKU and the units the plan sends (one label per unit). */
export const linesFromPlan = (plan: Pick<FbaPlanView, 'lines'>): LabelLine[] =>
  linesOf(plan.lines.map((l) => ({ sku: l.sku, quantity: l.quantity })))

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

/** Adds a variant: one more label when it is already on the list, else a new line of 1 at the end. */
export function addVariant(lines: readonly LabelLine[], v: VariantHit): LabelLine[] {
  if (lines.some((l) => l.sku === v.sku)) return lines.map((l) => (l.sku === v.sku ? { ...l, quantity: clampQty(l.quantity + 1) } : l))
  return [...lines, {
    ...bare(v.sku, 1), fnsku: v.fnsku ?? '', asin: v.asin ?? null, productName: v.productName, variationAttributes: v.variationAttributes ?? {}, imageUrl: v.imageUrl,
  }]
}

/** A typed quantity: digits only, 0 – MAX_LABELS; anything else is 0. */
export const qtyOf = (typed: string | number): number => clampQty(typeof typed === 'number' ? typed : parseInt(typed, 10))

export const setQty = (lines: readonly LabelLine[], sku: string, quantity: number): LabelLine[] =>
  lines.map((l) => (l.sku === sku ? { ...l, quantity: clampQty(quantity) } : l))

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

/** The SKUs the look-up should read: no FNSKU or no listing title yet. */
export const needsLookup = (lines: readonly LabelLine[]): string[] => lines.filter((l) => !l.fnsku || !l.listingTitle).map((l) => l.sku)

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

/** The look-up merged in: what the server sent fills what the line lacks; the asked SKUs stop loading. */
export function mergeLookup(lines: readonly LabelLine[], asked: readonly string[], hits: readonly LookupHit[]): LabelLine[] {
  return lines.map((l) => {
    if (!asked.includes(l.sku)) return l
    const hit = hits.find((h) => h.sku === l.sku)
    if (!hit) return { ...l, loading: false }
    return {
      ...l,
      loading: false,
      fnsku: hit.fnsku || l.fnsku,
      asin: l.asin ?? hit.asin ?? null,
      error: hit.fnsku || l.fnsku ? undefined : hit.error ?? NO_FNSKU,
      productName: l.productName ?? hit.productName,
      listingTitle: hit.listingTitle ?? l.listingTitle,
      variationAttributes: Object.keys(l.variationAttributes).length > 0 ? l.variationAttributes : hit.variationAttributes ?? {},
      imageUrl: l.imageUrl ?? hit.imageUrl,
    }
  })
}

export const markLoading = (lines: readonly LabelLine[], asked: readonly string[]): LabelLine[] =>
  lines.map((l) => (asked.includes(l.sku) ? { ...l, loading: true } : l))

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

export const NO_FNSKU = 'No FNSKU: Amazon has none for this SKU yet'

export interface LineWords {
  /** "GALE Touring Jacket · Black · L" (the SKU when the name is not known). */
  title: string
  sku: string
  /** The FNSKU, "Reading the FNSKU…", or why there is none. */
  fnsku: string
  /** No FNSKU (and not loading): the line prints nothing until it has one. */
  missing: boolean
  qty: number
}

export function lineWords(l: LabelLine): LineWords {
  const variant = [attrOf(l.variationAttributes, 'color'), attrOf(l.variationAttributes, 'size')].filter(Boolean).join(' · ')
  const name = l.productName?.trim() || l.sku
  return {
    title: variant ? `${name} · ${variant}` : name,
    sku: l.sku,
    fnsku: l.fnsku || (l.loading ? 'Reading the FNSKU…' : l.error ?? NO_FNSKU),
    missing: !l.fnsku && !l.loading,
    qty: l.quantity,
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
  return {
    title: `From the FBA plan “${planName(plan)}”${conf ? ` · ${conf}` : ''}`,
    description: `${plural(lines.length, 'SKU')} and their ${plural(totalLabels(lines), 'unit')}, read from the plan. Change a quantity to print spares.`,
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

/** The part of a saved template (`/api/fulfillment/fnsku/templates`) the preview draws. */
export interface TemplateLook {
  labelSize?: { widthMm?: number; heightMm?: number }
  logoUrl?: string
  showLogo?: boolean
  showSizeBox?: boolean
  sizeBoxLabel?: string
  showListingTitle?: boolean
  showCondition?: boolean
  condition?: string
  rows?: Array<{ badgeText?: string; valueSource?: string; customValue?: string; show?: boolean }>
}

/** The template the label prints with when the business has saved none (the designer's default). */
export const DEFAULT_LOOK: Required<Pick<TemplateLook, 'labelSize' | 'showSizeBox' | 'sizeBoxLabel' | 'showListingTitle' | 'showCondition' | 'condition' | 'rows'>> = {
  labelSize: { widthMm: 50, heightMm: 25 },
  showSizeBox: true,
  sizeBoxLabel: 'SIZE',
  showListingTitle: true,
  showCondition: true,
  condition: 'New',
  rows: [
    { badgeText: 'MODEL', valueSource: 'productName', show: true },
    { badgeText: 'COLOR', valueSource: 'color', show: true },
    { badgeText: 'GEN.', valueSource: 'gender', show: true },
  ],
}

/** The business's default saved template (else its first), from the templates read; null when it has none. */
export function defaultTemplate(body: unknown): { name: string; config: TemplateLook } | null {
  const items = body && typeof body === 'object' && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : []
  const list = items.filter((t): t is { name: string; isDefault?: boolean; config: TemplateLook } =>
    !!t && typeof t === 'object' && typeof (t as { name?: unknown }).name === 'string' && !!(t as { config?: unknown }).config)
  const pick = list.find((t) => t.isDefault) ?? list[0]
  return pick ? { name: pick.name, config: pick.config } : null
}

export interface PreviewWords {
  /** "Preview · GALE-JKT-BLK-L". */
  heading: string
  /** "50 × 25 mm · Amazon DE". */
  meta: string
  widthMm: number
  heightMm: number
  logoUrl: string | null
  rows: Array<{ badge: string; value: string }>
  /** The size box: its header and the size; null when the template hides it or the SKU has no size. */
  size: { label: string; value: string } | null
  fnsku: string | null
  listing: string | null
  condition: string | null
  /** The figure's name for a screen reader. */
  name: string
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

const mm = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}`

export function previewWords(l: LabelLine, look: TemplateLook | null, market: string): PreviewWords {
  const t = { ...DEFAULT_LOOK, ...(look ?? {}) }
  const widthMm = t.labelSize?.widthMm || DEFAULT_LOOK.labelSize.widthMm!
  const heightMm = t.labelSize?.heightMm || DEFAULT_LOOK.labelSize.heightMm!
  const size = attrOf(l.variationAttributes, 'size')
  return {
    heading: `Preview · ${l.sku}`,
    meta: `${mm(widthMm)} × ${mm(heightMm)} mm · Amazon ${market}`,
    widthMm,
    heightMm,
    logoUrl: t.showLogo !== false && t.logoUrl ? t.logoUrl : null,
    rows: (t.rows ?? []).filter((r) => r.show !== false).map((r) => ({ badge: r.badgeText ?? '', value: rowValue(r.valueSource, r.customValue, l) })).filter((r) => r.value),
    size: t.showSizeBox !== false && size ? { label: t.sizeBoxLabel || 'SIZE', value: size } : null,
    fnsku: l.fnsku || null,
    listing: t.showListingTitle !== false ? l.listingTitle : null,
    condition: t.showCondition !== false ? t.condition || 'New' : null,
    name: l.fnsku ? `Label preview for ${l.sku}, FNSKU ${l.fnsku}` : `Label preview for ${l.sku}, no FNSKU yet`,
  }
}

/** Preview scale: 6 px per label millimetre (board O26: 50 × 25 mm → 300 × 150 px). */
export const PREVIEW_PX_PER_MM = 6

/* ── the page's words ─────────────────────────────────────────────────────────────────────────── */

/** The market the labels are for: the plan's, else the one this browser last used, else IT. */
export function marketOf(planMarket: string | null | undefined, stored: string | null | undefined): string {
  return (planMarket || stored || 'IT').toUpperCase()
}
export const MARKET_KEY = 'fnsku-label-marketplace'
export const LIST_KEY = 'fnsku-label-items'

/** The list kept in this browser (the old designer's payload, version 2). Lines only; nothing transient. */
export function readStoredList(raw: string | null): LabelLine[] {
  try {
    const parsed = raw ? JSON.parse(raw) : null
    const items: unknown[] = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && Array.isArray(parsed.items) ? parsed.items : []
    return items.flatMap((i) => {
      const it = (i && typeof i === 'object' ? i : {}) as Partial<LabelLine>
      if (typeof it.sku !== 'string' || !it.sku) return []
      return [{
        ...bare(it.sku, typeof it.quantity === 'number' ? it.quantity : 1),
        fnsku: typeof it.fnsku === 'string' ? it.fnsku : '',
        asin: typeof it.asin === 'string' ? it.asin : null,
        productName: typeof it.productName === 'string' ? it.productName : null,
        listingTitle: typeof it.listingTitle === 'string' ? it.listingTitle : null,
        variationAttributes: it.variationAttributes && typeof it.variationAttributes === 'object' ? it.variationAttributes : {},
        imageUrl: typeof it.imageUrl === 'string' ? it.imageUrl : null,
      }]
    })
  } catch {
    return []
  }
}
export const storedList = (lines: readonly LabelLine[]): string =>
  JSON.stringify({ version: 2, items: lines.map(({ loading: _l, error: _e, ...line }) => line) })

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
  fewer: (sku: string) => `One fewer ${sku}`,
  more: (sku: string) => `One more ${sku}`,
  qty: (sku: string) => `Labels for ${sku}`,
  empty: { title: 'No SKUs yet', description: 'Search a variant SKU or name above and add it, or open this page from an FBA plan.' },
  noMatch: 'No SKU on the list matches the search.',
  pick: { title: 'No label to show', description: 'Add a SKU: its label shows here as it prints.' },
  paper: 'Printed label, shown as it prints: white paper in light and dark',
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
