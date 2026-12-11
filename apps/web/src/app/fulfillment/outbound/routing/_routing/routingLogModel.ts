/**
 * Outbound › Warehouse routing — the pure part of the Log tab (plan U16, board O32bRoutingLog, drawn as its "Planned" half:
 * the log is live since #3167, every shipment create saves its decision). Framework-free: the Node tests import it.
 *
 *   log    GET orders/routing-log?limit=50 → { decisions } (needs orders.routing.manage), newest first
 *
 * Names are joined here: a rule or warehouse is named from the Rules tab's read first (it is the newest), then from the
 * log's own names; a rule deleted since shows its id ("Rule …a1b2c3d4 (deleted)"). The method tiles count the 50 read
 * and filter them in place, as the "How it was chosen" select does. No Today / Planned switch: the log is live.
 */
import { comingLater } from '../../_lib/heldWords'
import { dateTimeWords } from '../../_lib/statusWords'
import { channelWord, type RoutingRule, type Tone, type Warehouse } from './routingModel'

export type RoutingTab = 'rules' | 'log'

export interface LogDecision {
  id: string
  orderId: string
  warehouseId: string | null
  method: string
  ruleId: string | null
  scoreSummary: Record<string, { proximityScore: number; stockScore: number; total: number }> | null
  createdAt: string
  ruleName?: string | null
  warehouseCode?: string | null
  warehouseName?: string | null
  order: {
    channel: string
    marketplace: string | null
    channelOrderId: string
    customerName: string | null
    shippingAddress: { country?: string | null } | null
  } | null
}

export interface LogAnswer { decisions: LogDecision[] }

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const LOG_LIMIT = 50
export const LOG_PERMISSION = 'orders.routing.manage'
export const LOG_PERMISSION_NAME = 'Manage order routing'
export const LOG_FOOT_NOTE = 'New orders appear here as they come in.'
export const MORE_FILTERS_HELD = comingLater('the log read filters by method only')
export const TABS_LABEL = 'Warehouse routing'

/** The keys of the page: 1–2 pick a tab (the info icon of each tab lists them). */
export const TAB_KEY_HINT = { keyLabel: '1–2', label: 'Tabs' } as const
export const LOG_KEY_HINTS: readonly { keyLabel: string; label: string }[] = [
  { keyLabel: 'j', label: 'Next row' },
  { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'Enter', label: 'Open the order' },
  TAB_KEY_HINT,
]

/** How a decision was made: its word and tone (the API's `method`, routingDecisionMethod). */
const METHODS: Record<string, { word: string; tone: Tone }> = {
  rule: { word: 'Rule match', tone: 'info' },
  scored: { word: 'Scored', tone: 'neutral' },
  'shared-stock': { word: 'Shared stock', tone: 'neutral' },
  fallback: { word: 'Fallback', tone: 'warning' },
  none: { word: 'No warehouse', tone: 'danger' },
  hold: { word: 'Held stock', tone: 'neutral' },
  explicit: { word: 'Chosen by hand', tone: 'neutral' },
  default: { word: 'Default warehouse', tone: 'neutral' },
}

/** The board's five tiles, in order. */
export const TILE_METHODS = ['rule', 'scored', 'shared-stock', 'fallback', 'none'] as const

export function logMethodOf(method: string): { word: string; tone: Tone } {
  return METHODS[method] ?? { word: method || 'Unknown', tone: 'neutral' }
}

/** "How it was chosen": Any way, the board's five, then the kinds a shipment choice also saves. */
export const METHOD_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: 'Any way' },
  ...Object.keys(METHODS).map((m) => ({ value: m, label: METHODS[m]!.word })),
]

// ── The address ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** `?tab=log` → 'log'; anything else is the Rules tab. */
export function tabOf(search: string | URLSearchParams | null | undefined): RoutingTab {
  const p = typeof search === 'string' || !search ? new URLSearchParams(search ?? '') : search
  return p.get('tab') === 'log' ? 'log' : 'rules'
}

/** The address with that tab (Rules drops the key); every other key is kept. */
export function withTab(search: string, tab: RoutingTab): string {
  const p = new URLSearchParams(search.replace(/^\?/, ''))
  if (tab === 'log') p.set('tab', 'log')
  else p.delete('tab')
  return p.toString()
}

/** Keys 1–2 → the tab; anything else null. */
export function tabForKey(key: string): RoutingTab | null {
  return key === '1' ? 'rules' : key === '2' ? 'log' : null
}

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const tail = (id: string) => `…${id.slice(-8)}`

export interface LogRow {
  id: string
  orderId: string
  at: string
  order: string
  orderSub: string
  shipsTo: string
  method: string
  methodWord: string
  methodTone: Tone
  warehouse: string
  rule: string
  scores: string
}

/** What the Rule column says when no rule chose the warehouse. */
function noRuleWords(method: string): string {
  switch (method) {
    case 'scored': return 'No rule; best score'
    case 'fallback':
    case 'default': return 'No rule; the default warehouse'
    case 'shared-stock': return 'No rule; the shared stock'
    case 'hold': return 'No rule; its stock is held there'
    case 'explicit': return 'No rule; picked for the shipment'
    default: return '—'
  }
}

/** "IT-MAIN · Riccione main warehouse": the Rules read first, then the log's own names, else the id. */
function warehouseWords(id: string | null, d: LogDecision, warehouses: readonly Warehouse[]): string {
  if (!id) return 'None'
  const w = warehouses.find((x) => x.id === id)
  if (w) return w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code
  if (d.warehouseCode) return d.warehouseName && d.warehouseName !== d.warehouseCode ? `${d.warehouseCode} · ${d.warehouseName}` : d.warehouseCode
  return `Warehouse ${tail(id)}`
}

function warehouseCode(id: string, d: LogDecision, warehouses: readonly Warehouse[]): string {
  return warehouses.find((x) => x.id === id)?.code ?? (id === d.warehouseId ? d.warehouseCode : null) ?? tail(id)
}

/** "IT-MAIN 11 · IT-NORD 1", the highest total first (the chosen one first on a tie); '—' without a score. */
function scoreWords(d: LogDecision, warehouses: readonly Warehouse[]): string {
  const entries = Object.entries(d.scoreSummary ?? {})
  if (!entries.length) return '—'
  entries.sort((a, b) => b[1].total - a[1].total || Number(b[0] === d.warehouseId) - Number(a[0] === d.warehouseId))
  return entries.map(([id, s]) => `${warehouseCode(id, d, warehouses)} ${s.total}`).join(' · ')
}

export function logRows(decisions: readonly LogDecision[], rules: readonly RoutingRule[], warehouses: readonly Warehouse[]): LogRow[] {
  return decisions.map((d) => {
    const o = d.order
    const m = logMethodOf(d.method)
    const rule = d.ruleId ? rules.find((r) => r.id === d.ruleId)?.name ?? d.ruleName ?? `Rule ${tail(d.ruleId)} (deleted)` : noRuleWords(d.method)
    const channel = o ? `${channelWord(o.channel)}${o.marketplace ? ` ${o.marketplace}` : ''}` : ''
    return {
      id: d.id,
      orderId: d.orderId,
      at: dateTimeWords(d.createdAt),
      order: o?.channelOrderId || tail(d.orderId),
      orderSub: [channel, o?.customerName].filter(Boolean).join(' · '),
      shipsTo: o?.shippingAddress?.country || '—',
      method: d.method,
      methodWord: m.word,
      methodTone: m.tone,
      warehouse: warehouseWords(d.warehouseId, d, warehouses),
      rule,
      scores: scoreWords(d, warehouses),
    }
  })
}

/** The rows of one method ('' = all). */
export const filterRows = (rows: readonly LogRow[], method: string): LogRow[] => (method ? rows.filter((r) => r.method === method) : [...rows])

/** The five tiles: the count of each method in the rows read. */
export function tiles(rows: readonly LogRow[]): { method: string; label: string; count: number }[] {
  return TILE_METHODS.map((m) => ({ method: m, label: logMethodOf(m).word, count: rows.filter((r) => r.method === m).length }))
}

/** "12 of the last 50 decisions" / "No decisions logged". */
export function logCountWords(shown: number, read: number): string {
  if (read === 0) return 'No decisions logged'
  return `${shown} of the last ${read} ${read === 1 ? 'decision' : 'decisions'}`
}

/** The empty card: nothing logged yet, or nothing of the picked kind. */
export function emptyWords(read: number): { title: string; description: string } {
  return read === 0
    ? { title: 'No routing decisions yet', description: 'A decision is saved each time a shipment is created.' }
    : { title: 'No decision of this kind', description: 'Pick another tile or clear the filter.' }
}
