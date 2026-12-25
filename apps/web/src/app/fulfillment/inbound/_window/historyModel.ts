/**
 * ISR v2 IN-6 — the window's History tab (board I17 WindowHistory). Pure: no React, no fetch.
 *
 *   historyRows   newest first: the shipment's history (GET …/:id `history`, the newest 50 with names: status moves —
 *                 by hand, automatic, closed, PO retired — with their reason, detail edits, expected-qty edits, cost and
 *                 lot / expiry edits, cost estimated, late flags, Trash and restore) with every receipt of the lines
 *                 merged in
 *   HISTORY_FILTERS   All · Status · Edits · Receipts
 *   QC decisions are not in this list yet (their own table, read by /qc-decided): the tab says so with a link.
 */
import { centsWords } from '../../_lib/money'
import { whenWords } from '../../_lib/whenWords'
import { shortDay, statusWords } from '../_arrivals/arrivalsModel'
import { actorWords, type WindowHistoryRow, type WindowShipment } from './windowModel'

const WHEN = { timeZone: 'Europe/Rome' } as const

export const HISTORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'status', label: 'Status' },
  { id: 'edits', label: 'Edits' },
  { id: 'receipts', label: 'Receipts' },
] as const
export type HistoryFilter = (typeof HISTORY_FILTERS)[number]['id']

export function historyFilter(value: string | null | undefined): HistoryFilter {
  return HISTORY_FILTERS.some((f) => f.id === value) ? (value as HistoryFilter) : 'all'
}

export type HistoryKind = 'receipt' | 'hold' | 'status' | 'edit' | 'created' | 'trash' | 'late'
export type HistoryGroup = Exclude<HistoryFilter, 'all'>

export interface HistoryRow {
  id: string
  at: string
  when: string
  kind: HistoryKind
  group: HistoryGroup
  title: string
  sub: string | null
}

const GROUP_OF: Record<string, HistoryGroup> = {
  status: 'status', 'soft-delete': 'status', restore: 'status', 'late-flag': 'status',
  details: 'edits', 'expected-qty': 'edits', costs: 'edits', compliance: 'edits', 'cost-estimated': 'edits', 'cost-set': 'edits',
}

const SOURCE_WORDS: Record<string, string> = {
  transition: 'by hand',
  auto: 'automatic',
  close: 'closed',
  'po-retired': 'PO retired',
  'inbound-bulk': 'from the list',
  page: 'on the page',
  claude: 'by Claude',
}

function who(by: WindowHistoryRow['by']): string | null {
  if (!by) return null
  if (typeof by === 'string') return by.trim() || null
  return by.name?.trim() || null
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {})
const str = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x.trim() : typeof x === 'number' ? String(x) : null)

const DETAIL_WORDS: Record<string, string> = {
  reference: 'reference', asnNumber: 'ASN number', carrierCode: 'carrier', trackingNumber: 'tracking',
  trackingUrl: 'tracking link', expectedAt: 'ETA', notes: 'note',
}

function detailValue(field: string, v: unknown, now: number): string {
  if (v == null || v === '') return 'none'
  if (field === 'expectedAt' && typeof v === 'string') return shortDay(v, now)
  return String(v)
}

function money(cents: unknown, cur: string): string {
  return typeof cents === 'number' ? centsWords(cents, cur) : 'none'
}

const COST_WORDS: Record<string, string> = {
  currencyCode: 'Currency', exchangeRate: 'Rate to EUR', shippingCostCents: 'Shipping', customsCostCents: 'Customs',
  dutiesCostCents: 'Duty', insuranceCostCents: 'Insurance',
}

function costsSentence(before: Record<string, unknown>, after: Record<string, unknown>, cur: string): string {
  const parts: string[] = []
  for (const [k, label] of Object.entries(COST_WORDS)) {
    if (!(k in after)) continue
    const b = before[k]
    const a = after[k]
    if (k === 'currencyCode') parts.push(`${label} ${str(b) ?? 'none'} → ${str(a) ?? 'none'}`)
    else if (k === 'exchangeRate') parts.push(`${label} ${typeof b === 'number' ? b.toFixed(4) : 'none'} → ${typeof a === 'number' ? a.toFixed(4) : 'none'}`)
    else parts.push(`${label} ${money(b, cur)} → ${money(a, cur)}`)
  }
  const lines = Array.isArray(after.lines) ? after.lines.length : 0
  if (lines) parts.push(`${lines} line cost${lines === 1 ? '' : 's'}`)
  return parts.join(' · ') || 'costs'
}

function auditRow(h: WindowHistoryRow, s: WindowShipment, now: number): HistoryRow | null {
  const group = GROUP_OF[h.action]
  if (!group) return null
  const name = who(h.by)
  const lead = name ? `${name} ` : ''
  const before = obj(h.before)
  const after = obj(h.after)
  const cur = (s.currencyCode || 'EUR').toUpperCase()
  const base = { id: h.id, at: h.at, when: whenWords(h.at, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, ''), group }
  const how = [h.source ? SOURCE_WORDS[h.source] ?? null : null, h.reason?.trim() || null].filter(Boolean).join(', ') || null
  switch (h.action) {
    case 'status': {
      const from = str(before.status)
      const to = str(after.status)
      if (from === 'DRAFT' && to === 'SUBMITTED') {
        return { ...base, kind: 'created', title: s.purchaseOrder?.poNumber ? `Expected from ${s.purchaseOrder.poNumber} · status Submitted` : 'Planned · status Submitted', sub: how }
      }
      return { ...base, kind: 'status', title: `${lead}${name ? 'moved status' : 'Status'} ${from ? statusWords(from).label : '—'} → ${to ? statusWords(to).label : '—'}`.replace(/^(\w)/, (c) => c.toUpperCase()), sub: how }
    }
    case 'soft-delete':
      return { ...base, kind: 'trash', title: `${lead}${name ? 'moved it to Trash' : 'Moved to Trash'}`, sub: how }
    case 'restore':
      return { ...base, kind: 'trash', title: `${lead}${name ? 'restored it from Trash' : 'Restored from Trash'}`, sub: how }
    case 'late-flag': {
      const days = typeof after.daysLate === 'number' ? after.daysLate : null
      return { ...base, kind: 'late', title: days ? `Flagged late: ${days} d after the ETA` : 'Flagged late', sub: 'automatic · a Late problem was filed' }
    }
    case 'details': {
      const fields = Object.keys(after)
      const said = fields.map((f) => `${DETAIL_WORDS[f] ?? f} ${detailValue(f, before[f], now)} → ${detailValue(f, after[f], now)}`).join(' · ')
      return { ...base, kind: 'edit', title: `${name ?? 'Someone'} changed ${said || 'the details'}`, sub: 'Details' }
    }
    case 'expected-qty':
      return { ...base, kind: 'edit', title: `${name ?? 'Someone'} changed expected qty ${str(after.sku) ?? ''} ${str(before.quantityExpected) ?? '?'} → ${str(after.quantityExpected) ?? '?'}`.replace(/\s+/g, ' '), sub: 'Expected quantity' }
    case 'costs':
      return { ...base, kind: 'edit', title: `${name ?? 'Someone'} changed ${costsSentence(before, after, cur)}`, sub: 'Costs' }
    case 'compliance': {
      const lines = Array.isArray(after.lines) ? (after.lines as Array<Record<string, unknown>>) : []
      const said = lines.map((l) => `${str(l.sku) ?? ''} lot ${str(l.lotNumber) ?? 'none'}${l.expiryDate ? ` · expires ${shortDay(String(l.expiryDate), now)}` : ''}`).join('; ')
      return { ...base, kind: 'edit', title: `${name ?? 'Someone'} changed lot / expiry${said ? `: ${said}` : ''}`, sub: 'Lot and expiry' }
    }
    case 'cost-estimated': {
      const units = typeof after.units === 'number' ? after.units : null
      return { ...base, kind: 'edit', title: `Cost estimated for ${units ?? '?'} × ${str(after.sku) ?? 'a line'}`, sub: h.reason?.trim() || 'No rate to EUR: product cost price used' }
    }
    // The estimate of before is right now (services/supply/goods-cost.ts).
    case 'cost-set': {
      const units = typeof after.units === 'number' ? after.units : null
      return { ...base, kind: 'edit', title: `Cost set right for ${units ?? '?'} × ${str(after.sku) ?? 'a line'}`, sub: 'The rate or the price came after the goods' }
    }
    default:
      return null
  }
}

const QC_WORD: Record<string, string> = { PASS: 'good', HOLD: 'held', FAIL: 'failed' }

function receiptRows(s: WindowShipment, now: number): HistoryRow[] {
  return s.items.flatMap((l) => (l.receipts ?? []).map((r): HistoryRow => {
    const by = r.receivedBy?.trim() ? actorWords(r.receivedBy, null, r.receivedByName) : null
    const qc = (r.qcStatus ?? 'PASS').toUpperCase()
    const undo = r.quantity < 0
    const title = undo
      ? `${by ?? 'Someone'} undid ${-r.quantity} × ${l.sku}`
      : `${by ?? 'Someone'} received ${r.quantity} × ${l.sku} (${QC_WORD[qc] ?? qc.toLowerCase()})`
    const sub = ['Receipts tab', r.stockMovementId ? `movement ${r.stockMovementId}` : null, undo ? 'correction' : null].filter(Boolean).join(' · ')
    return {
      id: `receipt:${r.id}`, at: r.receivedAt, when: whenWords(r.receivedAt, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, ''),
      kind: qc === 'PASS' || undo ? 'receipt' : 'hold', group: 'receipts', title, sub,
    }
  }))
}

export function historyRows(s: WindowShipment, filter: HistoryFilter = 'all', now: number = Date.now()): HistoryRow[] {
  const rows = [
    ...(s.history ?? []).map((h) => auditRow(h, s, now)).filter((r): r is HistoryRow => !!r),
    ...receiptRows(s, now),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id))
  return filter === 'all' ? rows : rows.filter((r) => r.group === filter)
}

export const QC_NOT_HERE = {
  title: 'QC decisions are not in this list yet',
  body: 'Coming later: QC decisions in this list. Today they are in',
  link: 'Quality check › Decided',
  after: '. Problem status changes show on the Problems tab.',
}
