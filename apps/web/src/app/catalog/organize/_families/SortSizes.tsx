'use client'

/** Families › Sort the sizes: left what has no family, right the families, one line for each colour. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Boxes, Check, CornerDownRight, ExternalLink, Lock, LogOut, Search, Sparkles } from 'lucide-react'
import { DetailPopover, EmptyState, useNarrow } from '@/design-system/components'
import { Button, Checkbox, FilterChip, Input, Pill, SegmentedControl } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { plural, studio } from '../../../products/_tabs/places'
import { Pic } from './Look'
import { changeOut, colourKeyOf, waitsWords, type Change, type FamiliesPage, type FamilyView, type LooseGroup } from './model'
import s from './families.module.css'

/** The families are drawn a screen at a time: a shop with 400 families opens as fast as one with 10. */
const STEP = 30
/** A colour with more sizes than this (made-to-measure) shows the first ones, and a button for the rest. */
const SIZES = 16

export function SortSizes({ page, ticked, onTicked, changes, best, held, onPut, onCollect, onDrop }: {
  page: FamiliesPage; ticked: ReadonlySet<string>; onTicked: (next: ReadonlySet<string>) => void; changes: readonly Change[]; best: string | null | undefined; held: string | null
  onPut: (to: string) => void; onCollect: (next: readonly Change[]) => void; onDrop: (productId: string) => void
}) {
  const narrow = useNarrow()
  const [filter, setFilter] = useState<'all' | 'fits' | 'new'>('all'), [q, setQ] = useState(''), [lq, setLq] = useState(''), [side, setSide] = useState<'loose' | 'families'>('loose'), [shown, setShown] = useState(STEP), [over, setOver] = useState<string | null>(null), [wide, setWide] = useState<ReadonlySet<string>>(new Set())
  const waits = useMemo(() => new Set(changes.map((c) => c.productId)), [changes])
  const free = (l: LooseGroup) => l.sizes.filter((z) => !waits.has(z.id) && !z.held).map((z) => z.id)
  const picked = useMemo(() => page.loose.flatMap((l) => l.sizes.filter((z) => ticked.has(z.id)).map((z) => ({ l, z }))), [page, ticked])
  const toggle = (ids: readonly string[]) => { if (held || !ids.length) return; const all = ids.every((id) => ticked.has(id)), next = new Set(ticked); ids.forEach((id) => (all ? next.delete(id) : next.add(id))); onTicked(next) }

  const pieces = (list: readonly LooseGroup[]) => list.reduce((n, l) => n + l.sizes.length, 0), total = pieces(page.loose)
  const rows = page.loose.filter((l) => (filter === 'all' || (filter === 'fits') === !!l.fits) && `${l.name} ${l.colour ?? ''} ${l.sku} ${l.sizes.map((z) => z.sku).join(' ')}`.toLowerCase().includes(lq.trim().toLowerCase()))
  const count = (fits: boolean) => pieces(page.loose.filter((l) => !!l.fits === fits))
  const fams = useMemo(() => {
    const words = q.trim().toLowerCase()
    const list = page.families.filter((f) => !words || `${f.name} ${f.sku} ${f.colours.flatMap((c) => c.sizes.map((z) => z.sku)).join(' ')}`.toLowerCase().includes(words))
    // What waits stands right under the best one: a person sees what is collected without looking for it.
    const rank = (f: FamilyView) => (f.id === best ? 0 : changes.some((c) => (c.kind === 'OUT' ? c.from : c.to) === f.id) ? 1 : 2)
    return [...list].sort((a, b) => rank(a) - rank(b))
  }, [page, q, best, changes])
  const end = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const el = end.current
    if (!el || shown >= fams.length) return
    const watch = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) setShown((n) => n + STEP) }, { rootMargin: '600px' })
    watch.observe(el)
    return () => watch.disconnect()
  }, [shown, fams.length])
  const top = useRef<HTMLUListElement>(null)
  useEffect(() => { if (best && top.current) top.current.scrollTop = 0 }, [best])

  const looseRow = (l: LooseGroup) => {
    const open = free(l), on = l.sizes.some((z) => ticked.has(z.id)), stop = l.sizes.every((z) => z.held) ? l.sizes[0].held : null, all = l.sizes.every((z) => waits.has(z.id))
    return (
      <li key={l.id} className={s.loose} data-on={on || undefined} data-gone={all || undefined} draggable={!held && open.length > 0}
        onDragStart={(e) => { if (!on) onTicked(new Set([...ticked, ...open])); e.dataTransfer.setData('text/plain', l.id); e.dataTransfer.effectAllowed = 'move' }}
        onClick={(e) => { if (!(e.target as HTMLElement).closest('button, input, a, label')) toggle(open) }}>
        <span className={s.tick}><Checkbox aria-label={`All sizes of ${l.name}${l.colour ? `, ${l.colour}` : ''}`} checked={open.length > 0 && open.every((id) => ticked.has(id))} disabled={!!held || !open.length} onChange={() => toggle(open)} /></span>
        <Pic src={l.photo} />
        <span className={s.min0}><span className={s.name} title={l.name}>{l.name || 'No name yet'}</span><span className={s.sub}>{l.colour && <span>{l.colour}</span>}<span className={s.sku}>{l.sku}</span></span></span>
        <span className={s.under}>
          <span className={s.sizes} role="group" aria-label={`Sizes of ${l.name}`}>
            {l.sizes.map((z) => { const w = waits.has(z.id); return <button type="button" key={z.id} className={s.size} data-s={w ? 'waits' : z.held ? 'held' : undefined} aria-pressed={ticked.has(z.id)} disabled={w || !!z.held || !!held} title={w ? 'Waits for “Do it”' : z.held ?? held ?? z.sku} onClick={() => toggle([z.id])}>{z.size}</button> })}
          </span>
          {all ? <span className={s.fits}><Check size={13} aria-hidden /> waits</span>
            : stop ? <span className={s.fits} data-held title={stop}><Lock size={13} aria-hidden /> has a second listing</span>
              : <span className={s.fits} data-good={l.fits ? '' : undefined}>{l.fits && <CornerDownRight size={13} aria-hidden />}{l.fits ? `fits ${l.fits.sku}` : l.single ? 'a product of its own' : 'no family yet'}</span>}
        </span>
      </li>
    )
  }
  const famRow = (f: FamilyView) => {
    const isBest = f.id === best, inc = changes.filter((c) => c.kind === 'IN' && c.to === f.id), out = changes.filter((c) => c.kind === 'OUT' && c.from === f.id), ghosts = isBest ? picked : []
    const key = (colour: string | null) => colourKeyOf(page, f.id, colour)
    const lines = [...new Set([...f.colours.map((c) => c.key), ...inc.map((c) => key(c.colour)), ...ghosts.map((g) => key(g.l.colour))])]
    const colours = f.colours.filter((c) => c.name).length
    return (
      <li key={f.id} className={s.fam} data-best={isBest || undefined} data-over={over === f.id || undefined} data-changed={(inc.length + out.length > 0 && !isBest) || undefined}
        onDragOver={(e) => { if (picked.length) { e.preventDefault(); setOver(f.id) } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }} onDrop={(e) => { e.preventDefault(); setOver(null); onPut(f.id) }}>
        <Pic src={f.photo} />
        <span className={s.min0}>
          <span className={s.name} title={f.name}>{f.name || 'No name yet'}</span>
          <span className={`${s.sub} ${s.sku}`}><span>{f.sku}</span></span>
          <span className={s.sub}><span>{colours ? `${plural(colours, 'colour')} · ` : ''}{plural(f.sizeCount, 'size')}</span></span>
          {isBest ? <Pill tone="info" size="sm" icon={<Sparkles size={11} aria-hidden />}>Fits best</Pill> : inc.length + out.length > 0 ? <Pill tone="warning" size="sm" dot>{waitsWords(inc.length, out.length)}</Pill> : null}
        </span>
        <span className={s.colours}>
          {lines.map((line) => {
            const c = f.colours.find((x) => x.key === line), g = ghosts.filter((x) => key(x.l.colour) === line), w = inc.filter((x) => key(x.colour) === line)
            const name = c?.name ?? g[0]?.l.colour ?? w[0]?.colour ?? null
            return (
              <span className={s.colour} key={line}>
                <Pic src={c?.photo ?? g[0]?.l.photo ?? w[0]?.photo ?? null} className={s.mini} /><b title={name ?? undefined}>{name ?? '–'}</b>
                <span className={s.sizes}>
                  {(c && (wide.has(f.id) || c.sizes.length <= SIZES + 2) ? c.sizes : c?.sizes.slice(0, SIZES))?.map((z) => (out.some((x) => x.productId === z.id)
                    ? <button type="button" key={z.id} className={s.size} data-s="out" title="Goes out. Press to keep it" aria-label={`${z.size} goes out. Press to keep it`} onClick={() => onDrop(z.id)}>{z.size}</button>
                    : (
                      <DetailPopover key={z.id} triggerClassName={s.size} trigger={z.size} triggerLabel={`${f.name}, ${name ?? ''}, ${z.size}`} label={`${f.name}, ${name ?? ''}, ${z.size}`}>
                        {({ close }) => (
                          <div className={s.pop}>
                            <b>{[f.name, name, z.size].filter(Boolean).join(' · ')}</b>
                            <p><span className={s.sku}>{z.sku}</span><br />{z.places.length ? `On sale on ${z.places.join(', ')}.` : 'Not on sale on a channel.'} {plural(z.here, 'piece')} here{z.amazon ? `, ${z.amazon} at Amazon` : ''}.</p>
                            <Button size="sm" heldReason={held ?? z.held ?? null} onClick={() => { if (c) onCollect([changeOut(f, c, z)]); close() }}><LogOut size={13} aria-hidden /> Take it out of the family</Button>
                            <Button asChild size="sm" variant="quiet"><Link href={studio(z.id)} target="_blank">Open the product <ExternalLink size={12} aria-hidden /></Link></Button>
                          </div>
                        )}
                      </DetailPopover>
                    )))}
                  {c && !wide.has(f.id) && c.sizes.length > SIZES + 2 && <Button size="xs" onClick={() => setWide(new Set([...wide, f.id]))}>+ {c.sizes.length - SIZES} more</Button>}
                  {w.map((x) => <button type="button" key={x.productId} className={s.size} data-s="waits" title="Waits for “Do it”. Press to take it back" aria-label={`${x.size || x.sku} waits. Press to take it back`} onClick={() => onDrop(x.productId)}>{x.size || '?'}</button>)}
                  {g.map((x) => <span key={x.z.id} className={s.size} data-s="ghost">{x.z.size}</span>)}
                </span>
              </span>
            )
          })}
        </span>
        <span className={s.acts}>
          {picked.length > 0 ? <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant={isBest ? 'primary' : 'secondary'} heldReason={held} onClick={() => { onPut(f.id); setSide('loose') }}>Put {picked.length} here</Button>
            : <Button asChild size={narrow ? 'md' : 'sm'} touch={narrow}><Link href={studio(f.id)} aria-label={`Open ${f.name}`}>Open</Link></Button>}
        </span>
      </li>
    )
  }

  const switcher = narrow && <SegmentedControl ariaLabel="What to show" touch value={side} onChange={(v) => setSide(v as 'loose')} options={[{ value: 'loose', label: `Without a family ${total}` }, { value: 'families', label: `Families ${page.families.length}` }]} />
  const search = (label: string, placeholder: string, value: string, set: (v: string) => void) => <span className={`${s.push} ${s.search}`}><Input size={narrow ? 'md' : 'sm'} touch={narrow} type="search" leadingIcon={<Search size={13} aria-hidden />} placeholder={placeholder} aria-label={label} value={value} onChange={(e) => set(e.target.value)} /></span>
  const bestSku = page.families.find((f) => f.id === best)?.sku
  return (
    <>
      <div className={s.two}>
        <section className={s.side} aria-label="Sizes without a family" data-hide={(narrow && side !== 'loose') || undefined}>
          <header className={s.head}>
            {switcher}
            <div className={s.headLine}>{!narrow && <h2>Without a family <span>{total}</span></h2>}{search('Search the sizes without a family', 'Name or SKU', lq, setLq)}</div>
            <div className={s.chips} role="group" aria-label="Show less">
              <FilterChip pressed={filter === 'all'} count={total} onClick={() => setFilter('all')}>All</FilterChip>
              <FilterChip pressed={filter === 'fits'} count={count(true)} onClick={() => setFilter('fits')}>Fits a family</FilterChip>
              <FilterChip pressed={filter === 'new'} count={count(false)} onClick={() => setFilter('new')}>No family yet</FilterChip>
            </div>
          </header>
          <ul className={`${s.scroll} ${s.list}`}>{rows.map(looseRow)}{!rows.length && <li>{page.loose.length ? <EmptyState title="Nothing matches" action={<Button size="sm" onClick={() => { setLq(''); setFilter('all') }}>Show all</Button>} /> : <EmptyState title="Every size has a family" description="New loose sizes come here by themselves." />}</li>}</ul>
        </section>
        <section className={s.side} aria-label="Families" data-hide={(narrow && side !== 'families') || undefined}>
          <header className={s.head}>
            {switcher}
            <div className={s.headLine}>{!narrow && <h2>Families <span>{page.families.length}</span></h2>}{search('Find a family', 'Find a family', q, (v) => { setQ(v); setShown(STEP) })}</div>
            <div className={s.chips}><span className={s.fits}>{narrow ? 'Press a size to take it out of its family.' : 'Press a size to take it out. Drag sizes here, or tick them and press “Put here”.'}</span></div>
          </header>
          <ul className={`${s.scroll} ${s.list}`} ref={top}>
            {(best === undefined || best === null) && (
              <li className={s.newFam}><Boxes size={18} aria-hidden /><span>{picked.length ? (best === null ? <>No family fits. Make one from {picked.length === 1 ? 'this one' : `these ${picked.length}`}.</> : <>They fit different families. Put them in one by one, or make a new one.</>) : <>Tick loose sizes that belong together, and make a new family from them.</>}</span><span className={s.push}><Button size={narrow ? 'md' : 'sm'} touch={narrow} variant={picked.length ? 'primary' : 'secondary'} heldReason={held ?? (picked.length ? null : 'Tick sizes on the left first.')} onClick={() => { onPut('new'); setSide('loose') }}>New family{picked.length ? ` from ${picked.length}` : ''}</Button></span></li>
            )}
            {fams.slice(0, shown).map(famRow)}
            {shown < fams.length && <li ref={end} className={s.more}><Button size="sm" onClick={() => setShown((n) => n + STEP)}>Show more families</Button></li>}
            {!fams.length && <li><EmptyState title={page.families.length ? 'Nothing matches' : 'No family yet'} action={q ? <Button size="sm" onClick={() => setQ('')}>Show all</Button> : undefined} /></li>}
          </ul>
        </section>
      </div>
      {narrow && picked.length > 0 && side === 'loose' && (
        <div className={s.tray}><Button touch variant="primary" heldReason={held} onClick={() => (best ? onPut(best) : best === null ? onPut('new') : setSide('families'))}>{best ? `Put ${picked.length} into ${bestSku}` : best === null ? `New family from ${picked.length}` : 'Choose the family'}</Button><Button touch onClick={() => setSide('families')}>Other family</Button></div>
      )}
    </>
  )
}
