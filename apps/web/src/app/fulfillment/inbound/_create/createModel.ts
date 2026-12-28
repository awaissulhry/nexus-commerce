/**
 * ISR v2 IN-4 — New inbound (board I11NewInbound): the pure part of the dialog. What it holds, the lines (picked or
 * pasted), the checks before anything is sent and the one POST body.
 *
 * Kept from the old create dialog (notes/IN-1-live-inventory.md §1.5): type (Supplier / Manufacturing), expected arrival,
 * reference, ASN number, carrier (the API list, else the offline list) + tracking number + own tracking link, currency +
 * rate to EUR, the four extra costs, notes, lines (SKU, quantity, unit cost) and the CSV paste.
 * New (I11): the warehouse (the route takes warehouseId; the old dialog sent none), a product search per line (the
 * line keeps its productId, so a receipt books stock), paste with the cost in units, not cents (B5: the rate said "to
 * EUR"). Left out on purpose (I11 design notes): the PO picker (bug B3: a sent PO is already Expected), the dead ASN
 * file field (Files tab after create), Old FBA and Transfer types (they live in Outbound and Stock).
 * A supplier's delivery without a PO names its supplier; the search then shows that supplier's products first.
 */
import { CARRIER_TRACKING } from '../_arrivals/arrivalsModel'
import { countProblem } from '@/lib/typed-count'
import { amountError } from '@/lib/typed-money'
import { centsOf, rateValue } from '../_window/costsModel'

export type CreateType = 'SUPPLIER' | 'MANUFACTURING'
export const CREATE_TYPES: ReadonlyArray<{ value: CreateType; label: string }> = [
  { value: 'SUPPLIER', label: 'Supplier' },
  { value: 'MANUFACTURING', label: 'Manufacturing' },
]

export const EXTRA_COSTS = [
  { key: 'shippingCostCents', label: 'Shipping' },
  { key: 'customsCostCents', label: 'Customs' },
  { key: 'dutiesCostCents', label: 'Duty' },
  { key: 'insuranceCostCents', label: 'Insurance' },
] as const
export type ExtraCostKey = (typeof EXTRA_COSTS)[number]['key']

export const CREATE_WORDS = {
  title: 'New inbound',
  subtitle: 'Saves as a draft. Its units are expected in stock when you mark it as expected.',
  poTitle: 'Ordering from a supplier? Send the purchase order',
  poText: 'A sent PO is on Arrivals as Expected at once, with its lines. Make one here only for deliveries without a PO, or our own manufacturing.',
  referenceHint: 'Supplier invoice or delivery note',
  pasteHint: 'One line each: SKU, quantity, unit cost in the shipment currency (euro, not cents). Unknown SKUs are listed before anything is added.',
  notHereTitle: 'Not on this form',
  notHere: 'Old FBA and Transfer types (FBA → Outbound › FBA, transfers → Stock › Transfers). ASN file: Files tab after create.',
  supplierHint: 'Its products then stand first. A problem of this delivery can be claimed from them.',
  foot: 'Draft · you can edit everything until the first unit is received',
  find: 'Find a product by SKU, name or brand',
  /** The same in the box on a phone. */
  findShort: 'SKU, name or brand',
  typeMore: 'Type two letters or more of a SKU, a name or a brand.',
  noMatch: 'No product matches. A parent product cannot be expected: pick one of its sizes or colours.',
} as const

/** The offline list (kept in step with apps/api/src/services/carriers.service.ts): the form still works without the API. */
export const CARRIERS_OFFLINE: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'BRT', label: 'BRT (Bartolini)' },
  { value: 'POSTE', label: 'Poste Italiane' },
  { value: 'GLS', label: 'GLS Italy' },
  { value: 'SDA', label: 'SDA' },
  { value: 'TNT', label: 'TNT (FedEx)' },
  { value: 'DHL', label: 'DHL Express' },
  { value: 'UPS', label: 'UPS' },
  { value: 'FEDEX', label: 'FedEx' },
  { value: 'DSV', label: 'DSV' },
  { value: 'DPD', label: 'DPD' },
  { value: 'CHRONOPOST', label: 'Chronopost' },
  { value: 'OTHER', label: 'Other' },
]

/** GET /fulfillment/carriers/inbound → options; a bad answer keeps the offline list. */
export function carrierOptions(body: unknown): Array<{ value: string; label: string }> {
  const items = body && typeof body === 'object' ? (body as { items?: unknown }).items : null
  if (!Array.isArray(items)) return [...CARRIERS_OFFLINE]
  const out = items.flatMap((c) => {
    const x = c as { code?: unknown; label?: unknown } | null
    return x && typeof x.code === 'string' && x.code ? [{ value: x.code, label: typeof x.label === 'string' && x.label ? x.label : x.code }] : []
  })
  return out.length ? out : [...CARRIERS_OFFLINE]
}

/** Under "Own tracking link": what an empty field means for this carrier and number. */
export function ownLinkHint(carrierCode: string, trackingNumber: string, carrierLabel?: string | null): string {
  const code = carrierCode.trim().toUpperCase()
  const known = code ? CARRIER_TRACKING[code] : undefined
  if (!code) return 'Choose a carrier first, or paste the full tracking link here.'
  if (!known) return `Nexus has no link for ${carrierLabel || code}: paste the tracking link here.`
  const n = trackingNumber.trim()
  if (!n) return `Empty = we build the ${known.name} link from the number`
  return `Empty = ${shortLink(known.url(n))}`
}

/** "https://www.dhl.com/…tracking-id=JD014600005972": the host and the last part, nothing long in between. */
export function shortLink(url: string): string {
  const m = url.match(/^(https?:\/\/[^/]+\/)(.*)$/)
  if (!m || m[2].length <= 24) return url
  const cut = Math.max(m[2].lastIndexOf('?'), m[2].lastIndexOf('&'), m[2].lastIndexOf('/'))
  return `${m[1]}…${m[2].slice(cut + 1)}`
}

// ── Lines ──

export interface CreateLine {
  /** For React only. */
  key: string
  productId: string
  sku: string
  title: string
  image: string | null
  /** As typed: "24". */
  qty: string
  /** As typed, in the shipment's currency: "42.50". */
  cost: string
}

/** A product the search found (a sellable SKU: a variation or a product without variations). */
export interface ProductChoice { productId: string; sku: string; title: string; image: string | null; /** One of the chosen supplier's products. */ ofSupplier?: boolean }

export const productSearchPath = (q: string, limit = 12): string =>
  `/products/search?search=${encodeURIComponent(q.trim())}&includeChildren=true&limit=${limit}`

/** IB-7 — the database SKU lookup (exact SKU, then prefix; ≤ 20; a product made a minute ago is found). */
export const skuLookupPath = (q: string, limit = 12, supplierId = ''): string =>
  `/fulfillment/inbound/sku-lookup?q=${encodeURIComponent(q.trim())}&limit=${limit}${supplierId ? `&supplierId=${encodeURIComponent(supplierId)}` : ''}`

/** GET /products/search (and the SKU lookup, same shape) → choices; a parent (it has sizes or colours) cannot be expected, so it is left out. */
export function productChoices(body: unknown): ProductChoice[] {
  const items = body && typeof body === 'object' ? (body as { items?: unknown }).items : null
  if (!Array.isArray(items)) return []
  const seen = new Set<string>()
  return items.flatMap((raw): ProductChoice[] => {
    const p = raw as { id?: unknown; sku?: unknown; name?: unknown; imageUrl?: unknown; isParent?: unknown; ofSupplier?: unknown } | null
    if (!p || typeof p.id !== 'string' || typeof p.sku !== 'string' || !p.sku.trim() || p.isParent === true || seen.has(p.id)) return []
    seen.add(p.id)
    return [{ productId: p.id, sku: p.sku.trim(), title: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : p.sku.trim(), image: typeof p.imageUrl === 'string' && p.imageUrl ? p.imageUrl : null, ...(p.ofSupplier === true ? { ofSupplier: true } : {}) }]
  })
}

let seq = 0
export function lineOf(p: ProductChoice, qty = '', cost = ''): CreateLine {
  seq += 1
  return { key: `l${seq}`, productId: p.productId, sku: p.sku, title: p.title, image: p.image, qty, cost }
}

/** Add a product; one already on the list keeps its line (its quantity grows when a quantity comes with it). */
export function withLine(lines: readonly CreateLine[], p: ProductChoice, qty = '', cost = ''): CreateLine[] {
  const at = lines.findIndex((l) => l.productId === p.productId)
  if (at < 0) return [...lines, lineOf(p, qty, cost)]
  const had = lines[at]
  const sumQty = /^\d+$/.test(had.qty.trim()) && /^\d+$/.test(qty.trim()) ? String(Number(had.qty) + Number(qty)) : qty || had.qty
  return lines.map((l, i) => (i === at ? { ...l, qty: sumQty, cost: cost || l.cost } : l))
}

// ── Paste lines ──

export interface PastedRow { sku: string; qty: number; cost: string; line: number }
export interface PasteRead { rows: PastedRow[]; bad: string[] }

/** "SKU, quantity, unit cost" per line (cost in units of the shipment's currency, optional). A header line is skipped. */
export function readPaste(text: string): PasteRead {
  const rows: PastedRow[] = []
  const bad: string[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    // A tab (a spreadsheet) or a semicolon ("42,50" as a decimal) splits when there is one; else a comma.
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ','
    const cells = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''))
    const [sku, qtyText = '', costText = ''] = cells
    if (i === 0 && qtyText && !/^\d+$/.test(qtyText) && /qty|quantity|sku/i.test(line)) return
    if (!sku) { bad.push(`Line ${i + 1}: no SKU.`); return }
    if (!/^\d+$/.test(qtyText) || Number(qtyText) <= 0) { bad.push(`Line ${i + 1} (${sku}): the quantity must be a whole number above 0.`); return }
    const cents = centsOf(costText)
    if (cents === undefined) { bad.push(`Line ${i + 1} (${sku}): ${amountError(costText, `the unit cost "${costText}" is not an amount like 42.50.`)}`); return }
    rows.push({ sku, qty: Number(qtyText), cost: cents === null ? '' : (cents / 100).toFixed(2), line: i + 1 })
  })
  return { rows, bad }
}

/** The pasted rows matched to products (SKU, case ignored); the rest listed by SKU. Nothing is added while any is unknown. */
export function matchPaste(rows: readonly PastedRow[], found: ReadonlyMap<string, ProductChoice>): { matched: Array<{ p: ProductChoice; row: PastedRow }>; unknown: string[] } {
  const matched: Array<{ p: ProductChoice; row: PastedRow }> = []
  const unknown: string[] = []
  for (const row of rows) {
    const p = found.get(row.sku.toUpperCase())
    if (p) matched.push({ p, row })
    else if (!unknown.includes(row.sku)) unknown.push(row.sku)
  }
  return { matched, unknown }
}

/** The exact SKU among a search's choices (case ignored). */
export function exactSku(choices: readonly ProductChoice[], sku: string): ProductChoice | null {
  const want = sku.trim().toUpperCase()
  return choices.find((c) => c.sku.toUpperCase() === want) ?? null
}

// ── The draft ──

export interface CreateDraft {
  type: CreateType
  warehouseId: string
  /** The supplier; '' = not said. Our own manufacturing has none. */
  supplierId: string
  /** yyyy-mm-dd or ''. */
  expectedAt: string
  reference: string
  asnNumber: string
  carrierCode: string
  trackingNumber: string
  trackingUrl: string
  currency: string
  rate: string
  extras: Record<ExtraCostKey, string>
  notes: string
  lines: CreateLine[]
}

export function emptyCreate(warehouseId = ''): CreateDraft {
  return {
    type: 'SUPPLIER', warehouseId, supplierId: '', expectedAt: '', reference: '', asnNumber: '', carrierCode: '', trackingNumber: '', trackingUrl: '',
    currency: 'EUR', rate: '1.0000', extras: { shippingCostCents: '', customsCostCents: '', dutiesCostCents: '', insuranceCostCents: '' }, notes: '', lines: [],
  }
}

/** Has the person typed anything (closing then asks first)? */
export function createTouched(d: CreateDraft): boolean {
  const e = emptyCreate(d.warehouseId)
  return d.lines.length > 0 || (['supplierId', 'expectedAt', 'reference', 'asnNumber', 'carrierCode', 'trackingNumber', 'trackingUrl', 'notes'] as const).some((k) => d[k].trim() !== e[k])
    || d.currency !== 'EUR' || Object.values(d.extras).some((v) => v.trim() !== '') || d.type !== e.type
}

/** "1 EUR = 1.0000 EUR. For USD: 1 USD = 0.92 EUR" / "1 USD = 0.9210 EUR" (the rate is always TO EUR, fix B5). */
export function createRateHint(d: Pick<CreateDraft, 'currency' | 'rate'>): string {
  if (d.currency === 'EUR') return '1 EUR = 1.0000 EUR. For USD: 1 USD = 0.92 EUR'
  const r = rateValue(d)
  if (r === undefined) return 'A rate above 0, like 0.9210.'
  if (r === null) return `No rate yet: euros cannot be shown. 1 ${d.currency} = ? EUR`
  return `1 ${d.currency} = ${r.toFixed(4)} EUR`
}

export interface GoodsView { cents: number; lines: number; units: number; costed: boolean }
export function goodsOf(lines: readonly CreateLine[]): GoodsView {
  let cents = 0
  let units = 0
  let costed = lines.length > 0
  for (const l of lines) {
    const q = /^\d+$/.test(l.qty.trim()) ? Number(l.qty) : 0
    units += q
    const c = centsOf(l.cost)
    if (c == null) costed = false
    else cents += c * q
  }
  return { cents, lines: lines.length, units, costed }
}

export type CreateField = 'warehouseId' | 'trackingUrl' | 'rate' | 'lines' | ExtraCostKey | `qty:${string}` | `cost:${string}`
export interface CreateBody {
  type: CreateType
  warehouseId?: string
  supplierId?: string
  reference?: string
  asnNumber?: string
  expectedAt?: string
  carrierCode?: string
  trackingNumber?: string
  trackingUrl?: string
  notes?: string
  currencyCode: string
  exchangeRate?: number
  shippingCostCents?: number
  customsCostCents?: number
  dutiesCostCents?: number
  insuranceCostCents?: number
  items: Array<{ productId: string; sku: string; quantityExpected: number; unitCostCents?: number }>
}

const text = (v: string) => (v.trim() ? v.trim() : undefined)

/** One Create attempt: its idempotency key and the body it was made for (IB-5). */
export interface CreateAttempt { key: string; sig: string }

/**
 * The key for a Create tap (POST /fulfillment/inbound takes `idempotencyKey`; a retry with the same key returns the first
 * shipment). Made at the tap; the same body again ("Try again" after a lost answer) keeps it; a changed form gets a new one.
 * IB-9: the problem reports (window Add a problem, desk wrong item) use it the same way for POST …/discrepancies.
 */
export function createAttempt(prev: CreateAttempt | null, body: CreateBody | object, mint: () => string): CreateAttempt {
  const sig = JSON.stringify(body)
  return prev && prev.sig === sig ? prev : { key: mint(), sig }
}

/** A lost answer: safe to tap again, the same key makes it once. */
export const CREATE_LOST = 'Nexus did not answer. Try again: the same tap is sent again, so it is made once.'

/** A calendar day (yyyy-mm-dd) as the start of that day on this computer (the ETA days the lists show are local). */
export function dayToIso(day: string): string {
  return new Date(`${day}T00:00:00`).toISOString()
}

/** The checks and the POST body. Every problem is said by its field; nothing is sent while any stands. */
export function createBody(d: CreateDraft): { ok: true; body: CreateBody } | { ok: false; errors: Partial<Record<CreateField, string>> } {
  const errors: Partial<Record<CreateField, string>> = {}
  if (!d.warehouseId) errors.warehouseId = 'Choose the warehouse it arrives at.'
  const url = d.trackingUrl.trim()
  if (url && !/^https?:\/\/\S+$/i.test(url)) errors.trackingUrl = 'A web link that starts with https://'
  const rate = rateValue(d)
  if (rate === undefined) errors.rate = 'A rate above 0, like 0.9210.'
  const extras: Partial<Record<ExtraCostKey, number>> = {}
  for (const e of EXTRA_COSTS) {
    const c = centsOf(d.extras[e.key])
    if (c === undefined) errors[e.key] = amountError(d.extras[e.key], 'An amount like 120.00')
    else if (c !== null) extras[e.key] = c
  }
  if (d.lines.length === 0) errors.lines = 'Add at least one product.'
  const items: CreateBody['items'] = []
  for (const l of d.lines) {
    const q = l.qty.trim()
    if (!/^\d+$/.test(q) || Number(q) <= 0) errors[`qty:${l.key}`] = q && Number(q) !== 0 ? countProblem(q) ?? 'A whole number above 0.' : 'A whole number above 0.'
    const c = centsOf(l.cost)
    if (c === undefined) errors[`cost:${l.key}`] = amountError(l.cost, 'An amount like 42.50')
    items.push({ productId: l.productId, sku: l.sku, quantityExpected: Number(q), ...(c != null ? { unitCostCents: c } : {}) })
  }
  if (Object.keys(errors).length) return { ok: false, errors }
  return {
    ok: true,
    body: {
      type: d.type,
      warehouseId: d.warehouseId,
      supplierId: d.type === 'SUPPLIER' ? text(d.supplierId) : undefined,
      reference: text(d.reference),
      asnNumber: text(d.asnNumber),
      expectedAt: d.expectedAt ? dayToIso(d.expectedAt) : undefined,
      carrierCode: text(d.carrierCode),
      trackingNumber: text(d.trackingNumber),
      trackingUrl: text(url),
      notes: text(d.notes),
      currencyCode: d.currency,
      ...(rate != null ? { exchangeRate: rate } : {}),
      ...extras,
      items,
    },
  }
}

/** The first problem, for the footer ("2 things need a look"). */
export function problemsWords(errors: Partial<Record<CreateField, string>>): string | null {
  const n = Object.keys(errors).length
  if (n === 0) return null
  return n === 1 ? (Object.values(errors)[0] ?? null) : `${n} things need a look`
}

/** A refused create, in words: the server's sentence (TRANSFER_MOVED, FBA_MOVED, BAD_INPUT, OVER_PO …) or its status. */
export function createRefusal(body: { error?: unknown; code?: unknown } | null, status: number): string {
  const error = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : null
  if (status === 403) return 'You need the "Manage inbound" right to make a shipment.'
  return error ?? `Nexus answered ${status}. Nothing was made.`
}
