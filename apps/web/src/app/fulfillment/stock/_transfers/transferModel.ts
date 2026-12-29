/**
 * ISR v2 ST-6 / ST-7 — Stock › Transfers as pure functions (boards S06, S06a, S06b, S06c, S06d, S06P, S06s). No React:
 * the tests import it in Node.
 *
 * The API is the W2-3 transfer orders (`GET /api/stock/transfer-orders`, `stock-transfer.service.ts`):
 *   DRAFT → READY (holds the units at the source) → IN_TRANSIT (out of the source) → PARTLY_RECEIVED → RECEIVED;
 *   IN_TRANSIT / PARTLY_RECEIVED → CLOSED (the rest back to the source, or lost); DRAFT / READY → CANCELLED.
 * Every state change sends the `version` it read (compare-and-swap, 409 STALE_VERSION) and one Idempotency-Key per press.
 * Own warehouses only: Amazon FBA and Shopify never send or take a transfer, and a move never takes reserved units.
 *
 *   transferRow(t, now)            one list row: units words + bar, status words + tone + sub line, next step, slow
 *   stripOf(rows, now)             the "Where transfers are" bar: counts per stage, open, units on the road, slow
 *   filterRows(rows, state, now)   the search and the chips, on the rows read (newest first)
 *   milestones(t, now) · historyOf(t)   the window's tracker and "What happened"
 *   refusalOf(status, body, ctx)   a refused write in the boards' words (S06s), with its one fix where there is one
 *   receive*, close*               the Receive desk (S06c): pre-filled with what is in transit, ≤ in transit per line
 *   newLine*, createBody           New transfer (S06a): one line per product, units ≤ available at the source to be ready
 *   suggestionsOf, routesOf        Suggested moves (S06d): the Overview's allocation gaps, own warehouses only
 */
import { dayWords, whenWords } from '../../_lib/whenWords'
import type { CreatedChoice, TransferStage, TransfersParams } from './transferParams'

// ── API shapes ────────────────────────────────────────────────────────────────────────────────────────────────────

export type TransferStatus = 'DRAFT' | 'READY' | 'IN_TRANSIT' | 'PARTLY_RECEIVED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED'

export interface ApiPlace { id: string; code: string; name: string; type: string }

export interface ApiTransferLine {
  id: string
  productId: string
  variationId: string | null
  quantity: number
  quantityShipped: number
  quantityReceived: number
  quantityLost: number
  inTransit: number
  product: { sku: string; title: string | null; variant: string | null; thumbnailUrl: string | null } | null
}

export interface ApiTransfer {
  id: string
  number: string
  reference: string | null
  status: TransferStatus
  notes: string | null
  createdBy: string | null
  version: number
  readyAt: string | null
  shippedAt: string | null
  receivedAt: string | null
  closedAt: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  sourceLocationId: string
  destinationLocationId: string
  sourceLocation: ApiPlace | null
  destinationLocation: ApiPlace | null
  lines: ApiTransferLine[]
  inTransit: number
}

export interface TransfersAnswer { ok?: boolean; items: ApiTransfer[]; nextCursor: string | null }

/** How many transfers the page reads at once (the API's most). Older ones: the footnote says so. */
export const READ_LIMIT = 200
/** A transfer on the road longer than this is "slow" (S06b: "Usually 1 d between our warehouses"). */
export const SLOW_AFTER_DAYS = 2
const DAY = 86_400_000

const n = (v: number) => v.toLocaleString('en-GB')
const units = (v: number) => `${n(v)} ${v === 1 ? 'unit' : 'units'}`
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN)

// ── Words per status ─────────────────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export const STAGE_WORDS: Record<TransferStage, string> = {
  draft: 'Draft', ready: 'Ready', 'in-transit': 'In transit', partly: 'Partly received', done: 'Done · 30 d',
}

/** The bar's tones: the step colours of S06 (grey, purple, blue, amber, green). */
export const STAGE_TONE: Record<TransferStage, 'neutral' | 'cat-4' | 'cat-1' | 'warn' | 'good'> = {
  draft: 'neutral', ready: 'cat-4', 'in-transit': 'cat-1', partly: 'warn', done: 'good',
}

export function stageOf(status: TransferStatus): TransferStage {
  switch (status) {
    case 'DRAFT': return 'draft'
    case 'READY': return 'ready'
    case 'IN_TRANSIT': return 'in-transit'
    case 'PARTLY_RECEIVED': return 'partly'
    default: return 'done'
  }
}

/** Units neither received nor lost when a transfer closed: they went back to the source. */
export function returnedOf(t: Pick<ApiTransfer, 'status' | 'lines'>): number {
  if (t.status !== 'CLOSED') return 0
  return t.lines.reduce((sum, l) => sum + Math.max(0, l.quantityShipped - l.quantityReceived - l.quantityLost), 0)
}

/** An instant move (the product window's Move, bulk Move now): written straight as RECEIVED, never made ready. */
export const isInstant = (t: Pick<ApiTransfer, 'status' | 'readyAt'>) => t.status === 'RECEIVED' && !t.readyAt

export function statusWords(t: Pick<ApiTransfer, 'status' | 'lines'>): { label: string; tone: Tone } {
  switch (t.status) {
    case 'DRAFT': return { label: 'Draft', tone: 'neutral' }
    case 'READY': return { label: 'Ready · reserved at source', tone: 'info' }
    case 'IN_TRANSIT': return { label: 'In transit', tone: 'info' }
    case 'PARTLY_RECEIVED': return { label: 'Partly received', tone: 'warning' }
    case 'RECEIVED': return { label: 'Received', tone: 'success' }
    case 'CLOSED': {
      const short = t.lines.some((l) => l.quantityReceived < l.quantityShipped)
      return short ? { label: 'Closed short', tone: 'warning' } : { label: 'Closed', tone: 'success' }
    }
    case 'CANCELLED': return { label: 'Cancelled', tone: 'neutral' }
  }
}

/** Whole days since `iso` (0 when under a day). */
export function daysSince(iso: string | null | undefined, now: number): number | null {
  const at = ms(iso)
  return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / DAY)) : null
}

// ── List rows ────────────────────────────────────────────────────────────────────────────────────────────────────

export type NextStep = 'ready' | 'ship' | 'receive'

export interface UnitsBar { received: number; transit: number; lost: number; asked: number; tone: 'draft' | 'ready' | 'move' | 'done' | 'cancelled' }

export interface TransferRow {
  id: string
  number: string
  reference: string
  status: TransferStatus
  stage: TransferStage
  from: string
  to: string
  fromName: string
  toName: string
  skus: number
  thumbs: Array<{ sku: string; url: string | null }>
  asked: number
  shipped: number
  received: number
  lost: number
  returned: number
  inTransit: number
  unitsWords: string
  bar: UnitsBar
  statusLabel: string
  statusTone: Tone
  statusSub: string
  by: string
  next: NextStep | null
  instant: boolean
  slow: boolean
  daysOnRoad: number | null
  createdAt: string
  /** When it last ended a step (done ones count 30 days from here). */
  doneAt: string | null
  haystack: string
  transfer: ApiTransfer
  /** Set on a product line under its transfer: the same row, worked out for this one product. */
  line?: ApiTransferLine
}

/** The transfer's products as rows under it: each is the transfer with that one line, so units and state use one calculation. */
export function transferLines(row: TransferRow, now: number = Date.now()): TransferRow[] {
  const t = row.transfer
  return t.lines.map((l) => {
    const moving = t.status === 'IN_TRANSIT' || t.status === 'PARTLY_RECEIVED'
    const status: TransferStatus = !moving ? t.status : l.quantityShipped > 0 && l.quantityReceived + l.quantityLost >= l.quantityShipped ? 'RECEIVED' : l.quantityReceived > 0 ? 'PARTLY_RECEIVED' : 'IN_TRANSIT'
    return { ...transferRow({ ...t, status, lines: [l], inTransit: l.inTransit ?? 0 }, now), id: `${row.id}~${l.id}`, next: null, transfer: t, line: l }
  })
}

/** "GALE Jacket · Black / L"; the SKU when the catalog has no name. */
export const lineName = (l: ApiTransferLine): string => [l.product?.title ?? l.product?.sku ?? 'Product no longer in the catalog', l.product?.variant].filter(Boolean).join(' · ')

/** "a.rossi@x.it" → "a.rossi"; none → "—". */
/**
 * Who made a transfer, in words — never a raw actor id. A person's name when there is one (a name, or the part of an
 * e-mail before the @); otherwise the kind of actor: Claude, Bulk move, Inbound move, Import, System.
 */
export function personWords(who: string | null | undefined): string {
  const w = (who ?? '').trim()
  if (!w) return 'System'
  if (/claude|mcp|agent|assistant/i.test(w)) return 'Claude'
  if (w.includes('@')) return w.slice(0, w.indexOf('@'))
  if (/^bulk[-_:]?(transfer|move)/i.test(w)) return 'Bulk move'
  if (/^bulk[-_:]?import|^import/i.test(w)) return 'Import'
  if (/inbound|cutover/i.test(w)) return 'Inbound move'
  if (/^manual[-_:]/i.test(w)) return 'A team member'
  if (/^(system|cron|sweep|sync|job|worker|stock-transfers)/i.test(w) || /^[a-z]+([-_:][a-z]+)+$/.test(w)) return 'System'
  if (/^[0-9a-f-]{32,36}$/i.test(w) || /^c[a-z0-9]{20,}$/.test(w) || /^[a-z0-9]+_[a-z0-9_]{12,}$/i.test(w)) return 'A team member'
  return w
}

export function transferRow(t: ApiTransfer, now: number = Date.now()): TransferRow {
  const asked = t.lines.reduce((s, l) => s + l.quantity, 0)
  const shipped = t.lines.reduce((s, l) => s + l.quantityShipped, 0)
  const received = t.lines.reduce((s, l) => s + l.quantityReceived, 0)
  const lost = t.lines.reduce((s, l) => s + l.quantityLost, 0)
  const returned = returnedOf(t)
  const inTransit = t.inTransit ?? t.lines.reduce((s, l) => s + (l.inTransit ?? 0), 0)
  const from = t.sourceLocation?.code ?? '—'
  const to = t.destinationLocation?.code ?? '—'
  const { label, tone } = statusWords(t)
  const onRoad = t.status === 'IN_TRANSIT' || t.status === 'PARTLY_RECEIVED'
  const daysOnRoad = onRoad ? daysSince(t.shippedAt, now) : null
  const slow = daysOnRoad != null && daysOnRoad >= SLOW_AFTER_DAYS
  const instant = isInstant(t)

  let unitsWords: string
  let bar: UnitsBar
  switch (t.status) {
    case 'DRAFT':
      unitsWords = `${units(asked)} · not reserved yet`
      bar = { received: 0, transit: 0, lost: 0, asked, tone: 'draft' }
      break
    case 'READY':
      unitsWords = `${units(asked)} · reserved at source`
      bar = { received: 0, transit: 0, lost: 0, asked, tone: 'ready' }
      break
    case 'IN_TRANSIT':
    case 'PARTLY_RECEIVED':
      unitsWords = `${n(received)} of ${n(shipped)} received · ${n(inTransit)} in transit`
      bar = { received, transit: inTransit, lost, asked: shipped, tone: 'move' }
      break
    case 'RECEIVED':
      unitsWords = `${n(received)} of ${n(shipped)} received`
      bar = { received, transit: 0, lost: 0, asked: shipped, tone: 'done' }
      break
    case 'CLOSED':
      unitsWords = [`${n(received)} of ${n(shipped)} received`, lost ? `${n(lost)} lost` : '', returned ? `${n(returned)} back to ${from}` : ''].filter(Boolean).join(' · ')
      bar = { received, transit: 0, lost, asked: shipped, tone: 'done' }
      break
    default:
      unitsWords = `${units(asked)} · nothing moved`
      bar = { received: 0, transit: 0, lost: 0, asked, tone: 'cancelled' }
  }

  let statusSub: string
  switch (t.status) {
    case 'DRAFT': statusSub = whenWords(t.createdAt, { now }).replace(/^(Today|Yesterday)/, (m) => m.toLowerCase()); break
    case 'READY': statusSub = `reserved since ${dayWords(t.readyAt, { now })}`; break
    case 'IN_TRANSIT': statusSub = `shipped ${dayWords(t.shippedAt, { now })}`; break
    case 'PARTLY_RECEIVED': statusSub = `shipped ${dayWords(t.shippedAt, { now })}${daysOnRoad != null ? ` · ${daysOnRoad} d in transit` : ''}`; break
    case 'RECEIVED': statusSub = whenWords(t.receivedAt, { now }); break
    case 'CLOSED': statusSub = dayWords(t.closedAt, { now }); break
    default: statusSub = dayWords(t.cancelledAt, { now })
  }

  const next: NextStep | null = t.status === 'DRAFT' ? 'ready' : t.status === 'READY' ? 'ship' : onRoad ? 'receive' : null
  const doneAt = t.receivedAt && t.status === 'RECEIVED' ? t.receivedAt : t.closedAt ?? t.cancelledAt ?? null
  const skus = new Set(t.lines.map((l) => `${l.productId}:${l.variationId ?? ''}`)).size
  const haystack = [t.number, t.reference, t.notes, from, to, ...t.lines.flatMap((l) => [l.product?.sku, l.product?.title])]
    .filter(Boolean).join(' ').toLowerCase()
  return {
    id: t.id, number: t.number, reference: t.reference ?? t.notes ?? '', status: t.status, stage: stageOf(t.status),
    from, to, fromName: t.sourceLocation?.name ?? '', toName: t.destinationLocation?.name ?? '',
    skus, thumbs: t.lines.slice(0, 3).map((l) => ({ sku: l.product?.sku ?? '', url: l.product?.thumbnailUrl ?? null })),
    asked, shipped, received, lost, returned, inTransit, unitsWords, bar,
    statusLabel: label, statusTone: tone, statusSub, by: personWords(t.createdBy),
    next, instant, slow, daysOnRoad, createdAt: t.createdAt, doneAt, haystack, transfer: t,
  }
}

export const NEXT_WORDS: Record<NextStep, string> = { ready: 'Mark ready', ship: 'Ship', receive: 'Receive' }

// ── The bar (S06 "Where transfers are") ──────────────────────────────────────────────────────────────────────────

export interface Strip {
  counts: Record<TransferStage, number>
  open: number
  onRoad: number
  slow: number
}

const within30 = (row: TransferRow, now: number) => {
  const at = ms(row.doneAt ?? row.createdAt)
  return Number.isFinite(at) && now - at <= 30 * DAY
}

export function stripOf(rows: readonly TransferRow[], now: number = Date.now()): Strip {
  const counts: Record<TransferStage, number> = { draft: 0, ready: 0, 'in-transit': 0, partly: 0, done: 0 }
  let onRoad = 0
  let slow = 0
  for (const r of rows) {
    if (r.stage === 'done' && !within30(r, now)) continue
    counts[r.stage] += 1
    onRoad += r.inTransit
    if (r.slow) slow += 1
  }
  return { counts, open: counts.draft + counts.ready + counts['in-transit'] + counts.partly, onRoad, slow }
}

// ── Filters (all on the rows read: the API filters by status and location only) ──────────────────────────────────

const CREATED_DAYS: Record<CreatedChoice, number> = { '7d': 7, '30d': 30, '90d': 90 }
export const CREATED_WORDS: Record<CreatedChoice, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days' }

export function filterRows(rows: readonly TransferRow[], state: TransfersParams, now: number = Date.now()): TransferRow[] {
  const q = state.q.trim().toLowerCase()
  return rows.filter((r) => {
    if (q && !q.split(/\s+/).every((word) => r.haystack.includes(word))) return false
    if (state.stage && (r.stage !== state.stage || (r.stage === 'done' && !within30(r, now)))) return false
    if (state.location && r.from !== state.location && r.to !== state.location) return false
    if (state.from && r.from !== state.from) return false
    if (state.to && r.to !== state.to) return false
    if (state.created && now - ms(r.createdAt) > CREATED_DAYS[state.created] * DAY) return false
    return true
  })
}

/** SK-4a — the one word sent to the server's search: the longest typed word (the page's filter checks every word). */
export function searchWord(q: string): string | null {
  return q.trim().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length)[0] ?? null
}

/** The rows of the page shown. */
export function pageOf<T>(rows: readonly T[], page: number, pageSize: number): T[] {
  const start = (page - 1) * pageSize
  return rows.slice(start, start + pageSize)
}

/** The CSV (Export CSV / Export ticked): one line per transfer. */
export const CSV_COLUMNS = [
  { header: 'Transfer', value: (r: TransferRow) => r.number },
  { header: 'Reference', value: (r: TransferRow) => r.reference },
  { header: 'From', value: (r: TransferRow) => r.from },
  { header: 'To', value: (r: TransferRow) => r.to },
  { header: 'SKUs', value: (r: TransferRow) => r.skus },
  { header: 'Units asked', value: (r: TransferRow) => r.asked },
  { header: 'Shipped', value: (r: TransferRow) => r.shipped },
  { header: 'Received', value: (r: TransferRow) => r.received },
  { header: 'Lost', value: (r: TransferRow) => r.lost },
  { header: 'In transit', value: (r: TransferRow) => r.inTransit },
  { header: 'Status', value: (r: TransferRow) => r.statusLabel },
  { header: 'Created', value: (r: TransferRow) => r.createdAt },
  { header: 'By', value: (r: TransferRow) => r.by },
] as const

// ── The window (S06b) ────────────────────────────────────────────────────────────────────────────────────────────

export interface MilestoneWords {
  id: string
  label: string
  state: 'done' | 'partly' | 'current' | 'todo' | 'skipped'
  date: string | null
  note: string | null
  late?: string | null
}

export function milestones(t: ApiTransfer, now: number = Date.now()): MilestoneWords[] {
  const row = transferRow(t, now)
  const at = (iso: string | null) => (iso ? whenWords(iso, { now }) : null)
  const from = row.from
  const to = row.to
  if (t.status === 'CANCELLED') {
    return [
      { id: 'draft', label: 'Draft', state: 'done', date: at(t.createdAt), note: personWords(t.createdBy) },
      { id: 'ready', label: 'Ready', state: t.readyAt ? 'done' : 'skipped', date: at(t.readyAt), note: t.readyAt ? `${units(row.asked)} reserved at ${from}` : null },
      { id: 'cancelled', label: 'Cancelled', state: 'done', date: at(t.cancelledAt), note: t.readyAt ? 'reservations released; nothing moved' : 'nothing moved' },
    ]
  }
  const shippedDone = !!t.shippedAt
  const onRoad = t.status === 'IN_TRANSIT' || t.status === 'PARTLY_RECEIVED'
  const receivedState: MilestoneWords['state'] = t.status === 'RECEIVED' || t.status === 'CLOSED'
    ? (row.received < row.shipped ? 'partly' : 'done')
    : t.status === 'PARTLY_RECEIVED' ? 'current' : 'todo'
  return [
    { id: 'draft', label: 'Draft', state: 'done', date: at(t.createdAt), note: personWords(t.createdBy) },
    {
      id: 'ready', label: 'Ready',
      // What was shipped was ready, also when nobody noted the hour.
      state: t.readyAt ? 'done' : isInstant(t) ? 'skipped' : shippedDone ? 'done' : t.status === 'DRAFT' ? 'current' : 'todo',
      date: at(t.readyAt), note: t.readyAt ? `${units(row.asked)} reserved at ${from}` : isInstant(t) ? 'instant move' : null,
    },
    {
      id: 'transit', label: 'In transit',
      state: shippedDone ? (t.status === 'IN_TRANSIT' ? 'current' : 'done') : t.status === 'READY' ? 'current' : 'todo',
      date: at(t.shippedAt), note: shippedDone ? `reservations released, out of ${from}` : null,
    },
    {
      id: 'received', label: 'Received', state: receivedState, date: at(t.receivedAt ?? (t.status === 'PARTLY_RECEIVED' ? t.updatedAt : null)),
      note: shippedDone ? `${n(row.received)} of ${n(row.shipped)} at ${to}${onRoad && row.daysOnRoad != null ? ` · ${row.daysOnRoad} d in this step` : ''}` : null,
      late: row.slow ? 'Usually 1 d between our warehouses' : null,
    },
    {
      id: 'closed', label: 'Closed', state: t.status === 'CLOSED' ? 'done' : 'todo', date: at(t.closedAt),
      note: t.status === 'CLOSED'
        ? [row.lost ? `${n(row.lost)} lost` : '', row.returned ? `${n(row.returned)} back to ${from}` : ''].filter(Boolean).join(' · ') || null
        : onRoad ? 'Receive the rest, or close short' : null,
    },
  ]
}

export interface HistoryLine { at: string; what: string; who: string }

/**
 * "What happened", newest first, from the transfer's own step times. The API keeps no actor per step (only who made
 * the draft), and one time for the receipts so far (the transfer's last change).
 */
export function historyOf(t: ApiTransfer): HistoryLine[] {
  const row = transferRow(t)
  const out: HistoryLine[] = [{ at: t.createdAt, what: `${isInstant(t) ? 'Moved at once' : 'Draft made'} · ${t.lines.length} ${t.lines.length === 1 ? 'line' : 'lines'}`, who: personWords(t.createdBy) }]
  if (t.readyAt) out.push({ at: t.readyAt, what: `Marked ready · ${units(row.asked)} reserved at ${row.from}`, who: '' })
  if (t.shippedAt && !isInstant(t)) out.push({ at: t.shippedAt, what: `Shipped ${units(row.shipped)} · reservations released, Transfer out at ${row.from}`, who: '' })
  const got = t.lines.filter((l) => l.quantityReceived > 0).map((l) => `${l.product?.sku ?? 'a product'} ${n(l.quantityReceived)}`).join(', ')
  if (t.status === 'PARTLY_RECEIVED') out.push({ at: t.updatedAt, what: `Received ${units(row.received)} so far (${got})`, who: '' })
  if (t.receivedAt) out.push({ at: t.receivedAt, what: `Received ${units(row.received)} at ${row.to}${got ? ` (${got})` : ''}`, who: '' })
  if (t.closedAt) {
    const rest = [row.lost ? `${units(row.lost)} booked lost in transit` : '', row.returned ? `${units(row.returned)} back to ${row.from}` : ''].filter(Boolean).join(', ')
    out.push({ at: t.closedAt, what: `Closed${rest ? ` short: ${rest}` : ''}`, who: '' })
  }
  if (t.cancelledAt) out.push({ at: t.cancelledAt, what: t.readyAt ? 'Cancelled · reservations released, nothing moved' : 'Cancelled · nothing moved', who: '' })
  return out.sort((a, b) => ms(b.at) - ms(a.at))
}

// ── Refusals (S06s, S14) ─────────────────────────────────────────────────────────────────────────────────────────

export type Verb = 'create' | 'edit' | 'ready' | 'ship' | 'receive' | 'undo-receipt' | 'close' | 'cancel' | 'cutover'

export const VERB_WORDS: Record<Verb, string> = {
  create: 'Save', edit: 'Save', ready: 'Mark ready', ship: 'Ship', receive: 'Receive', 'undo-receipt': 'Undo', close: 'Close short', cancel: 'Cancel', cutover: 'Move here',
}

export type Fix =
  | { kind: 'lower'; label: string; productId: string; quantity: number }
  | { kind: 'receive'; label: string; lineId: string; quantity: number }

export type WriteResult =
  | { kind: 'ok'; transfer: ApiTransfer | null; body: Record<string, unknown> }
  /** 409: the numbers moved, or a rule refused it. The server's own sentence + "Load the new numbers" (+ its fix). */
  | { kind: 'conflict'; code: string; title: string; fix?: Fix; fba?: boolean }
  /** 4xx: the request itself was refused; nothing was saved. */
  | { kind: 'refused'; code: string; title: string }
  /** No answer: it may have run. The key is kept, so pressing again cannot run it twice. */
  | { kind: 'unknown'; title: string }

export interface RefusalContext { verb: Verb; transfer?: Pick<ApiTransfer, 'number' | 'version' | 'lines' | 'sourceLocation'> | null; sourceCode?: string }

const field = <T>(body: unknown, key: string): T | undefined =>
  body && typeof body === 'object' ? ((body as Record<string, unknown>)[key] as T | undefined) : undefined

function skuOf(ctx: RefusalContext, productId?: string, lineId?: string): string {
  const line = ctx.transfer?.lines.find((l) => (lineId ? l.id === lineId : l.productId === productId))
  return line?.product?.sku ?? 'a product'
}

const NOTHING = 'Nothing was saved.'

/** A write's answer in the boards' words. */
export function resultOf(status: number, body: unknown, ctx: RefusalContext): WriteResult {
  if (status >= 200 && status < 300) {
    const transfer = field<ApiTransfer>(body, 'transfer') ?? null
    return { kind: 'ok', transfer, body: (body && typeof body === 'object' ? body : {}) as Record<string, unknown> }
  }
  if (status === 0 || status === 502 || status === 503 || status === 504 || (status === 500 && (body == null || typeof body !== 'object'))) {
    return { kind: 'unknown', title: `No answer from the server: ${VERB_WORDS[ctx.verb]} may have run. Load the new numbers before you press it again; pressing it again cannot run it twice.` }
  }
  const code = field<string>(body, 'code') ?? 'FAILED'
  const said = (field<string>(body, 'error') ?? '').trim()
  const number = ctx.transfer?.number ?? 'This transfer'
  const from = ctx.transfer?.sourceLocation?.code ?? ctx.sourceCode ?? 'the source'
  switch (code) {
    case 'STALE_VERSION': {
      const now = field<number>(body, 'version')
      const was = ctx.transfer?.version
      const moved = now != null && was != null ? ` (version ${was} → ${now})` : ''
      return { kind: 'conflict', code, title: `Somebody changed ${number} while you looked${moved}, so ${VERB_WORDS[ctx.verb]} was not sent. ${NOTHING}` }
    }
    case 'INSUFFICIENT_AVAILABLE': {
      const productId = field<string>(body, 'productId')
      const have = field<number>(body, 'have')
      const need = field<number>(body, 'need')
      const sku = skuOf(ctx, productId)
      if (have == null || need == null || !productId) return { kind: 'conflict', code, title: `${said || 'Not enough units are free at the source.'} ${NOTHING}` }
      const fix: Fix | undefined = have > 0 ? { kind: 'lower', label: `Move ${n(have)} instead`, productId, quantity: have } : undefined
      return {
        kind: 'conflict', code, ...(fix ? { fix } : {}),
        title: `Only ${n(have)} of ${sku} ${have === 1 ? 'is' : 'are'} free now at ${from}; the transfer asks ${n(need)}. Reserved units never move. ${NOTHING}`,
      }
    }
    case 'PROTECTED_LOCATION':
      return { kind: 'conflict', code, fba: true, title: `Amazon FBA and Shopify cannot send or take a transfer: their stock is counted there and is read only here. ${NOTHING}` }
    case 'NOT_OWN_WAREHOUSE':
      return { kind: 'conflict', code, title: `Units move only between your own warehouses. ${NOTHING}` }
    case 'MORE_THAN_IN_TRANSIT': {
      const lineId = field<string>(body, 'lineId')
      const left = field<number>(body, 'inTransit')
      if (!lineId || left == null) return { kind: 'conflict', code, title: `${said} ${NOTHING}`.trim() }
      const fix: Fix | undefined = left > 0 ? { kind: 'receive', label: `Receive ${n(left)}`, lineId, quantity: left } : undefined
      return { kind: 'conflict', code, ...(fix ? { fix } : {}), title: `Only ${units(left)} of ${skuOf(ctx, undefined, lineId)} ${left === 1 ? 'is' : 'are'} still in transit: somebody received the rest. ${NOTHING}` }
    }
    case 'NOTHING_IN_TRANSIT':
      return { kind: 'conflict', code, title: `Nothing of ${number} is still in transit: somebody received or closed it. ${NOTHING}` }
    case 'NO_STOCK_LEVEL':
      return { kind: 'conflict', code, title: `${skuOf(ctx, field<string>(body, 'productId'))} has no stock at ${from}. ${NOTHING}` }
    case 'WRONG_STATUS':
      return { kind: 'conflict', code, title: `${said || `${number} is in another step now.`} ${NOTHING}` }
    case 'NOT_OPEN':
      return { kind: 'conflict', code, title: `${said || 'This inbound row is not open any more.'} ${NOTHING}` }
    default:
      if (status === 409) return { kind: 'conflict', code, title: `${said || 'The server refused it.'} ${NOTHING}` }
      return { kind: 'refused', code, title: `${said || `The server answered ${status}.`} ${NOTHING}` }
  }
}

/** The body of a step: always the version read (G7: the CAS is optional on the server, never here). */
export const stepBody = (t: Pick<ApiTransfer, 'version'>, extra: Record<string, unknown> = {}) => ({ version: t.version, ...extra })

/** "Move 3 instead": the draft's lines with that product lowered (PATCH replaces all lines). */
export function loweredLines(t: Pick<ApiTransfer, 'lines'>, productId: string, quantity: number) {
  return t.lines.map((l) => ({ productId: l.productId, variationId: l.variationId, quantity: l.productId === productId ? quantity : l.quantity }))
}

// ── Receive (S06c) ───────────────────────────────────────────────────────────────────────────────────────────────

export type ReceiveDraft = Record<string, number>

/** Every open line pre-filled with what is in transit. */
export function receiveDraft(t: Pick<ApiTransfer, 'lines'>): ReceiveDraft {
  const out: ReceiveDraft = {}
  for (const l of t.lines) if (l.inTransit > 0) out[l.id] = l.inTransit
  return out
}

/** A typed number kept between 0 and what the line has in transit. */
export function clampReceive(t: Pick<ApiTransfer, 'lines'>, lineId: string, value: number): number {
  const line = t.lines.find((l) => l.id === lineId)
  if (!line || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(line.inTransit, Math.floor(value)))
}

export const receiveTotal = (draft: ReceiveDraft) => Object.values(draft).reduce((s, v) => s + (v > 0 ? v : 0), 0)

/** One scan adds 1 to its line (by SKU, case ignored); a full line or an unknown SKU says so. */
export function scanReceive(t: Pick<ApiTransfer, 'lines'>, draft: ReceiveDraft, code: string): { draft: ReceiveDraft; words: string; ok: boolean } {
  const want = code.trim().toLowerCase()
  const line = t.lines.find((l) => (l.product?.sku ?? '').toLowerCase() === want)
  if (!want) return { draft, words: '', ok: false }
  if (!line) return { draft, words: `${code.trim()} is not on this transfer.`, ok: false }
  if (line.inTransit <= 0) return { draft, words: `${line.product?.sku} has nothing left in transit.`, ok: false }
  const now = draft[line.id] ?? 0
  if (now >= line.inTransit) return { draft, words: `${line.product?.sku}: all ${n(line.inTransit)} in transit are counted.`, ok: false }
  return { draft: { ...draft, [line.id]: now + 1 }, words: `${line.product?.sku} ×${n(now + 1)}`, ok: true }
}

export function receiveBody(t: Pick<ApiTransfer, 'version'>, draft: ReceiveDraft) {
  return stepBody(t, { lines: Object.entries(draft).filter(([, q]) => q > 0).map(([lineId, quantity]) => ({ lineId, quantity })) })
}

/** The result line after a receipt (S06c "Results"). */
export function receivedWords(after: ApiTransfer, got: number): { tone: 'success' | 'warning'; title: string; line: string } {
  const row = transferRow(after)
  if (after.status === 'RECEIVED') {
    return { tone: 'success', title: `Received ${units(got)} · ${after.number} is Received`, line: `All ${n(row.received)} units are at ${row.to}. Received counts as done.` }
  }
  const left = after.lines.filter((l) => l.inTransit > 0).map((l) => `${l.product?.sku ?? 'a product'} ${n(l.inTransit)}`).join(' · ')
  return {
    tone: 'warning',
    title: `Received ${n(got)} of ${n(got + row.inTransit)} · ${n(row.inTransit)} still in transit`,
    line: `${left} stay in transit. ${after.number} stays Partly received; close it short when they will not come.`,
  }
}

// ── Undo of the last receipt ──────────────────────────────────────────────────────────────────────────────────────

/** GET …/:id/last-receipt: what ONE press booked last, and what Undo would do with it. */
export interface LastReceipt {
  transferId: string
  number: string
  version: number
  /** The code of the warehouse that received it. */
  at: string
  can: boolean
  /** Why there is nothing to undo at all; a line says its own reason. */
  why: string | null
  receivedAt: string | null
  receivedBy: string | null
  lines: Array<{ movementId: string; units: number; onHand: number; onHandAfter: number; inTransitAfter: number; why: string | null; product: { sku: string; title: string | null; variant: string | null; thumbnailUrl: string | null } }>
}

/** A receipt can be looked at while the transfer still says that pieces arrived. A move made at once was never on its way. */
export const hasReceipt = (t: Pick<ApiTransfer, 'status' | 'readyAt' | 'lines'>): boolean =>
  (t.status === 'PARTLY_RECEIVED' || t.status === 'RECEIVED') && !isInstant(t) && t.lines.some((l) => l.quantityReceived > 0)

export const receiptUnits = (r: Pick<LastReceipt, 'lines'>): number => r.lines.reduce((sum, l) => sum + l.units, 0)
export const undoReceiptBody = (r: Pick<LastReceipt, 'version' | 'lines'>) => stepBody(r, { movementIds: r.lines.map((l) => l.movementId) })
/** Why the button waits: nothing is typed here, so only a reason of the server. */
export function undoReceiptHeld(r: Pick<LastReceipt, 'can' | 'why' | 'lines'>): string | null {
  if (r.can) return null
  return r.why ?? r.lines.find((l) => l.why)?.why ?? 'This receipt cannot go back.'
}
export const undoneWords = (r: LastReceipt): string => `${units(receiptUnits(r))} of ${r.number} left ${r.at} again: in transit until they are received.`

// ── Close short (S06c) ───────────────────────────────────────────────────────────────────────────────────────────

export type CloseMode = 'return' | 'lost'

export function openLinesWords(t: Pick<ApiTransfer, 'lines'>): string {
  return t.lines.filter((l) => l.inTransit > 0).map((l) => `${l.product?.sku ?? 'a product'} ${n(l.inTransit)}`).join(' · ')
}

export function closeWords(t: ApiTransfer, mode: CloseMode): { button: string; done: string } {
  const row = transferRow(t)
  return mode === 'return'
    ? { button: `Close short · ${n(row.inTransit)} back to ${row.from}`, done: `${t.number} closed: ${units(row.inTransit)} back at ${row.from}` }
    : { button: `Close short · ${n(row.inTransit)} lost`, done: `${t.number} closed: ${units(row.inTransit)} booked lost in transit` }
}

// ── New transfer (S06a) ──────────────────────────────────────────────────────────────────────────────────────────

export const MAX_LINES = 500

export interface PickProduct {
  id: string
  sku: string
  name: string
  thumbnailUrl: string | null
  stockLevels: Array<{ locationId: string; quantity: number; reserved: number; available: number }>
}

export interface NewLine { productId: string; sku: string; title: string; thumbnailUrl: string | null; units: number; levels: PickProduct['stockLevels'] }

/** Available at the source (on hand − reserved): a move never takes reserved units. null = no stock level there. */
export function availableAt(line: Pick<NewLine, 'levels'>, sourceId: string): number | null {
  const level = line.levels.find((l) => l.locationId === sourceId)
  return level ? Math.max(0, level.available) : null
}

/** Add a product (a scan adds 1; the same product again adds 1 more to its line). */
export function addLine(lines: readonly NewLine[], p: PickProduct, count = 1): NewLine[] {
  const at = lines.findIndex((l) => l.productId === p.id)
  if (at >= 0) return lines.map((l, i) => (i === at ? { ...l, units: l.units + count } : l))
  if (lines.length >= MAX_LINES) return [...lines]
  return [...lines, { productId: p.id, sku: p.sku, title: p.name, thumbnailUrl: p.thumbnailUrl, units: count, levels: p.stockLevels }]
}

/** The red line under a row (S06a): the server rule INSUFFICIENT_AVAILABLE, said before the click. */
export function lineProblem(line: NewLine, sourceId: string, sourceCode: string): string | null {
  const free = availableAt(line, sourceId)
  if (free == null) return `No stock of ${line.sku} at ${sourceCode}. Remove the line or pick another source.`
  if (line.units > free) {
    const level = line.levels.find((l) => l.locationId === sourceId)
    const reserved = level && level.reserved > 0 ? ` (${n(level.reserved)} reserved for an order)` : ''
    return `Only ${n(free)} available at ${sourceCode}${reserved}. Lower it or remove the line.`
  }
  return null
}

export interface NewForm { from: string; to: string; lines: NewLine[]; reference: string; note: string }

/** Why the draft cannot be saved yet (null: it can). */
export function saveHeld(f: NewForm): string | null {
  if (!f.from || !f.to) return 'Pick where it leaves and where it goes.'
  if (f.from === f.to) return 'From and To must be two different warehouses.'
  if (f.lines.length === 0) return 'Add at least one product.'
  if (f.lines.length > MAX_LINES) return `A transfer has at most ${MAX_LINES} lines.`
  if (f.lines.some((l) => !Number.isInteger(l.units) || l.units < 1)) return 'Every line needs 1 unit or more.'
  return null
}

/** Why it cannot be made ready now (it can still be saved as a draft). */
export function readyHeld(f: NewForm, sourceCode: string): string | null {
  const held = saveHeld(f)
  if (held) return held
  const over = f.lines.find((l) => lineProblem(l, f.from, sourceCode))
  return over ? `${over.sku}: ${lineProblem(over, f.from, sourceCode)}` : null
}

export function createBody(f: NewForm) {
  return {
    sourceLocationId: f.from,
    destinationLocationId: f.to,
    lines: f.lines.map((l) => ({ productId: l.productId, quantity: l.units })),
    ...(f.reference.trim() ? { reference: f.reference.trim() } : {}),
    ...(f.note.trim() ? { notes: f.note.trim() } : {}),
  }
}

export const linesWords = (lines: readonly NewLine[]) =>
  `${n(lines.length)} ${lines.length === 1 ? 'line' : 'lines'} · ${units(lines.reduce((s, l) => s + l.units, 0))} · up to ${MAX_LINES} lines`

// ── Suggested moves (S06d) ───────────────────────────────────────────────────────────────────────────────────────

export interface ApiGap {
  productId: string
  sku: string
  name: string
  thumbnailUrl: string | null
  surplusLocation: { id: string; code: string; quantity: number }
  deficitLocation: { id: string; code: string; quantity: number }
  suggestedTransfer: number
}

export interface Suggestion {
  id: string
  productId: string
  sku: string
  title: string
  thumbnailUrl: string | null
  from: { id: string; code: string; onHand: number }
  to: { id: string; code: string; onHand: number }
  units: number
}

/** The Overview's allocation gaps, own warehouses only (the server does not check the kind of location). */
export function suggestionsOf(gaps: readonly ApiGap[], warehouseIds: ReadonlySet<string>): Suggestion[] {
  return gaps
    .filter((g) => warehouseIds.has(g.surplusLocation.id) && warehouseIds.has(g.deficitLocation.id) && g.suggestedTransfer > 0)
    .map((g) => ({
      id: `${g.productId}:${g.surplusLocation.id}:${g.deficitLocation.id}`,
      productId: g.productId, sku: g.sku, title: g.name, thumbnailUrl: g.thumbnailUrl,
      from: { id: g.surplusLocation.id, code: g.surplusLocation.code, onHand: g.surplusLocation.quantity },
      to: { id: g.deficitLocation.id, code: g.deficitLocation.code, onHand: g.deficitLocation.quantity },
      units: g.suggestedTransfer,
    }))
}

/** "IT-MAIN 9 → keeps 6 · IT-RICCIONE 0 → gets 3". */
export function afterWords(s: Suggestion, unitsNow: number): string {
  return `${s.from.code} ${n(s.from.onHand)} → keeps ${n(Math.max(0, s.from.onHand - unitsNow))} · ${s.to.code} ${n(s.to.onHand)} → gets ${n(unitsNow)}`
}

export interface Route { from: { id: string; code: string }; to: { id: string; code: string }; lines: Array<{ productId: string; quantity: number }>; units: number }

/** The ticked suggestions, one draft per route (from → to), with the units typed. */
export function routesOf(rows: readonly Suggestion[], unitsOf: (s: Suggestion) => number): Route[] {
  const byRoute = new Map<string, Route>()
  for (const s of rows) {
    const q = unitsOf(s)
    if (!(q > 0)) continue
    const key = `${s.from.id}>${s.to.id}`
    const route = byRoute.get(key) ?? { from: { id: s.from.id, code: s.from.code }, to: { id: s.to.id, code: s.to.code }, lines: [], units: 0 }
    route.lines.push({ productId: s.productId, quantity: q })
    route.units += q
    byRoute.set(key, route)
  }
  return [...byRoute.values()]
}

export function routesWords(routes: readonly Route[]): string {
  if (routes.length === 0) return 'Tick a row to make a draft'
  const lines = routes.reduce((s, r) => s + r.lines.length, 0)
  const total = routes.reduce((s, r) => s + r.units, 0)
  const where = routes.length === 1 ? ` · ${routes[0].from.code} → ${routes[0].to.code}` : ''
  return `${routes.length} ${routes.length === 1 ? 'route' : 'routes'}${where} · ${lines} ${lines === 1 ? 'line' : 'lines'}, ${units(total)} · one draft per route`
}

// ── Inbound cutover (W2-4: "2 transfers still sit in Inbound") ──────────────────────────────────────────────────

export interface ApiCutover {
  id: string
  reference: string | null
  status: string
  version: number
  destination: { id: string; code: string; name?: string } | null
  left: number
}
