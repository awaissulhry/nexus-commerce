/**
 * GET /api/calendar: every date of the business between two days. One read for each owner, all at once, each with the right of its
 * area and six seconds. A reader that fails is NAMED: the page then never shows an empty day as true. READ ONLY.
 */
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { logger } from '../../utils/logger.js'
import { notHiddenWhere } from '../fulfillment/order-wait.js'
import { pendingOrdersWhere } from '../fulfillment/shipment-read.service.js'
import { addDays, businessPlace, dayOf, daysBetween, isDay, startOf } from '../numbers/period.js'
import { endlessOffers } from './sale-entries.js'
import { SOURCES } from './sources.js'
import { KINDS, lastOf, longDay, many, within, type Ask, type Entry, type Kind, type Need } from './types.js'

export class CalendarError extends Error { constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) { super(message) } }
export interface CalendarAnswer {
  today: string
  timeZone: string
  entries: Entry[]
  needs: Need[]
  /** Kinds this person may see. */
  kinds: Kind[]
  /** What could not be read now, in words, with its kinds. */
  failed: Array<{ words: string; kinds: Kind[] }>
  readAt: string
}
const MOST_DAYS = 100, SOURCE_MS = 6_000
async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try { return await Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${SOURCE_MS / 1000} seconds`)), SOURCE_MS) })]) } finally { clearTimeout(timer) }
}

export async function askOf(viewer: Viewer, q: { from?: string; until?: string }, now = new Date()): Promise<Ask> {
  const { timeZone, country } = await businessPlace()
  const today = dayOf(now, timeZone)
  if ((q.from && !isDay(q.from)) || (q.until && !isDay(q.until))) throw new CalendarError('Ask for days, like 2027-01-31.')
  const from = q.from ?? `${today.slice(0, 7)}-01`, until = q.until ?? addDays(from, 41)
  if (until < from || daysBetween(from, until) > MOST_DAYS) throw new CalendarError(`Ask for ${MOST_DAYS} days at most.`)
  return { from, until, today, timeZone, country, now, viewer }
}

export async function calendar(viewer: Viewer, q: { from?: string; until?: string }, now = new Date()): Promise<CalendarAnswer> {
  const ask = await askOf(viewer, q, now)
  // "Needs you" looks around today, whatever month is on the screen: one read for both.
  const wide = { ...ask, from: min(ask.from, addDays(ask.today, -60)), until: max(ask.until, addDays(ask.today, 31)) }
  const may = SOURCES.filter((s) => viewer.can(s.right))
  const failed: CalendarAnswer['failed'] = []
  const read = await Promise.all(may.map((s) => inTime(s.read(wide)).catch((error: unknown) => {
    logger.error(`calendar: ${s.id} could not be read`, { error: error instanceof Error ? error.message : String(error) })
    failed.push({ words: s.words, kinds: s.kinds })
    return [] as Entry[]
  })))
  const all = read.flat()
  return {
    today: ask.today, timeZone: ask.timeZone, readAt: now.toISOString(), failed,
    kinds: KINDS.filter((k) => may.some((s) => s.kinds.includes(k))),
    // What is late stands by today, whatever days are asked for.
    entries: all.filter((e) => within(e, ask) || e.tone === 'late').sort((a, b) => a.from.localeCompare(b.from) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.text.localeCompare(b.text)),
    needs: needsOf(all, ask, failed.flatMap((f) => f.kinds)),
  }
}
const min = (a: string, b: string) => (a < b ? a : b), max = (a: string, b: string) => (a > b ? a : b)

/** The strip on top: what a person must do now, the most urgent first, each with the button that does it. */
export function needsOf(all: readonly Entry[], ask: Pick<Ask, 'today' | 'viewer'>, notRead: readonly Kind[] = []): Need[] {
  const out: Need[] = []
  const late = all.filter((e) => e.kind === 'arrive' && e.tone === 'late').sort((a, b) => a.from.localeCompare(b.from))
  if (late.length) {
    const pieces = late.reduce((n, e) => n + Number(e.facts.find(([k]) => k === 'Pieces')?.[1] ?? 0), 0)
    out.push({ id: 'late', when: late.length === 1 ? `${late[0].text.replace('Late: ', '')} is late` : `${late.length} deliveries are late`, what: `${many(pieces, 'piece')}, the worst ${many(daysBetween(late[0].from, ask.today), 'day')}`, button: late.length === 1 ? late[0].owner! : { label: 'Open them', href: '/fulfillment/replenishment/purchase-orders?view=late' }, entry: late[0].id, tone: 'danger' })
  }
  for (const e of all.filter((x) => x.kind === 'sale' && x.tone === 'now')) out.push({ id: `sale-${e.id}`, when: `“${e.title}” needs you`, what: e.detail.split('. ').slice(1).join('. ') || e.detail, button: e.owner!, entry: e.id, tone: 'danger' })
  const orders = all.filter((e) => e.kind === 'order' && e.tone === 'now').sort((a, b) => a.from.localeCompare(b.from))
  if (orders.length) {
    const e = orders[0], sizes = orders.reduce((n, o) => n + Number(o.facts.find(([k]) => k === 'Sizes')?.[1] ?? 0), 0)
    out.push({ id: 'order', when: e.from <= ask.today ? 'Order today' : `Order by ${longDay(e.from)}`, what: orders.length === 1 ? e.title.replace(/^Order (?:now|by [^:]*): /, '') : `${many(sizes, 'size')} from ${many(orders.length, 'supplier')}`, button: orders.length === 1 ? e.owner! : { label: 'Open the buy list', href: '/fulfillment/replenishment' }, entry: e.id, tone: 'warning' })
  }
  // A sale season that is near or runs, in a market where nothing is on sale.
  const sales = all.filter((e) => e.kind === 'sale')
  const season = all.filter((e) => /^public:sales-..-(?:winter|summer)-\d/.test(e.id) && e.from <= addDays(ask.today, 14) && addDays(e.from, 27) >= ask.today).map((e) => ({ e, market: e.id.slice(13, 15), last: addDays(e.from, 27) }))
    .find(({ e, market, last }) => !sales.some((s) => s.from <= last && lastOf(s) >= e.from && new RegExp(`(?:\\b${market}\\b|Shopify)`).test(s.facts.find(([k]) => k === 'Where')?.[1] ?? '')))
  // "You have no sale" is only true when the sales were read.
  if (season && ask.viewer.can('pricing.edit') && !notRead.includes('sale')) {
    const name = season.e.title.replace(/ start in /, ' in ')
    out.push({ id: `season-${season.market}`, when: name, what: `${season.e.from > ask.today ? `From ${longDay(season.e.from)}` : `Until ${longDay(season.last)}`}. You have no sale`, button: { label: 'Plan a sale', plan: { name, firstDay: max(season.e.from, addDays(ask.today, 1)), lastDay: season.last } }, entry: season.e.id, tone: 'warning' })
  }
  const tax = all.filter((e) => e.kind === 'tax' && e.tone === 'now').sort((a, b) => a.from.localeCompare(b.from))[0]
  if (tax) out.push({ id: 'tax', when: `${tax.text} by ${longDay(tax.from)}`, what: tax.title, button: tax.owner!, entry: tax.id, tone: 'warning' })
  const mine = all.filter((e) => e.kind === 'reminder' && (e.tone !== null || (e.from === ask.today && !e.own?.done))).sort((a, b) => a.from.localeCompare(b.from))
  for (const e of mine) out.push({ id: `reminder-${e.id}`, when: e.title, what: e.from < ask.today ? `Since ${longDay(e.from)}` : e.from === ask.today ? 'Today' : longDay(e.from), button: e.owner ? e.owner : { label: 'Open', href: `/marketing/calendar?day=${e.from}&open=${encodeURIComponent(e.id)}` }, entry: e.id, tone: e.tone === 'late' ? 'danger' : 'warning' })
  return out.sort((a, b) => Number(b.tone === 'danger') - Number(a.tone === 'danger'))
}

/** GET /api/calendar/day: what comes every day, as one line with a number each. A line that cannot be read is left out and named. */
export async function everyDay(viewer: Viewer, day: string, now = new Date()): Promise<{ day: string; lines: Array<{ words: string; href: string | null }>; failed: string[] }> {
  const ask = await askOf(viewer, { from: day, until: day }, now)
  const at = { gte: startOf(day, ask.timeZone), lt: startOf(addDays(day, 1), ask.timeZone) }
  // Monday is 1, Tuesday 2, Wednesday 4 (jobs/pickup-dispatch.job.ts).
  const bit = 1 << ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7)
  const parts: Array<{ words: string; right: string; read: () => Promise<Array<{ words: string; href: string | null }>> }> = [
    { words: 'Orders to ship', right: 'outbound.manage', read: async () => {
      // The orders of the ship queue, no others.
      const open = [pendingOrdersWhere({}).where, notHiddenWhere(ask.now)]
      const [due, late] = await Promise.all([prisma.order.count({ where: { AND: [...open, { shipByDate: at }] } }), day === ask.today ? prisma.order.count({ where: { AND: [...open, { shipByDate: { lt: ask.now } }] } }) : 0])
      return due || late ? [{ words: `${many(due, 'order')} must ship ${day === ask.today ? 'today' : 'on this day'}${late ? `, ${late} ${late === 1 ? 'is' : 'are'} late` : ''}`, href: '/fulfillment/outbound' }] : []
    } },
    { words: 'Pick-ups', right: 'carriers.manage', read: async () => {
      const rows = await prisma.pickupSchedule.findMany({ where: { isRecurring: true, status: 'ACTIVE' }, select: { daysOfWeek: true, windowStart: true, carrier: { select: { name: true } } } })
      return rows.filter((r) => ((r.daysOfWeek ?? 0) & bit) !== 0).map((r) => ({ words: `${r.carrier.name} comes${r.windowStart ? ` at ${r.windowStart}` : ''}`, href: '/fulfillment/outbound/carriers' }))
    } },
    { words: 'Review requests', right: 'reviews.view', read: async () => { const n = await prisma.reviewRequest.count({ where: { scheduledFor: at, status: 'SCHEDULED' as never } }); return n ? [{ words: `${many(n, 'review request')} ${n === 1 ? 'goes' : 'go'} out`, href: '/marketing/reviews' }] : [] } },
    { words: 'Offers', right: 'pricing.view', read: async () => (await endlessOffers(ask)).map((words) => ({ words, href: '/pricing/sales' })) },
  ]
  const failed: string[] = []
  const lines = await Promise.all(parts.filter((p) => viewer.can(p.right)).map((p) => inTime(p.read()).catch((error: unknown) => { logger.error(`calendar: ${p.words} could not be read`, { error: error instanceof Error ? error.message : String(error) }); failed.push(p.words); return [] })))
  return { day, lines: lines.flat(), failed }
}
