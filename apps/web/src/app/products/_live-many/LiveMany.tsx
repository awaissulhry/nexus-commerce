'use client'

/**
 * "Read from the shop" (28 December 2026; before only in the two old file pages): for ticked products Nexus asks Amazon or eBay what
 * stands there now. Left: where to look. Right: each difference, Nexus → there. A person ticks the good ones and takes them over;
 * they come into Nexus, for these listings only, with one Undo for all. Nothing goes to a shop, stock is never read in, and a
 * price is never ticked along: it has a question of its own.
 */
import { useMemo, useState } from 'react'
import { Banner, EmptyState, JobProgress, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { readableReason } from '../[id]/edit/_studio/live-read/liveReadModel'
import { plural } from '../_tabs/places'
import { UndoMessage } from '../next/UndoMessage'
import { Listing } from './Listing'
import { chosenOf, countOf, forWhom, jobsOf, lookKey, placeName, readyKeys, shownLines, SHOWS, sideOf, takenWords, ticksWithout, type Show } from './model'
import { useReadLive, type Taken } from './useReadLive'
import s from './live-many.module.css'

export function LiveMany({ ids, onClose, onSaved }: { ids: readonly string[]; onClose: (taken: Taken | null) => void; onSaved?: () => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, { has } = useAuth(), live = useReadLive(ids, onSaved), { places, looks, walk } = live
  const [spots, setSpots] = useState<ReadonlySet<string> | null>(null), [show, setShow] = useState<Show>('all'), [ticks, setTicks] = useState<ReadonlySet<string>>(new Set()), [asking, setAsking] = useState(false)
  // One place: it is ticked. More: the first one, and a person says which others.
  const chosenSpots = useMemo(() => spots ?? new Set(places?.places.slice(0, 1).map((p) => p.spot)), [spots, places])
  const name = useMemo(() => new Map(places?.products.map((p) => [p.id, p])), [places]), place = useMemo(() => new Map(places?.places.map((p) => [p.spot, p])), [places])
  const list = useMemo(() => (places ? jobsOf(places, new Set(places.places.map((p) => p.spot)), {}).flatMap((j) => looks[lookKey(j)] ?? []) : []), [places, looks])
  const chosen = useMemo(() => chosenOf(list, ticks), [list, ticks]), n = chosen.reduce((sum, c) => sum + c.lines.length, 0), prices = chosen.flatMap((c) => c.lines.filter((l) => l.kind === 'price').map((line) => ({ look: c.look, line })))
  const open = places ? jobsOf(places, chosenSpots, looks) : [], ready = readyKeys(list, show), on = ready.filter((k) => ticks.has(k)).length
  const differs = list.filter((l) => l.stop || l.lines.length || live.trouble[lookKey(l)]?.length), equal = list.filter((l) => !differs.includes(l)), visible = differs.filter((l) => show === 'all' || shownLines(l, show).length)
  const held = !has('listings.flatfile.edit') ? 'You may not read from the shop: it needs the right to edit listing files.' : null, noWrite = has('products.edit') ? null : 'You may look, but not change products.'
  const flip = (keys: readonly string[], to: boolean) => setTicks((t) => { const x = new Set(t); for (const k of keys) if (to) x.add(k); else x.delete(k); return x })
  const take = async () => { setAsking(false); const answered = await live.take(chosen); setTicks((t) => ticksWithout(t, answered)) }
  const saving = walk?.what === 'take', taken: Taken | null = live.taken ? { n: live.taken, undo: live.undo } : null
  // While Nexus saves, the window ends the walk first: what came in stays visible, with its Undo.
  const close = () => { if (saving) live.stop(); else onClose(taken) }
  const sizesOf = prices.reduce((sum, p) => sum + p.line.productIds.length, 0), label = (id: string) => name.get(id)?.name ?? '', where = (spot: string) => { const p = place.get(spot); return p ? placeName(p) : spot }
  const readWords = !open.length ? 'Read' : list.length ? `Read the other ${open.length}` : `Read ${plural(open.length, 'listing')}`

  return (
    <Modal open onClose={close} size="xxl" sheet={narrow} title="Read from the shop" subtitle="Nexus looks at what stands there now. Stock, photos, colours and sizes are never read in."
      footer={<>
        <span className={s.quiet}>{saving ? `Nexus saves listing ${walk.at + 1} of ${walk.of}…` : 'They come into Nexus, for these listings only. Nothing is sent to a shop.'}</span><span className="grow" />
        <Button touch={narrow} onClick={close}><SteadyWords now={saving ? 'Stop' : 'Close'} all={['Close', 'Stop']} /></Button>
        <Button touch={narrow} variant="primary" heldReason={noWrite ?? (walk ? (saving ? 'Nexus saves…' : 'Nexus still reads. Stop it, or wait.') : n ? null : 'Tick what is right in the shop.')} onClick={() => (prices.length ? setAsking(true) : void take())}><SteadyWords now={n ? `Take ${plural(n, 'value')} over` : 'Take over'} all={['Take over', 'Take 1,000 values over']} /></Button>
      </>}>
      <div className={s.window}>
      {taken && <div className={s.done}><Banner tone="success"><UndoMessage key={live.taken} words={takenWords(live.taken)} onUndo={live.undo} /></Banner></div>}
      {live.already > 0 && <Banner tone="info">{plural(live.already, 'value')} stood in Nexus already: somebody took {live.already === 1 ? 'it' : 'them'} over before you.</Banner>}
      {live.problem && <Banner tone="warning" action={!places && !live.final && <Button size="sm" onClick={() => void live.start()}>Try again</Button>}>{live.problem}</Banner>}
      {Object.entries(live.down).map(([spot, words]) => <Banner key={spot} tone="warning" title={`${where(spot)} does not answer`}>{readableReason(words)} The other listings there were not asked.</Banner>)}
      {!places ? !live.problem && <div className={s.two}><Skeleton height={140} /><Skeleton height={220} /></div>
        : !places.places.length ? <EmptyState title="Nothing to read" description={places.products.length ? 'None of these products is listed on Amazon or eBay.' : 'These products are not here any more.'} /> : (
          <div className={s.two}>
            <div className={s.choose}>
              <section aria-label="Where to look"><h3>Where to look</h3>
                {places.places.map((p) => <Checkbox key={p.spot} label={<>{placeName(p)}<small className={s.small}>{p.ids.length === places.products.length ? (p.ids.length === 1 ? 'listed there' : `all ${p.ids.length} listed there`) : `${p.ids.length} of ${places.products.length} listed there`}</small></>} checked={chosenSpots.has(p.spot)} disabled={!!walk} onChange={() => setSpots(() => { const x = new Set(chosenSpots); if (!x.delete(p.spot)) x.add(p.spot); return x })} />)}
                {places.gone > 0 && <p className={s.quiet}>{plural(places.gone, 'ticked product')} {places.gone === 1 ? 'is' : 'are'} not here any more.</p>}
              </section>
              <div className={s.go}>{walk ? <><JobProgress label={saving ? 'Nexus saves' : 'Nexus reads'} value={walk.at} max={walk.of} startedAt={walk.started} detail={`${walk.at + 1} of ${plural(walk.of, 'listing')}`} /><Button size={size} touch={narrow} onClick={live.stop}>Stop</Button></>
                : <Button size={size} touch={narrow} variant={list.length ? 'secondary' : 'primary'} heldReason={held ?? (!chosenSpots.size ? 'Tick a place first.' : !open.length ? 'All of them were read.' : null)} onClick={() => void live.read(chosenSpots)}><SteadyWords now={readWords} all={['Read the other 100', 'Read 100 listings']} /></Button>}</div>
            </div>
            <div className={s.look} aria-busy={!!walk}>
              {!list.length ? walk ? <><p className={s.quiet} role="status">The first answer comes in a moment.</p>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={52} />)}</> : <EmptyState title="Not read yet" description="Press “Read”: you see each difference here, and nothing changes." /> : <>
                <div className={s.bar}>
                  <SegmentedControl ariaLabel="What to show" size={size} touch={narrow} overflow="scroll" value={show} onChange={(v) => setShow(v as Show)} options={SHOWS.map((x) => ({ value: x.value, label: `${x.label} ${countOf(list, x.value)}` }))} />
                  {ready.length > 1 && <Checkbox ref={(box) => { if (box) box.indeterminate = on > 0 && on < ready.length }} label={`Tick all ${plural(ready.length, show === 'price' ? 'price' : show === 'text' ? 'text' : show === 'fact' ? 'fact' : 'value')}${show === 'all' && countOf(list, 'price') ? ' (no price)' : ''}`} checked={on === ready.length} disabled={saving} onChange={() => flip(ready, on < ready.length)} />}
                </div>
                {visible.length > 0 && !narrow && <div className={s.names} aria-hidden><span /><span>Field</span><span>Nexus now</span><span /><span>In the shop</span></div>}
                {visible.map((l) => <Listing key={lookKey(l)} look={l} show={show} title={label(l.id)} place={where(l.spot)} sizes={name.get(l.id)?.sizes ?? 0} ticks={ticks} flip={flip} busy={!!walk} saving={saving} trouble={live.trouble[lookKey(l)] ?? []} onAgain={() => { setTicks((t) => ticksWithout(t, [lookKey(l)])); void live.again(l) }} />)}
                {!visible.length && !walk && <EmptyState title={show === 'all' ? 'No difference' : `No ${show} differs`} description={show === 'all' ? `Nexus says the same as the shop, in ${plural(list.reduce((sum, l) => sum + l.same, 0), 'field')}.` : undefined} />}
                {show === 'all' && equal.length > 0 && visible.length > 0 && <p className={s.quiet}>The same as in the shop: {equal.map((l) => `${label(l.id)} (${where(l.spot)})`).join(', ')}.</p>}
              </>}
            </div>
          </div>
        )}
      </div>
      {asking && (
        <Modal open onClose={() => setAsking(false)} size="md" sheet={narrow} title={`${plural(sizesOf, 'price')} ${sizesOf === 1 ? 'changes' : 'change'} in Nexus`}
          footer={<><Button touch={narrow} onClick={() => setAsking(false)}>Not now</Button><Button touch={narrow} variant="primary" onClick={() => void take()}>{n > prices.length ? `Yes, take all ${plural(n, 'value')}` : `Yes, take ${sizesOf === 1 ? 'the price' : 'the prices'}`}</Button></>}>
          <div className={s.ask}>
            <p>The shop has {sizesOf === 1 ? 'this price' : 'these prices'} already, so nothing is sent. From now on {sizesOf === 1 ? 'this listing keeps its' : 'these listings keep their'} own price: a new price of the product does not reach {sizesOf === 1 ? 'it' : 'them'} any more.</p>
            <ul>{prices.map(({ look, line }) => <li key={`${lookKey(look)}|${line.key}`}><span>{label(look.id)}<small className={s.small}>{where(look.spot)} · {forWhom(line, name.get(look.id)?.sizes ?? 0)}</small></span><b>{sideOf(line, 'was', look.currency) || 'no price'} → {sideOf(line, 'there', look.currency)}</b></li>)}</ul>
          </div>
        </Modal>
      )}
    </Modal>
  )
}
