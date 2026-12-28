'use client'

/** Where the ads stood at Amazon, and what is not set up yet. */
import { ArrowRight, Check, CircleAlert } from 'lucide-react'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import type { AdsOverviewGap, AdsOverviewGapId, AdsOverviewGaps, AdsOverviewStands } from '@nexus/shared/ads-overview'
import { BarList } from '@/design-system/charts/bar-list'
import { Button, Skeleton } from '@/design-system/primitives'
import { AdsLink, ChannelMark } from '../_frame'
import { Card } from '../_parts/Card'
import { euro0, int, many, pct } from '../_parts/money/format'
import { NEEDS_MONEY } from '../_shared/whole'
import { NotRead } from '../_parts/states'
import { useRead, type Read } from '../rules-automation/dayparting/_data/api'
import { gapShut } from './_model/gaps'
import { asked, shopsOf, type PartProps } from './parts'
import { leavesWords, limitsFrom } from '../_shared/leaves'
import '../_today/today.css'

const PLACE = { top: 'Top of search', rest: 'Rest of search', page: 'Product pages' } as const
export function Stands({ where, days, go }: Pick<PartProps, 'where' | 'days' | 'go'>) {
  const s = shopsOf(where), read = useRead<AdsOverviewStands>(go && s.amazon ? `overview/places?${asked(where, days)}` : null), currency = read.data?.places[0]?.currency ?? null, mine = (read.data?.places ?? []).filter((p) => p.currency === currency), blind = mine.some((p) => p.spendCents === undefined), sum = mine.reduce((a, p) => a + (p.spendCents ?? 0), 0), sold = mine.filter((p) => p.acos != null), worst = [...sold].sort((a, b) => b.acos! - a.acos!)[0], best = [...sold].sort((a, b) => a.acos! - b.acos!)[0], far = worst && best && worst !== best && worst.acos! >= best.acos! * 1.5
  return (
    <Card title="Where your ads stand" sub={`${blind ? 'Clicks' : 'Cost and ACoS'} by place on Amazon. eBay does not tell it.`} right={s.amazon ? <AdsLink className="ads-link ads-small" href="/marketing/ads/rules-automation/placement">Change places <ArrowRight size={12} aria-hidden style={{ display: 'inline', verticalAlign: '-1px' }} /></AdsLink> : undefined}>
      {!s.amazon ? <div className="ads-col" style={{ gap: 10 }}><p className="ads-sub">{s.ebay ? 'eBay does' : 'Google and Meta do'} not tell where an ad was shown.</p><div><Button size="sm" onClick={() => where.set({ channels: null, markets: null, places: null })}>Show Amazon too</Button></div></div>
        : read.error && !read.data ? <NotRead what="The places" onRetry={() => void read.again()}>The numbers above are fine.</NotRead> : !read.data ? <Skeleton width="100%" height={130} /> : !mine.length ? <p className="ads-sub">Amazon told no place in these days.</p> : <>
          {blind ? <><BarList label="Clicks by place" format={int} items={mine.map((p) => ({ id: p.place, label: PLACE[p.place], value: p.clicks, tone: 'cat-1' as const }))} /><p className="ads-small ads-sub">{NEEDS_MONEY}: the cost and the ACoS are hidden from you.</p></>
          : <BarList label="Ads cost by place" format={(v) => euro0(v * 100, currency)} items={mine.map((p) => ({ id: p.place, label: PLACE[p.place], sub: p.acos == null ? 'No sale' : `ACoS ${pct(p.acos)}`, value: (p.spendCents ?? 0) / 100, valueText: `${euro0(p.spendCents, currency)} · ${pct(((p.spendCents ?? 0) / Math.max(1, sum)) * 100)}`, tone: far && p === worst ? 'warning' as const : 'cat-1' as const }))} />}
          {read.data.places.length > mine.length && <p className="ads-small ads-sub">Only the places paid in {currency}. The other money: on the page Placements.</p>}
          {far && <p className="ads-check warn"><CircleAlert size={15} aria-hidden /><span><b>{PLACE[worst.place]} costs {(worst.acos! / best.acos!).toFixed(1)} times as much for a sale</b> as {PLACE[best.place].toLowerCase()}. <AdsLink className="ads-link" href="/marketing/ads/rules-automation/placement">Look at the campaigns</AdsLink></span></p>}</>}
    </Card>
  )
}

export const GAP: Readonly<Record<AdsOverviewGapId, { title: (n: number) => string; text: string; verb: (n: number) => string }>> = {
  no_ad: { title: (n) => many(n, 'eBay listing without an ad', 'eBay listings without an ad').replace(/^\S+ /, ''), text: 'For sale, but nobody pays to show them. You pay only when one sells.', verb: (n) => `Start ads for ${n}…` },
  cost: { title: (n) => (n === 1 ? 'product cost is missing' : 'product costs are missing'), text: 'Without the cost Nexus cannot know if an ad earns, and no rule changes these alone.', verb: () => 'Enter costs…' },
  match: { title: (n) => (n === 1 ? 'eBay listing not linked to a product' : 'eBay listings not linked to a product'), text: 'Their sales are missing in “Products”.', verb: () => 'Link them…' },
  rules: { title: (n) => (n === 1 ? 'campaign that no rule watches' : 'campaigns that no rule watches'), text: 'Nobody sets their bids or rates.', verb: () => 'Choose rules…' },
}
const names = (g: AdsOverviewGap) => (g.names.length ? `Like ${g.names.slice(0, 2).map((n) => `“${n}”`).join(' and ')}.` : '')
export function Gaps({ where, gaps, put, held }: Pick<PartProps, 'where' | 'put'> & { gaps: Read<AdsOverviewGaps>; held: string | null }) {
  const s = shopsOf(where), d = gaps.data, margins = usePermission(FIELDS.financialsMarginsView), open = (d?.gaps ?? []).filter((g) => g.amazon + g.ebay > 0), rate = d?.rates
  return (
    <Card title="Not set up yet" sub="Money you do not earn, or things Nexus cannot know.">
      {!s.amazon && !s.ebay ? <p className="ads-check ok"><Check size={15} aria-hidden /><span>Nothing to set up here: Nexus only reads Google and Meta.</span></p> : gaps.error && !d ? <NotRead what="What is not set up" onRetry={() => void gaps.again()}>This does not mean that all is set up.</NotRead> : !d ? <Skeleton width="100%" height={170} /> : <>
        {open.length > 0 ? <ul className="ads-t-short words">{open.map((g) => { const n = g.amazon + g.ebay; return <li key={g.id}><span className="big">{n}</span><ChannelMark channel={g.ebay ? 'ebay' : 'amazon'} size={15} /><span className="nm"><b>{GAP[g.id].title(n)}</b><em>{GAP[g.id].text} {names(g)}{g.amazon > 0 && g.ebay > 0 ? ` ${g.amazon} on Amazon, ${g.ebay} on eBay.` : ''}</em></span><Button size="sm" heldReason={gapShut(g.id, margins) ?? held} onClick={() => put({ win: `gap-${g.id}` })}>{GAP[g.id].verb(n)}</Button></li> })}</ul>
          : <p className="ads-check ok"><Check size={15} aria-hidden /><span>All is set up: each product has a cost, each listing belongs to a product, and each campaign is watched.</span></p>}
        {rate && (rate.over ? <p className="ads-check warn"><CircleAlert size={15} aria-hidden /><span><b>{rate.over === 1 ? '1 eBay rate is' : `${rate.over} eBay rates are`} over what the listing leaves for ads.</b> {rate.worst && (rate.worst.ratePct === undefined || rate.worst.earnsPct === undefined ? `Like “${rate.worst.name}”. ` : `“${rate.worst.name}”: rate ${pct(rate.worst.ratePct, 1)}. ${leavesWords(limitsFrom(rate.worst.earnsPct, rate.worst.earnsTax)!)} `)}<AdsLink className="ads-link" href="/marketing/ads/campaigns?chs=ebay&level=ads">Look at the rates</AdsLink></span></p>
          : <p className="ads-check ok"><Check size={15} aria-hidden /><span>No eBay rate is over what its listing leaves for ads.{rate.highest?.earnsPct != null && ` The highest is ${pct(rate.highest.ratePct, 1)}. ${leavesWords(limitsFrom(rate.highest.earnsPct, rate.highest.earnsTax)!)}`}</span></p>)}
      </>}
    </Card>
  )
}
