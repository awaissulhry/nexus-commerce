/**
 * GET /advertising/overview/flags — the days on which somebody changed something, for the flags on the chart. Counted by the database
 * over the whole time, so a busy day never hides an older one. Bids, places and the plans by the hour are left out: they move all day.
 */
import type { AdsOverviewFlag, AdsOverviewFlags } from '@nexus/shared/ads-overview'
import { read } from '../manager/run.js'
import { rawMarkets } from '../manager/scope.js'
import { chosenPlaces, windowOf, type ChoiceQuery, type WindowQuery } from '../places/places.service.js'
import { ADS_CLOCK } from './clock.js'

const FIRST = 4
/** What the plans, the bid engine and the budget plans move by themselves, some of it every hour. */
const ROUTINE = ['bid', 'defaultBid', 'placementBidding', 'PLACEMENT_TOP', 'PLACEMENT_REST_OF_SEARCH', 'PLACEMENT_PRODUCT_PAGE'], PLANS = ['automation:rank-%', 'automation:budget-schedule-%'], EBAY_ROUTINE = ['bulk_update_keywords']
const EBAY_FIELD: Record<string, string> = { set_campaign_budget: 'dailyBudget', pause_campaign: 'status', resume_campaign: 'status', end_campaign: 'status', update_campaign_identification: 'name', bulk_update_ad_rates: 'rate', update_ad_rate_strategy: 'rate', bulk_create_ads: 'listings', bulk_delete_ads: 'listings', create_campaign: 'new', clone_campaign: 'new' }
interface Row { day: string; channel: string; field: string; before: string | null; after: string | null; name: string | null; market: string; n: number; people: number }

/** `hidden`: this person may not see what the ads cost, so a budget shows no amount. */
export async function overviewFlags(q: WindowQuery & ChoiceQuery, hidden = false): Promise<AdsOverviewFlags> {
  const { window } = windowOf(q), { places } = await chosenPlaces(q), of = (channel: string) => places.filter((p) => p.channel === channel).flatMap((p) => rawMarkets(channel, p.market)), amazon = of('AMAZON'), ebay = of('EBAY')
  if (!amazon.length && !ebay.length) return { days: [] }
  // The times are kept without a zone, in UTC. The day is the one of the business.
  const rows = await read<Row>(`WITH span AS (SELECT ($1::date::timestamp AT TIME ZONE '${ADS_CLOCK}') AT TIME ZONE 'UTC' AS a, (($2::date + 1)::timestamp AT TIME ZONE '${ADS_CLOCK}') AT TIME ZONE 'UTC' AS b),
    line AS (
      SELECT h."changedAt" AS at, 'AMAZON' AS channel, h.field, h."oldValue" AS before, h."newValue" AS after, c.name, c.marketplace AS market, h."changedBy" LIKE 'user:%' AS person
        FROM "CampaignBidHistory" h JOIN "Campaign" c ON c.id = COALESCE(h."campaignId", h."entityId"), span
        WHERE h."changedAt" >= span.a AND h."changedAt" < span.b AND NOT (h.field = ANY($3::text[])) AND NOT (h."changedBy" LIKE ANY($4::text[])) AND c.marketplace = ANY($5::text[])
      UNION ALL
      SELECT a."createdAt", 'EBAY', a."actionType", NULL, NULL, c.name, c.marketplace, COALESCE(a."userId", '') NOT LIKE 'automation%'
        FROM "CampaignAction" a JOIN "EbayCampaign" c ON c."externalCampaignId" = a."entityId", span
        WHERE a.channel = 'EBAY' AND a."createdAt" >= span.a AND a."createdAt" < span.b AND NOT (a."actionType" = ANY($6::text[])) AND c.marketplace = ANY($7::text[])),
    ranked AS (SELECT *, ((at AT TIME ZONE 'UTC') AT TIME ZONE '${ADS_CLOCK}')::date AS day FROM line)
    SELECT day::text, channel, field, before, after, name, market, n::int, people::int FROM (
      SELECT *, COUNT(*) OVER (PARTITION BY day) AS n, COUNT(*) FILTER (WHERE person) OVER (PARTITION BY day) AS people, ROW_NUMBER() OVER (PARTITION BY day ORDER BY person DESC, at DESC) AS place FROM ranked) r
    WHERE place <= ${FIRST} ORDER BY day, place`, [window.from, window.to, ROUTINE, PLANS, amazon, EBAY_ROUTINE, ebay])
  const currencyOf = new Map(places.flatMap((p) => rawMarkets(p.channel, p.market).map((raw) => [`${p.channel}|${raw}`, p.currency] as const))), days = new Map<string, AdsOverviewFlag>()
  for (const r of rows) {
    const d = days.get(r.day) ?? { date: r.day, n: r.n, byPerson: r.people, first: [] }
    d.first.push({ channel: r.channel, field: r.channel === 'EBAY' ? EBAY_FIELD[r.field] ?? 'other' : r.field, ...(hidden && r.field !== 'status' ? { before: null, after: null } : { before: r.before, after: r.after }), name: r.name, currency: currencyOf.get(`${r.channel}|${r.market}`) ?? null }); days.set(r.day, d)
  }
  return { days: [...days.values()] }
}
