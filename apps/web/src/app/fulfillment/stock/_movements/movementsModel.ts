/**
 * ISR v2 ST-5 — Stock › Movements as pure functions (boards S04Movements, S04bAsOf, S04MovementsPhone, S14States). No
 * React: the tests import it in Node.
 *
 *   parseMovementsParams / serializeMovementsParams   the address is the state: ?q= ?sku= ?document= ?reason= ?location= ?by= ?from= ?to=
 *                                  ?asOf= ?fba=1 ?gaps=1 ?page= ?pageSize=  (defaults left out; other keys kept)
 *   REASON_GROUPS                  the Reason chip: words → the ledger's reasons (`?reason=fba` = Amazon FBA reads, the
 *                                  Overview's "FBA changes" chip)
 *   byOptions / byParam            the By chip: one choice per name that the By column writes, and the stored names behind it
 *   movementsQuery(...)            GET /api/stock/movements (cursor paging, `total` on the first page)
 *   movementRow(api)               one ledger row in words: when, product, where · bin, signed change, after, reason with
 *                                  its sub-reason (the Italian fiscal ones named), by, reference, lot, note; FBA reads
 *                                  apart (grey, a lock, "Amazon")
 *   asOfRows(then, now)            S04b: on hand at the end of a day beside today's number, "worked back" where the ledger
 *                                  cannot explain a level (the API's gap check)
 */
import { toParams, type SearchInput } from '../../_area/window/windowParam'
import { pastValueFile, type PastCostOf } from '../_lib/pastValue'
import { COUNT_REASONS } from '../_overview/countModel'
import { actorWords, dayTime, referenceWords, signed } from '../_window/productWindowModel'

// ── The Reason chip ──

export interface ReasonGroup { id: string; label: string; reasons: readonly string[] }

/** Every StockMovementReason sits in one group (the chip offers words, the API takes the names). */
export const REASON_GROUPS: readonly ReasonGroup[] = [
  { id: 'order', label: 'Orders', reasons: ['ORDER_PLACED', 'RESERVATION_CONSUMED', 'ORDER_CANCELLED', 'ORDER_REFUNDED'] },
  { id: 'received', label: 'Received', reasons: ['INBOUND_RECEIVED', 'SUPPLIER_DELIVERY', 'MANUFACTURING_OUTPUT'] },
  { id: 'return', label: 'Returns', reasons: ['RETURN_RECEIVED', 'RETURN_RESTOCKED'] },
  { id: 'transfer', label: 'Transfers', reasons: ['TRANSFER_OUT', 'TRANSFER_IN', 'FBA_TRANSFER_OUT', 'FBA_TRANSFER_IN', 'TRANSIT_LOST'] },
  { id: 'adjustment', label: 'Adjustments', reasons: ['MANUAL_ADJUSTMENT'] },
  { id: 'count', label: 'Counts', reasons: ['INVENTORY_COUNT'] },
  { id: 'writeoff', label: 'Write-offs', reasons: ['WRITE_OFF'] },
  { id: 'reserved', label: 'Reserved and released', reasons: ['RESERVATION_CREATED', 'RESERVATION_RELEASED'] },
  { id: 'fba', label: 'Amazon FBA reads', reasons: ['SYNC_RECONCILIATION'] },
  { id: 'channel', label: 'Channel counts', reasons: ['CHANNEL_STOCK_RECONCILIATION'] },
  { id: 'system', label: 'System', reasons: ['PARENT_PRODUCT_CLEANUP', 'STOCKLEVEL_BACKFILL'] },
]

const GROUP_IDS = REASON_GROUPS.map((g) => g.id)

/** The ledger's reason names of the picked groups, in group order. */
export function apiReasons(groups: readonly string[]): string[] {
  return REASON_GROUPS.filter((g) => groups.includes(g.id)).flatMap((g) => g.reasons)
}

// ── The address ──

export const MOVEMENT_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_MOVEMENT_PAGE_SIZE = 50

export interface MovementsParams {
  /** Search: SKU or product name contains. */
  q: string
  /** One product (and, for a parent's SKU, its sizes): the product window's "All movements" and the Overview row menu. */
  sku: string
  /** One document's lines (`StockTransfer:<id>`, the key a row carries): the transfer window's and a row's Reference link. */
  document: string
  reason: string[]
  /** A location code (IT-MAIN …); '' = all. */
  location: string
  /** Who: the names as the By column writes them ("Anna Rossi", "System", "Amazon"). */
  by: string[]
  /** Calendar days YYYY-MM-DD, both inclusive; '' = open. */
  from: string
  to: string
  /** S04b: a day YYYY-MM-DD → the "Stock as of a date" view; '' = the ledger. */
  asOf: string
  /** S04b: show Amazon FBA apart (read only). */
  fba: boolean
  /** S04b: only the products the gap check marks "worked back". */
  gaps: boolean
  page: number
  pageSize: number
}

export const DEFAULT_MOVEMENTS_PARAMS: MovementsParams = {
  q: '', sku: '', document: '', reason: [], location: '', by: [], from: '', to: '', asOf: '', fba: false, gaps: false, page: 1, pageSize: DEFAULT_MOVEMENT_PAGE_SIZE,
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (v: string | null) => {
  const t = (v ?? '').trim()
  if (!DAY.test(t)) return ''
  const d = new Date(`${t}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : ''
}

function positive(value: string | null, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : fallback
}

/** `?reason=` holds group ids; a ledger name (WRITE_OFF) reads as its group. */
function reasonGroups(value: string | null): string[] {
  const out: string[] = []
  for (const raw of (value ?? '').split(',').map((v) => v.trim()).filter(Boolean)) {
    const id = GROUP_IDS.includes(raw.toLowerCase()) ? raw.toLowerCase() : REASON_GROUPS.find((g) => g.reasons.includes(raw.toUpperCase()))?.id
    if (id && !out.includes(id)) out.push(id)
  }
  return GROUP_IDS.filter((id) => out.includes(id))
}

export function parseMovementsParams(search: SearchInput): MovementsParams {
  const p = toParams(search)
  const pageSize = positive(p.get('pageSize'), DEFAULT_MOVEMENT_PAGE_SIZE)
  const flag = (k: string) => p.get(k) === '1' || p.get(k) === 'true'
  return {
    q: (p.get('q') ?? '').trim(),
    sku: (p.get('sku') ?? '').trim(),
    document: (p.get('document') ?? '').trim(),
    reason: reasonGroups(p.get('reason')),
    location: (p.get('location') ?? '').trim(),
    by: [...new Set((p.get('by') ?? '').split(',').map((v) => v.trim()).filter(Boolean))],
    from: day(p.get('from')),
    to: day(p.get('to')),
    asOf: day(p.get('asOf')),
    fba: flag('fba'),
    gaps: flag('gaps'),
    page: positive(p.get('page'), 1),
    pageSize: (MOVEMENT_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_MOVEMENT_PAGE_SIZE,
  }
}

const OWN_KEYS = ['q', 'sku', 'document', 'reason', 'location', 'by', 'from', 'to', 'asOf', 'fba', 'gaps', 'page', 'pageSize'] as const

/** The query for `state` on top of `keep` (the window's keys stay). Defaults left out; '' when empty. */
export function serializeMovementsParams(state: MovementsParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  if (state.q) p.set('q', state.q)
  if (state.sku) p.set('sku', state.sku)
  if (state.document) p.set('document', state.document)
  if (state.reason.length) p.set('reason', state.reason.join(','))
  if (state.location) p.set('location', state.location)
  if (state.by.length) p.set('by', state.by.join(','))
  if (state.from) p.set('from', state.from)
  if (state.to) p.set('to', state.to)
  if (state.asOf) p.set('asOf', state.asOf)
  if (state.fba) p.set('fba', '1')
  if (state.gaps) p.set('gaps', '1')
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== DEFAULT_MOVEMENT_PAGE_SIZE) p.set('pageSize', String(state.pageSize))
  return p.toString()
}

/** The ledger's filters on (search, product, document, reason, location, person, date). */
export function movementFiltersOn(s: MovementsParams): number {
  return [s.q, s.sku, s.document, s.reason.length, s.location, s.by.length, s.from || s.to].filter(Boolean).length
}

export function clearedMovements(s: MovementsParams): MovementsParams {
  return { ...s, q: '', sku: '', document: '', reason: [], location: '', by: [], from: '', to: '', page: 1 }
}

/** Today in the operator's zone (the API's days are Europe/Rome), YYYY-MM-DD. */
export function todayIn(now: number, timeZone = 'Europe/Rome'): string {
  return new Date(now).toLocaleDateString('en-CA', { timeZone })
}

/** `days` before `iso` (YYYY-MM-DD). */
export function daysBefore(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

/** "1–14 Dec" / "8 Dec" / "from 1 Dec" / "to 14 Dec" / "" (S14 "No movements 1–14 Dec"). */
export function rangeWords(from: string, to: string): string {
  const w = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  if (from && to) {
    const [f, t] = [w(from), w(to)]
    if (f === t) return f
    const sameMonth = from.slice(0, 7) === to.slice(0, 7)
    return sameMonth ? `${f.split(' ')[0]}–${t}` : `${f} – ${t}`
  }
  if (from) return `from ${w(from)}`
  if (to) return `to ${w(to)}`
  return ''
}

/** "30 Nov 2026" for the as-of crumb and columns. */
export function dayWords(iso: string, year = false): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}

// ── Reads ──

/** GET /api/stock/movements?… for the state (location as its id, the people as `byParam` gives them), at `cursor`. */
export function movementsQuery(s: MovementsParams, locationId: string | null, limit: number, cursor: string | null, actor: string | null = null): string {
  const p = new URLSearchParams()
  const q = s.sku || s.q
  if (q) p.set('q', q)
  if (s.document) p.set('document', s.document)
  const reasons = apiReasons(s.reason)
  if (reasons.length) p.set('reason', reasons.join(','))
  if (locationId) p.set('locationId', locationId)
  if (actor) p.set('actor', actor)
  if (s.from) p.set('from', s.from)
  if (s.to) p.set('to', s.to)
  p.set('limit', String(limit))
  if (cursor) p.set('cursor', cursor)
  return p.toString()
}

/** The export: the same filters, every matching row (the server caps at 50,000 and says so). */
export function exportQuery(s: MovementsParams, locationId: string | null, actor: string | null = null): string {
  const p = new URLSearchParams(movementsQuery(s, locationId, 1, null, actor))
  p.delete('limit')
  return p.toString()
}

/** The chart of the last 14 days: the same filters without the days, so a picked day does not empty it. */
export const daysQuery = (s: MovementsParams, locationId: string | null, actor: string | null): string => exportQuery({ ...s, from: '', to: '' }, locationId, actor)

// ── The By chip ──

/** GET /api/stock/movements/people: each stored name once, and if any change was made at Amazon FBA. */
export interface PeopleAnswer { people: Array<{ actor: string | null; actorName: string | null }>; amazon: boolean }
export interface ByOption { value: string; label: string; actors: string[] }

const AMAZON = 'Amazon', NOBODY_WRITTEN = '-', NO_SUCH = '__none__'

/** One choice per name that the By column writes: a person's id and their e-mail are one person, every job of ours is "System". */
export function byOptions(answer: PeopleAnswer | null, picked: readonly string[]): ByOption[] {
  const byName = new Map<string, string[]>()
  for (const p of answer?.people ?? []) {
    const name = actorWords(p.actorName ?? p.actor).replace(/,/g, ' ')
    byName.set(name, [...(byName.get(name) ?? []), p.actor ?? NOBODY_WRITTEN])
  }
  if (answer?.amazon) byName.set(AMAZON, ['amazon'])
  // A name from an old link stays in the list, or nobody could take it off; it finds nothing rather than everything.
  for (const name of picked) if (!byName.has(name)) byName.set(name, [NO_SUCH])
  const last = (name: string) => Number(name === 'System' || name === AMAZON)
  return [...byName].map(([value, actors]) => ({ value, label: value, actors })).sort((a, b) => last(a.value) - last(b.value) || a.label.localeCompare(b.label))
}

/** The stored names behind the picked ones, for the server; null = everybody. */
export function byParam(options: readonly ByOption[], picked: readonly string[]): string | null {
  return picked.length ? options.filter((o) => picked.includes(o.value)).flatMap((o) => o.actors).join(',') : null
}

// ── In and out per day ──

export interface DaysAnswer { days: Array<{ day: string; in: number; out: number }> }

/** The bars of the chart, each day in words, and the sums over the days. */
export function inOutDays(days: DaysAnswer['days']): { bars: Array<{ id: string; value: number; parts: { in: number; out: number }; label: string }>; in: number; out: number } {
  const n = (v: number) => v.toLocaleString('en-GB')
  return {
    bars: days.map((d) => ({ id: d.day, value: d.in + d.out, parts: { in: d.in, out: d.out }, label: `${dayWords(d.day)}: ${n(d.in)} in, ${n(d.out)} out` })),
    in: days.reduce((sum, d) => sum + d.in, 0),
    out: days.reduce((sum, d) => sum + d.out, 0),
  }
}

// ── Rows ──

export interface ApiMovement {
  id: string
  productId: string
  change: number
  quantityBefore?: number | null
  balanceAfter: number | null
  reason: string
  referenceType?: string | null
  referenceId?: string | null
  orderId?: string | null
  actor?: string | null
  /** The names behind the ids (absent from an older API). */
  referenceLabel?: string | null
  actorName?: string | null
  notes?: string | null
  createdAt: string
  location?: { id: string; code: string; name?: string; type: string } | null
  lot?: { id: string; lotNumber: string } | null
  bin?: { id: string; code: string } | null
  product?: { id: string; sku: string; name: string; thumbnailUrl?: string | null } | null
  /** The document it belongs to and how many other lines that has; null = it stands alone. */
  document?: { key: string; others: number } | null
}

export interface MovementsAnswer { movements: ApiMovement[]; count: number; total?: number; nextCursor: string | null }

const REASON_WORDS: Record<string, string> = {
  ORDER_PLACED: 'Order placed', RESERVATION_CONSUMED: 'Order shipped', ORDER_CANCELLED: 'Order cancelled', ORDER_REFUNDED: 'Order refunded',
  RETURN_RECEIVED: 'Return received', RETURN_RESTOCKED: 'Return restocked',
  INBOUND_RECEIVED: 'Received', SUPPLIER_DELIVERY: 'Received', MANUFACTURING_OUTPUT: 'Made',
  TRANSFER_OUT: 'Transfer sent', TRANSFER_IN: 'Transfer received', FBA_TRANSFER_OUT: 'Sent to Amazon FBA', FBA_TRANSFER_IN: 'From Amazon FBA',
  TRANSIT_LOST: 'Lost in transit',
  MANUAL_ADJUSTMENT: 'Adjustment', INVENTORY_COUNT: 'Count', WRITE_OFF: 'Write-off',
  RESERVATION_CREATED: 'Reserved', RESERVATION_RELEASED: 'Released',
  SYNC_RECONCILIATION: 'Sync', CHANNEL_STOCK_RECONCILIATION: 'Channel count',
  PARENT_PRODUCT_CLEANUP: 'System', STOCKLEVEL_BACKFILL: 'System',
}

export function reasonWord(reason: string): string {
  return REASON_WORDS[reason] ?? reason.charAt(0) + reason.slice(1).toLowerCase().replace(/_/g, ' ')
}

/**
 * The sub-reason a person picked rides in the note as "[PICK]" (the adjust and count writers): its words, the Italian
 * fiscal ones named (RULING O5 keeps them). The note shows without the prefix.
 */
export function subReason(notes: string | null | undefined): { sub: string | null; fiscal: boolean; note: string | null } {
  const raw = (notes ?? '').trim()
  const m = raw.match(/^\[([A-Z_]+)\]\s*/)
  const rest = (m ? raw.slice(m[0].length) : raw).trim() || null
  if (!m) return { sub: null, fiscal: false, note: rest }
  if (m[1] === 'UNDO') return { sub: 'Undo', fiscal: false, note: rest }
  const pick = COUNT_REASONS.find((r) => r.id === m[1])
  const words = pick?.label ?? m[1].charAt(0) + m[1].slice(1).toLowerCase().replace(/_/g, ' ')
  return { sub: pick?.fiscal ? `${words} · Italian fiscal` : words, fiscal: !!pick?.fiscal, note: rest }
}

export interface MovementRow {
  id: string
  at: string
  when: string
  productId: string
  sku: string
  title: string
  image: string | null
  where: string
  /** Amazon's number changed; Nexus did not change it (S04: grey, a lock). */
  fba: boolean
  change: number
  changeWords: string
  after: number | null
  reason: string
  sub: string | null
  fiscal: boolean
  by: string
  reference: string
  orderId: string | null
  /** Its document's key; null = the movement stands alone. */
  document: string | null
  /** The other lines of the document. */
  others: number
  /** The movement's own id (a line under another movement has a row id of its own). */
  movementId: string
  lot: string | null
  note: string | null
}

export { referenceWords }

export function movementRow(m: ApiMovement, timeZone?: string): MovementRow {
  const fba = m.location?.type === 'AMAZON_FBA'
  const { sub, fiscal, note } = subReason(m.notes)
  const where = m.location ? (m.bin ? `${m.location.code} · ${m.bin.code}` : m.location.code) : '—'
  return {
    id: m.id,
    at: m.createdAt,
    when: dayTime(m.createdAt, timeZone),
    productId: m.productId,
    sku: m.product?.sku ?? '—',
    title: m.product?.name ?? 'Product no longer in the catalog',
    image: m.product?.thumbnailUrl ?? null,
    where,
    fba,
    change: m.change,
    changeWords: signed(m.change),
    after: m.balanceAfter ?? null,
    reason: fba && m.reason === 'SYNC_RECONCILIATION' ? 'FBA read' : reasonWord(m.reason),
    sub,
    fiscal,
    by: fba ? 'Amazon' : actorWords(m.actorName ?? m.actor),
    reference: referenceWords(m),
    orderId: m.orderId ?? null,
    document: m.document?.key ?? null,
    others: m.document?.others ?? 0,
    movementId: m.id,
    lot: m.lot?.lotNumber ?? null,
    note,
  }
}

// ── The other lines of a document (look/TABLE-RULES.md, rule 5) ──

/** The most lines read when a row opens (the API's page). */
export const LINES_MAX = 500

/** GET /api/stock/movements?document=… : every line of the row's document, whatever the list's filters say. */
export const linesQuery = (document: string): string => new URLSearchParams({ document, limit: String(LINES_MAX) }).toString()

/** The lines under `parent`: every other movement of its document, each with a row id of its own. */
export function documentLines(parent: Pick<MovementRow, 'id' | 'movementId'>, movements: readonly ApiMovement[], childId: (parentId: string, id: string) => string, timeZone?: string): MovementRow[] {
  return movements.filter((m) => m.id !== parent.movementId).map((m) => ({ ...movementRow(m, timeZone), id: childId(parent.id, m.id) }))
}

/** "1 other line" · "4 other lines". */
export const otherLinesWords = (n: number): string => `${n.toLocaleString('en-GB')} other ${n === 1 ? 'line' : 'lines'}`

/** The CSV of the rows on screen is NOT what Export does: Export asks the server for every matching row. */
export const EXPORT_MAX_ROWS = 50_000

// ── Paging by cursor ──

/**
 * The read for a page the person picked: the API pages by cursor only, so the page at `offset` needs the cursor after
 * `offset` rows. `known` maps offsets to cursors (0 → null). Returns the cursor when known; else the nearest known
 * offset below and how many rows to step over from there (at most `maxStep` per read).
 */
export function cursorStep(known: ReadonlyMap<number, string | null>, offset: number, maxStep = 500):
  | { ready: true; cursor: string | null }
  | { ready: false; from: number; cursor: string | null; step: number } {
  if (known.has(offset)) return { ready: true, cursor: known.get(offset) ?? null }
  let from = 0
  for (const k of known.keys()) if (k < offset && k > from) from = k
  return { ready: false, from, cursor: known.get(from) ?? null, step: Math.min(maxStep, offset - from) }
}

// ── As of a date (S04b) ──

export interface AsOfItem {
  productId: string
  sku: string | null
  name: string | null
  thumbnailUrl?: string | null
  onHand: number
  /** The number per own warehouse (it adds up to `onHand`). */
  locations?: AsOfPlace[]
  exact: boolean
  fba?: { onHand: number } | null
  /** The cost of one piece on that day (absent: this person may not see costs). */
  cost?: PastCostOf
}

export interface AsOfPlace { locationId: string; code: string; name: string; onHand: number }

export interface AsOfAnswer {
  date: string
  asOf: string
  items: AsOfItem[]
  gaps: { count: number; products: Array<{ productId: string; sku: string | null }> }
  nextCursor: string | null
}

export interface AsOfRow {
  id: string
  productId: string
  sku: string
  title: string
  image: string | null
  then: number
  now: number | null
  since: number | null
  exact: boolean
  fbaThen: number | null
  fbaNow: number | null
  cost: PastCostOf
  /** One line per own warehouse that held it that day or holds it now; a line itself has none. */
  places: AsOfRow[]
}

/** The file of a past day: one line per product. `day` as YYYY-MM-DD: it stands in the head. `withValue`: for a person who may see costs. */
export const asOfFile = (day: string, withAmazon: boolean, withValue = false): Array<{ header: string; value: (r: AsOfRow) => string | number }> => [
  { header: 'SKU', value: (r) => r.sku }, { header: 'Product', value: (r) => r.title }, { header: `On hand (own) at the end of ${day}`, value: (r) => r.then },
  { header: 'On hand (own) now', value: (r) => r.now ?? '' }, { header: 'Since', value: (r) => r.since ?? '' },
  ...(withAmazon ? [{ header: `At Amazon at the end of ${day}`, value: (r: AsOfRow) => r.fbaThen ?? '' }] : []),
  ...(withValue ? pastValueFile<AsOfRow>(day, (r) => r.then, (r) => r.cost) : []),
  { header: 'The movements add up', value: (r) => (r.exact ? 'yes' : 'no') },
]

/** On hand at the end of the day beside today's (the same read for today), joined by product. */
export function asOfRows(then: readonly AsOfItem[], now: readonly AsOfItem[] | null): AsOfRow[] {
  const today = new Map((now ?? []).map((i) => [i.productId, i]))
  return then.map((i) => {
    const t = now ? today.get(i.productId) ?? null : null
    const nowOnHand = now ? (t?.onHand ?? 0) : null
    return {
      id: i.productId,
      productId: i.productId,
      sku: i.sku ?? '—',
      title: i.name ?? 'Product no longer in the catalog',
      image: i.thumbnailUrl ?? null,
      then: i.onHand,
      now: nowOnHand,
      since: nowOnHand == null ? null : nowOnHand - i.onHand,
      exact: i.exact,
      fbaThen: i.fba ? i.fba.onHand : null,
      fbaNow: t?.fba ? t.fba.onHand : null,
      cost: i.cost,
      places: placesOf(i, now ? t?.locations ?? [] : null),
    }
  })
}

function placesOf(i: AsOfItem, now: readonly AsOfPlace[] | null): AsOfRow[] {
  const day = new Map((i.locations ?? []).map((l) => [l.locationId, l]))
  const today = new Map((now ?? []).map((l) => [l.locationId, l]))
  return [...new Map([...day, ...today]).values()].sort((a, b) => a.code.localeCompare(b.code)).map((l) => {
    const then = day.get(l.locationId)?.onHand ?? 0
    const nowOnHand = now ? today.get(l.locationId)?.onHand ?? 0 : null
    return {
      id: `${i.productId}~${l.locationId}`, productId: i.productId, sku: l.code, title: l.name || l.code, image: i.thumbnailUrl ?? null,
      then, now: nowOnHand, since: nowOnHand == null ? null : nowOnHand - then, exact: true, fbaThen: null, fbaNow: null, cost: i.cost, places: [],
    }
  })
}

/** The as-of search: SKU or name contains (the whole list is read, so this is exact). */
export function asOfMatches(row: AsOfRow, q: string): boolean {
  const t = q.trim().toLowerCase()
  return !t || row.sku.toLowerCase().includes(t) || row.title.toLowerCase().includes(t)
}
