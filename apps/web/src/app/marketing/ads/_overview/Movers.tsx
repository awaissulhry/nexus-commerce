'use client'

/** Winners and losers: products, campaigns or keywords whose sales from ads were far from a normal day. */
import { useState } from 'react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import type { AdsOverviewBy, AdsOverviewMover, AdsOverviewMovers } from '@nexus/shared/ads-overview'
import { Button, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { AdsLink, ChannelMark, marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { euro0, many, pct } from '../_parts/money/format'
import { NotRead } from '../_parts/states'
import { campaignPage } from '../_shared/campaignPage'
import { useRead } from '../rules-automation/dayparting/_data/api'
import { keywordWords } from '../campaigns/_manager/levels'
import { NEEDS_MONEY } from '../_shared/whole'
import { asked, shopsOf, type PartProps } from './parts'

const BYS = [{ value: 'products', label: 'Products' }, { value: 'campaigns', label: 'Campaigns' }, { value: 'keywords', label: 'Keywords' }], day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' })
const changeWords = (m: AdsOverviewMover) => { if (m.salesCents === undefined) return '–'; if (!m.usualCents) return 'new'; const p = ((m.salesCents - m.usualCents) / m.usualCents) * 100; return `${Math.round(p) > 0 ? '+' : Math.round(p) < 0 ? '−' : ''}${Math.abs(p) >= 1000 ? `${(Math.abs(p) / 100).toFixed(0)}×` : `${Math.abs(Math.round(p))}%`}` }
export function Movers({ where, go, blind, onProduct }: Pick<PartProps, 'where' | 'go'> & { /** This person may not see money: the server gives no answer. */ blind: boolean; onProduct: (id: string) => void }) {
  const [by, setBy] = useState<AdsOverviewBy>('products'), s = shopsOf(where), can = s.amazon || s.ebay, read = useRead<AdsOverviewMovers>(go && can && !blind ? `overview/movers?${asked(where, null, { by })}` : null), m = read.data, days = [...new Set((m?.days ?? []).map((d) => d.day))], few = m?.days.some((d) => d.before < 7)
  const name = (x: AdsOverviewMover) => (by === 'products' ? <Button variant="link" className="ads-link" onClick={() => onProduct(x.id)} title={x.name}>{x.name}</Button> : x.campaign ? <AdsLink className="ads-link" href={campaignPage(x.channel, x.campaign.id)} title={x.name}>{by === 'keywords' ? keywordWords(x.name) : x.name}</AdsLink> : <b title={x.name}>{x.name}</b>)
  const row = (x: AdsOverviewMover, up: boolean) => <li key={x.key}><ChannelMark channel={x.channel.toLowerCase()} size={15} /><span className="nm">{name(x)}<em>{by === 'keywords' && x.campaign ? `${x.campaign.name} · ` : by === 'campaigns' && x.market ? `${marketName(x.market)} · ` : ''}{x.acos == null ? 'No sale from ads' : `${many(Math.round(x.orders), 'order')}, ACoS ${pct(x.acos)}`}</em></span><span className="vl"><b>{euro0(x.salesCents, x.currency)}</b><em data-good={up ? 'yes' : 'no'} title={`A normal day: ${euro0(x.usualCents, x.currency)}`}>{changeWords(x)}</em></span></li>
  const side = (up: boolean, xs: readonly AdsOverviewMover[]) => <div><h4>{up ? <><ArrowUpRight size={14} aria-hidden /> Went up</> : <><ArrowDownRight size={14} aria-hidden /> Went down</>}</h4>{xs.length ? <ul className="ads-t-short">{xs.map((x) => row(x, up))}</ul> : <p className="ads-sub">Nothing.</p>}</div>
  return (
    <Card title="Winners and losers" sub={`Sales from ads ${days.length === 1 ? `on ${day(days[0]!)}` : 'on the newest day'}, against a normal day of the 14 before. Each channel on its own.`} right={<SegmentedControl size="sm" ariaLabel="By" value={by} onChange={(v) => setBy(v as AdsOverviewBy)} options={BYS} />}>
      {!can ? <p className="ads-sub">Google and Meta do not tell this by product or keyword.</p> : blind ? <p className="ads-sub">{NEEDS_MONEY}.</p> : read.error && !m ? <NotRead what="Winners and losers" onRetry={() => void read.again()}>The numbers above are fine.</NotRead> : !m ? <Skeleton width="100%" height={210} />
        : !m.days.length ? <p className="ads-sub">No day of the last days was read here yet.</p> : !m.up.length && !m.down.length ? <p className="ads-sub">No big change here.</p> : <div className="ads-t-updown ads-o-movers">{side(true, m.up)}{side(false, m.down)}</div>}
      <div className="ads-o-foot"><span className="ads-small ads-muted">One day says little.{few ? ' Only some of the 14 days before were read.' : ''}{by === 'products' ? ' Press a name to see its days.' : ''}</span></div>
    </Card>
  )
}
