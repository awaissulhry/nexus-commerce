/**
 * Google and Meta: one place each, without a market. Their daily numbers stand per account, and neither table says which
 * country a click came from, so "Italy" is not claimed for them. They sell in your own shop: their cost counts, their
 * sales stand apart.
 *
 * The account is the one the business chose (the same one Ads › Google and Ads › Meta show). A day inside the account's
 * range of read days is read, also without a row; any other day never was.
 */
import prisma from '../../../db.js'
import { channelLabel } from '@nexus/shared/channel-label'
import { adsPlaceId, type AdsChannelCard } from '@nexus/shared/ads-places'
import { currencyExponent, microsToMinor } from '../../marketing/meta-ads/money.js'
import { dateOf, dayOf, daysInside, placeRow, type AdsPlaceSource, type PlaceAccess, type PlaceDetail } from './source.js'
import type { DayFact } from './sums.js'

interface Account { id: string; currency: string; from: Date | null; through: Date | null; lastSuccessAt: Date | null }
interface Day { date: Date; currency: string; views: number; clicks: number; costMicros: bigint; orders: number; valueMicros: bigint }

/** What the two have in common: the chosen account (undefined: none), what was read of it, and its days. */
interface AccountChannel { card: AdsChannelCard; account(): Promise<{ id: string; read: Account | null } | null>; days(accountId: string, from: Date, to: Date): Promise<Day[]> }

function accountPlaces(c: AccountChannel): AdsPlaceSource {
  const { channel, label } = c.card
  const id = adsPlaceId(channel, null)
  const lookOnly: PlaceAccess = { access: 'read', whyReadOnly: `The advertising pages only read ${label}. Make a change in ${label} itself.` }
  const daysRead = (read: Account | null | undefined, from: string, to: string) => new Map([[id, read?.from && read.through ? daysInside([{ from: dayOf(read.from), to: dayOf(read.through) }], from, to) : new Set<string>()]])
  return {
    card: c.card,
    async places() {
      const chosen = await c.account()
      return chosen ? [placeRow(channel, null, chosen.read?.currency ?? null, true)] : []
    },
    access: async (places) => new Map(places.map((p) => [p.id, lookOnly])),
    async details(places) {
      const read = (await c.account())?.read
      const detail: PlaceDetail = {
        ...lookOnly,
        lastReadAt: read?.lastSuccessAt ?? null, readThrough: read?.through ? dayOf(read.through) : null,
      }
      return new Map(places.map((p) => [p.id, detail]))
    },
    async ads(_places, from, to) {
      const chosen = await c.account()
      const read = chosen?.read
      const rows = chosen ? await c.days(chosen.id, dateOf(from), dateOf(to)) : []
      return {
        rows: rows.map((r): DayFact => ({
          place: id, date: dayOf(r.date), currency: r.currency, costMicros: r.costMicros, clicks: r.clicks, views: r.views, orders: r.orders,
          salesCents: microsToMinor(r.valueMicros, currencyExponent(r.currency)),
        })),
        readDays: daysRead(read, from, to),
      }
    },
    readDays: async (_places, from, to) => daysRead((await c.account())?.read, from, to),
  }
}

export const googlePlaces = accountPlaces({
  card: { channel: 'GOOGLE', label: channelLabel('GOOGLE'), salesRule: 'google_account_rules', ordersAre: 'conversions', hasOwnShop: false },
  async account() {
    const link = await prisma.googleAccountLink.findFirst({ where: { product: 'ADS' }, select: { externalId: true } })
    if (!link) return null
    const c = await prisma.googleAdsCustomer.findFirst({
      where: { customerId: link.externalId }, select: { customerId: true, currencyCode: true, metricsReadFrom: true, metricsReadThrough: true, lastSuccessAt: true },
    })
    return { id: link.externalId, read: c && { id: c.customerId, currency: c.currencyCode, from: c.metricsReadFrom, through: c.metricsReadThrough, lastSuccessAt: c.lastSuccessAt } }
  },
  async days(customerId, from, to) {
    const rows = await prisma.googleAdsDailyMetric.groupBy({
      by: ['date', 'currencyCode'], where: { customerId, entityType: 'CAMPAIGN', date: { gte: from, lte: to } },
      _sum: { impressions: true, clicks: true, costMicros: true, conversions: true, conversionsValueMicros: true },
    })
    return rows.map((r) => ({ date: r.date, currency: r.currencyCode, views: r._sum.impressions ?? 0, clicks: r._sum.clicks ?? 0, costMicros: r._sum.costMicros ?? 0n, orders: Number(r._sum.conversions ?? 0), valueMicros: r._sum.conversionsValueMicros ?? 0n }))
  },
})

export const metaPlaces = accountPlaces({
  card: { channel: 'META', label: channelLabel('META'), salesRule: 'meta_ad_set_rules', ordersAre: 'purchases', hasOwnShop: false },
  async account() {
    const link = await prisma.metaAccountLink.findFirst({ where: { product: 'AD_ACCOUNT' }, select: { externalId: true } })
    if (!link) return null
    const a = await prisma.metaAdAccount.findFirst({
      where: { adAccountId: link.externalId }, select: { adAccountId: true, currencyCode: true, metricsReadFrom: true, metricsReadThrough: true, lastSuccessAt: true },
    })
    return { id: link.externalId, read: a && { id: a.adAccountId, currency: a.currencyCode, from: a.metricsReadFrom, through: a.metricsReadThrough, lastSuccessAt: a.lastSuccessAt } }
  },
  async days(adAccountId, from, to) {
    const rows = await prisma.metaAdsDailyMetric.groupBy({
      by: ['date', 'currencyCode'], where: { adAccountId, entityType: 'CAMPAIGN', date: { gte: from, lte: to } },
      _sum: { impressions: true, clicks: true, spendMicros: true, purchases: true, purchaseValueMicros: true },
    })
    return rows.map((r) => ({ date: r.date, currency: r.currencyCode, views: r._sum.impressions ?? 0, clicks: r._sum.clicks ?? 0, costMicros: r._sum.spendMicros ?? 0n, orders: Number(r._sum.purchases ?? 0), valueMicros: r._sum.purchaseValueMicros ?? 0n }))
  },
})
