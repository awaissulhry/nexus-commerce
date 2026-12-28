/** The ready rules of eBay, one card each: a press opens the maker with the whole rule in it. One that Nexus cannot do yet says so. */
import { ArrowRight } from 'lucide-react'
import { Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Card } from '../../_parts/Card'
import { ebayRuleHref, READY } from './ebay'

export function EbayReady({ held }: { held: string | null }) {
  return (
    <Card title="Ready rules for eBay" sub="Press one. You see the whole rule before it is saved, and it asks you first.">
      <div className="ads-b-ready">
        {READY.map((r) => { const words = <span><b>{r.title}</b><em>{r.says}</em></span>; return r.template && !held ? <AdsLink key={r.id} href={ebayRuleHref(r.template)}>{words}<ArrowRight size={14} aria-hidden /></AdsLink> : <div key={r.id}>{words}{!r.template && <Tag>Planned</Tag>}</div> })}
      </div>
      {held && <p className="ads-sub">{held}.</p>}
    </Card>
  )
}
