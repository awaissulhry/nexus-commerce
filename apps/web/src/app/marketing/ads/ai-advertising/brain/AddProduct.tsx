'use client'

/** A product comes to the Brain (it starts with Watch), or leaves it. */
import { useState } from 'react'
import type { AdsManagerChoices } from '@nexus/shared/ads-manager'
import type { AdsBrainProduct } from '@nexus/shared/ads-brain'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Input, RadioCard, Skeleton } from '@/design-system/primitives'
import { marketName, type Where } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { waitWords } from '../../_parts/stopTime'
import { plural } from '../../_today/values'
import { useRead } from '../../campaigns/_manager/read'
import { enroll, leave } from './brainApi'
import { placeOf } from './brainWords'
import type { BrainActs } from './useBrainActs'

const SHOWN = 40
export function AddProduct({ where, have, t, onClose }: { where: Where; have: readonly AdsBrainProduct[]; t: BrainActs; onClose: () => void }) {
  const markets = where.places.filter((p) => p.channel === 'AMAZON' && p.market && p.hasAds).map((p) => p.market!), [market, setMarket] = useState(markets[0] ?? 'IT'), [find, setFind] = useState(''), [at, setAt] = useState<string | null>(null), read = useRead<AdsManagerChoices>('/advertising/manager/choices?channels=amazon')
  const all = (read.data?.products ?? []).filter((p) => !have.some((h) => h.enrolled && h.productId === p.id && h.market === market)), said = find.trim().toLowerCase(), found = all.filter((p) => `${p.name} ${p.sku}`.toLowerCase().includes(said)), pick = all.find((p) => p.id === at) ?? null
  const go = () => { const row = { id: `add:${pick!.id}:${market}`, name: placeOf({ name: pick!.name, market }), productId: pick!.id, market }; onClose(); void t.run('add', [row], () => enroll([row])) }
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title="Let the Brain look at a product" subtitle="It starts with Watch: it writes down what it would do and changes nothing." footer={<><span className="ads-sub">It needs about 14 days of clicks before its ideas are good.</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={pick ? null : 'Choose a product first'} onClick={go}>Start with Watch</Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-two"><Field label="Market"><Listbox width="100%" ariaLabel="Market" value={market} onChange={(m) => { setMarket(m); setAt(null) }} options={markets.map((m) => ({ value: m, label: marketName(m) }))} /></Field><Field label="Product"><Input placeholder="Search a product" value={find} onChange={(e) => setFind(e.target.value)} /></Field></div>
        {read.error && !read.data ? <NotRead what="Your products" onRetry={() => read.again()}>{read.error}</NotRead> : !read.data ? <Skeleton height={280} /> : !found.length ? <p className="ads-sub">{all.length ? 'No product fits.' : 'Every product is with the Brain here.'}</p>
          : <><div className="ads-i-picks">{found.slice(0, SHOWN).map((p) => <div key={p.id} className="ads-i-pick"><span className="ads-two-line ads-grow ads-i-long"><b>{p.name}</b><em>{p.sku}, {p.campaigns ? plural(p.campaigns, 'campaign') : 'no campaign'} in all markets</em></span><Button size="sm" variant={at === p.id ? 'tonal' : 'secondary'} aria-pressed={at === p.id} onClick={() => setAt(p.id)}>{at === p.id ? 'Chosen' : 'Choose'}</Button></div>)}</div>{found.length > SHOWN && <p className="ads-sub">The first {SHOWN} of {found.length}. Write a word to find another one.</p>}</>}
      </div>
    </Modal>
  )
}

export function Leave({ p, t, onClose }: { p: AdsBrainProduct; t: BrainActs; onClose: () => void }) {
  const [bids, setBids] = useState<'give-back' | 'shadow'>('give-back'), row = { id: `away:${p.id}`, name: placeOf(p), productId: p.productId, market: p.market }
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title={`Take “${p.name}” away from the Brain?`} subtitle={`${marketName(p.market)}. You can stop it for ${waitWords()}, and add the product again at any time.`} footer={<><Button onClick={onClose}>Keep it</Button><span className="ads-grow" /><Button variant="danger" onClick={() => { onClose(); void t.run('away', [row], () => leave([row], bids)) }}>Take it away</Button></>}>
      <div className="ads-col ads-gap">
        {p.live > 0 && <div className="ads-two" role="radiogroup" aria-label="Bids"><RadioCard name="leave" checked={bids === 'give-back'} selected={bids === 'give-back'} onChange={() => setBids('give-back')} title="Bids of before" description={`${plural(p.live, 'campaign')}: bids and places go back to what they were before the Brain set them. This goes to Amazon.`} /><RadioCard name="leave" checked={bids === 'shadow'} selected={bids === 'shadow'} onChange={() => setBids('shadow')} title="Bids as they are now" description="Nothing goes to Amazon. Your rules and plans go on from these bids." /></div>}
        <Banner tone="info" title="What happens">Every part stops. Its open questions go away. A campaign that the Brain itself paused is switched on again. Your locks stay.</Banner>
      </div>
    </Modal>
  )
}
