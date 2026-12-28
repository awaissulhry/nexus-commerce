'use client'

/** One product at one place: each difference with its tick, then what cannot come in, and why. */
import { useState } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { Banner, useNarrow } from '@/design-system/components'
import { Button, Checkbox } from '@/design-system/primitives'
import { buyerWords, isCode } from '../[id]/edit/_studio/live-read/buyerWords'
import { readableReason } from '../[id]/edit/_studio/live-read/liveReadModel'
import { plural } from '../_tabs/places'
import { canTake, forWhom, shownLines, sideOf, tickKey, type LiveLine, type LiveLook, type Show } from './model'
import s from './live-many.module.css'

const words = (line: LiveLine, side: 'was' | 'there', currency: string) => { const t = sideOf(line, side, currency); return isCode(t) ? buyerWords(t) : t }
const LONG = 150

function Row({ line, look, sizes, ticked, held, onFlip }: { line: LiveLine; look: LiveLook; sizes: number; ticked: boolean; held: boolean; onFlip: () => void }) {
  const [whole, setWhole] = useState(false), narrow = useNarrow(), was = words(line, 'was', look.currency), there = words(line, 'there', look.currency), long = [was, there].some((t) => t.length > LONG || t.split('\n').length > 3), free = canTake(line)
  return (
    <div className={s.row} data-on={ticked || undefined} data-whole={whole || undefined}>
      <Checkbox aria-label={`${line.label}, ${forWhom(line, sizes)}`} checked={ticked} disabled={!free || held} onChange={onFlip} />
      <span className={s.fact}><b>{line.label}</b><small title={line.skus.join(', ')}>{forWhom(line, sizes)}</small></span>
      <span className={s.old} data-name="Nexus now"><span className={s.clip}>{was || 'empty'}</span></span><ArrowRight size={14} aria-hidden />
      <span className={s.new} data-name="In the shop"><span className={s.clip}>{there}</span>{(line.stop ?? line.note) && <small>{line.stop ?? line.note}</small>}{long && <Button variant="link" inline size={narrow ? 'md' : 'sm'} aria-expanded={whole} onClick={() => setWhole((x) => !x)}>{whole ? 'Show less' : 'Show all of it'}</Button>}</span>
    </div>
  )
}

export function Listing({ look, show, title, place, sizes, ticks, flip, busy, saving, trouble, onAgain }: { look: LiveLook; show: Show; title: string; place: string; sizes: number; ticks: ReadonlySet<string>; flip: (keys: readonly string[], to: boolean) => void; busy: boolean; saving: boolean; trouble: readonly string[]; onAgain: () => void }) {
  const [rest, setRest] = useState(false), narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, lines = shownLines(look, show), open = lines.filter(canTake), closed = lines.filter((l) => !canTake(l))
  const all = open.filter((l) => l.kind !== 'price' || show === 'price').map((l) => tickKey(look, l)), on = all.filter((k) => ticks.has(k)).length
  const row = (l: LiveLine) => <Row key={l.key} line={l} look={look} sizes={sizes} ticked={ticks.has(tickKey(look, l))} held={saving} onFlip={() => flip([tickKey(look, l)], !ticks.has(tickKey(look, l)))} />
  return (
    <section className={s.listing} aria-label={`${title}, ${place}`}>
      <div className={s.head}><div><h3>{title}</h3><p className={s.quiet}>{place}{!look.stop && ` · ${plural(look.same, 'field')} the same`}</p></div><Button variant="quiet" size={size} touch={narrow} heldReason={busy ? 'One moment…' : null} onClick={onAgain}><RefreshCw size={13} aria-hidden /> Read again</Button></div>
      {look.stop && <Banner tone="warning">{readableReason(look.stop)}</Banner>}
      {trouble.length > 0 && <Banner tone="warning" title="Not taken over"><ul className={s.trouble}>{trouble.map((t) => <li key={t}>{t}</li>)}</ul></Banner>}
      {all.length > 1 && <Checkbox ref={(box) => { if (box) box.indeterminate = on > 0 && on < all.length }} label={`All ${all.length} of this listing`} checked={on === all.length} disabled={saving} onChange={() => flip(all, on < all.length)} />}
      {open.map(row)}
      {closed.length > 0 && <Button variant="link" inline size={size} className={s.rest} aria-expanded={rest} onClick={() => setRest((x) => !x)}>{rest ? 'Hide what cannot come in' : `${plural(closed.length, 'difference')} cannot come in: see why`}</Button>}
      {rest && closed.map(row)}
      {show === 'all' && look.empty.length > 0 && <p className={s.quiet}>Empty in the shop, so Nexus keeps its own: {look.empty.join(', ')}.</p>}
      {show === 'all' && look.notes.map((x) => <p className={s.quiet} key={x}>{x}.</p>)}
    </section>
  )
}
