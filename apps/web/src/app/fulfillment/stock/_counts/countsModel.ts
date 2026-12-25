/**
 * ISR v2 ST-8 — Stock › Counts in words and numbers (boards S07, S07a, S07P, S07s). Framework-free: the tests import it.
 *
 *   countName / autoMix                 "Auto count (ABC)" for the scheduler's counts, else the name typed (notes)
 *   COUNT_STATUS / LINE_STATUS          the words and tones of a count and of a line ("Applied", never "Reconciled")
 *   parseCountsParams / serialize…      the list's address: ?tab= ?q= ?location= ?started= ?page= ?pageSize=
 *   countRow / filterCounts / tabCounts the list's rows, filters and tab totals
 *   countTiles                          In progress · Drafts · Due for a count · Completed · 30 d (+ net booked)
 *   bookedByCount / bookedByLine        the ledger's INVENTORY_COUNT movements per count / per product of one count
 *   dueRows                             the due list: every N days by ABC class, last counted, days overdue
 *   lineRow                             one line: at start, on hand NOW, counted, what moved since, what Apply books
 *   applyPreview                        what an Apply of the ticked lines books, from live stock
 *   familyOf / familySizes              the phone's size family (lines whose SKU differs only in its last part)
 *   refusalWords                        a refused write in the server's words + what was NOT done
 *
 * Apply sets on hand to counted + what came or left since the line was counted, and books the difference to on hand NOW (the
 * server reads both under the stock lock). The snapshot "at start" is kept for the report and never decides what moves
 * (ST-1 §6.3: the old "Match" and its toast used the snapshot).
 */

export type CountStatus = 'DRAFT' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'
export type LineStatus = 'PENDING' | 'COUNTED' | 'RECONCILED' | 'IGNORED'
export type AbcClass = 'A' | 'B' | 'C' | 'D'
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export interface ApiLocation { id: string; code: string; name: string }

export interface ApiCountSummary {
  id: string
  status: CountStatus | string
  notes: string | null
  createdAt: string
  createdBy?: string | null
  startedAt: string | null
  completedAt: string | null
  cancelledAt: string | null
  cancelledReason?: string | null
  location: ApiLocation
  totalItems: number
  itemTotals: Partial<Record<LineStatus, number>>
}

export interface CountsAnswer { counts: ApiCountSummary[] }

export interface ApiLot { id: string; lotNumber: string; unitsRemaining: number; unitsReceived: number; expiresAt: string | null; recalled: boolean }

export interface ApiLine {
  id: string
  productId: string
  variationId: string | null
  sku: string
  productName: string | null
  expectedQuantity: number
  countedQuantity: number | null
  status: LineStatus | string
  countedAt: string | null
  reconciledAt: string | null
  reconciledMovementId?: string | null
  reconciledByUserId?: string | null
  notes: string | null
  lots?: ApiLot[]
  /** SK-4a: on hand NOW at the count's location (the line's stock level; 0 with none). Absent from an older API. */
  onHandNow?: number
  /** The pieces that came (+) or left (−) here since the line was counted; Apply keeps them. Absent from an older API. */
  movedSinceCounted?: number
  /** SK-4a: what the applied line booked (its movement); null = nothing booked. Absent from an older API. */
  booked?: { change: number; at: string; movementId: string } | null
  thumbnailUrl?: string | null
}

export interface ApiCount extends Omit<ApiCountSummary, 'totalItems' | 'itemTotals'> {
  items: ApiLine[]
  /** SK-4a: net units the applied lines booked. Absent from an older API (then the page reads the ledger). */
  bookedNet?: number
}

/** SK-4a — the count read carries on hand now and what each line booked: no other read is needed. */
export const countCarriesLive = (c: Pick<ApiCount, 'bookedNet'> | null | undefined): boolean => typeof c?.bookedNet === 'number'
export interface CountAnswer { count: ApiCount | null }

export interface ApiDue {
  productId: string; variationId: string | null; sku: string; quantity: number; abcClass: AbcClass | null; lastCountedAt: string | null
  /** SK-4a: the product's name and photo. Absent from an older API. */
  name?: string | null
  thumbnailUrl?: string | null
}
export interface DueAnswer { locationCode: string; cadenceDays: Record<AbcClass, number>; due: ApiDue[]; count: number }

/** One INVENTORY_COUNT movement of the ledger (GET /api/stock/movements). */
export interface CountMovement { id: string; productId: string; change: number; createdAt: string; referenceType?: string | null; referenceId?: string | null; actor?: string | null }

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const AUTO_PREFIX = 'auto-scheduled'

export function isAuto(notes: string | null | undefined): boolean {
  return !!notes && notes.startsWith(AUTO_PREFIX)
}

/** "Auto count (ABC)" for the scheduler's counts; the typed name; else "Count". */
export function countName(notes: string | null | undefined): string {
  if (isAuto(notes)) return 'Auto count (ABC)'
  const n = notes?.trim()
  return n ? n : 'Count'
}

/** The scheduler's mix from its note "auto-scheduled (A=4 B=5 C=3 D=0 U=0)" → "A 4 · B 5 · C 3" (zeros left out). */
export function autoMix(notes: string | null | undefined): string | null {
  if (!isAuto(notes)) return null
  const parts = [...(notes ?? '').matchAll(/\b([ABCDU])=(\d+)/g)].filter((m) => Number(m[2]) > 0).map((m) => `${m[1] === 'U' ? 'no class' : m[1]} ${m[2]}`)
  return parts.length ? parts.join(' · ') : null
}

export const COUNT_STATUS: Record<CountStatus, { words: string; tone: Tone }> = {
  DRAFT: { words: 'Draft', tone: 'neutral' },
  IN_PROGRESS: { words: 'In progress', tone: 'info' },
  COMPLETED: { words: 'Completed', tone: 'info' },
  CANCELLED: { words: 'Cancelled', tone: 'neutral' },
}

export const LINE_STATUS: Record<LineStatus, { words: string; tone: Tone }> = {
  PENDING: { words: 'Open', tone: 'neutral' },
  COUNTED: { words: 'Counted', tone: 'info' },
  RECONCILED: { words: 'Applied', tone: 'info' },
  IGNORED: { words: 'Ignored', tone: 'neutral' },
}

export function countStatus(s: string): { words: string; tone: Tone } {
  return COUNT_STATUS[s as CountStatus] ?? { words: s.replace(/_/g, ' ').toLowerCase(), tone: 'neutral' }
}

export function lineStatus(s: string): { words: string; tone: Tone } {
  return LINE_STATUS[s as LineStatus] ?? { words: s.replace(/_/g, ' ').toLowerCase(), tone: 'neutral' }
}

const n = (v: number) => v.toLocaleString('en-GB')
export const signed = (v: number) => (v > 0 ? `+${n(v)}` : v < 0 ? `−${n(-v)}` : '0')
export const unitsWords = (v: number) => `${n(v)} ${Math.abs(v) === 1 ? 'unit' : 'units'}`

const pad = (v: number) => String(v).padStart(2, '0')
/** "09:12" */
export function clock(iso: string | number | Date): string {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
/** "7 Dec" */
export function day(iso: string | number | Date): string {
  const d = new Date(iso)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}
/** "09:12" today, "7 Dec 17:40" another day. */
export function when(iso: string | number | Date, now: number): string {
  const d = new Date(iso)
  const t = new Date(now)
  const today = d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate()
  return today ? clock(d) : `${day(d)} ${clock(d)}`
}

/** A person's name we may show: not an id, not the scheduler. */
function who(by: string | null | undefined): string | null {
  const b = by?.trim()
  if (!b) return null
  if (b.startsWith('system:')) return 'the nightly scheduler'
  if (/^[a-z0-9]{20,}$/i.test(b) || /^[0-9a-f-]{32,}$/i.test(b)) return null
  return b
}

// ── The list (S07) ───────────────────────────────────────────────────────────────────────────────────────────────────

export const COUNT_TABS = ['all', 'open', 'completed', 'cancelled'] as const
export type CountTab = (typeof COUNT_TABS)[number]
export const TAB_WORDS: Record<CountTab, string> = { all: 'All', open: 'Open', completed: 'Completed', cancelled: 'Cancelled' }

export const STARTED = ['today', '7d', '30d'] as const
export type Started = (typeof STARTED)[number]
export const STARTED_WORDS: Record<Started, string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days' }

export const PAGE_SIZES = [25, 50, 100, 200] as const

export interface CountsParams { tab: CountTab; q: string; location: string[]; started: Started | null; page: number; pageSize: number }
export const DEFAULT_COUNTS_PARAMS: CountsParams = { tab: 'all', q: '', location: [], started: null, page: 1, pageSize: 50 }

type SearchInput = string | URLSearchParams
const sp = (s: SearchInput) => (typeof s === 'string' ? new URLSearchParams(s.startsWith('?') ? s.slice(1) : s) : s)

export function parseCountsParams(search: SearchInput): CountsParams {
  const p = sp(search)
  const tab = p.get('tab')
  const started = p.get('started')
  const size = Number(p.get('pageSize'))
  const page = Math.floor(Number(p.get('page')))
  return {
    tab: (COUNT_TABS as readonly string[]).includes(tab ?? '') ? (tab as CountTab) : 'all',
    q: (p.get('q') ?? '').trim(),
    location: [...new Set((p.get('location') ?? '').split(',').map((c) => c.trim()).filter(Boolean))],
    started: (STARTED as readonly string[]).includes(started ?? '') ? (started as Started) : null,
    page: page >= 1 ? page : 1,
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_COUNTS_PARAMS.pageSize,
  }
}

/** The list's keys over `keep` (other keys — a window's — stay). Defaults are left out. */
export function serializeCountsParams(s: CountsParams, keep: SearchInput = ''): string {
  const p = new URLSearchParams(sp(keep))
  for (const k of ['tab', 'q', 'location', 'started', 'page', 'pageSize']) p.delete(k)
  if (s.tab !== 'all') p.set('tab', s.tab)
  if (s.q) p.set('q', s.q)
  if (s.location.length) p.set('location', s.location.join(','))
  if (s.started) p.set('started', s.started)
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== DEFAULT_COUNTS_PARAMS.pageSize) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

export const countsFiltersOn = (s: CountsParams) => (s.q ? 1 : 0) + (s.location.length ? 1 : 0) + (s.started ? 1 : 0)
export const clearedCounts = (s: CountsParams): CountsParams => ({ ...s, q: '', location: [], started: null, page: 1 })

export interface LineMix { applied: number; counted: number; ignored: number; open: number; total: number }

export function lineMix(t: Partial<Record<string, number>>, total?: number): LineMix {
  const applied = t.RECONCILED ?? 0
  const counted = t.COUNTED ?? 0
  const ignored = t.IGNORED ?? 0
  const open = t.PENDING ?? 0
  return { applied, counted, ignored, open, total: total ?? applied + counted + ignored + open }
}

export function mixOfLines(lines: readonly { status: string }[]): LineMix {
  const t: Record<string, number> = {}
  for (const l of lines) t[l.status] = (t[l.status] ?? 0) + 1
  return lineMix(t, lines.length)
}

export interface CountRow {
  id: string
  name: string
  auto: boolean
  status: string
  statusWords: string
  statusTone: Tone
  open: boolean
  locationCode: string
  locationId: string
  lines: number
  mix: LineMix
  /** Net units the applied lines booked; null = not read (older than the ledger read), undefined = none booked. */
  booked: number | null
  createdAt: string
  lastStep: string
  /** Set on a line under its count (its units are in `line`). */
  line?: LineRow
  /** Set on the last row under a long count: the lines not shown here. */
  more?: number
}

export function lastStep(c: ApiCountSummary | ApiCount, now: number): string {
  if (c.status === 'COMPLETED' && c.completedAt) return `Done ${when(c.completedAt, now)}`
  if (c.status === 'CANCELLED') return `Cancelled ${c.cancelledAt ? when(c.cancelledAt, now) : ''}${c.cancelledReason ? `: "${c.cancelledReason}"` : ''}`.replace(/ :/, ':')
  if (c.status === 'IN_PROGRESS' && c.startedAt) return `Started ${when(c.startedAt, now)}`
  const by = who(c.createdBy)
  return `Made ${when(c.createdAt, now)}${by ? ` by ${by}` : ''} · snapshot ${clock(c.createdAt)}`
}

/** `booked`: net per count id from the ledger; `readSince`: the ledger was read from then (older counts: not read). */
export function countRow(c: ApiCountSummary, now: number, booked: ReadonlyMap<string, number> | null, readSince: number | null): CountRow {
  const st = countStatus(c.status)
  const mix = lineMix(c.itemTotals ?? {}, c.totalItems)
  const covered = booked != null && readSince != null && new Date(c.createdAt).getTime() >= readSince
  return {
    id: c.id,
    name: countName(c.notes),
    auto: isAuto(c.notes),
    status: c.status,
    statusWords: st.words,
    statusTone: st.tone,
    open: c.status === 'DRAFT' || c.status === 'IN_PROGRESS',
    locationCode: c.location?.code ?? '—',
    locationId: c.location?.id ?? '',
    lines: c.totalItems,
    mix,
    booked: !covered ? (mix.applied === 0 ? 0 : null) : booked!.get(c.id) ?? 0,
    createdAt: c.createdAt,
    lastStep: lastStep(c, now),
  }
}

export function inTab(r: CountRow, tab: CountTab): boolean {
  if (tab === 'all') return true
  if (tab === 'open') return r.open
  if (tab === 'completed') return r.status === 'COMPLETED'
  return r.status === 'CANCELLED'
}

const DAY = 86_400_000

function startOfDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Filters but the tab (the tabs count what the filters leave). Search: the count's name or its location. */
export function filterCounts(rows: readonly CountRow[], s: CountsParams, now: number): CountRow[] {
  const q = s.q.toLowerCase()
  const since = s.started === 'today' ? startOfDay(now) : s.started === '7d' ? now - 7 * DAY : s.started === '30d' ? now - 30 * DAY : null
  return rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.locationCode.toLowerCase().includes(q))
    && (!s.location.length || s.location.includes(r.locationCode))
    && (since == null || new Date(r.createdAt).getTime() >= since))
}

export function tabCounts(rows: readonly CountRow[]): Record<CountTab, number> {
  return {
    all: rows.length,
    open: rows.filter((r) => r.open).length,
    completed: rows.filter((r) => r.status === 'COMPLETED').length,
    cancelled: rows.filter((r) => r.status === 'CANCELLED').length,
  }
}

export interface CountTiles {
  inProgress: { n: number; first: CountRow | null }
  drafts: { n: number; first: CountRow | null }
  completed30: { n: number; net: number | null }
}

/** `netSince30`: the ledger's net INVENTORY_COUNT units of the last 30 days; null = not read. */
export function countTiles(rows: readonly CountRow[], now: number, netSince30: number | null): CountTiles {
  const inProgress = rows.filter((r) => r.status === 'IN_PROGRESS')
  const drafts = rows.filter((r) => r.status === 'DRAFT')
  const completed = rows.filter((r) => r.status === 'COMPLETED' && now - new Date(r.createdAt).getTime() <= 30 * DAY)
  return {
    inProgress: { n: inProgress.length, first: inProgress[0] ?? null },
    drafts: { n: drafts.length, first: drafts[0] ?? null },
    completed30: { n: completed.length, net: netSince30 },
  }
}

/** Net units per count (referenceId) of the ledger's count movements. */
export function bookedByCount(moves: readonly CountMovement[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const m of moves) {
    if (m.referenceType !== 'CycleCount' || !m.referenceId) continue
    out.set(m.referenceId, (out.get(m.referenceId) ?? 0) + m.change)
  }
  return out
}

export interface LineBooking { change: number; at: string; movementId: string }

/** What each product of ONE count booked (its movement), by product id. */
export function bookedByLine(moves: readonly CountMovement[], countId: string): Map<string, LineBooking> {
  const out = new Map<string, LineBooking>()
  for (const m of moves) {
    if (m.referenceType !== 'CycleCount' || m.referenceId !== countId) continue
    const had = out.get(m.productId)
    out.set(m.productId, { change: (had?.change ?? 0) + m.change, at: had?.at ?? m.createdAt, movementId: had?.movementId ?? m.id })
  }
  return out
}

// ── The due list (S07 "Due for a count") ─────────────────────────────────────────────────────────────────────────────

export interface DueRow {
  productId: string
  sku: string
  abc: AbcClass | null
  everyDays: number
  lastCountedAt: string | null
  /** Days past the cadence; null = never counted. */
  overdueDays: number | null
  /** 0..1 of the bar: overdue against its cadence (never counted = full). */
  overdueShare: number
  onHand: number
  /** SK-4a: the name and photo the due read carries (null with an older API: the page reads them). */
  name: string | null
  thumbnailUrl: string | null
}

export function dueRows(a: DueAnswer, now: number): DueRow[] {
  const cadence = a.cadenceDays ?? { A: 7, B: 30, C: 90, D: 180 }
  return (a.due ?? []).map((d) => {
    const every = d.abcClass ? cadence[d.abcClass] : cadence.C
    const last = d.lastCountedAt ? new Date(d.lastCountedAt).getTime() : null
    const overdue = last == null ? null : Math.max(0, Math.floor((now - last) / DAY) - every)
    return {
      productId: d.productId,
      sku: d.sku,
      abc: d.abcClass,
      everyDays: every,
      lastCountedAt: d.lastCountedAt,
      overdueDays: overdue,
      overdueShare: overdue == null ? 1 : Math.min(1, overdue / Math.max(1, every)),
      onHand: d.quantity,
      name: d.name ?? null,
      thumbnailUrl: d.thumbnailUrl ?? null,
    }
  })
}

/** "A 3 · B 2 · C 2" */
export function dueMix(rows: readonly DueRow[]): string {
  const t: Record<string, number> = {}
  for (const r of rows) t[r.abc ?? 'no class'] = (t[r.abc ?? 'no class'] ?? 0) + 1
  return ['A', 'B', 'C', 'D', 'no class'].filter((k) => t[k]).map((k) => `${k} ${t[k]}`).join(' · ')
}

/** "A every 7 d · B 30 · C 90 · D 180" */
export function cadenceWords(c: Record<AbcClass, number> | undefined): string {
  if (!c) return ''
  return `A every ${c.A} d · B ${c.B} · C ${c.C} · D ${c.D}`
}

// ── The session (S07a, S07P) ─────────────────────────────────────────────────────────────────────────────────────────

export interface LineRow {
  id: string
  productId: string
  sku: string
  title: string
  thumbnailUrl: string | null
  status: string
  statusWords: string
  statusTone: Tone
  /** The snapshot when the count was made (the report's number). */
  atStart: number
  /** On hand at this location NOW; null = not read. */
  now: number | null
  /** now − at start: sales, receipts, moves since the snapshot; null = not read. */
  drift: number | null
  counted: number | null
  /** The pieces that came (+) or left (−) since the line was counted: they stay as they are. */
  movedSince: number
  /** On hand after Apply: counted + moved since, never under 0; null = nothing counted. */
  after: number | null
  /** What Apply books now: after − on hand now; null = nothing counted or not read. */
  books: number | null
  /** What an applied line booked (the ledger), and when. */
  booked: LineBooking | null
  recalledLots: string[]
  ignoredWhy: string | null
  /** The line takes a count (the count is in progress, the line is not applied or ignored). */
  editable: boolean
  canApply: boolean
  canIgnore: boolean
}

export interface LiveLevel { quantity: number; name?: string | null; thumbnailUrl?: string | null }

export function lineRow(l: ApiLine, countStatusNow: string, live: ReadonlyMap<string, LiveLevel> | null, booked: ReadonlyMap<string, LineBooking> | null): LineRow {
  const st = lineStatus(l.status)
  // SK-4a: the count read's own on hand now (per line) when it carries it; else the page's live read (per product).
  const lvl: LiveLevel | null = l.onHandNow !== undefined
    ? { quantity: l.onHandNow, name: l.productName, thumbnailUrl: l.thumbnailUrl ?? null }
    : live ? live.get(l.productId) ?? { quantity: 0 } : null
  const nowQty = lvl ? lvl.quantity : null
  const running = countStatusNow === 'IN_PROGRESS'
  const movedSince = l.status === 'COUNTED' ? l.movedSinceCounted ?? 0 : 0
  const after = l.countedQuantity == null ? null : Math.max(0, l.countedQuantity + movedSince)
  return {
    id: l.id,
    productId: l.productId,
    sku: l.sku,
    title: lvl?.name || l.productName || l.sku,
    thumbnailUrl: lvl?.thumbnailUrl ?? null,
    status: l.status,
    statusWords: st.words,
    statusTone: st.tone,
    atStart: l.expectedQuantity,
    now: nowQty,
    drift: nowQty == null ? null : nowQty - l.expectedQuantity,
    counted: l.countedQuantity,
    movedSince,
    after,
    books: after == null || nowQty == null ? null : after - nowQty,
    booked: l.status !== 'RECONCILED' ? null : l.booked !== undefined ? l.booked : booked?.get(l.productId) ?? null,
    recalledLots: (l.lots ?? []).filter((x) => x.recalled).map((x) => x.lotNumber),
    ignoredWhy: l.status === 'IGNORED' ? l.notes : null,
    editable: running && (l.status === 'PENDING' || l.status === 'COUNTED'),
    canApply: running && l.status === 'COUNTED',
    canIgnore: running && (l.status === 'PENDING' || l.status === 'COUNTED'),
  }
}

/** The lines a count shows under its row in the list; the rest are in the count. */
export const LINES_SHOWN = 50

/** A count's lines as rows under it: the first 50, then one row that says how many more the count holds. */
export function countLines(row: CountRow, count: ApiCount): CountRow[] {
  const rows: CountRow[] = count.items.slice(0, LINES_SHOWN).map((l) => {
    const line = lineRow(l, count.status, null, null)
    return {
      ...row, id: `${row.id}~${l.id}`, name: line.title, status: line.status, statusWords: line.statusWords, statusTone: line.statusTone, open: false,
      lines: 0, booked: line.booked ? line.booked.change : line.status === 'RECONCILED' ? null : 0, lastStep: line.ignoredWhy ?? '', line,
    }
  })
  const more = count.items.length - rows.length
  return more > 0 ? [...rows, { ...row, id: `${row.id}~more`, name: `${n(more)} more ${more === 1 ? 'line' : 'lines'}`, open: false, more }] : rows
}

/** "At start 5 · counted 4"; not counted yet says so. */
export const lineCountWords = (l: LineRow): string => `At start ${n(l.atStart)} · ${l.counted == null ? 'not counted' : `counted ${n(l.counted)}`}`

/** "1 fewer since 08:40" / "2 more since 08:40"; null when nothing moved. */
export function driftWords(drift: number | null, at: string): string | null {
  if (!drift) return null
  return `${n(Math.abs(drift))} ${drift < 0 ? 'fewer' : 'more'} since ${clock(at)}`
}

/** "3 left since you counted" / "2 came since you counted"; null when nothing moved. */
export function sinceCountWords(moved: number): string | null {
  return moved === 0 ? null : `${n(Math.abs(moved))} ${moved < 0 ? 'left' : 'came'} since you counted`
}

/** The line under "Apply books": what moved since the line was counted, else what the snapshot would have said ("start said −1; 1 fewer since"). */
export function booksNote(r: LineRow, at: string): string | null {
  if (r.books == null || r.counted == null) return null
  if (r.movedSince) return sinceCountWords(r.movedSince)
  if (!r.drift) return null
  return `start said ${signed(r.counted - r.atStart)}; ${driftWords(r.drift, at)}`
}

export interface ApplyLine { id: string; sku: string; now: number; counted: number; movedSince: number; after: number; books: number }
/** `notReady`: ticked, but not counted. `unsaved`: left out because the number typed last is not saved (`unsavedWords`). */
export interface ApplyPreview { lines: ApplyLine[]; net: number; differ: number; match: number; notReady: number; unsaved: number }

/** "1 line is left out: its new number is not saved." Empty when none is. */
export const leftOutWords = (n: number): string => (n === 0 ? '' : n === 1 ? '1 line is left out: its new number is not saved.' : `${n} lines are left out: their new numbers are not saved.`)

/** What Apply of these rows books, from live stock (the server books the same against its own locked read). */
/**
 * Why a line may not be applied yet: the number typed last is not on the server (it failed, waits for the signal, or is on its
 * way), so Apply would book the one before it. Null when the line shows what the server holds.
 */
export function unsavedWords(r: { draft: string | null; saving: boolean; failed: string | null }): string | null {
  if (r.failed) return 'Its new number is not saved. Save it again or type it again first.'
  return r.saving || r.draft != null ? 'Its new number is not saved yet.' : null
}

export function applyPreview(rows: ReadonlyArray<LineRow & { unsaved?: string | null }>): ApplyPreview {
  const lines: ApplyLine[] = []
  let notReady = 0
  let unsaved = 0
  for (const r of rows) {
    if (r.unsaved) { unsaved++; continue }
    if (!r.canApply || r.counted == null || r.now == null || r.books == null || r.after == null) { notReady++; continue }
    lines.push({ id: r.id, sku: r.sku, now: r.now, counted: r.counted, movedSince: r.movedSince, after: r.after, books: r.books })
  }
  const differ = lines.filter((l) => l.books !== 0).length
  return { lines, net: lines.reduce((t, l) => t + l.books, 0), differ, match: lines.length - differ, notReady, unsaved }
}

/** The movement note the server writes (its words, for the confirm). */
export function movementNote(l: ApplyLine, atStart: number): string {
  return `counted=${l.counted}${l.movedSince ? ` moved since=${signed(l.movedSince)}` : ''} on hand=${l.now} (snapshot=${atStart})`
}

export const LINE_FILTERS = ['PENDING', 'COUNTED', 'RECONCILED', 'IGNORED'] as const
export type LineFilter = (typeof LINE_FILTERS)[number]

export function filterLines<T extends LineRow>(rows: readonly T[], status: LineFilter | null, onlyDiffer: boolean): T[] {
  return rows.filter((r) => (!status || r.status === status) && (!onlyDiffer || (r.books != null && r.books !== 0)))
}

/** An exact SKU match (any case); partial matches never jump. */
export function findLine<T extends { sku: string }>(rows: readonly T[], code: string): T | null {
  const c = code.trim().toUpperCase()
  if (!c) return null
  return rows.find((r) => r.sku.toUpperCase() === c) ?? null
}

/** A typed count: a whole number ≥ 0, or null. */
export function parseCounted(text: string): number | null {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return null
  const v = Number(t)
  return Number.isSafeInteger(v) ? v : null
}

// ── The phone's size family (S07P) ──────────────────────────────────────────────────────────────────────────────────

/** The family key of a SKU: all but its last "-" part ("GALE-JKT-BLK-L" → "GALE-JKT-BLK"); a one-part SKU is its own. */
export function familyKey(sku: string): string {
  const i = sku.lastIndexOf('-')
  return i > 0 ? sku.slice(0, i) : sku
}

export function sizeLabel(sku: string): string {
  const i = sku.lastIndexOf('-')
  return i > 0 ? sku.slice(i + 1) : sku
}

/** The lines of the count in the same family as `sku` (itself included), in the count's order. One line: itself only. */
export function familyOf<T extends { sku: string }>(rows: readonly T[], sku: string): T[] {
  const key = familyKey(sku)
  const fam = rows.filter((r) => familyKey(r.sku) === key)
  return fam.length > 1 ? fam : rows.filter((r) => r.sku === sku)
}

// ── Refusals (S07s) ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface WriteResult { ok: boolean; status: number; code: string | null; error: string | null }

/** One sentence for the 409 / refusal banner: the server's words, then what was not done. */
export function refusalWords(what: string, r: WriteResult): string {
  if (r.status === 0) return `${what}: the server did not answer, it may or may not have happened. Load the new numbers before you try again.`
  const words = r.error?.trim() || `${what} was refused (HTTP ${r.status}).`
  return `${/[.!?]$/.test(words) ? words : `${words}.`} Nothing was saved.`
}

/** The New count 409 ("No stock levels at location X; nothing to count.") in the board's words. */
export function newCountRefusal(code: string, r: WriteResult): string {
  if (r.status === 409 && /no stock levels/i.test(r.error ?? '')) return `${code} has no stock levels to count: receive or move stock there first. Nothing was saved.`
  return refusalWords('New count', r)
}
