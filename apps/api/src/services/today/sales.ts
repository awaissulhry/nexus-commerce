/**
 * Today › Sales and Channels: today, yesterday, this month and the last 14 days, by the ONE definition of Insights
 * (services/numbers: euro, without VAT, on the day of the order). One book for all of it: the parts always add up. READ ONLY.
 */
import { isOwnConnection, listActiveConnections } from '../connection-resolver.service.js'
import type { TodayChannel, TodaySales } from '@nexus/shared/today'
import { durationWords } from '@nexus/shared/message-clock'
import type { Viewer } from '../../lib/auth/viewer.js'
import { logger } from '../../utils/logger.js'
import { SIGN_IN_ENDED } from '../messages/source-health.js'
import { NO_FILTER, readBook, tally, withoutCost, type Book } from '../numbers/numbers.js'
import { addDays, addMonths, dayOf, rangeOfDays, startOf, type BusinessPlace } from '../numbers/period.js'
import { readingContext } from '../numbers/sales.js'
import { channelLabel } from '../pim/matrix-cells.js'

const DAYS = 14
async function bookOf(costs: boolean, now: Date): Promise<{ book: Book; today: string; monthStart: string; place: BusinessPlace }> {
  const ctx = await readingContext()
  const today = dayOf(now, ctx.place.timeZone)
  const monthStart = `${today.slice(0, 8)}01`
  const first = [monthStart, addDays(today, 1 - DAYS)].sort()[0]
  return { book: await readBook(rangeOfDays(first, today, ctx.place.timeZone), NO_FILTER, { ctx, costs, now }), today, monthStart, place: ctx.place }
}

/** The sales to compare with, each until the same time of the day: half a day is never set against a whole one. */
async function salesBefore(now: Date): Promise<TodaySales['before']> {
  const ctx = await readingContext()
  const zone = ctx.place.timeZone
  const today = dayOf(now, zone)
  const time = now.getTime() - startOf(today, zone).getTime()
  const sumOf = async (first: string, last: string, whole: boolean) => {
    const range = rangeOfDays(first, last, zone)
    const book = await readBook(whole ? range : { ...range, to: new Date(startOf(last, zone).getTime() + time) }, NO_FILTER, { ctx, costs: false, now })
    return tally(book, () => 'all').get('all')?.sales ?? 0
  }
  const sameDay = addMonths(today, -1)
  const [day, before, month] = await Promise.all([sumOf(addDays(today, -7), addDays(today, -7), false), sumOf(addDays(today, -8), addDays(today, -8), true), sumOf(`${sameDay.slice(0, 8)}01`, sameDay, false)])
  return { today: day, yesterday: before, month }
}

/** GET /api/today/sales */
export async function todaySales(viewer: Viewer, now = new Date()): Promise<TodaySales> {
  const [{ book, today, monthStart, place }, before] = await Promise.all([bookOf(viewer.seesMoney, now), salesBefore(now)])
  const byDay = tally(book, (f) => f.day, 'days')
  const month = tally(book, (f) => (f.day && f.day >= monthStart ? 'month' : null), 'days').get('month')
  const of = (day: string) => ({ sales: byDay.get(day)?.sales ?? 0, orders: byDay.get(day)?.orders ?? 0 })
  const sold = new Set(book.lines.filter((l) => l.day >= monthStart).map((l) => l.productId ?? `sku:${l.sku}`))
  return {
    readAt: now.toISOString(), timeZone: place.timeZone, today: of(today), yesterday: of(addDays(today, -1)), month: { sales: month?.sales ?? 0, orders: month?.orders ?? 0 }, before,
    profit: viewer.seesMoney && month && month.profit !== null ? { month: month.profit, margin: month.margin } : null, seesMoney: viewer.seesMoney, withoutCost: viewer.seesMoney ? [...withoutCost(book)].filter((key) => sold.has(key)).length : 0,
    days: Array.from({ length: DAYS }, (_, i) => { const day = addDays(today, i + 1 - DAYS); return { day, ...of(day) } }),
  }
}

const SELLS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE']
/** GET /api/today/channels — one line per account that sells: what it sold today, and if it works. */
export async function todayChannels(now = new Date()): Promise<{ readAt: string; rows: TodayChannel[] }> {
  const [accounts, sales, faults] = await Promise.all([
    listActiveConnections().then((all) => all.filter((a) => isOwnConnection(a) && SELLS.includes(a.channelType)).sort((a, b) => a.channelType.localeCompare(b.channelType))),
    bookOf(false, now).then(({ book, today }) => tally(book, (f) => (f.day === today ? f.channel : null))).catch((error: unknown) => { logger.error('today: the sales of the channels could not be read', { error: error instanceof Error ? error.message : String(error) }); return null }),
    import('../channel-desk/faults.js').then((m) => m.readFaults({ now })).catch(() => null),
  ])
  return {
    readAt: now.toISOString(),
    rows: accounts.map((a): TodayChannel => {
      const ended = SIGN_IN_ENDED.includes(a.authStatus ?? '')
      const problems = faults?.filter((g) => g.accountId === a.id && g.state === 'open').length ?? 0
      // Two accounts of one channel: Insights knows the sales per channel, so only the first line carries them.
      const first = accounts.find((x) => x.channelType === a.channelType)!.id === a.id
      const sold = sales?.get(a.channelType)
      return {
        id: a.id, channel: a.channelType, name: channelLabel(a.channelType), account: a.displayName, today: sales && first ? { sales: sold?.sales ?? 0, orders: sold?.orders ?? 0 } : null,
        ...(ended ? { state: 'SIGN_IN' as const, tone: 'danger' as const, words: 'The sign-in ended', button: { label: 'Sign in again', href: `/channels?account=${a.id}&part=connection` } }
          : problems ? { state: 'PROBLEM' as const, tone: 'warning' as const, words: `${problems} ${problems === 1 ? 'problem' : 'problems'} to solve`, button: { label: 'Fix', href: `/channels?account=${a.id}` } }
            : { state: 'OK' as const, tone: 'success' as const, words: a.lastSyncAt ? `Read ${durationWords(now.getTime() - a.lastSyncAt.getTime())} ago` : 'Works', button: null }),
      }
    }),
  }
}
