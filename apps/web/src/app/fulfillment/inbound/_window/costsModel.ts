/**
 * ISR v2 IN-6 — the window's Costs tab (board I15 WindowCosts). Pure: no React, no fetch.
 *
 *   costsDraftOf     the form from the shipment: currency, "Rate to EUR" (B5 fixed: the server reads the rate TO EUR),
 *                    shipping · customs · duty · insurance and every line's unit cost, all in the shipment's currency
 *   costsBody        PATCH /fulfillment/inbound/:id/costs in one go, with the version shown (409 VERSION_MOVED), or the
 *                    first thing wrong; only what changed is sent
 *   landedSteps      the landed cost (DS Waterfall): goods (expected × unit cost) + the four extras = landed cost, in euros
 *                    (× rate), the foreign amount beside it
 *   splitWords       extra cost per unit, by value or by quantity (the screen's own sum, nothing is saved)
 *   rateWords / costingWords   "1 USD = 0.9210 EUR · set 9 Dec by Sara" and "How stock is costed"
 */
import { amountError, typedCents, typedRate } from '@/lib/typed-money'
import { centsWords, moneyWords } from '../../_lib/money'
import { shortDay } from '../_arrivals/arrivalsModel'
import { type WindowHistoryRow, type WindowLine, type WindowShipment } from './windowModel'

export const CURRENCIES = [
  { code: 'EUR', name: 'Euro' },
  { code: 'USD', name: 'US dollar' },
  { code: 'GBP', name: 'British pound' },
  { code: 'CNY', name: 'Chinese yuan' },
  { code: 'CHF', name: 'Swiss franc' },
  { code: 'PLN', name: 'Polish złoty' },
  { code: 'SEK', name: 'Swedish krona' },
  { code: 'TRY', name: 'Turkish lira' },
  { code: 'INR', name: 'Indian rupee' },
  { code: 'PKR', name: 'Pakistani rupee' },
  { code: 'VND', name: 'Vietnamese đồng' },
] as const

export function currencyOptions(current: string | null | undefined): Array<{ code: string; label: string }> {
  const list: Array<{ code: string; name: string }> = CURRENCIES.map((c) => ({ code: c.code, name: c.name }))
  const cur = (current || '').toUpperCase()
  if (cur && !list.some((c) => c.code === cur)) list.push({ code: cur, name: cur })
  return list.map((c) => ({ code: c.code, label: `${c.code} · ${c.name}` }))
}

export const EXTRAS = [
  { key: 'shippingCostCents', label: 'Shipping' },
  { key: 'customsCostCents', label: 'Customs' },
  { key: 'dutiesCostCents', label: 'Duty' },
  { key: 'insuranceCostCents', label: 'Insurance' },
] as const
export type ExtraKey = (typeof EXTRAS)[number]['key']

type CostShipment = WindowShipment & Partial<Record<ExtraKey, number | null>>

export interface CostsDraft {
  currency: string
  /** As typed: "0.9210"; EUR has none. */
  rate: string
  extras: Record<ExtraKey, string>
  /** Line id → unit cost as typed ("46.15"), in the shipment's currency. */
  lines: Record<string, string>
}

const amount = (cents: number | null | undefined) => (cents == null ? '' : (cents / 100).toFixed(2))

export function costsDraftOf(s: CostShipment): CostsDraft {
  const cur = (s.currencyCode || 'EUR').toUpperCase()
  const rate = s.exchangeRate == null || s.exchangeRate === '' ? '' : Number(s.exchangeRate).toFixed(4)
  return {
    currency: cur,
    rate: cur === 'EUR' ? '' : rate,
    extras: Object.fromEntries(EXTRAS.map((e) => [e.key, amount(s[e.key])])) as Record<ExtraKey, string>,
    lines: Object.fromEntries(s.items.map((l) => [l.id, amount(l.unitCostCents)])),
  }
}

const sameDraft = (a: CostsDraft, b: CostsDraft) => JSON.stringify(a) === JSON.stringify(b)
export function costsDirty(d: CostsDraft, s: CostShipment): boolean {
  return !sameDraft(d, costsDraftOf(s))
}

/** "46.15", "46,15" → 4615; "1.234,56" → 123456; "" → null; anything else, "1.050" (it reads two ways) too → undefined (wrong). */
export function centsOf(text: string): number | null | undefined {
  // "46." is on its way to 46.15.
  return typedCents(text.trim().replace(/[.,]$/, ''))
}

export function rateValue(d: Pick<CostsDraft, 'currency' | 'rate'>): number | null | undefined {
  if (d.currency === 'EUR') return 1
  return typedRate(d.rate)
}

export interface CostsBody {
  expectedVersion: number
  currencyCode?: string
  exchangeRate?: number | null
  shippingCostCents?: number | null
  customsCostCents?: number | null
  dutiesCostCents?: number | null
  insuranceCostCents?: number | null
  items?: Array<{ id: string; unitCostCents: number | null }>
}

export type CostsError = { field: string; error: string }

/** The changes as the route wants them (header costs, rate and line costs in one go, version-checked), or what is wrong. */
export function costsBody(d: CostsDraft, s: CostShipment): { ok: true; body: CostsBody; changed: number } | { ok: false; errors: CostsError[] } {
  const was = costsDraftOf(s)
  const errors: CostsError[] = []
  const body: CostsBody = { expectedVersion: s.version }
  let changed = 0
  if (d.currency !== was.currency) { body.currencyCode = d.currency; changed += 1 }
  const rate = rateValue(d)
  if (rate === undefined) errors.push({ field: 'rate', error: 'A rate above 0, like 0.9210.' })
  else if (d.currency === 'EUR') {
    if (was.currency !== 'EUR' && s.exchangeRate != null) { body.exchangeRate = null; changed += 1 }
  } else if (d.rate !== was.rate || d.currency !== was.currency) { body.exchangeRate = rate; changed += 1 }
  for (const e of EXTRAS) {
    const c = centsOf(d.extras[e.key])
    if (c === undefined) { errors.push({ field: e.key, error: amountError(d.extras[e.key], 'An amount like 310.00.')! }); continue }
    if (d.extras[e.key] !== was.extras[e.key]) { body[e.key] = c; changed += 1 }
  }
  const items: Array<{ id: string; unitCostCents: number | null }> = []
  for (const l of s.items) {
    const text = d.lines[l.id] ?? ''
    const c = centsOf(text)
    if (c === undefined) { errors.push({ field: `line:${l.id}`, error: `${l.sku}: ${amountError(text, 'an amount like 46.15.')}` }); continue }
    if (text !== was.lines[l.id]) items.push({ id: l.id, unitCostCents: c })
  }
  if (items.length) { body.items = items; changed += items.length }
  if (errors.length) return { ok: false, errors }
  return { ok: true, body, changed }
}

// ── Euros ──

/** Cents in the draft's currency → euro cents (rate × ); null without a rate. */
export function euroCents(cents: number, d: Pick<CostsDraft, 'currency' | 'rate'>): number | null {
  const r = rateValue(d)
  if (r == null) return null
  return Math.round(cents * r)
}

/** A line's unit cost in euros as the Lines tab shows it ("€42.50"); the PO currency stays in the input. */
export function lineEuroWords(text: string, d: CostsDraft): string {
  const c = centsOf(text)
  if (c == null) return c === null ? 'No cost' : '—'
  const eur = euroCents(c, d)
  return eur == null ? centsWords(c, d.currency) : centsWords(eur, 'EUR')
}

/**
 * "vs PO": the typed unit cost against the PO line's price, in the shipment's currency. Two currencies are never compared
 * (no made-up rate): the PO price then stands alone with its own currency.
 */
export function versusPo(text: string, currency: string, line: Pick<WindowLine, 'poLine'>, poCurrency: string | null | undefined): { words: string; title: string; tone: 'same' | 'over' | 'under' | 'none' } {
  const po = line.poLine?.unitCostCents
  if (!line.poLine) return { words: '—', title: 'This line is not from a PO line', tone: 'none' }
  if (po == null) return { words: '—', title: 'The PO line has no price', tone: 'none' }
  const from = poCurrency || 'EUR'
  const price = centsWords(po, from)
  if (from !== currency) return { words: price, title: `PO price ${price}; the costs here are in ${currency}`, tone: 'none' }
  const own = centsOf(text)
  if (own == null) return { words: price, title: `PO price ${price}`, tone: 'none' }
  const gap = own - po
  if (gap === 0) return { words: 'Same', title: `PO price ${price}`, tone: 'same' }
  return { words: `${gap > 0 ? '+' : '−'}${centsWords(Math.abs(gap), currency)}`, title: `PO price ${price}`, tone: gap > 0 ? 'over' : 'under' }
}

export interface LandedStep { id: string; kind: 'start' | 'step' | 'total'; label: string; amount: number; tone?: 'info'; /** The same in the shipment's currency, in cents (exact, not back from euros). */ foreignCents: number }

/** Goods (expected × unit cost) + Shipping + Customs + Duty + Insurance = Landed cost, in euros (whole cents / 100). */
export function landedSteps(d: CostsDraft, s: WindowShipment): LandedStep[] | null {
  const r = rateValue(d)
  if (r == null) return null
  const goodsCents = s.items.reduce((n, l) => n + (centsOf(d.lines[l.id] ?? '') ?? 0) * l.quantityExpected, 0)
  const extras = EXTRAS.map((e) => ({ id: e.key, label: e.label, cents: centsOf(d.extras[e.key]) ?? 0 }))
  const total = goodsCents + extras.reduce((n, e) => n + e.cents, 0)
  const eur = (c: number) => Math.round(c * r) / 100
  return [
    { id: 'goods', kind: 'start', label: 'Goods (expected × unit cost)', amount: eur(goodsCents), tone: 'info', foreignCents: goodsCents },
    ...extras.map((e) => ({ id: e.id, kind: 'step' as const, label: e.label, amount: eur(e.cents), foreignCents: e.cents })),
    { id: 'landed', kind: 'total', label: 'Landed cost', amount: eur(total), tone: 'info', foreignCents: total },
  ]
}

/**
 * The Waterfall's amount: "€285.51 ($310.00)" — euros first, the shipment's currency after. A step's own amount shows its
 * exact foreign amount (not one worked back from the rounded euros); a running total in between is worked back.
 */
export function landedFormat(d: Pick<CostsDraft, 'currency' | 'rate'>, steps: readonly LandedStep[] = []): (eur: number) => string {
  const r = rateValue(d)
  const exact = new Map(steps.map((x) => [x.amount.toFixed(2), x.foreignCents]))
  return (eur: number) => {
    const main = moneyWords(eur, 'EUR')
    if (d.currency === 'EUR' || r == null) return main
    const own = exact.get(eur.toFixed(2))
    return `${main} (${own != null ? centsWords(own, d.currency) : moneyWords(eur / r, d.currency)})`
  }
}

// ── Split of the extras over the units (client only) ──

export type SplitMode = 'value' | 'quantity'

export interface SplitView {
  /** "+22 %" by value: extras ÷ goods. */
  pct: number | null
  /** By value: euro cents per unit, one entry per line cost ("GALE-JKT-BLK-S +3 more"). */
  byValue: Array<{ name: string; cents: number }>
  /** By quantity: euro cents per unit, every unit the same. */
  perUnit: number | null
  units: number
}

export function splitOf(d: CostsDraft, s: WindowShipment): SplitView | null {
  const r = rateValue(d)
  if (r == null) return null
  const extras = EXTRAS.reduce((n, e) => n + (centsOf(d.extras[e.key]) ?? 0), 0)
  const goods = s.items.reduce((n, l) => n + (centsOf(d.lines[l.id] ?? '') ?? 0) * l.quantityExpected, 0)
  const units = s.items.reduce((n, l) => n + l.quantityExpected, 0)
  const pct = goods > 0 ? extras / goods : null
  const byCost = new Map<number, WindowLine[]>()
  if (pct != null) {
    for (const l of s.items) {
      const unit = centsOf(d.lines[l.id] ?? '') ?? 0
      byCost.set(unit, [...(byCost.get(unit) ?? []), l])
    }
  }
  return {
    pct: pct == null ? null : Math.round(pct * 100),
    byValue: Array.from(byCost, ([unit, same]) => ({ name: `${same[0].sku}${same.length > 1 ? ` +${same.length - 1} more` : ''}`, cents: Math.round(unit * (pct ?? 0) * r) })),
    perUnit: units > 0 ? Math.round((extras * r) / units) : null,
    units,
  }
}

// ── Words ──

/** "1 USD = 0.9210 EUR · set 9 Dec by Sara" (who and when from the newest 'costs' history row that set the rate). */
export function rateWords(d: Pick<CostsDraft, 'currency' | 'rate'>, history: WindowHistoryRow[] | undefined, now: number = Date.now()): string {
  if (d.currency === 'EUR') return 'Costs in euros: no rate needed.'
  const r = rateValue(d)
  if (r === undefined) return 'A rate above 0, like 0.9210.'
  if (r === null) return `No rate yet: euros cannot be shown. 1 ${d.currency} = ? EUR`
  const row = (history ?? []).find((h) => h.action === 'costs' && h.after && 'exchangeRate' in (h.after as object))
  const by = row ? byName(row.by) : null
  const set = row ? ` · set ${shortDay(row.at, now)}${by ? ` by ${by}` : ''}` : ''
  return `1 ${d.currency} = ${r.toFixed(4)} EUR${set}`
}

export function byName(by: WindowHistoryRow['by']): string | null {
  if (!by) return null
  if (typeof by === 'string') return by.trim() || null
  return by.name?.trim() || null
}

/** How shipping, customs, duty and insurance come into the cost of the stock: only through the order (services/buying/order-costs.ts). */
export const extrasWords = (s: Pick<WindowShipment, 'purchaseOrderId'>): string => (s.purchaseOrderId
  ? 'Shipping, customs, duty and insurance come into the stock value with "Use the new cost" on the Costs tab of the purchase order.'
  : 'Shipping, customs, duty and insurance stay outside the stock value: this shipment has no purchase order that brings them in.')

/** "How stock is costed": the first priced line as the example (€42.50 = $46.15 × 0.9210). */
export function costingWords(d: CostsDraft, s: WindowShipment): string {
  const r = rateValue(d)
  const line = s.items.find((l) => centsOf(d.lines[l.id] ?? '') != null)
  const c = line ? centsOf(d.lines[line.id] ?? '') : null
  let example = ''
  if (c != null && r != null) {
    const eur = centsWords(Math.round(c * r), 'EUR')
    example = d.currency === 'EUR' ? `: ${eur}` : `: ${eur} (= ${centsWords(c, d.currency)} × ${r.toFixed(4)})`
  }
  return `Each received unit carries its line cost into stock${example}. Without a rate, Nexus uses the product cost price and marks the receipt "Cost estimated". ${extrasWords(s)}`
}
