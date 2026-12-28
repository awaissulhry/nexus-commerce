/**
 * Outbound › Warehouse routing — the pure part of the Log tab (plan U16, board O32bRoutingLog, drawn as its "Planned" half:
 * the log is live since #3167, every shipment create saves its decision). Framework-free: the Node tests import it.
 *
 *   log    GET orders/routing-log?limit=50 → { decisions, warehouses, total } (needs orders.routing.manage), newest first;
 *          an order carries only its channel, market, number, buyer name and ship-to country (`shipsTo`); `warehouses`
 *          names every warehouse the decisions mention, the scored ones included; `total` = how many there are in all
 *   filter ?method= &channel= &warehouse= &from= &to= in the address → a read of its own over the WHOLE log (`logQuery`), the
 *          newest 200 of them; the last 50 of everything stay the flow's counts
 *
 * Names are joined here: a rule or warehouse is named from the Rules tab's read first (it is the newest), then from the
 * log's own names; a rule deleted since shows its id ("Rule …a1b2c3d4 (deleted)"). No Today / Planned switch: the log is live.
 */
import { whenWords } from '../../../_lib/whenWords'
import { CHANNELS, channelWord, tonedMethods, type RoutingRule, type Tone, type Warehouse } from './routingModel'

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
    /** The ship-to country (ISO-2), the edited address first. */
    shipsTo: string | null
  } | null
}

export interface LogWarehouse { id: string; code: string; name: string }

export interface LogAnswer { decisions: LogDecision[]; warehouses: LogWarehouse[]; total: number }

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const LOG_LIMIT = 50
/** A filtered read may hold more (the server's own limit). */
export const FILTERED_LIMIT = 200
export const LOG_PERMISSION = 'orders.routing.manage'
export const LOG_PERMISSION_NAME = 'Manage order routing'
export const LOG_FOOT_NOTE = 'A decision is saved each time a shipment is created.'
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
const METHODS: Record<string, { word: string; tone: Tone }> = tonedMethods({
  rule: 'Rule match',
  scored: 'Scored',
  'shared-stock': 'Shared stock',
  fallback: 'Fallback',
  none: 'No warehouse',
  hold: 'Held stock',
  explicit: 'Chosen by hand',
  default: 'Default warehouse',
})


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

const FILTER_KEYS = ['method', 'channel', 'warehouse', 'from', 'to'] as const

/** The address with that tab (Rules drops the key and the Log's filters); every other key is kept. */
export function withTab(search: string, tab: RoutingTab): string {
  const p = new URLSearchParams(search.replace(/^\?/, ''))
  if (tab === 'log') p.set('tab', 'log')
  else { p.delete('tab'); for (const key of FILTER_KEYS) p.delete(key) }
  return p.toString()
}

/** What the Log shows: '' = all of that kind. `from` / `to` are days, YYYY-MM-DD, both in. */
export interface LogFilters { method: string; channel: string; warehouse: string; from: string; to: string }
export const NO_FILTERS: LogFilters = { method: '', channel: '', warehouse: '', from: '', to: '' }

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v)

/** The filters in the address; a value nobody can choose is left out. */
export function filtersOf(search: string | URLSearchParams | null | undefined): LogFilters {
  const p = typeof search === 'string' || !search ? new URLSearchParams(search ?? '') : search
  const m = p.get('method') ?? ''
  const day = (key: 'from' | 'to') => { const v = p.get(key) ?? ''; return isDay(v) ? v : '' }
  return {
    method: Object.prototype.hasOwnProperty.call(METHODS, m) ? m : '',
    channel: CHANNELS.some((c) => c.value === p.get('channel')) ? p.get('channel')! : '',
    warehouse: p.get('warehouse')?.trim() ?? '',
    from: day('from'), to: day('to'),
  }
}

/** The address with these filters ('' drops a key); every other key is kept. */
export function withFilters(search: string, next: Partial<LogFilters>): string {
  const p = new URLSearchParams(search.replace(/^\?/, ''))
  for (const key of FILTER_KEYS) {
    const v = next[key]
    if (v === undefined) continue
    if (v) p.set(key, v)
    else p.delete(key)
  }
  return p.toString()
}

export const filterCount = (f: LogFilters): number => [f.method, f.channel, f.warehouse, f.from || f.to].filter(Boolean).length

/** The filters as the server reads them; '' = no filter, so the page needs no read of its own for them. */
export function logQuery(f: LogFilters): string {
  if (!filterCount(f)) return ''
  const p = new URLSearchParams({ limit: String(FILTERED_LIMIT) })
  if (f.method) p.set('method', f.method)
  if (f.channel) p.set('channel', f.channel)
  if (f.warehouse) p.set('warehouseId', f.warehouse)
  if (f.from) p.set('from', f.from)
  if (f.to) p.set('to', f.to)
  return p.toString()
}

/** The warehouses to choose from: those of the rules, then any other the log names; the one in the address stays in the list. */
export function warehouseChoices(rules: readonly Warehouse[], log: readonly LogWarehouse[], picked: string): { value: string; label: string }[] {
  const all = [...rules, ...log.filter((w) => !rules.some((x) => x.id === w.id))].map((w) => ({ value: w.id, label: w.code }))
  return picked && !all.some((w) => w.value === picked) ? [...all, { value: picked, label: `Warehouse ${tail(picked)}` }] : all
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
  /** The chosen warehouse's score as two parts (board O32b: "1 = 0 country + 1 default · IT-NORD 0"); null without a score. */
  score: ScoreParts | null
}

/** +10 when the warehouse is in the ship-to country (`proximityScore`), +1 for the default warehouse (`stockScore`). */
export interface ScoreParts { country: number; def: number; total: number; words: string }
/** The largest total a warehouse can score (10 + 1): the bars' scale. */
export const SCORE_MAX = 11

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

type Named = { id: string; code: string; name: string }
const both = (w: { code: string; name: string | null }) => (w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code)

/** "IT-MAIN · Riccione main warehouse": the Rules read first, then the log's names, else the id. */
function warehouseWords(id: string | null, d: LogDecision, warehouses: readonly Named[]): string {
  if (!id) return 'None'
  const w = warehouses.find((x) => x.id === id)
  if (w) return both(w)
  if (d.warehouseCode) return both({ code: d.warehouseCode, name: d.warehouseName ?? null })
  return `Warehouse ${tail(id)}`
}

function warehouseCode(id: string, d: LogDecision, warehouses: readonly Named[]): string {
  return warehouses.find((x) => x.id === id)?.code ?? (id === d.warehouseId ? d.warehouseCode : null) ?? tail(id)
}

/** "IT-MAIN 11 · IT-NORD 1", the highest total first (the chosen one first on a tie); '—' without a score. */
function scoreWords(d: LogDecision, warehouses: readonly Named[]): string {
  const entries = Object.entries(d.scoreSummary ?? {})
  if (!entries.length) return '—'
  entries.sort((a, b) => b[1].total - a[1].total || Number(b[0] === d.warehouseId) - Number(a[0] === d.warehouseId))
  return entries.map(([id, s]) => `${warehouseCode(id, d, warehouses)} ${s.total}`).join(' · ')
}

function scoreParts(d: LogDecision, warehouses: readonly Named[]): ScoreParts | null {
  const entries = Object.entries(d.scoreSummary ?? {})
  const own = d.warehouseId ? d.scoreSummary?.[d.warehouseId] : undefined
  if (!own) return null
  const others = entries.filter(([id]) => id !== d.warehouseId).sort((a, b) => b[1].total - a[1].total)
  const tail = others.map(([id, x]) => `${warehouseCode(id, d, warehouses)} ${x.total}`).join(' · ')
  return {
    country: own.proximityScore,
    def: own.stockScore,
    total: own.total,
    words: `${own.total} = ${own.proximityScore} country + ${own.stockScore} default${tail ? ` · ${tail}` : ''}`,
  }
}

/** `warehouses`: the Rules read (newest names); `logWarehouses`: the log's own, for any the Rules read lacks. */
export function logRows(
  decisions: readonly LogDecision[], rules: readonly RoutingRule[], warehouses: readonly Warehouse[], logWarehouses: readonly LogWarehouse[] = [],
): LogRow[] {
  const named: Named[] = [...warehouses, ...logWarehouses.filter((w) => !warehouses.some((x) => x.id === w.id))]
  return decisions.map((d) => {
    const o = d.order
    const m = logMethodOf(d.method)
    const rule = d.ruleId ? rules.find((r) => r.id === d.ruleId)?.name ?? d.ruleName ?? `Rule ${tail(d.ruleId)} (deleted)` : noRuleWords(d.method)
    const channel = o ? `${channelWord(o.channel)}${o.marketplace ? ` ${o.marketplace}` : ''}` : ''
    return {
      id: d.id,
      orderId: d.orderId,
      at: whenWords(d.createdAt),
      order: o?.channelOrderId || tail(d.orderId),
      orderSub: [channel, o?.customerName].filter(Boolean).join(' · '),
      shipsTo: o?.shipsTo || '—',
      method: d.method,
      methodWord: m.word,
      methodTone: m.tone,
      warehouse: warehouseWords(d.warehouseId, d, named),
      rule,
      scores: scoreWords(d, named),
      score: scoreParts(d, named),
    }
  })
}

// ── The decision flow (visual pass, board O32 / O32b) ───────────────────────────────────────────────────────────────

/** The flow's steps in the order the router tries them; each is a method of the log. */
export const FLOW_STEPS: readonly { method: string; label: string }[] = [
  { method: 'hold', label: 'Held stock' },
  { method: 'rule', label: 'Rule' },
  { method: 'scored', label: 'Score' },
  { method: 'shared-stock', label: 'Shared stock' },
  { method: 'fallback', label: 'Fallback' },
  { method: 'none', label: 'No warehouse' },
]

export interface FlowNode { id: string; label: string; value: number | null; sub?: string }

/**
 * Each step's count in the decisions read (null before the read or with nothing logged: "—"). Held stock writes no log row
 * today, so it says "not logged yet" while the log holds none. Rule says how many rules are on; Score its formula.
 */
export function flowNodes(rows: readonly LogRow[] | null, rulesOn: number | null): FlowNode[] {
  const known = !!rows && rows.length > 0
  return FLOW_STEPS.map(({ method, label }) => {
    const n = rows ? rows.filter((r) => r.method === method).length : 0
    const value = known ? n : null
    const sub = method === 'hold' ? (n ? undefined : 'not logged yet')
      : method === 'rule' ? (rulesOn == null ? undefined : `${rulesOn} ${rulesOn === 1 ? 'rule' : 'rules'} on`)
        : method === 'scored' ? '+10 country · +1 default'
          : method === 'none' ? 'nothing could ship it' : undefined
    return { id: method, label, value: method === 'hold' && !n ? null : value, sub }
  })
}

/** The words beside "How a warehouse is chosen". */
export function flowWords(read: number | null): string {
  if (read == null) return 'reading the last decisions…'
  if (read === 0) return 'no decisions logged yet, so no counts'
  return `in the last ${read} ${read === 1 ? 'decision' : 'decisions'} · click a step to see all of its decisions`
}
export const FLOW_TIP = 'Held stock first (an order whose stock is held for it ships from there), then the rules top to bottom, then the score: +10 when the warehouse is in the ship-to country, +1 for the default warehouse. Shared stock and the fallback come after; no warehouse means nothing could ship it.'


/** "12 decisions" / "The newest 50 of 312 decisions" / "No decisions logged". */
export function logCountWords(shown: number, total: number, filtered: boolean): string {
  if (total === 0) return filtered ? 'No decision matches' : 'No decisions logged'
  if (shown < total) return `The newest ${shown} of ${total.toLocaleString('en-GB')} decisions`
  return `${total} ${total === 1 ? 'decision' : 'decisions'}`
}

/** The empty card: nothing logged yet, or nothing that the filters let through. */
export function emptyWords(filtered: boolean): { title: string; description: string } {
  return filtered
    ? { title: 'No decision matches', description: 'The whole log was searched. Clear a filter to see more.' }
    : { title: 'No routing decisions yet', description: 'Create a shipment: the warehouse it was routed to shows here.' }
}
