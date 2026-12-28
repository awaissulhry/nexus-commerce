'use client'

/** eBay Offsite: only Seller Hub can make this campaign. The page says how, and looks whether it is there already. */
import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ExternalLink, Globe, Info } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink, AdsPage, ChannelMark } from '../../_frame'
import { ADS_ROOT } from '../../_frame/menu'
import { whenCap } from '../../campaigns/_manager/format'
import { CREATE } from '../_makers/MakerShell'
import { hubOf, marketFrom } from './ebay'
import { useOffsite } from './useEbay'

const STEPS: ReadonlyArray<[string, string]> = [['Open Seller Hub', 'Advertising, then “Offsite”.'], ['Set a budget a day', 'It is the only thing you can set. eBay picks the listings, the sites and the bids.'], ['Come back', 'Nexus finds it by itself. You see its cost and sales here, and change the budget here.']]
export function Offsite() {
  const market = marketFrom(useSearchParams().get('market')) || 'IT', r = useOffsite(), [asked, setAsked] = useState(false), there = r.data?.items ?? [], seen = r.data?.at ? whenCap(r.data.at) : null
  return (
    <AdsPage crumb="eBay Offsite" title="eBay Offsite" subtitle="Your listings on Google and other sites. eBay does it for you.">
      <Banner tone="info" title="You start this one at eBay" action={<Button size="sm" variant="primary" asChild><a href={`https://${hubOf(market)}`} target="_blank" rel="noreferrer">Open Seller Hub <ExternalLink size={13} aria-hidden /></a></Button>}>eBay gives each seller one Offsite campaign, and only Seller Hub can make it.</Banner>
      <div className="ads-three">{STEPS.map(([t, d], i) => <section className="ads-card" key={t}><div className="hd"><span className="ads-step" aria-hidden>{i + 1}</span><div className="t"><h3>{t}</h3><p>{d}</p></div></div></section>)}</div>
      <section className="ads-card">
        <div className="hd"><Globe size={18} aria-hidden className="ads-muted" /><div className="t"><h3>Is it there already?</h3><p aria-live="polite">{r.state === 'reading' ? 'Looking…' : r.state === 'notRead' ? 'Nexus could not look now. This does not mean “no”.' : there.length ? `Yes: ${there.map((c) => `“${c.name}”`).join(', ')}.` : `Nexus found no Offsite campaign in your eBay account${seen ? `. It read your campaigns ${seen}` : ''}.${asked ? ' A new one can take an hour to come.' : ''}`}</p></div>
          {there[0] ? <Button size="sm" variant="primary" asChild><AdsLink href={`${ADS_ROOT}/ebay/campaigns/${encodeURIComponent(there[0].id)}`}>Open it</AdsLink></Button> : <Button size="sm" heldReason={r.state === 'reading' ? 'Looking…' : null} onClick={() => { setAsked(true); r.again() }}>Look again</Button>}</div>
        <p className="ads-check"><Info size={14} aria-hidden /><span>Offsite counts a sale 30 days after a click, like the other eBay ads. <ChannelMark channel="ebay" size={13} /></span></p>
      </section>
      <div><Button asChild><AdsLink href={CREATE}>Back to “New campaign”</AdsLink></Button></div>
    </AdsPage>
  )
}
