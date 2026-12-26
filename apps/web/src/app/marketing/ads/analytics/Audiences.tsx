'use client'

/** Analytics › Audiences: what works today without Amazon Marketing Cloud, and what opens with it. Nothing here runs or costs money. */
import { useState } from 'react'
import { Ban, Boxes, ExternalLink, KeyRound, PackageSearch, Radar, Route as Path, ShoppingCart, Swords, Users } from 'lucide-react'
import type { AdsMarketAnswer } from '@nexus/shared/ads-insight'
import { Banner, Modal } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { IconTile, SetRow } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { Table } from '../_parts/Table'
import { useRead, type Read } from '../campaigns/_manager/read'
import { adTypeMix, adTypeMixSentence, type CampaignTypeRow } from './adTypeMix'
import { partOf, partWords, together } from './marketWords'

const ADS = '/marketing/ads', AMC = 'https://advertising.amazon.com/solutions/products/amazon-marketing-cloud', LIMIT = 500
const GROUPS = [['Looked, did not buy', 'Opened your page in the last 30 days', Users], ['Left it in the cart', 'Put it in the cart in 14 days, did not pay', ShoppingCart], ['Bought before', 'Good for a second product, 90 days', Boxes], ['Like your best buyers', 'New people who are like them', Users], ['Looked at others', 'People on the pages of products like yours', PackageSearch], ['Do not show to', 'Bought in the last 30 days: saves money', Ban]] as const
const Open = ({ href }: { href: string }) => <Button size="sm" asChild><AdsLink href={href}>Open</AdsLink></Button>

export function Audiences({ market }: { market: Read<AdsMarketAnswer> }) {
  const [need, setNeed] = useState(false), camps = useRead<{ items?: CampaignTypeRow[] }>(`/advertising/campaigns?limit=${LIMIT}`), planned = <Tag>Planned</Tag>
  const items = camps.data?.items ?? null, live = items?.filter((c) => (c.status ?? '').toUpperCase() !== 'ARCHIVED') ?? null, mix = items ? adTypeMix(items) : null, wide = mix ? mix.brands.total + mix.display.total + mix.tv.total : null
  const now = market.data ? together(market.data.markets.map((m) => m.weeks.at(-1)?.steps ?? [])) : null, seen = partOf(now?.[0])
  return (
    <>
      {need && <Modal open size="md" initialFocus="dialog" onClose={() => setNeed(false)} title="What you need for groups of people" subtitle="Three steps. Two of them are at Amazon." footer={<><span className="ads-sub">Opens in a new tab</span><span className="ads-grow" /><Button onClick={() => setNeed(false)}>Close</Button><Button variant="primary" onClick={() => window.open(AMC, '_blank', 'noopener')}><ExternalLink size={14} aria-hidden /> Open the page of Amazon</Button></>}>
        <div className="ads-col ads-gap"><Table narrow label="Steps" columns={['Step', 'Who does it', 'State']} widths={['56%', '24%', '20%']} rows={[['Ask Amazon for an AMC account', 'You, at Amazon', 'Not known here'], ['Amazon opens it (days, not minutes)', 'Amazon', 'Waits'], ['Nexus reads it and makes the groups', 'Nexus', 'Planned']].map((r) => ({ id: r[0]!, cells: [<b key="b">{r[0]}</b>, r[1], <Tag key="t">{r[2]}</Tag>] }))} />
          <p className="ads-sub">On 20 August 2026 Nexus asked Amazon: your login was accepted, and there was no AMC account behind it. Ads outside Amazon (DSP) need one more account, and there was none either. Nexus never spends money there by itself.</p>
          {mix && <p className="ads-sub">AMC compares kinds of ads with each other. {adTypeMixSentence(mix, items!.length >= LIMIT ? LIMIT : undefined).facts}</p>}</div></Modal>}
      <Banner tone="info" title="Amazon must open this first" action={<Button size="sm" onClick={() => setNeed(true)}>What do I need?</Button>}>Groups of people come from Amazon Marketing Cloud (AMC). Your account did not have it when Nexus asked last. Here you see what works today without it, and what opens later.</Banner>
      <div className="ads-i-split">
        <Card title="Works today" sub="From the reports that Amazon already sends"><div>
          <SetRow icon={<Users size={16} />} title="New buyers of your brand" sub="Did not buy from you in the last 12 months"><Open href={`${ADS}/reporting?tab=brand`} /></SetRow>
          <SetRow icon={<Radar size={16} />} title="Your part of each search" sub="Seen, clicked, in the cart, bought"><b>{market.error && !market.data ? 'Not read' : market.data ? partWords(seen) : '…'}</b><Open href={`${ADS}/analytics`} /></SetRow>
          <SetRow icon={<Swords size={16} />} title="Sales that only came from ads" sub="Worked out from two guesses of yours, not measured"><Open href={`${ADS}/reporting/campaign?model=1`} /></SetRow>
          <SetRow icon={<Boxes size={16} />} title="Brand and display campaigns" sub="These ads can use groups later"><b>{camps.error && !items ? 'Not read' : live ? `${wide} of ${live.length}${items!.length >= LIMIT ? ', the first 500' : ''}` : '…'}</b><Open href={`${ADS}/campaigns?type=sb,sd`} /></SetRow>
        </div></Card>
        <Card title="Opens with AMC" sub="Nothing here runs or costs money now"><div>
          <SetRow icon={<Path size={16} />} tone="neutral" title="The way to an order" sub="Which ads a buyer saw before the order">{planned}</SetRow>
          <SetRow icon={<Users size={16} />} tone="neutral" title="Your own groups" sub="Make a group of people and give it to an ad">{planned}</SetRow>
          <SetRow icon={<ExternalLink size={16} />} tone="neutral" title="Ads outside Amazon (DSP)" sub="Needs a second account at Amazon">{planned}</SetRow>
          <SetRow icon={<KeyRound size={16} />} title="What you need" sub="An AMC account. Amazon gives it when you ask."><Button size="sm" onClick={() => setNeed(true)}>Ask Amazon…</Button></SetRow>
        </div></Card>
      </div>
      <Card title="Six groups you can make later" sub="The buttons open when Amazon opens AMC for you." right={planned}>
        <div className="ads-i-groups">{GROUPS.map(([n, s, I]) => <div key={n} className="ads-i-grp"><IconTile tone="neutral"><I size={16} /></IconTile><span className="ads-two-line"><b>{n}</b><em>{s}</em></span><span className="ads-small ads-sub">Not known yet</span><Button size="sm" heldReason="Opens when Amazon has opened AMC for you">Make</Button></div>)}</div>
      </Card>
    </>
  )
}
