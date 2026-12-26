'use client'

/** "Why did it change?": the days, the most likely cause, what else happened, what was looked at and what Nexus could not see. It only reads. */
import dynamic from 'next/dynamic'
import { CalendarDays, Camera, Eye, EyeOff, Package, SearchX, Store, Tag as Price, Zap, type LucideIcon } from 'lucide-react'
import type { AdsCause, AdsProductWhy } from '@nexus/shared/ads-products'
import { DetailModal } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { count, dayWords } from '../../campaigns/_manager/format'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { causeWords, changeWords, repairOf } from './why'
import { Got } from './parts'
import '../one.css'

const Graph = dynamic(() => import('../../_parts/money/Fit').then((m) => m.Graph), { ssr: false, loading: () => <Skeleton height={200} /> })
const ICON: Readonly<Record<AdsCause['kind'], LucideIcon>> = { price: Price, stock: Package, photo: Camera, bids: Zap, buybox: Store, visits: Eye, season: CalendarDays }
function List({ title, causes }: { title: string; causes: readonly AdsCause[] }) {
  return causes.length ? <div><h4>{title}</h4><ul>{causes.map((c) => { const Icon = c.role === 'blind' ? EyeOff : ICON[c.kind], w = causeWords(c); return <li key={c.kind}><span className="ic"><Icon size={15} aria-hidden /></span><span className="t"><b>{w.name}</b><em>{w.says}</em></span></li> })}</ul></div> : null
}
export function Why({ w }: { w: AdsProductWhy }) {
  const by = (role: AdsCause['role']) => w.causes.filter((c) => c.role === role), main = by('main')[0], Icon = main ? ICON[main.kind] : SearchX, say = main && causeWords(main), fix = repairOf(w), days = w.days.map((d) => ({ day: dayWords(d.date), now: d.units, usual: Math.round(w.before.perDay * 10) / 10 }))
  return (
    <div className="ads-p-why">
      <section className="top" data-none={!main || undefined}><span className="ic"><Icon size={20} aria-hidden /></span>
        <div className="t"><h4>{main ? 'Most likely' : w.few ? 'Too few sales' : 'We do not know'}</h4>{say ? <><b>{say.name}</b><p>{say.says}.</p></> : <p>{w.few ? 'Less than 10 pieces in 3 weeks: one more or one less can be chance.' : w.changePct !== null && Math.abs(w.changePct) < 10 ? 'It sells about as before, so there is nothing to explain.' : 'Nothing that Nexus can see explains it. For a small shop a week can also be good or bad by chance.'}</p>}</div>
        {fix && <Button size="sm" variant="primary" asChild><AdsLink href={fix.href}>{fix.label}</AdsLink></Button>}</section>
      <Graph data={days as never} xKey="day" height={200} left={{ key: 'now', label: 'Pieces sold', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: (v) => count(v) }} right={{ key: 'usual', label: 'A normal day before', color: 'var(--nds-viz-neutral)', axis: 'left', format: (v) => count(v) }} />
      <div className="cols"><List title="Also on these days" causes={by('also')} /><List title="Looked at, not the cause" causes={by('no')} /><List title="Could not look" causes={by('blind')} /></div>
    </div>
  )
}
export function WhyWindow({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const read = useRead<AdsProductWhy>(`products/why?id=${encodeURIComponent(id)}`), w = read.data
  return (
    <DetailModal open onClose={onClose} title={`Why did ${name} change?`} subtitle={w ? `Pieces sold on Amazon, ${dayWords(w.now.from)} to ${dayWords(w.now.to)}, against the two weeks before.` : 'Nexus looks at price, stock, photos, bids, buy box and season'} meta={w ? <Tag tone={w.changePct === null || Math.abs(w.changePct) < 10 ? 'neutral' : w.changePct < 0 ? 'danger' : 'positive'}>{changeWords(w)}</Tag> : undefined}
      footer={<><span className="ads-sub">Nexus only looks here. It puts days side by side, so a cause is likely, never sure.</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button></>}>
      <Got read={read} what="what happened">{(x) => <Why w={x} />}</Got>
    </DetailModal>
  )
}
