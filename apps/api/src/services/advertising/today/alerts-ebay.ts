/**
 * The alerts of eBay, with the listings behind them: what its own watch looks for (ebay-ads-automation.service.ts
 * detectAnomalies) told line by line, and what somebody changed at eBay since Nexus last set it (detectDrift).
 *
 *   over the limit   a moving rate that eBay raised over the highest one of its campaign
 *   over what it earns   a rate higher than the listing earns before its ads (its break-even)
 *   fees jump, clicks fell   yesterday against a usual day of the week before
 *   ended            a campaign that ended, and no change of Nexus ended it
 *   changed there    a rate, a budget or an ad that is not what Nexus set last
 */
import { createHash } from 'node:crypto'
import type { AdsTodayAlertLine, AdsTodayChoice } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { detectDrift, type DriftRow } from '../../marketing/ebay-ads-automation.service.js'
import { LOOK, line, ymd, type Alert } from './alerts.js'
import { isOn, limitOf, type Limits } from './alerts-pure.js'
import { ebayMarket, money, percent, word } from './asks-pure.js'
import { placesOf } from './places.js'

const DAY = 86_400_000
const num = (v: unknown) => (v == null ? null : Number(String(v)))
type Ad = { listingId: string | null; bidPercentage: unknown }
interface Camp { id: string; name: string; marketplace: string; externalCampaignId: string; status: string; adRateStrategy: string | null; fundingModel: string; dynamicAdRatePrefs: unknown; budgetCurrency: string | null; ads: Ad[] }

/** The highest rate a person allowed for a moving rate; null: none is set. Pure. */
export function capOf(prefs: unknown): number | null { const n = num((Array.isArray(prefs) ? (prefs[0] as { adRateCapPercent?: unknown } | undefined) : null)?.adRateCapPercent); return n !== null && Number.isFinite(n) ? n : null }
/** Yesterday against a usual day: the average of the 7 days before it. Null: too little to say. Pure. */
export function feesJump(yesterday: number, before: number, times: number): { usual: number; times: number } | null { const usual = before / 7; return usual > 50 && yesterday > usual * times ? { usual: Math.round(usual), times: Math.round((yesterday / usual) * 10) / 10 } : null }
export function clicksFell(y: { views: number; clicks: number }, w: { views: number; clicks: number }, pct: number): { now: number; usual: number } | null {
  if (y.views < 500 || w.views <= 0) return null
  const now = (y.clicks / y.views) * 100, usual = (w.clicks / w.views) * 100
  return now < (usual * pct) / 100 ? { now: Math.round(now * 100) / 100, usual: Math.round(usual * 100) / 100 } : null
}

export async function ebayAlerts(limits: Limits, now: Date): Promise<Alert[]> {
  const camps = (await prisma.ebayCampaign.findMany({ where: { status: { in: ['RUNNING', 'PAUSED', 'SCHEDULED', 'ENDED'] } }, select: { id: true, name: true, marketplace: true, externalCampaignId: true, status: true, adRateStrategy: true, fundingModel: true, dynamicAdRatePrefs: true, budgetCurrency: true, endDate: true, ads: { where: { status: { notIn: ['STALE'] } }, select: { listingId: true, bidPercentage: true } } } })) as Array<Camp & { endDate: Date | null }>
  if (!camps.length) return []
  // A listing that somebody took out at eBay is in no running ad any more: its name is read all the same.
  const drift = isOn(limits, 'changed_there') ? await detectDrift() : []
  const on = camps.filter((c) => c.status === 'RUNNING'), items = [...new Set([...on.flatMap((c) => c.ads.flatMap((a) => (a.listingId ? [a.listingId] : []))), ...drift.flatMap((d) => (d.listingId ? [d.listingId] : []))])]
  const [titles, earns, places] = await Promise.all([
    prisma.ebayListingIndex.findMany({ where: { itemId: { in: items } }, select: { itemId: true, title: true } }), prisma.ebayListingEconomics.findMany({ where: { itemId: { in: items }, breakEvenAdRatePct: { not: null } }, select: { itemId: true, marketplace: true, breakEvenAdRatePct: true } }),
    placesOf({ amazon: [], ebay: camps.map((c) => c.id), items }),
  ])
  const title = new Map(titles.map((t) => [t.itemId, t.title])), earn = new Map(earns.map((e) => [`${ebayMarket(e.marketplace)}|${e.itemId}`, Number(String(e.breakEvenAdRatePct))]))
  const about = (c: Camp, listings: readonly string[] = []) => ({ channel: 'ebay' as const, market: ebayMarket(c.marketplace), currency: c.budgetCurrency ?? null, product: places.ebay(c.id, listings).product, campaigns: [{ id: c.id, name: c.name }], since: null, chart: null }), ref = (c: Camp) => ({ id: c.id, name: c.name }), out: Alert[] = []
  const rate = (lines: AdsTodayAlertLine[], held: string | null = null): AdsTodayChoice => ({ repair: 'bids_down', more: 'limit', held, lines })
  for (const c of on) {
    const cap = c.adRateStrategy === 'DYNAMIC' ? capOf(c.dynamicAdRatePrefs) : null
    if (cap !== null && isOn(limits, 'ebay_over_limit')) {
      const over = c.ads.filter((a) => a.listingId && (num(a.bidPercentage) ?? 0) > cap + 0.05)
      // eBay moves such a rate itself: a rate written by hand would be moved again, so the campaign is where it is changed.
      if (over.length) out.push({ ...about(c, over.map((a) => a.listingId!)), id: `ebay_over_limit|${c.id}`, trouble: 'ebay_over_limit', serious: true, moneyCents: null, facts: { n: over.length, limit: cap, most: Math.max(...over.map((a) => num(a.bidPercentage)!)) }, choices: [{ ...LOOK, more: 'limit', lines: over.map((a) => line(a.listingId!, title.get(a.listingId!) ?? a.listingId!, ref(c), percent(num(a.bidPercentage)), percent(cap), percent(cap))) }] })
    }
    if (c.fundingModel === 'COST_PER_SALE' && c.adRateStrategy !== 'DYNAMIC' && isOn(limits, 'ebay_over_earn')) {
      const short = ebayMarket(c.marketplace), bad = c.ads.flatMap((a) => { const be = earn.get(`${short}|${a.listingId}`), r = num(a.bidPercentage); return a.listingId && r !== null && be !== undefined && r > be + 0.05 ? [{ id: a.listingId, r, be }] : [] })
      if (bad.length) out.push({ ...about(c, bad.map((b) => b.id)), id: `ebay_over_earn|${c.id}`, trouble: 'ebay_over_earn', serious: true, moneyCents: null, facts: { n: bad.length, worst: Math.round(Math.max(...bad.map((b) => b.r - b.be)) * 10) / 10 }, choices: [rate(bad.sort((a, b) => b.r - b.be - (a.r - a.be)).map((b) => line(b.id, title.get(b.id) ?? b.id, ref(c), percent(b.r), percent(Math.max(2, Math.floor(b.be * 10) / 10)), percent(b.be)))), LOOK] })
    }
  }
  if (isOn(limits, 'ebay_ended')) {
    const gone = camps.filter((c) => c.status === 'ENDED' && c.endDate && c.endDate.getTime() >= now.getTime() - limitOf(limits, 'ebay_ended') * DAY && c.endDate <= now)
    const ours = new Set((await prisma.campaignAction.findMany({ where: { channel: 'EBAY', actionType: 'end_campaign', entityId: { in: gone.map((c) => c.externalCampaignId) } }, select: { entityId: true } })).map((a) => a.entityId))
    for (const c of gone) if (!ours.has(c.externalCampaignId)) out.push({ ...about(c), id: `ebay_ended|${c.id}`, trouble: 'ebay_ended', serious: false, moneyCents: null, since: c.endDate!.toISOString(), facts: { day: ymd(c.endDate!) }, choices: [LOOK] })
  }
  out.push(...await yesterdayAlerts(limits, now), ...driftAlerts(drift, title, (id, listing) => { const c = camps.find((x) => x.id === id); return c ? about(c, listing ? [listing] : []) : null }))
  return out
}

/** Yesterday beside the week before, for each market with its own money. */
async function yesterdayAlerts(limits: Limits, now: Date): Promise<Alert[]> {
  const y = new Date(`${ymd(new Date(now.getTime() - DAY))}T00:00:00Z`), from = new Date(y.getTime() - 13 * DAY)
  const rows = await prisma.ebayAdsDailyPerformance.groupBy({ by: ['marketplace', 'currency', 'date'], where: { entityType: 'CAMPAIGN', date: { gte: from, lte: y } }, _sum: { adFeesCents: true, clicks: true, impressions: true } }), out: Alert[] = []
  for (const key of new Set(rows.map((r) => `${r.marketplace}|${r.currency}`))) {
    const mine = rows.filter((r) => `${r.marketplace}|${r.currency}` === key), at = (d: Date) => mine.find((r) => r.date.getTime() === d.getTime()), week = mine.filter((r) => r.date < y && r.date.getTime() >= y.getTime() - 7 * DAY), last = at(y)
    if (!last) continue
    const sum = (list: typeof mine, of: 'adFeesCents' | 'clicks' | 'impressions') => list.reduce((n, r) => n + (r._sum[of] ?? 0), 0), days = Array.from({ length: 14 }, (_, i) => new Date(from.getTime() + i * DAY)), [marketplace, currency] = key.split('|') as [string, string]
    const base = { channel: 'ebay' as const, market: ebayMarket(marketplace), currency, product: null, campaigns: [], since: y.toISOString() }, jump = isOn(limits, 'ebay_fees_jump') ? feesJump(sum([last], 'adFeesCents'), sum(week, 'adFeesCents'), limitOf(limits, 'ebay_fees_jump')) : null
    if (jump) out.push({ ...base, id: `ebay_fees_jump|${marketplace}|${ymd(y)}`, trouble: 'ebay_fees_jump', serious: true, moneyCents: sum([last], 'adFeesCents') - jump.usual, facts: { fees: sum([last], 'adFeesCents'), usual: jump.usual, times: jump.times }, chart: { what: 'fees', days: days.map(ymd), values: days.map((d) => at(d)?._sum.adFeesCents ?? 0), limit: null }, choices: [LOOK] })
    const fell = isOn(limits, 'ebay_clicks_fell') ? clicksFell({ views: sum([last], 'impressions'), clicks: sum([last], 'clicks') }, { views: sum(week, 'impressions'), clicks: sum(week, 'clicks') }, limitOf(limits, 'ebay_clicks_fell')) : null
    if (fell) out.push({ ...base, id: `ebay_clicks_fell|${marketplace}|${ymd(y)}`, trouble: 'ebay_clicks_fell', serious: false, moneyCents: null, facts: { now: fell.now, usual: fell.usual, clicks: sum([last], 'clicks'), usualClicks: Math.round(sum(week, 'clicks') / 7) }, chart: { what: 'clicks', days: days.map(ymd), values: days.map((d) => at(d)?._sum.clicks ?? 0), limit: null }, choices: [LOOK] })
  }
  return out
}

/** The same changes give the same name: one more campaign, or another number, is a new alert, also when the old one is on quiet for good. */
const sameThings = (of: string[]) => createHash('sha1').update(of.sort().join('\n')).digest('hex').slice(0, 10)
/** What is not the same at eBay: one alert for each market and kind of change, a line for each campaign or listing. */
export function driftAlerts(rows: readonly DriftRow[], title: ReadonlyMap<string, string>, about: (campaignId: string, listingId: string | null) => Pick<Alert, 'channel' | 'market' | 'currency' | 'product' | 'campaigns' | 'since' | 'chart'> | null): Alert[] {
  const by = new Map<string, Array<{ r: DriftRow; a: NonNullable<ReturnType<typeof about>> }>>()
  for (const r of rows) { const a = about(r.campaignId, r.listingId ?? null); if (a) { const k = `${r.kind}|${a.market}|${a.currency}`; by.set(k, [...(by.get(k) ?? []), { r, a }]) } }
  return [...by].map(([key, list]): Alert => {
    const { r: d, a } = list[0]!, one = list.every((x) => x.a.product?.id === a.product?.id) ? a.product : null, campaigns = [...new Map(list.map((x) => [x.r.campaignId, x.a.campaigns[0]!])).values()]
    const value = (v: number | null) => (v === null ? word('gone') : d.kind === 'budget' ? money(v) : d.kind === 'ad_removed' ? word('ad') : percent(v)), name = (r: DriftRow) => (r.listingId ? title.get(r.listingId) ?? r.listingId : r.campaignName)
    const of = (back: boolean) => list.map(({ r, a: x }) => line(`${r.campaignId}|${r.kind}|${r.listingId ?? ''}`, name(r), x.campaigns[0] ?? null, value(r.ebayValue), value(back ? r.nexusValue : r.ebayValue)))
    return { ...a, product: one, campaigns, id: `changed_there|${key}|${sameThings(list.map((x) => `${x.r.campaignId}|${x.r.listingId}|${x.r.nexusValue}|${x.r.ebayValue}`))}`, trouble: 'changed_there', serious: false, moneyCents: null, since: list.map((x) => x.r.setAt).sort()[0] ?? null, facts: { kind: d.kind, n: list.length, nexus: d.nexusValue, ebay: d.ebayValue, about: list.length === 1 ? name(d) : null }, choices: [{ repair: 'drift_back', more: null, held: null, lines: of(true) }, { repair: 'drift_keep', more: null, held: null, lines: of(false) }] }
  })
}
