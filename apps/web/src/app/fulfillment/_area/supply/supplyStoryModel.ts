/**
 * FBA v3 FW-2 — the "Supply story" of one SKU, the words and the state (boards X02 desktop, X03 states, X04 phone). Pure:
 * Node tests import it. The read is GET /api/fulfillment/supply/:productId/story (FB-3, supply-story.service.ts):
 * events newest first (50 a page, `cursor`), counts per page, what is ahead, `forecast: 'off'` when the forecast cron
 * has no rows, `warnings` naming a source that could not be read. Money only in `amountCents` (with the cost right).
 *
 *   storyUrl / statusUrl                    the reads
 *   storyGroups(events, ahead, opts)        ahead first (hollow rings), then the day groups newest first
 *   STORY_CHIPS, chipCount, filterByChip    the page chips (All · Buying · Inbound · Stock · Outbound › FBA · Alerts)
 *   daysUrl / storyChart                    the pieces of each day, own + Amazon (GET …/:productId/days)
 *   withFresh / showFresh                   the live refresh: new events wait under "1 new event · show" (no jump)
 *   storyState                              loading · failed · empty · filtered · ready (X03)
 *   warningBanner, readFailedWords, forecastOffWords, olderWords, storyCsv
 *
 * Read only: nothing on this tab changes anything, and never an Amazon FBA quantity.
 */
import { supplyHref, type SupplyEtaSource, type SupplyPage } from '@nexus/shared/supply-status'
import { centsWords } from '../../_lib/money'
import { clockWords, dayWords, type WhenOptions } from '../../_lib/whenWords'

/* ── the answer (mirrors apps/api/src/services/supply/supply-story.service.ts) ───────────────────────────────────── */

export type SupplyStoryPage = SupplyPage | 'alerts'

export interface SupplyStoryEvent {
  id: string
  at: string
  kind: string
  page: SupplyStoryPage
  who: string | null
  sentence: string
  numbers: Record<string, number>
  /** EUR cents; absent without the cost right (the server strips it). */
  amountCents?: number
  href: string | null
}

export interface SupplyStoryAhead {
  at: string | null
  kind: 'inbound.eta' | 'po.eta' | 'fba.plans' | 'forecast.stockout'
  page: SupplyPage | 'forecast'
  sentence: string
  numbers: Record<string, number>
  etaSource: SupplyEtaSource | null
  href: string | null
}

export interface SupplyStoryWarning { source: string; message: string }

export interface SupplyStoryAnswer {
  productId: string
  sku: string
  rangeDays: number
  events: SupplyStoryEvent[]
  nextCursor: string | null
  total: number
  countsByPage: Record<SupplyStoryPage, number>
  ahead: SupplyStoryAhead[]
  forecast: 'on' | 'off'
  warnings: SupplyStoryWarning[]
  generatedAt: string
}

export const STORY_RANGES = [30, 90, 365] as const
export type StoryRange = (typeof STORY_RANGES)[number]
export const DEFAULT_RANGE: StoryRange = 90
/** The server's page size ("Show older", 50 a page). */
export const STORY_PAGE_SIZE = 50
/** Export CSV reads every page of the range, at most this many. */
export const EXPORT_MAX_PAGES = 40

export const isStoryRange = (n: unknown): n is StoryRange => (STORY_RANGES as readonly unknown[]).includes(n)

export function storyUrl(productId: string, range: StoryRange, cursor?: string | null): string {
  const q = new URLSearchParams({ range: String(range) })
  if (cursor) q.set('cursor', cursor)
  return `/api/fulfillment/supply/${encodeURIComponent(productId)}/story?${q.toString()}`
}

export const daysUrl = (productId: string, range: StoryRange): string => `/api/fulfillment/supply/${encodeURIComponent(productId)}/days?range=${range}`

export function statusUrl(productId: string): string {
  return `/api/fulfillment/supply/${encodeURIComponent(productId)}`
}

/* ── the chips ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export type StoryChip = 'all' | SupplyStoryPage

export interface StoryChipDef { key: StoryChip; label: string }

/** What ads changed is not told here: ads have their own pages. */
export const STORY_CHIPS: readonly StoryChipDef[] = [
  { key: 'all', label: 'All' },
  { key: 'replenishment', label: 'Buying' },
  { key: 'inbound', label: 'Inbound' },
  { key: 'stock', label: 'Stock' },
  { key: 'outbound', label: 'Outbound › FBA' },
  { key: 'alerts', label: 'Alerts' },
]

export const chipLabel = (chip: StoryChip) => STORY_CHIPS.find((c) => c.key === chip)?.label ?? 'All'

/** The chip's count from the answer; null while it is not read (never a made-up 0). */
export function chipCount(answer: Pick<SupplyStoryAnswer, 'total' | 'countsByPage'> | null, chip: StoryChip): number | null {
  if (!answer) return null
  if (chip === 'all') return answer.total
  return answer.countsByPage?.[chip] ?? 0
}

export function filterByChip(events: readonly SupplyStoryEvent[], chip: StoryChip): SupplyStoryEvent[] {
  if (chip === 'all') return [...events]
  return events.filter((e) => e.page === chip)
}

/** Ahead under a chip: the chip's page only (the forecast stockout shows under All). */
export function aheadByChip(ahead: readonly SupplyStoryAhead[], chip: StoryChip): SupplyStoryAhead[] {
  if (chip === 'all') return [...ahead]
  if (chip === 'alerts') return []
  return ahead.filter((a) => a.page === chip)
}

/* ── the words of an event ───────────────────────────────────────────────────────────────────────────────────────── */

/** The page tag (which page did it). */
export const PAGE_TAG: Record<SupplyStoryPage | 'forecast', string> = {
  replenishment: 'Replenishment',
  inbound: 'Inbound',
  stock: 'Stock',
  outbound: 'Outbound › FBA',
  alerts: 'Alerts',
  forecast: 'Forecast',
}

export type StoryTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** The dot's tone: what the event did to the supply. */
export function eventTone(e: Pick<SupplyStoryEvent, 'kind' | 'sentence' | 'numbers'>): StoryTone {
  const k = e.kind
  if (k === 'stockout.opened') return 'danger'
  if (k === 'stockout.closed') return 'success'
  if (k.startsWith('stock.')) return (e.numbers.balanceAfter ?? 1) <= 0 ? 'danger' : 'neutral'
  if (k === 'po.created' || k === 'po.restored') return 'info'
  if (k === 'po.transitioned') return /→ cancel/i.test(e.sentence) ? 'neutral' : 'success'
  if (k === 'po.received') return 'success'
  if (k === 'inbound.created') return 'info'
  if (k === 'inbound.received') return 'success'
  if (k === 'inbound.discrepancy') return 'warning'
  if (k.startsWith('inbound.qc.')) return /fail|reject|scrap|quarantine/.test(k) ? 'warning' : 'success'
  if (k === 'fba.plan.created') return 'info'
  if (k === 'fba.plan.confirmed') return 'success'
  if (k === 'fba.automation') {
    const { ours, need } = e.numbers
    return ours != null && need != null && ours < need ? 'warning' : 'neutral'
  }
  return 'neutral'
}

const LOOKS_LIKE_ID = /^(c[a-z0-9]{20,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/** Who did it: a person (their name when the server has one), a rule, Nexus or Amazon; null when not recorded. */
export function whoWords(who: string | null | undefined): string | null {
  const w = who?.trim()
  if (!w) return null
  const low = w.toLowerCase()
  // A job or a page of Nexus by its program name ("system:amazon-inventory-cron", "products-next-inventory-editor"): as Stock's actorWords.
  if (/^(system|cron|sweep|sync|job|worker)\b/.test(low) || /^[a-z]+(-[a-z]+)+$/.test(w)) return 'Nexus'
  if (low === 'rule') return 'Rule'
  if (low === 'amazon') return 'Amazon'
  // A person with no name in Nexus: never their id or their login.
  if (LOOKS_LIKE_ID.test(w.replace(/^user:/, '')) || w.includes('@')) return 'A person'
  return w
}

/** Without the cost right an amount reads this (field security's rule); units and dates stay. */
export const MONEY_HIDDEN = '€ hidden'

/** The kinds whose answer carries money when the person may see it. */
const MONEY_KINDS = new Set(['po.created'])

/** The muted line under an event: who · the money. null when there is nothing to add. */
export function eventDetail(e: Pick<SupplyStoryEvent, 'kind' | 'who' | 'amountCents' | 'numbers'>): string | null {
  const parts: string[] = []
  const who = whoWords(e.who)
  if (who) parts.push(who)
  if (typeof e.amountCents === 'number') parts.push(centsWords(e.amountCents, 'EUR', { decimals: 'auto' }))
  else if (MONEY_KINDS.has(e.kind) && e.numbers.units != null) parts.push(MONEY_HIDDEN)
  return parts.length ? parts.join(' · ') : null
}

export interface StoryLink { label: string; href: string }

/** The event's one link to its record; none when it leads back to the window's own page (`hereHref`). */
export function eventLink(e: Pick<SupplyStoryEvent, 'page' | 'href' | 'sentence'>, hereHref?: string | null): StoryLink | null {
  if (!e.href || e.href === hereHref) return null
  if (e.href.startsWith('/fulfillment/purchase-orders/') || /^\/fulfillment\/replenishment\/purchase-orders\?(?:.*&)?po=/.test(e.href)) {
    const po = /\bPO-[\w-]+/.exec(e.sentence)?.[0]
    return { label: po ? `Open ${po}` : 'Open the PO', href: e.href }
  }
  const label: Record<SupplyStoryPage, string> = {
    replenishment: 'Open in Replenishment',
    inbound: 'Open the inbound',
    stock: 'Open in Stock',
    outbound: 'Open in Outbound',
    alerts: 'Open the alert',
  }
  return { label: label[e.page], href: e.href }
}

/* ── ahead ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

const noWeekday = (day: string) => day.replace(/^[A-Z][a-z]{2} /, '')

/** The time words of what is ahead: "Fri 18 Dec" (a known date), "18 Jan" (a PO date), "~18 Dec" (the forecast). */
export function aheadWhen(a: Pick<SupplyStoryAhead, 'at' | 'kind' | 'etaSource'>, opts: WhenOptions = {}): string {
  if (!a.at) return 'no date yet'
  // What is ahead is weeks away: its day without the year, as the board writes it ("18 Jan" in December).
  const day = dayWords(a.at, { ...opts, now: Date.parse(a.at) })
  if (a.kind === 'forecast.stockout') return `~${noWeekday(day)}`
  if (a.etaSource === 'PO_DATE') return noWeekday(day)
  return day
}

const ETA_WORDS: Record<SupplyEtaSource, string> = {
  SUPPLIER_CONFIRMED: 'Supplier ETA (confirmed)',
  PO_DATE: 'PO date (the supplier has not confirmed it)',
  INBOUND_DATE: 'Inbound ETA',
}

export function aheadDetail(a: Pick<SupplyStoryAhead, 'kind' | 'etaSource' | 'numbers'>): string | null {
  if (a.kind === 'forecast.stockout') {
    const sellable = a.numbers.sellable
    return sellable != null ? `${sellable} sellable now (own + Amazon) · forecast demand uses it up by then` : null
  }
  if (a.kind === 'fba.plans') return 'In FBA plans under way, not received by Amazon yet'
  return a.etaSource ? ETA_WORDS[a.etaSource] : 'No date yet: the supplier and the PO give none'
}

export function aheadTone(a: Pick<SupplyStoryAhead, 'kind'>): StoryTone {
  return a.kind === 'forecast.stockout' ? 'warning' : 'info'
}

export function aheadLink(a: Pick<SupplyStoryAhead, 'kind' | 'href' | 'sentence'>, hereHref?: string | null): StoryLink | null {
  if (!a.href || a.href === hereHref) return null
  if (a.kind === 'inbound.eta') return { label: 'Open the inbound', href: a.href }
  if (a.kind === 'po.eta') {
    const po = /\bPO-[\w-]+/.exec(a.sentence)?.[0]
    return { label: po ? `Open ${po}` : 'Open the PO', href: a.href }
  }
  if (a.kind === 'fba.plans') return { label: 'Open in Outbound', href: a.href }
  return null
}

/* ── the groups (ahead, then each day newest first) ──────────────────────────────────────────────────────────────── */

export const AHEAD_HEADING = 'Ahead · forecast and dates, not yet happened'

export interface StoryStepView {
  key: string
  label: string
  tone: StoryTone
  /** ISO time; null = not yet happened (ahead). */
  at: string | null
  when: string
  page: string
  detail: string | null
  link: StoryLink | null
  isNew: boolean
}

export interface StoryGroupView {
  key: string
  heading: string
  today: boolean
  steps: StoryStepView[]
}

export interface StoryGroupOptions extends WhenOptions {
  /** The window's own page address: links back to it are left out. */
  hereHref?: string | null
  /** Events that arrived by the live refresh ("New"). */
  newIds?: ReadonlySet<string>
}

const ymdFormats = new Map<string, Intl.DateTimeFormat>()
/** The calendar day of an instant in the operator's zone: "2026-12-14" (sorts and compares as a day). */
export function dayKey(at: string | number, opts: WhenOptions = {}): string {
  const tz = opts.timeZone ?? ''
  let f = ymdFormats.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: opts.timeZone })
    ymdFormats.set(tz, f)
  }
  return f.format(typeof at === 'number' ? at : Date.parse(at))
}

/** `b` is the calendar day just before `a` ("2026-11-28", "2026-11-27"). */
const isDayBefore = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000) === 1

/**
 * Events newest first → day groups. Today is its own group ("Today · Mon 14 Dec"). Days in a row with one event each
 * share one heading ("Sat 28 Nov · Fri 27 Nov · Thu 26 Nov") and their times say the day ("28 Nov 15:30"); other times
 * are the clock alone ("16:05").
 */
export function dayGroups(events: readonly SupplyStoryEvent[], opts: StoryGroupOptions = {}): StoryGroupView[] {
  const now = opts.now == null ? Date.now() : opts.now instanceof Date ? opts.now.getTime() : opts.now
  const todayKey = dayKey(now, opts)
  const days: { key: string; first: SupplyStoryEvent; events: SupplyStoryEvent[] }[] = []
  for (const e of events) {
    const key = dayKey(e.at, opts)
    const last = days[days.length - 1]
    if (last && last.key === key) last.events.push(e)
    else days.push({ key, first: e, events: [e] })
  }
  const runs: (typeof days)[] = []
  for (const d of days) {
    const run = runs[runs.length - 1]
    const lastDay = run?.[run.length - 1]
    const joins = run && lastDay && d.events.length === 1 && run.every((x) => x.events.length === 1)
      && d.key !== todayKey && lastDay.key !== todayKey && isDayBefore(lastDay.key, d.key)
    if (joins) run.push(d)
    else runs.push([d])
  }
  return runs.map((run) => {
    const merged = run.length > 1
    const today = run[0].key === todayKey
    const heading = today ? `Today · ${dayWords(run[0].first.at, opts)}` : run.map((d) => dayWords(d.first.at, opts)).join(' · ')
    const steps = run.flatMap((d) => d.events).map((e): StoryStepView => ({
      key: e.id,
      label: e.sentence,
      tone: eventTone(e),
      at: e.at,
      when: merged ? `${noWeekday(dayWords(e.at, opts))} ${clockWords(e.at, opts)}` : clockWords(e.at, opts),
      page: PAGE_TAG[e.page] ?? e.page,
      detail: eventDetail(e),
      link: eventLink(e, opts.hereHref),
      isNew: opts.newIds?.has(e.id) ?? false,
    }))
    return { key: run.map((d) => d.key).join('|'), heading, today, steps }
  })
}

export function aheadGroup(ahead: readonly SupplyStoryAhead[], opts: StoryGroupOptions = {}): StoryGroupView | null {
  if (!ahead.length) return null
  // Furthest first, so the line reads down to today (X02: "Back to OK … 18 Jan" on top, the nearest ETA last).
  const steps = [...ahead].reverse().map((a, i): StoryStepView => ({
    key: `ahead:${a.kind}:${a.at ?? 'none'}:${i}`,
    label: a.sentence,
    tone: aheadTone(a),
    at: null,
    when: aheadWhen(a, opts),
    page: PAGE_TAG[a.page] ?? a.page,
    detail: aheadDetail(a),
    link: aheadLink(a, opts.hereHref),
    isNew: false,
  }))
  return { key: 'ahead', heading: AHEAD_HEADING, today: false, steps }
}

export function storyGroups(
  events: readonly SupplyStoryEvent[], ahead: readonly SupplyStoryAhead[], chip: StoryChip, opts: StoryGroupOptions = {},
): StoryGroupView[] {
  const a = aheadGroup(aheadByChip(ahead, chip), opts)
  return [...(a ? [a] : []), ...dayGroups(filterByChip(events, chip), opts)]
}

/** The window's own page address for this SKU (its links are left out). */
export function hereHrefOf(here: SupplyPage | null | undefined, at: { productId: string; sku: string }): string | null {
  return here ? supplyHref(here, at) : null
}

/* ── the live refresh: new events wait (the list does not jump) ──────────────────────────────────────────────────── */

const newestFirst = (a: SupplyStoryEvent, b: SupplyStoryEvent) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)

/**
 * A fresh first page against what is shown: the events not shown yet and not older than the newest shown wait as
 * `incoming` ("1 new event · show"). Nothing shown yet: the fresh page is the list.
 */
export function withFresh(
  shown: readonly SupplyStoryEvent[], incoming: readonly SupplyStoryEvent[], fresh: readonly SupplyStoryEvent[],
): { shown: SupplyStoryEvent[]; incoming: SupplyStoryEvent[] } {
  if (shown.length === 0 && incoming.length === 0) return { shown: [...fresh], incoming: [] }
  const seen = new Set([...shown, ...incoming].map((e) => e.id))
  const newest = shown[0]?.at ?? ''
  const added = fresh.filter((e) => !seen.has(e.id) && e.at >= newest)
  return { shown: [...shown], incoming: [...incoming, ...added].sort(newestFirst) }
}

/** "show": the waiting events join the list (marked New). */
export function showFresh(
  shown: readonly SupplyStoryEvent[], incoming: readonly SupplyStoryEvent[],
): { shown: SupplyStoryEvent[]; newIds: Set<string> } {
  const ids = new Set(shown.map((e) => e.id))
  const add = incoming.filter((e) => !ids.has(e.id))
  return { shown: [...add, ...shown].sort(newestFirst), newIds: new Set(add.map((e) => e.id)) }
}

/** An older page joins the end (a repeated id is kept once). */
export function withOlder(shown: readonly SupplyStoryEvent[], older: readonly SupplyStoryEvent[]): SupplyStoryEvent[] {
  const ids = new Set(shown.map((e) => e.id))
  return [...shown, ...older.filter((e) => !ids.has(e.id))]
}

/** The list the story shows, keyed by SKU + range: the first page, the older pages, the events waiting to be shown. */
export interface StoryListState {
  key: string | null
  shown: SupplyStoryEvent[]
  incoming: SupplyStoryEvent[]
  newIds: ReadonlySet<string>
  /** The next older page; null at the end of the range. */
  cursor: string | null
}

export type StoryListAction =
  | { type: 'first'; key: string; answer: Pick<SupplyStoryAnswer, 'events' | 'nextCursor'> }
  | { type: 'older'; key: string; answer: Pick<SupplyStoryAnswer, 'events' | 'nextCursor'> }
  | { type: 'show' }

export const EMPTY_STORY_LIST: StoryListState = { key: null, shown: [], incoming: [], newIds: new Set(), cursor: null }

/**
 * A first page for a new SKU or range is the list; a first page read again (live, poll, focus) only adds waiting
 * events; an older page joins the end; "show" moves the waiting events in, marked New.
 */
export function storyListReducer(s: StoryListState, a: StoryListAction): StoryListState {
  switch (a.type) {
    case 'first': {
      if (s.key !== a.key) return { key: a.key, shown: [...a.answer.events], incoming: [], newIds: new Set(), cursor: a.answer.nextCursor }
      const m = withFresh(s.shown, s.incoming, a.answer.events)
      // Nothing was shown: the fresh page is the list, and its cursor goes with it.
      if (s.shown.length === 0 && s.incoming.length === 0) return { ...s, shown: m.shown, cursor: a.answer.nextCursor }
      return m.incoming.length === s.incoming.length ? s : { ...s, incoming: m.incoming }
    }
    case 'older':
      return s.key !== a.key ? s : { ...s, shown: withOlder(s.shown, a.answer.events), cursor: a.answer.nextCursor }
    case 'show': {
      if (!s.incoming.length) return s
      const r = showFresh(s.shown, s.incoming)
      return { ...s, shown: r.shown, incoming: [], newIds: r.newIds }
    }
  }
}

export function newEventWords(n: number): string {
  return `${n} new event${n === 1 ? '' : 's'} · show`
}

export function arrivedWords(at: number | string | null | undefined, opts: WhenOptions = {}): string | null {
  return at == null ? null : `arrived ${clockWords(at, opts)} by live refresh; the list does not jump`
}

/* ── the states (X03) ──────────────────────────────────────────────────────────────────────────────────────────── */

export type StoryState = 'loading' | 'failed' | 'empty' | 'filtered' | 'ready'

export function storyState(s: {
  answer: SupplyStoryAnswer | null; error: string | null; shown: number; ahead: number; chip: StoryChip; chipShown: number; chipAhead: number
}): StoryState {
  if (!s.answer) return s.error ? 'failed' : 'loading'
  if (s.shown === 0 && s.ahead === 0 && (s.answer.total ?? 0) === 0) return 'empty'
  if (s.chip !== 'all' && s.chipShown === 0 && s.chipAhead === 0) return 'filtered'
  return 'ready'
}

/** "Nexus answered 503 at 16:20. Nothing was changed." from the read's error ("HTTP 503") and when it failed. */
export function readFailedWords(error: string | null, at: number | string | null | undefined, opts: WhenOptions = {}): string {
  const code = /\b(\d{3})\b/.exec(error ?? '')?.[1]
  const when = at == null ? '' : ` at ${clockWords(at, opts)}`
  return code ? `Nexus answered ${code}${when}. Nothing was changed.` : `Nexus did not answer${when}. Nothing was changed.`
}

export const READ_FAILED_TITLE = 'The supply story could not be read'
export const EMPTY_TITLE = 'No supply events yet'
export const EMPTY_WORDS = 'The story starts with the first sale, PO, receipt or count of this SKU. New SKUs are judged after 14 days of sales.'

export function filteredEmptyTitle(chip: StoryChip, range: number): string {
  return `No ${chipLabel(chip)} events in the last ${range} days`
}
export function filteredEmptyWords(chip: StoryChip): string {
  return `Nothing on ${chipLabel(chip)} moved this SKU's supply in this range.`
}

const SOURCE_WORDS: Record<string, string> = {
  buying: 'Buying',
  stock: 'Stock',
  inbound: 'Inbound',
  fba: 'Outbound › FBA',
  stockouts: 'Stockout',
  alerts: 'Alerts',
  ahead: '"Ahead"',
}

const andList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** Partly read (X03): ONE warning banner naming the sources that failed; the rest is shown. */
export function warningBanner(warnings: readonly SupplyStoryWarning[], total: number, at: number | string | null | undefined, opts: WhenOptions = {}): { title: string; words: string } | null {
  if (!warnings.length) return null
  const names = [...new Set(warnings.map((w) => SOURCE_WORDS[w.source] ?? w.source))]
  const onlyAhead = warnings.every((w) => w.source === 'ahead')
  const title = onlyAhead ? '"Ahead" could not be read' : `${andList(names)} events could not be read`
  const when = at == null ? '' : ` at ${clockWords(at, opts)}`
  const words = `The other ${total} event${total === 1 ? ' is' : 's are'} shown. ${andList(names)} failed${when}.`
  return { title, words }
}

export const FORECAST_OFF_TITLE = 'No forecast stored for this SKU'
export const FORECAST_OFF_WORDS = '"Ahead" shows the dates we know (ETAs, the next send) but no stockout date. Replenishment › Rules shows if the forecast job is on.'
export const RULES_HREF = '/fulfillment/replenishment/rules'

/** "Show 37 older events" (All) · "Show older events" (a chip: a page of 50 may hold few of its events). */
export function olderButtonWords(chip: StoryChip, remaining: number): string {
  return chip === 'all' && remaining > 0 ? `Show ${Math.min(STORY_PAGE_SIZE, remaining)} older event${Math.min(STORY_PAGE_SIZE, remaining) === 1 ? '' : 's'}` : 'Show older events'
}

/** "24 of 61 shown · range 90 days". */
export function shownWords(shown: number, total: number, range: number): string {
  return `${shown} of ${total} shown · range ${range} days`
}

export const RANGE_OPTIONS: readonly { value: StoryRange; label: string }[] = STORY_RANGES.map((r) => ({ value: r, label: `Last ${r} days` }))

/* ── Export CSV = the filtered events ──────────────────────────────────────────────────────────────────────────── */

const cell = (v: string | number | null | undefined) => {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function storyCsv(events: readonly SupplyStoryEvent[]): string {
  const head = ['time', 'page', 'event', 'who', 'units', 'amount_eur', 'link']
  const rows = events.map((e) => [
    e.at,
    PAGE_TAG[e.page] ?? e.page,
    e.sentence,
    whoWords(e.who) ?? '',
    e.numbers.units ?? e.numbers.change ?? '',
    typeof e.amountCents === 'number' ? (e.amountCents / 100).toFixed(2) : '',
    e.href ?? '',
  ].map(cell).join(','))
  return [head.join(','), ...rows].join('\n')
}

export function csvName(sku: string, chip: StoryChip, range: number): string {
  const safe = sku.replace(/[^\w.-]+/g, '-')
  return `supply-story-${safe}${chip === 'all' ? '' : `-${chip}`}-${range}d.csv`
}

/* ── the chart: pieces at the end of each day (supply-days.service.ts) ───────────────────────────────────────────── */

/** null = nobody knows what lay there that day. */
export interface SupplyDay { day: string; own: number | null; amazon: number | null }
export interface SupplyDaysAnswer { productId: string; rangeDays: number; days: SupplyDay[]; sure: boolean }

export interface StoryBar { id: string; value: number; label: string; parts: { own: number; amazon: number; out: number } }
export interface StoryChartView {
  /** Oldest first. A day that is not known has no bar, and says so. */
  bars: StoryBar[]
  /** The SKU lay at Amazon on a day of this time: the key and the words name Amazon. */
  amazon: boolean
  start: string
  /** Why there is no chart, or what to know about it. */
  note: string | null
}

const pieces = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'piece' : 'pieces'}`
/** A calendar day in words: "Tue 8 Dec". It has no clock, so no time zone moves it. */
const dayOf = (day: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T12:00:00Z`)).replace(',', '')

/**
 * The bars. A year is drawn by week (the pieces at the end of each week): 365 bars would be thinner than a line. A day at 0 is a
 * short red mark; a day that is not known has no bar at all: the two never look the same.
 */
export function storyChart(answer: SupplyDaysAnswer): StoryChartView {
  const all = answer.days
  const byWeek = answer.rangeDays > 90
  const shown = byWeek ? all.filter((_, i) => (all.length - 1 - i) % 7 === 0) : all
  const amazon = all.some((d) => d.amazon != null)
  const own = all.some((d) => d.own != null)
  const top = Math.max(0, ...shown.map((d) => (d.own ?? 0) + (d.amazon ?? 0)))
  const mark = Math.max(1, Math.round(top * 0.06))
  const bars = shown.map((d, i): StoryBar => {
    const when = i === shown.length - 1 ? 'Today' : `${byWeek ? 'End of ' : ''}${dayOf(d.day)}`
    const known = d.own != null || d.amazon != null
    const total = (d.own ?? 0) + (d.amazon ?? 0)
    const whole = (d.own != null || !own) && (d.amazon != null || !amazon)
    const out = known && whole && total === 0
    const words = !known ? 'not known' : out ? 'out of stock'
      : [d.own != null ? `${pieces(d.own)} in our warehouses` : own ? 'our warehouses not known' : null, d.amazon != null ? `${amazon && d.own == null ? pieces(d.amazon) : d.amazon.toLocaleString('en-GB')} at Amazon` : amazon ? 'Amazon not known' : null].filter(Boolean).join(', ')
    return { id: d.day, value: out ? mark : total, label: `${when}: ${words}`, parts: { own: d.own ?? 0, amazon: d.amazon ?? 0, out: out ? mark : 0 } }
  })
  const gaps = shown.some((d) => d.own == null && d.amazon == null)
  const note = !own && !amazon ? 'No day of this time is known: Nexus has no stock movement of this SKU yet.'
    : !answer.sure ? 'Some pieces came in without a booking, so the older days are the best guess.'
      : gaps ? 'A day without a mark is not known: Nexus did not count this SKU yet.' : null
  return { bars, amazon, start: shown.length ? dayOf(shown[0]!.day) : '', note }
}
