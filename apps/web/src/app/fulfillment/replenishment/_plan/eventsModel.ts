/**
 * ISR v2 RE-5 — Plan › Events (board R13), pure.
 *
 * Reads: GET …/replenishment/events (RP-4a: every active event, editable or not, with updatedAt) and
 * GET …/replenishment/upcoming-events (RP-4b: the next 90 days, each with skuCount, the first 25 SKUs, needPoCount and
 * prepDeadline — the same read as the Suggestions banner). The list is the first, joined by id with the second.
 * Writes, CUSTOM events only: POST · PATCH (expectedUpdatedAt → 409 STALE_EVENT) · DELETE (?expectedUpdatedAt=).
 * An event from Pricing, an ads rule or the calendar answers 409 EVENT_READ_ONLY "Open in Pricing": the page never
 * offers Edit on one (`readOnly`).
 *
 * Last day to PO = start − prep days; the suggestions read the lift from that day on ("prep window").
 */
import { addDays, csvLines, dayRange, dayWords, daysBetween, plural } from './planWords'

export type ReadOnlyReason = 'PRICING' | 'AUTOMATION' | 'CALENDAR'

export interface RetailEvent {
  id: string
  name: string
  startDate: string
  endDate: string
  channel: string | null
  marketplace: string | null
  productType: string | null
  expectedLift: number
  prepLeadTimeDays: number
  description: string | null
  isActive: boolean
  source: string | null
  editable: boolean
  readOnlyReason: ReadOnlyReason | null
  updatedAt: string
}

export interface UpcomingEvent {
  id: string
  name: string
  startDate: string
  endDate: string
  expectedLift: number
  prepDeadline: string
  daysUntilStart: number
  daysUntilDeadline: number
  skuCount: number
  needPoCount: number
  skus: Array<{ productId: string; sku: string; name: string }>
}

export interface EventRow extends RetailEvent {
  /** From the upcoming read (next 90 days); null = not counted for this event. */
  skuCount: number | null
  needPoCount: number | null
}

/** The list joined with the upcoming read's counts. */
export function joinEvents(list: readonly RetailEvent[], upcoming: readonly UpcomingEvent[]): EventRow[] {
  const by = new Map(upcoming.map(u => [u.id, u]))
  return list.map(e => {
    const u = by.get(e.id)
    return { ...e, skuCount: u ? u.skuCount : null, needPoCount: u ? u.needPoCount : null }
  })
}

/** The rule: only a CUSTOM event with no price action is changed here; every other one is edited in Pricing. */
export const readOnly = (e: Pick<RetailEvent, 'editable'>) => !e.editable

export const READ_ONLY_WORDS: Record<ReadOnlyReason, string> = {
  PRICING: 'This event sets sale prices. Edit it in Pricing.',
  AUTOMATION: 'An ads rule made this event. Change the rule in Ads, or make your own event.',
  CALENDAR: 'It came with the event list. Make your own event to change it.',
}

/** Where the event came from, under its name (R13): "from Nexus", "from Pricing › Sales and offers", "from the calendar". */
export function sourceWords(e: Pick<RetailEvent, 'editable' | 'readOnlyReason'>): string {
  if (!readOnly(e)) return 'from Nexus'
  if (e.readOnlyReason === 'CALENDAR') return 'from the calendar'
  if (e.readOnlyReason === 'AUTOMATION') return 'from an ads rule'
  return 'from Pricing › Sales and offers'
}

/** Where an event that sets sale prices is changed. */
export const PRICING_HREF = '/pricing/sales'

export const CHANNELS = [
  { value: '', label: 'All channels' },
  { value: 'AMAZON', label: 'Amazon' },
  { value: 'EBAY', label: 'eBay' },
  { value: 'SHOPIFY', label: 'Shopify' },
  { value: 'ETSY', label: 'Etsy' },
] as const

export const MARKETS = ['', 'IT', 'DE', 'FR', 'ES', 'UK', 'NL', 'BE', 'PL', 'SE'] as const

const channelWord = (c: string | null) => CHANNELS.find(x => x.value === (c ?? '').toUpperCase())?.label ?? (c ?? '')

/** "All channels · IT", "Amazon · IT DE FR ES", "Shopify · IT · jackets". */
export function whereWords(e: Pick<RetailEvent, 'channel' | 'marketplace' | 'productType'>): string {
  const parts = [e.channel ? channelWord(e.channel) : 'All channels']
  if (e.marketplace) parts.push(e.marketplace.split(/[\s,]+/).filter(Boolean).join(' '))
  if (e.productType) parts.push(e.productType)
  return parts.join(' · ')
}

/** "×1.6". */
export const liftWords = (lift: number) => `×${Number.isFinite(lift) ? Number(lift.toFixed(2)) : '—'}`

/** Last day to PO = start − prep days. */
export const lastDayToPo = (startDate: string, prepDays: number) => addDays(startDate, -Math.max(0, Math.round(prepDays)))

export type DeadlineTone = 'danger' | 'warning' | 'info' | 'neutral'

export interface DeadlineWords { day: string | null; tag: string | null; tone: DeadlineTone }

/**
 * The Last day to PO cell (R13): the day and a tag — "Prep window passed (12 Nov)" once the day is gone, "Today",
 * "Tomorrow", "4 d left" within a week (amber), "23 d" further out (blue). An event already over: "—" and "over".
 */
export function deadlineWords(e: Pick<RetailEvent, 'startDate' | 'endDate' | 'prepLeadTimeDays'>, today: string): DeadlineWords {
  const deadline = lastDayToPo(e.startDate, e.prepLeadTimeDays)
  const left = daysBetween(today, deadline)
  if (daysBetween(today, e.endDate) < 0) return { day: null, tag: 'over', tone: 'neutral' }
  if (left < 0) return { day: null, tag: `Prep window passed (${dayWords(deadline)})`, tone: 'danger' }
  if (left === 0) return { day: dayWords(deadline), tag: 'Today', tone: 'danger' }
  if (left === 1) return { day: dayWords(deadline), tag: 'Tomorrow', tone: 'warning' }
  if (left <= 7) return { day: dayWords(deadline), tag: `${left} d left`, tone: 'warning' }
  return { day: dayWords(deadline), tag: `${left} d`, tone: 'info' }
}

/** The Dates cell: "14 – 20 Dec", "2 Jan – 15 Feb", "20 – 30 Nov 2027" (the year once it is not this one). */
export function eventDates(e: Pick<RetailEvent, 'startDate' | 'endDate'>, today: string): string {
  return dayRange(e.startDate, e.endDate, { year: e.endDate.slice(0, 4) !== today.slice(0, 4) })
}

// ── Views, search and filters ───────────────────────────────────────────────────────────────────────────────────────

export type EventView = 'next-12' | 'all'
export const EVENT_VIEW_WORDS: Record<EventView, string> = { 'next-12': 'Next 12 months', all: 'Every event' }
export type EventSource = 'nexus' | 'pricing'
export const SOURCE_WORDS: Record<EventSource, string> = { nexus: 'From Nexus', pricing: 'From Pricing or the calendar' }

/** "Next 12 months" = not over yet and starting within 365 days; "Every event" = all, past ones too. */
export function inView(e: Pick<RetailEvent, 'startDate' | 'endDate'>, view: EventView, today: string): boolean {
  if (view === 'all') return true
  return daysBetween(today, e.endDate) >= 0 && daysBetween(today, e.startDate) <= 365
}

export function filterEvents(rows: readonly EventRow[], o: { q: string; sources: readonly EventSource[]; channels: readonly string[]; view: EventView; today: string }): EventRow[] {
  const needle = o.q.trim().toLowerCase()
  return rows.filter(e =>
    inView(e, o.view, o.today)
    && (!o.sources.length || o.sources.includes(readOnly(e) ? 'pricing' : 'nexus'))
    && (!o.channels.length || o.channels.includes((e.channel ?? '').toUpperCase()))
    && (!needle || e.name.toLowerCase().includes(needle) || (e.productType ?? '').toLowerCase().includes(needle)))
}

// ── The banner (R13, same as on Suggestions) ────────────────────────────────────────────────────────────────────────

export interface EventBanner { id: string; title: string; text: string; needPoCount: number }

/**
 * The nearest last day to PO still ahead with SKUs that need a PO: "Saldi invernali: last day to PO is Fri 18 Dec
 * (4 days)" · "61 SKUs get a ×1.4 lift from 2 Jan. 9 of them still need a PO. The same banner shows on Suggestions."
 */
export function eventBanner(upcoming: readonly UpcomingEvent[]): EventBanner | null {
  const next = upcoming
    .filter(e => e.daysUntilDeadline >= 0 && e.needPoCount > 0)
    .sort((a, b) => a.daysUntilDeadline - b.daysUntilDeadline)[0]
  if (!next) return null
  const when = next.daysUntilDeadline === 0 ? 'today' : plural(next.daysUntilDeadline, 'day', 'days')
  return {
    id: next.id,
    title: `${next.name}: last day to PO is ${dayWords(next.prepDeadline, { weekday: true })} (${when})`,
    text: `${plural(next.skuCount, 'SKU gets', 'SKUs get')} a ${liftWords(next.expectedLift)} lift from ${dayWords(next.startDate)}. ${next.needPoCount} of them still need a PO. The same banner shows on Suggestions.`,
    needPoCount: next.needPoCount,
  }
}

/** Suggestions filtered to one event's SKUs ("Show the N SKUs"). */
export const suggestionsForEvent = (id: string) => `/fulfillment/replenishment?event=${encodeURIComponent(id)}`

// ── The form (R13 "New / Edit event") ───────────────────────────────────────────────────────────────────────────────

export const LIFTS = [1.2, 1.4, 1.6, 1.8] as const
export const DEFAULT_PREP_DAYS = 30

export interface EventForm {
  name: string
  startDate: string
  endDate: string
  channel: string
  marketplace: string
  productType: string
  /** "1.8", or the person's own number when "Other…" is picked. */
  lift: string
  prepDays: string
}

export function emptyEventForm(): EventForm {
  return { name: '', startDate: '', endDate: '', channel: '', marketplace: '', productType: '', lift: '1.4', prepDays: String(DEFAULT_PREP_DAYS) }
}

export function eventFormOf(e: RetailEvent): EventForm {
  return {
    name: e.name, startDate: e.startDate, endDate: e.endDate, channel: (e.channel ?? '').toUpperCase(), marketplace: e.marketplace ?? '',
    productType: e.productType ?? '', lift: String(e.expectedLift), prepDays: String(e.prepLeadTimeDays),
  }
}

export type EventFormErrors = Partial<Record<'name' | 'startDate' | 'endDate' | 'lift' | 'prepDays', string>>

export function eventErrors(f: EventForm): EventFormErrors {
  const e: EventFormErrors = {}
  if (!f.name.trim()) e.name = 'Give the event a name.'
  else if (f.name.trim().length > 200) e.name = 'At most 200 characters.'
  if (!f.startDate) e.startDate = 'Pick the first day.'
  if (!f.endDate) e.endDate = 'Pick the last day.'
  else if (f.startDate && f.endDate < f.startDate) e.endDate = 'The end is before the start.'
  const lift = Number(f.lift)
  if (!f.lift.trim() || !Number.isFinite(lift) || lift <= 0 || lift > 99.99) e.lift = 'A lift above 0, like 1.4 (= 40 % more sales).'
  const prep = Number(f.prepDays)
  if (!f.prepDays.trim() || !Number.isInteger(prep) || prep < 0 || prep > 365) e.prepDays = 'Whole days from 0 to 365.'
  return e
}

/** "Tue 15 Dec 2026 = start − prep days"; null until both are typed. */
export function formDeadlineWords(f: EventForm): string | null {
  const prep = Number(f.prepDays)
  if (!f.startDate || !Number.isInteger(prep) || prep < 0) return null
  return `${dayWords(lastDayToPo(f.startDate, prep), { weekday: true, year: true })} = start − prep days`
}

/** The body of POST / PATCH. PATCH carries the event's updatedAt (409 STALE_EVENT when someone saved first). */
export function eventBody(f: EventForm, original?: RetailEvent) {
  return {
    name: f.name.trim(),
    startDate: f.startDate,
    endDate: f.endDate,
    channel: f.channel || null,
    marketplace: f.marketplace.trim() || null,
    productType: f.productType.trim() || null,
    expectedLift: Math.round(Number(f.lift) * 100) / 100,
    prepLeadTimeDays: Number(f.prepDays),
    ...(original ? { expectedUpdatedAt: original.updatedAt } : {}),
  }
}

export function eventsCsv(rows: readonly EventRow[]): string {
  return csvLines([
    ['Event', 'Source', 'Starts', 'Ends', 'Where', 'Lift', 'Prep days', 'Last day to PO', 'SKUs lifted', 'Still need a PO'],
    ...rows.map(e => [
      e.name, sourceWords(e), e.startDate, e.endDate, whereWords(e), e.expectedLift, e.prepLeadTimeDays,
      lastDayToPo(e.startDate, e.prepLeadTimeDays), e.skuCount ?? '', e.needPoCount ?? '',
    ]),
  ])
}
