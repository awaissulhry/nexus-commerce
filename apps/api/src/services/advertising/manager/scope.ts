/**
 * Which places a list is about, and what is known of each: its market as every table writes it, its currency, may Nexus
 * write there, and the days that were read. The choice itself (at, channels, markets) is the one of places.service.ts.
 */
import prisma from '../../../db.js'
import { adsPlaceName, type AdsChannelCard } from '@nexus/shared/ads-places'
import type { AdsManagerLevel, AdsManagerPlace } from '@nexus/shared/ads-manager'
import { MARKETPLACE_ID_TO_CODE } from '../../../utils/marketplace-code.js'
import { EBAY_MARKETPLACE_SHORT } from '../../ads-core/ebay-marketplace.js'
import { currencyExponent } from '../../marketing/meta-ads/money.js'
import { amazonReadDays } from '../places/amazon.js'
import { chosenPlaces, sourcesOf, windowOf, type ChoiceQuery, type WindowQuery } from '../places/places.service.js'
import type { PlaceAccess } from '../places/source.js'
import { daysOf, type PlaceRow, type SummaryWindow } from '../places/sums.js'

export interface ManagerPlace extends PlaceRow, PlaceAccess {
  /** Its market as the campaigns and the reports write it. */
  raws: string[]
  /** Micros in one smallest unit of its currency: 10,000 for euro cents. */
  microsPerMinor: number
  /** The days of `from` to `to` that were read for the level of the list. */
  readDays: Set<string>
}

export interface ManagerScope extends SummaryWindow {
  choice: { places: string[]; unknown: string[]; noMarket: string[] }
  places: ManagerPlace[]
  /** Every Amazon place of the business is chosen, so the reports need no filter by market. */
  allAmazon: boolean
  cards: AdsChannelCard[]
}

/** The reports a level's numbers come from. Ad groups, ads and products share out the campaign's number: its days count. */
const AMAZON_REPORTS: Partial<Record<AdsManagerLevel, { reports: string[]; entity: string }>> = {
  keywords: { reports: ['spTargeting'], entity: 'AD_TARGET' },
  searches: { reports: ['spSearchTerm', 'sbSearchTerm'], entity: 'SEARCH_TERM' },
}

export function rawMarkets(channel: string, market: string | null): string[] {
  if (!market) return ['']
  if (channel === 'AMAZON') return [market, `AMAZON_${market}`, ...Object.keys(MARKETPLACE_ID_TO_CODE).filter((id) => MARKETPLACE_ID_TO_CODE[id] === market)]
  return [...new Set([market, `EBAY_${market}`, ...Object.keys(EBAY_MARKETPLACE_SHORT).filter((id) => EBAY_MARKETPLACE_SHORT[id] === market), ...(market === 'UK' ? ['GB'] : [])])]
}

export const microsPerMinor = (currency: string | null): number => 10 ** (6 - currencyExponent(currency ?? 'EUR'))

/** `days`: from and to of everything the caller will read (the window, or the window and the days before it). */
export async function managerScope(q: WindowQuery & ChoiceQuery, level: AdsManagerLevel, opts: { withDaysBefore?: boolean } = {}): Promise<ManagerScope> {
  const w = windowOf(q)
  const { every, ...choice } = await chosenPlaces(q)
  const from = (opts.withDaysBefore && w.comparison?.previousFrom) || w.window.from
  const to = w.window.to
  const found = await Promise.all(sourcesOf(choice.places).map(async ({ source, own }) => {
    const report = source.card.channel === 'AMAZON' ? AMAZON_REPORTS[level] : undefined
    const [access, read] = await Promise.all([source.access(own), report ? amazonReadDays(own, from, to, report.reports) : source.readDays(own, from, to)])
    const days = await withRowDays(source.card.channel, report?.entity ?? 'CAMPAIGN', own, read, from, to)
    return {
      card: source.card,
      places: own.map((p): ManagerPlace => ({
        ...p, ...(access.get(p.id) ?? { access: 'read', whyReadOnly: null }),
        raws: rawMarkets(p.channel, p.market), microsPerMinor: microsPerMinor(p.currency), readDays: days.get(p.id) ?? new Set(),
      })),
    }
  }))
  const places = found.flatMap((f) => f.places)
  const amazon = (list: readonly PlaceRow[]) => list.filter((p) => p.channel === 'AMAZON').length
  return { ...w, choice: { ...choice, places: places.map((p) => p.id) }, places, allAmazon: amazon(places) === amazon(every), cards: found.map((f) => f.card) }
}

/** A day with a row was read, whatever the list of reports says. Only the days no report names are looked up. */
async function withRowDays(channel: string, entity: string, places: PlaceRow[], read: Map<string, Set<string>>, from: string, to: string): Promise<Map<string, Set<string>>> {
  if (channel !== 'AMAZON' && channel !== 'EBAY') return read
  const open = places.flatMap((p) => daysOf(from, to).filter((d) => !read.get(p.id)?.has(d)).flatMap((day) => rawMarkets(channel, p.market).map((raw) => ({ id: p.id, day, raw }))))
  if (!open.length) return read
  const has = channel === 'EBAY'
    ? 'SELECT 1 FROM "EbayAdsDailyPerformance" r WHERE r."entityType" = \'CAMPAIGN\' AND r.date = x.day AND r.marketplace = x.raw'
    : entity === 'SEARCH_TERM'
      ? 'SELECT 1 FROM "AmazonAdsSearchTerm" r WHERE r.date = x.day AND r.marketplace = x.raw'
      : `SELECT 1 FROM "AmazonAdsDailyPerformance" r WHERE r."entityType" = '${entity}' AND r.date = x.day AND r.marketplace = x.raw`
  const rows = await prisma.$queryRawUnsafe<Array<{ id: string; day: string }>>(
    // One look into the index for each day and market, whatever the planner thinks of it: LIMIT 1 keeps it from reading the whole
    // report. The day is a date before it is compared: under row-level security a cast there would keep the index from being used.
    `SELECT DISTINCT x.id, x.day::text AS day FROM unnest($1::text[], $2::text[]::date[], $3::text[]) AS x(id, day, raw) CROSS JOIN LATERAL (${has} LIMIT 1) h`,
    open.map((o) => o.id), open.map((o) => o.day), open.map((o) => o.raw))
  const out = new Map(places.map((p) => [p.id, new Set(read.get(p.id) ?? [])]))
  for (const r of rows) out.get(r.id)?.add(r.day)
  return out
}

/** The places as the page shows them, with how much of the window was read. */
export function shownPlaces(scope: ManagerScope): AdsManagerPlace[] {
  const days = daysOf(scope.window.from, scope.window.to)
  return scope.places.map((p) => ({
    id: p.id, name: adsPlaceName(p.channel, p.market), channel: p.channel, market: p.market, currency: p.currency, access: p.access, whyReadOnly: p.whyReadOnly,
    read: { days: days.filter((d) => p.readDays.has(d)).length, of: days.length },
  }))
}
