'use client'

/** Add listings to a campaign of eBay: find them or paste their numbers, give them a rate, and see which rate loses money. */
import { useMemo, useState } from 'react'
import { Check, Plus, Search, Trash2, X } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { limitsFrom, losesWords } from '../../../_shared/leaves'
import { Banner, Field, Modal, Thumbnail, ToolbarButton } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Input, SegmentedControl, Textarea } from '@/design-system/primitives'
import { PercentStepper } from '../../../_parts/PercentStepper'
import { isTest, type Step } from '../../_manager/changes'
import { listingGroups, type EbayListing, type WireListings } from '../../_manager/ebayListings'
import { count, money } from '../../_manager/format'
import { Go, GoesTo, NotRead, Reading } from '../../_manager/parts'
import { useRead } from '../../_manager/read'
import type { Outcome } from '../../_manager/send'
import { BlindReason, losesSaid, Unknown, promoteStep } from '../../_manager/windows/EbayWindows'
import { DoneFoot, Results, outcomeWords, useFlow } from '../../_manager/windows/flow'
import { marketplaceOf } from '../listings'
import { BoxesOf, useBoxes } from '../../../_parts/boxes'

interface Pick_ { id: string; name: string; imageUrl: string | null; losesOver: number | null | undefined; losesOverTax?: AdsTaxPair; noRate?: true; priceCents: number | null; currency: string }
const pickOf = (l: EbayListing): Pick_ => ({ id: l.itemId, name: l.title, imageUrl: l.imageUrl, losesOver: l.losesOver, losesOverTax: l.losesOverTax, noRate: l.noRate, priceCents: l.priceCents, currency: l.currency })
const MOST = 60

export function AddListingsWindow({ line, onClose, onChanged }: { line: AdsManagerCampaignLine; onClose: () => void; onChanged: (o: readonly Outcome[]) => void }) {
  const boxes = useBoxes(), flow = useFlow(onChanged, isTest(line)), general = line.kind === 'ebay_general', shopRate = line.settings?.rateBy === 'shop', marketplace = marketplaceOf(line.market)
  const read = useRead<WireListings>(`/ebay-ads/products?${new URLSearchParams({ marketplace })}`), [q, setQ] = useState(''), [from, setFrom] = useState<'find' | 'type'>('find'), [typed, setTyped] = useState(''), [list, setList] = useState<Pick_[]>([]), [rate, setRate] = useState(line.settings?.ratePct ?? 8), [why, setWhy] = useState('')
  const all = useMemo(() => (read.data ? listingGroups(read.data, new Map()).flatMap((g) => g.listings).filter((l) => l.market === line.market) : null), [read.data, line.market])
  const found = useMemo(() => { const w = q.trim().toLowerCase(); return (all ?? []).filter((l) => !w || l.title.toLowerCase().includes(w) || l.itemId.includes(w)) }, [all, q])
  const inIt = (l: EbayListing) => l.runs.some((r) => r.id === line.id), other = (l: EbayListing) => (general ? l.runs.find((r) => r.general && r.id !== line.id) : undefined), has = (id: string) => list.some((x) => x.id === id), add = (more: Pick_[]) => setList((x) => [...x, ...more.filter((m) => !x.some((y) => y.id === m.id))])
  const numbers = [...new Set(typed.split(/[\s,;]+/).filter((x) => /^\d{9,15}$/.test(x)))], cap = shopRate ? null : rate, over = general && cap != null ? list.filter((l) => l.losesOver != null && cap > l.losesOver) : []
  const steps = list.map((l): Step => { const s = promoteStep({ key: l.id, id: l.id, name: l.name, channel: 'EBAY' }, { id: line.id, name: line.name, marketplace }, rate, why); if (general && !shopRate) return s; const { defaultRatePct: _rate, ...body } = s.req.body; return { ...s, next: line.name, req: { ...s.req, body } } })
  const done = flow.phase === 'done', test = isTest(line)
  return (
    <BoxesOf boxes={boxes}><Modal className="am-win" open onClose={onClose} size="xl" title={done ? outcomeWords(flow.outcomes) : 'Add listings'} subtitle={done ? undefined : `To ${line.name}. ${general ? 'You pay the rate only when the ad brings a sale.' : 'You pay for each click.'}`}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <><GoesTo to={test ? 'Nexus' : 'eBay'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={flow.phase === 'sending'} heldReason={boxes.why ? boxes.why : !list.length ? 'Pick a listing first' : over.length && !why.trim() ? 'Write why first: this rate loses money' : null} onClick={() => flow.start(steps)}>Add {list.length || ''} {list.length === 1 ? 'listing' : 'listings'}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Listing" /> : (
        <div className="am-col am-gap">
          {general && (shopRate ? <p className="am-sub">eBay sets the rate of each listing, every day, up to your limit.</p> : <div className="am-setbox"><Field label="Rate" hint="Each one can get its own rate later"><PercentStepper size="sm" value={rate} min={2} max={100} step={0.5} suffix="%" onChange={setRate} aria-label="Rate" /></Field></div>)}
          {over.length > 0 && <><Banner tone="warning" title="This rate loses money">{over.length === 1 ? `“${over[0]!.name}” ${losesSaid(over[0]!)}` : `${over.length} of these listings lose money at this rate.`}</Banner><Field label="Why do you want this?"><Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="For example: a push of two weeks" /></Field></>}
          {general && !shopRate && <BlindReason list={list} why={why} onChange={setWhy} />}
          <div className="am-pick">
            <div className="am-pick-l">
              <div className="am-pick-tools"><SegmentedControl size="sm" ariaLabel="From" value={from} onChange={(v) => setFrom(v as 'find')} options={[{ value: 'find', label: 'Find' }, { value: 'type', label: 'Paste' }]} />{from === 'find' ? <span className="am-pick-find"><Input size="sm" data-autofocus leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or eBay number" aria-label="Find a listing" /></span> : <><span className="am-grow" /><Button size="sm" heldReason={numbers.length ? undefined : 'Paste at least one eBay number'} onClick={() => { add(numbers.map((id) => { const l = all?.find((x) => x.itemId === id); return l ? pickOf(l) : { id, name: id, imageUrl: null, losesOver: null, priceCents: null, currency: line.currency ?? 'EUR' } })); setTyped('') }}>Add {numbers.length || ''}</Button></>}</div>
              {from === 'type' ? <div className="am-pick-type"><Textarea rows={8} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="256568121061" aria-label="eBay numbers, one on each line" /></div>
                : read.error && !all ? <div className="am-pick-type"><NotRead what="Your listings" why={read.error} again={() => read.again()} /></div> : !all ? <Reading rows={5} label="listings" />
                  : <ul className="am-pick-list">{found.slice(0, MOST).map((l) => { const o = other(l); return <li key={l.key} className="am-pick-row"><GridDensityProvider value="compact"><Thumbnail src={l.imageUrl} alt="" /></GridDensityProvider><span className="am-pick-name am-two"><b title={l.title}>{l.title}</b><em>{l.itemId}{l.priceCents != null && ` · ${money(l.priceCents, l.currency)}`}{o && ` · runs in ${o.name}`}</em></span>{inIt(l) ? <span className="am-pick-added"><Check size={13} aria-hidden /> Is in it</span> : has(l.itemId) ? <span className="am-pick-added"><Check size={13} aria-hidden /> Added</span> : <Button size="xs" onClick={() => add([pickOf(l)])} aria-label={`Add ${l.title}`}><Plus size={12} aria-hidden /> Add</Button>}</li> })}{!found.length && <li className="am-pick-row"><span className="am-sub">{all.length ? 'No listing fits.' : 'No listing is for sale in this market.'}</span></li>}{found.length > MOST && <li className="am-pick-row"><span className="am-sub">and {count(found.length - MOST)} more: type a word of the name</span></li>}</ul>}
            </div>
            <div className="am-pick-r">
              <div className="am-pick-head"><b>{list.length} picked</b><Button size="xs" variant="quiet" heldReason={list.length ? undefined : 'Nothing is picked'} onClick={() => setList([])}><Trash2 size={12} aria-hidden /> Remove all</Button></div>
              <ul className="am-pick-list">{list.map((l) => <li key={l.id} className="am-pick-row"><span className="am-pick-name am-two"><b title={l.name}>{l.name}</b><em>{l.losesOver != null ? <span className={over.includes(l) ? 'am-over' : ''}>{losesWords(limitsFrom(l.losesOver, l.losesOverTax)!, 'loses over')}</span> : l.losesOver === undefined ? '' : l.noRate ? 'Not known' : 'Cost not known'}</em>{general && !shopRate && l.losesOver == null && <Unknown losesOver={l.losesOver} noRate={l.noRate} />}</span><ToolbarButton icon={<X size={13} />} label={`Remove ${l.name}`} onClick={() => setList((x) => x.filter((y) => y !== l))} /></li>)}{!list.length && <li className="am-pick-row"><span className="am-sub">Nothing picked yet. Press “Add” beside a listing.</span></li>}</ul>
            </div>
          </div>
        </div>
      )}
    </Modal></BoxesOf>
  )
}
