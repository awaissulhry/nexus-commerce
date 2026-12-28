/**
 * ISR v2 IN-14 — the Problems page's supplier report (board I38) and supplier scorecard (I49), pure words.
 *
 *   reportOf        the shipment detail (GET /fulfillment/inbound/:id, its problems inside) → the report's preview: who
 *                   it goes to, what arrived, one row per problem, the amount to claim. The PDF itself is the server's
 *                   (GET /fulfillment/inbound/:id/discrepancies/report.pdf): one PDF per shipment, every problem.
 *   reportPick      which shipment the ticked problems belong to (one PDF per shipment).
 *   supplierMail    where a person writes to the supplier: the messages of the order. No mail from here carries the PDF.
 *   scorecardRow    GET /fulfillment/suppliers/:id/scorecard?windowDays= → one row of the scorecard. A number the server
 *                   does not know is "—", never made up.
 */
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { centsWords } from '../../_lib/money'
import { dayWords } from '../../_lib/whenWords'
import type { WindowProblem } from '../_window/problemsModel'
import { allProblems, isOpen, moneyPair, reasonWords, statusPill, toEuroCents } from '../_window/problemsModel'
import type { WindowShipment } from '../_window/windowModel'
import { poHref } from '../../replenishment/_orders/ordersParams'
import { changeWords, euros, type ProblemRow } from './problemsModel'

// ── The supplier report (I38) ──

export type ReportShipment = WindowShipment & { discrepancies?: WindowProblem[]; supplierName?: string | null }

export interface ReportRow {
  id: string
  reason: string
  sku: string
  what: string
  change: string
  amount: string
  original: string | null
  status: { word: string; tone: 'warning' | 'info' | 'danger' | 'success' | 'neutral' }
  open: boolean
}

export interface ReportView {
  /** "Expected from PO-2026-0412" (the reference, else "Expected from <PO>"). */
  name: string
  supplier: string
  /** "PO-2026-0412 · Expected from PO-2026-0412". */
  poLine: string
  /** "Arrived 9 Dec at IT-MAIN: 56 of 60 units received. Problems found:" */
  arrived: string
  rows: ReportRow[]
  openCount: number
  /** € to claim over the open problems that carry an amount; null when none does. */
  claimCents: number | null
  /** "Dongguan Riders Gear Co. · 2 problems · €127.50 to claim". */
  subtitle: string
  pdfPath: string
  fileName: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function shipmentNameOf(s: Pick<WindowShipment, 'reference'> & { purchaseOrder?: { poNumber?: string | null } | null }): string {
  const ref = s.reference?.trim()
  if (ref) return ref
  return s.purchaseOrder?.poNumber ? `Expected from ${s.purchaseOrder.poNumber}` : 'Shipment'
}

/** `supplierName`: the list's name for the supplier (the shipment detail sends the PO's supplierId only). */
export function reportOf(s: ReportShipment, now: number = Date.now(), supplierName?: string | null): ReportView {
  const name = shipmentNameOf(s)
  // IB-7: the detail names the supplier (supplierName, purchaseOrder.supplier); the list's name is the fallback.
  const supplier = s.supplierName?.trim() || s.purchaseOrder?.supplier?.name?.trim() || supplierName?.trim() || 'No supplier'
  const po = s.purchaseOrder?.poNumber ?? null
  const expected = s.items.reduce((n, l) => n + Math.max(0, l.quantityExpected ?? 0), 0)
  const received = s.items.reduce((n, l) => n + Math.max(0, l.quantityReceived ?? 0), 0)
  const at = s.warehouse?.code ? ` at ${s.warehouse.code}` : ''
  const arrived = s.arrivedAt
    ? `Arrived ${dayWords(s.arrivedAt, { now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, '')}${at}: ${received} of ${expected} units received. Problems found:`
    : `Not arrived yet${at}: ${received} of ${expected} units received. Problems found:`
  const byLine = new Map(s.items.map((l) => [l.id, l]))
  const problems = allProblems(s).sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || Date.parse(a.reportedAt) - Date.parse(b.reportedAt))
  let claim = 0
  let priced = 0
  const rows = problems.map((p): ReportRow => {
    const line = p.inboundShipmentItemId ? byLine.get(p.inboundShipmentItemId) ?? null : null
    const money = p.costImpactCents == null ? null : moneyPair(p.costImpactCents, s)
    if (isOpen(p) && p.costImpactCents != null) {
      const eur = toEuroCents(Math.abs(p.costImpactCents), s)
      if (eur != null) { claim += eur; priced += 1 }
    }
    return {
      id: p.id,
      reason: reasonWords(p.reasonCode),
      sku: line?.sku ?? ((p.lines ?? []).map((l) => `${l.sku} × ${l.quantity}`).join(', ') || 'Whole shipment'),
      what: (p.description ?? '').trim().replace(/\.$/, '') || 'No note',
      change: changeWords(p) ?? '—',
      amount: money?.main === 'not priced' || !money ? '—' : money.main,
      original: money?.original ?? null,
      status: statusPill(p.status),
      open: isOpen(p),
    }
  })
  const openCount = rows.filter((r) => r.open).length
  const claimCents = priced ? claim : null
  return {
    name,
    supplier,
    poLine: [po, name].filter(Boolean).join(' · '),
    arrived,
    rows,
    openCount,
    claimCents,
    subtitle: [supplier, plural(openCount, 'open problem'), claimCents == null ? null : `${euros(claimCents)} to claim`].filter(Boolean).join(' · '),
    pdfPath: `/api/fulfillment/inbound/${encodeURIComponent(s.id)}/discrepancies/report.pdf`,
    fileName: `discrepancy-report-${(s.reference ?? s.id).replace(/[^\w.-]+/g, '-')}.pdf`,
  }
}

/** The ticked problems' shipment: one PDF per shipment. Several shipments → the reason the button waits. */
export function reportPick(rows: ReadonlyArray<Pick<ProblemRow, 'item'>>): { shipmentId: string | null; supplier: string | null; held: string | null } {
  const ids = Array.from(new Set(rows.map((r) => r.item.shipment.id)))
  if (ids.length === 0) return { shipmentId: null, supplier: null, held: 'Tick the problems of one shipment first.' }
  if (ids.length > 1) return { shipmentId: null, supplier: null, held: `Tick problems of one shipment: the report is one PDF per shipment (${ids.length} shipments ticked).` }
  return { shipmentId: ids[0], supplier: rows[0].item.supplier?.name ?? null, held: null }
}

/** Beside "Write to the supplier": the mail of an order is words only (services/supply/supplier-email.service.ts). */
export const MAIL_WITHOUT_PDF = 'Opens the messages of the order. That mail cannot carry the PDF: download it and send it from your own mail.'
export const NO_ORDER_TO_WRITE = 'This shipment has no purchase order, and a mail to a supplier is written on the order. Download the PDF and send it from your own mail.'
export const ORDERS_CLOSED = 'You cannot open purchase orders, and a mail to a supplier is written there. Download the PDF and send it from your own mail.'

/** "Write to the supplier": the messages of the shipment's order, or why there is no way there. */
export function supplierMail(s: Pick<WindowShipment, 'purchaseOrderId'>, mayOpen: (href: string) => boolean): { href: string; held: null } | { href: null; held: string } {
  if (!s.purchaseOrderId) return { href: null, held: NO_ORDER_TO_WRITE }
  const href = poHref(s.purchaseOrderId, 'messages')
  return mayOpen(href) ? { href, held: null } : { href: null, held: ORDERS_CLOSED }
}

/** The PDF read failed (I39 "Supplier report · PDF failed"). */
export function pdfFailedWords(status: number | null): string {
  return `${status ? `Nexus answered ${status} while building the PDF.` : 'Nexus did not answer while building the PDF.'} Nothing was sent. Try again.`
}

// ── The supplier scorecard (I49) ──

export const SCORE_WINDOWS = [
  { value: '30', label: '30 d', words: 'last 30 days' },
  { value: '90', label: '90 d', words: 'last 90 days' },
  { value: '365', label: '12 m', words: 'last 12 months' },
] as const
export type ScoreWindow = (typeof SCORE_WINDOWS)[number]['value']
export const DEFAULT_SCORE_WINDOW: ScoreWindow = '90'
export const scoreWindowOf = (v: string | null | undefined): ScoreWindow => (SCORE_WINDOWS.some((w) => w.value === v) ? (v as ScoreWindow) : DEFAULT_SCORE_WINDOW)

export interface ScorecardAnswer {
  supplierId: string
  supplierName: string
  windowDays: number
  leadTime?: { stated?: number | null; observedAvgDays?: number | null; sampleCount?: number }
  onTime?: { arrivedCount?: number; onTimeCount?: number; percent?: number | null }
  defectRate?: { totalUnitsReceived?: number; failHoldUnits?: number; percent?: number | null }
  openPOs?: number
  spend?: {
    totalCents?: number; currencyCode?: string | null; poCount?: number
    /** IB-7: the POs in euro (× their shipments' rates) and what had no rate, in its own currency. */
    eurCents?: number; unconverted?: Array<{ currencyCode: string; cents: number; poCount?: number }>
  }
  /** IB-7 (BE-in-6): units received ÷ units expected on received and closed shipments. */
  fillRate?: { percent?: number | null; unitsExpected?: number; unitsReceived?: number; shipmentCount?: number }
}

/** IB-8: GET /fulfillment/suppliers/scorecards → its rows (each one a one-supplier answer); anything else → none. */
export function scorecardsOf(body: unknown): ScorecardAnswer[] {
  const items = (body as { items?: unknown } | null)?.items
  return Array.isArray(items)
    ? items.filter((a): a is ScorecardAnswer => !!a && typeof a === 'object' && typeof (a as ScorecardAnswer).supplierId === 'string')
    : []
}

export interface ScorecardRow {
  id: string
  supplier: string
  shipments: string
  lead: string
  leadSub: string | null
  onTime: string
  defect: string
  spend: string
  spendSub: string | null
  /** "93 %" · "—" (nothing received and closed yet). */
  fill: string
  fillSub: string | null
  open: number
}

const pct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : `${n >= 10 || Number.isInteger(n) ? Math.round(n) : n.toFixed(1)} %`)

/** "€24,180.00" + "(+ $5,000.00 with no rate to EUR)"; nothing in euro → the first foreign amount, the rest small. */
export function spendWords(eurCents: number, unconvertedIn: ReadonlyArray<{ currencyCode: string; cents: number }>): { main: string; original: string | null } {
  const unconverted = unconvertedIn.filter((u) => u.cents)
  if (unconverted.length === 0) return { main: centsWords(eurCents, 'EUR'), original: null }
  const foreign = unconverted.map((u) => centsWords(u.cents, u.currencyCode))
  if (eurCents) return { main: centsWords(eurCents, 'EUR'), original: `(+ ${foreign.join(' + ')} with no rate to EUR)` }
  return { main: foreign[0], original: foreign.length > 1 ? `(+ ${foreign.slice(1).join(' + ')}; no rate to EUR)` : '(no rate to EUR)' }
}

export function scorecardRow(a: ScorecardAnswer, openProblems: number): ScorecardRow {
  const avg = a.leadTime?.observedAvgDays
  const stated = a.leadTime?.stated
  const spendCents = a.spend?.totalCents ?? null
  const cur = (a.spend?.currencyCode || 'EUR').toUpperCase()
  const legacy = spendCents == null ? null : cur === 'EUR' ? { main: centsWords(spendCents, 'EUR'), original: null } : moneyPair(spendCents, { currencyCode: cur, exchangeRate: null })
  // IB-7: € first; a PO with no rate stays in its own currency, small (never a made-up rate).
  const money = a.spend?.eurCents == null ? legacy : spendWords(a.spend.eurCents, a.spend.unconverted ?? [])
  const fr = a.fillRate
  return {
    id: a.supplierId,
    supplier: a.supplierName,
    shipments: String(a.onTime?.arrivedCount ?? 0),
    lead: avg == null ? '—' : `${avg.toFixed(1)} d`,
    leadSub: stated ? `stated ${stated} d` : null,
    onTime: pct(a.onTime?.percent),
    defect: pct(a.defectRate?.percent),
    spend: a.spend && isHidden(a.spend.totalCents) && isHidden(a.spend.eurCents) ? HIDDEN_WORD : money?.main ?? '—',
    spendSub: money?.original ?? null,
    fill: pct(fr?.percent),
    fillSub: fr && fr.unitsExpected ? `${fr.unitsReceived ?? 0} of ${fr.unitsExpected} units` : null,
    open: openProblems,
  }
}

/** The suppliers the page's problems name, most open problems first (the scorecard's rows). */
export function scorecardSuppliers(open: readonly ProblemRow[], others: readonly ProblemRow[]): Array<{ id: string; name: string; open: number }> {
  const map = new Map<string, { id: string; name: string; open: number }>()
  for (const r of [...open, ...others]) {
    const s = r.item.supplier
    if (!s?.id) continue
    if (!map.has(s.id)) map.set(s.id, { id: s.id, name: s.name, open: 0 })
  }
  for (const r of open) { const s = r.item.supplier; if (s?.id) map.get(s.id)!.open += 1 }
  return [...map.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name))
}
