'use client'

/** Two panels: find or paste listings on the left, what goes in on the right. The aliases of a product stand under it. */
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, Info, MousePointerClick, Plus, Search, Trash2, X } from 'lucide-react'
import { EmptyState, Pagination, Tabs, Thumbnail } from '@/design-system/components'
import { Button, Input, Tag, Textarea, ToolbarButton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { NotRead, ReadingLines } from '../../_parts/states'
import { count, money } from '../../campaigns/_manager/format'
import { bestOf, bests, families, findTyped, type Family, type Listing } from './ebay'

const ROWS = 10
export function Listings({ all, state, again, got, onGot, pay, currency, height = 270 }: { all: readonly Listing[] | null; state: 'reading' | 'ready' | 'notRead'; again: () => void; got: readonly string[]; onGot: (ids: string[]) => void; /** Priority: eBay takes only what is in stock. */ pay: boolean; currency: string; height?: number }) {
  const may = usePermission('ads.campaigns.manage'), [tab, setTab] = useState('find'), [q, setQ] = useState(''), [open, setOpen] = useState<string[]>([]), [page, setPage] = useState(1), [text, setText] = useState(''), [said, setSaid] = useState<ReactNode>(null)
  const on = useMemo(() => new Set(got), [got]), list = all ?? [], picked = got.flatMap((id) => list.find((l) => l.itemId === id) ?? []), no = (l: Listing) => pay && (l.quantity ?? 0) <= 0
  // A family keeps its best one, also when that one is in already.
  const whole = useMemo(() => families(list), [list]), best = useMemo(() => new Set(whole.flatMap((f) => bestOf(f)?.itemId ?? [])), [whole]), t = q.trim().toLowerCase()
  const left = whole.map((f): Family => ({ ...f, list: f.list.filter((l) => !on.has(l.itemId) && (!t || `${f.name} ${l.title ?? ''}`.toLowerCase().includes(t) || l.itemId.includes(t))) })).filter((f) => f.list.length > 0), pages = Math.max(1, Math.ceil(left.length / ROWS)), at = Math.min(page, pages), good = left.flatMap((f) => f.list).filter((l) => !no(l))
  const put = (more: readonly Listing[], tail?: ReactNode) => { const fresh = more.filter((l) => !on.has(l.itemId)), take = fresh.filter((l) => !no(l)), out = fresh.length - take.length; onGot([...got, ...take.map((l) => l.itemId)]); setSaid(out || tail ? <><b>{take.length} added.</b>{out > 0 && ` ${out} without stock left out: eBay does not take them here.`} {tail}</> : null) }
  const small = (l: Listing) => [l.itemId, l.priceCents == null ? null : money(l.priceCents, currency), l.quantity == null ? null : l.quantity > 0 ? `${count(l.quantity)} in stock` : 'no stock', l.trailingSales30dCents ? `${money(l.trailingSales30dCents, currency, true)} sold` : null].filter(Boolean).join(' · ')
  const row = (l: Listing, kid: boolean) => <li key={l.itemId} className="ads-pick-row" data-off={no(l) || undefined} data-kid={kid || undefined}>{!kid && <span className="mk-indent" />}<Thumbnail src={l.imageUrl} alt="" size="grid" /><span className="nm" title={l.title ?? l.itemId}>{l.title ?? l.itemId}<em>{small(l)}</em></span>{best.has(l.itemId) && <Tag tone="positive">Sells best</Tag>}{l.conflict && !pay && <span title={`In “${l.conflict.campaignName}”${l.conflict.currentRatePct == null ? '' : ` at ${l.conflict.currentRatePct}%`}`}><Tag tone="warning">In a campaign</Tag></span>}<span className="do">{no(l) ? <Tag tone="danger">No stock</Tag> : <Button size="xs" aria-label={`Add ${l.title ?? l.itemId}`} onClick={() => put([l])}><Plus size={12} aria-hidden /> Add</Button>}</span></li>
  return (
    <div className="ads-pick-room mk-pick"><div className="ads-pick">
      <div className="ads-pick-l">
        <Tabs ariaLabel="Add listings" tabs={[{ id: 'find', label: 'Find listings' }, { id: 'paste', label: 'Paste numbers' }]} active={tab} onChange={setTab} />
        {!may && !all ? <div className="mk-paste"><p className="ads-sub">Your listings stand here for people who may change ads.</p></div> : state === 'notRead' && !all ? <div className="mk-paste"><NotRead what="The listings" onRetry={again}>This is not “nothing found”: Nexus could not reach your listings.</NotRead></div> : !all ? <div className="mk-paste"><ReadingLines rows={5} label="your listings" /></div> : tab === 'find' ? <>
          <div className="ads-pick-tools"><Input size="sm" leadingIcon={<Search size={14} />} placeholder="Name or listing number" aria-label="Find listings" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} /><Button size="sm" heldReason={good.length ? null : 'Nothing left to add'} onClick={() => put(left.flatMap((f) => f.list))}>Add all {count(good.length)}</Button><Button size="sm" heldReason={bests(whole).some((l) => !on.has(l.itemId) && !no(l)) ? null : 'They are in already'} onClick={() => put(bests(whole))}>Only the best of each</Button></div>
          <ul className="ads-pick-list" data-lines={left.length ? '' : undefined} style={{ height }} aria-label="Your listings">
            {left.slice((at - 1) * ROWS, at * ROWS).map((f) => {
              if (whole.find((x) => x.key === f.key)!.list.length === 1) return row(f.list[0]!, false)
              const o = open.includes(f.key), inn = f.list.filter((l) => l.conflict).length
              return <Fragment key={f.key}><li className="ads-pick-row"><ToolbarButton size="sm" icon={o ? <ChevronDown size={14} /> : <ChevronRight size={14} />} label={`${o ? 'Hide' : 'Show'} the listings of ${f.name}`} aria-expanded={o} onClick={() => setOpen(o ? open.filter((x) => x !== f.key) : [...open, f.key])} /><Thumbnail src={f.imageUrl} alt="" size="grid" /><span className="nm" title={f.name}>{f.name}<em>{f.list.length} {f.list.length === 1 ? 'listing' : 'listings'}{!pay && inn ? `, ${inn} in a campaign` : ''}</em></span><span className="do"><Button size="xs" aria-label={`Add all listings of ${f.name}`} heldReason={f.list.some((l) => !no(l)) ? null : 'None of them has stock'} onClick={() => put(f.list)}><Plus size={12} aria-hidden /> Add all</Button></span></li>{o && f.list.map((l) => row(l, true))}</Fragment>
            })}
            {!left.length && <li className="ads-pick-fill"><EmptyState icon={t ? undefined : <Check size={20} />} title={t ? 'No listing fits' : list.length ? 'All listings are in' : 'No listings in this market'} description={t ? 'Try another word, or its number.' : list.length ? undefined : 'Nexus found nothing for sale here.'} /></li>}
          </ul>
          <div className="ads-pick-foot"><span className="ads-small ads-sub">{left.length ? `${(at - 1) * ROWS + 1}–${Math.min(at * ROWS, left.length)} of ${count(left.length)} products` : ''}</span><span className="ads-grow" />{pages > 1 && <Pagination page={at} pageCount={pages} onPage={setPage} />}</div>
        </> : <div className="mk-paste ads-col"><Textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="One listing number or a part of its title on each line" aria-label="Listings to add" /><span><Button size="sm" heldReason={text.trim() ? null : 'Type something first'} onClick={() => { const r = findTyped(text, list); put(r.hit, r.miss.length ? `Not found: ${r.miss.slice(0, 6).join(', ')}${r.miss.length > 6 ? ` and ${r.miss.length - 6} more` : ''}.` : 'All found.'); if (!r.miss.length) setText('') }}>Add these listings</Button></span></div>}
      </div>
      <div className="ads-pick-r">
        <div className="rh"><b>{count(picked.length)} {picked.length === 1 ? 'listing' : 'listings'}</b>{picked.length > 0 && <><span className="ads-small ads-sub">{money(picked.reduce((a, l) => a + l.trailingSales30dCents, 0), currency, true)} sold in 30 days</span><Button size="xs" variant="quiet" onClick={() => { onGot([]); setSaid(null) }}><Trash2 size={12} aria-hidden /> Remove all</Button></>}</div>
        {said && <p className="ads-pick-said" role="status"><Info size={13} aria-hidden /><span>{said}</span><ToolbarButton size="sm" icon={<X size={12} />} label="Close" onClick={() => setSaid(null)} /></p>}
        <ul className="ads-pick-list" data-lines={picked.length ? '' : undefined} style={{ minHeight: height + 60 }} aria-label="Listings of the campaign">
          {picked.map((l) => <li key={l.itemId} className="ads-pick-row"><Thumbnail src={l.imageUrl} alt="" size="grid" /><span className="nm" title={l.title ?? l.itemId}>{l.title ?? l.itemId}<em>{small(l)}</em></span><span className="do"><ToolbarButton size="sm" icon={<X size={14} />} label={`Remove ${l.title ?? l.itemId}`} onClick={() => onGot(got.filter((x) => x !== l.itemId))} /></span></li>)}
          {!picked.length && <li className="ads-pick-fill"><EmptyState icon={<MousePointerClick size={20} />} title="Nothing yet" description="A campaign needs at least one listing." /></li>}
        </ul>
      </div>
    </div></div>
  )
}
