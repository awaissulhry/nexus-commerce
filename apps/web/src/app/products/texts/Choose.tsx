'use client'

/** AI texts, step 1: products against places. A number says how many texts are empty there; press tiles, rows or languages to mark them. */
import { useMemo, useState, type CSSProperties } from 'react'
import { Check, ImageOff, Languages, Lock, Search, Sparkles } from 'lucide-react'
import { EmptyState, useNarrow } from '@/design-system/components'
import { Button, Checkbox, FilterChip, Input, RadioCard } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { CHANNEL_NAME, marketWord, placeWord, plural } from '../_tabs/places'
import { canMark, cellKey, counted, KINDS, type Kind, type Mode, type Place, type TextRow, type TextsPage } from './model'
import s from './texts.module.css'

// eslint-disable-next-line @next/next/no-img-element
export const Pic = ({ src }: { src: string | null }) => (src ? <img src={src} alt="" loading="lazy" className={s.pic} /> : <span className={s.pic}><ImageOff size={15} aria-hidden /></span>)
/** A shop of one place has no market word: there its language stands on top. */
const head = (p: Place) => marketWord(p.market) || p.language.toUpperCase()
const STEP = 60

export function Choose({ page, asked, marks, onMarks, kinds, onKinds, mode, onMode, held, busy, onWrite, onOpen }: { page: TextsPage; asked: readonly string[]; marks: ReadonlySet<string>; onMarks: (next: ReadonlySet<string>) => void; kinds: readonly Kind[]; onKinds: (k: Kind[]) => void; mode: Mode; onMode: (m: Mode) => void; held: string | null; busy: boolean; onWrite: () => void; onOpen: () => void }) {
  const narrow = useNarrow(), [q, setQ] = useState(''), [only, setOnly] = useState<'all' | 'new' | 'gaps' | 'asked'>(asked.length ? 'asked' : 'all'), [shown, setShown] = useState(STEP)
  const { places } = page, fits = (r: TextRow, o: typeof only) => (o === 'all' || (o === 'asked' ? asked.includes(r.id) : (o === 'new') === r.isNew))
  const rows = useMemo(() => page.rows.filter((r) => fits(r, only) && `${r.name} ${r.sku} ${r.colours}`.toLowerCase().includes(q.trim().toLowerCase())), [page, q, only]) // eslint-disable-line react-hooks/exhaustive-deps
  const flip = (keys: readonly string[]) => { if (!keys.length) return; const all = keys.every((k) => marks.has(k)), next = new Set(marks); keys.forEach((k) => (all ? next.delete(k) : next.add(k))); onMarks(next) }
  const colKeys = (i: number) => rows.filter((r) => canMark(r, i, mode)).map((r) => cellKey(r.id, places[i].key)), rowKeys = (r: TextRow) => places.flatMap((p, i) => (canMark(r, i, mode) ? [cellKey(r.id, p.key)] : []))
  const first = (i: number) => i === 0 || places[i].channel !== places[i - 1].channel, all = (keys: readonly string[]) => keys.length > 0 && keys.every((k) => marks.has(k))
  const sum = counted(page, marks, kinds, mode), channels = [...new Set(places.map((p) => p.channel))]
  const seconds = Math.max(10, (sum.cells / page.ai.atOnce) * page.ai.secondsPerPlace), cents = page.ai.centsPerText === null ? null : Math.ceil(sum.texts * page.ai.centsPerText)
  const tile = (r: TextRow, p: Place, i: number, phone = false) => {
    const n = r.empty[i], key = cellKey(r.id, p.key), is = marks.has(key), name = `${r.name}, ${placeWord(p.channel, p.market)} ${p.languageName}`, of = p.kinds.length
    if (n === null) return phone ? null : <span className={s.tile} title="Not sold there. “Not listed yet” in Listings brings it here">–</span>
    if (r.held) return phone ? null : <span className={s.tile} title={r.held}><Lock size={12} aria-hidden /></span>
    const words = phone && <small>{placeWord(p.channel, p.market)}{marketWord(p.market) ? '' : ` ${p.language.toUpperCase()}`}</small>
    if (n === 0 && mode === 'EMPTY') return phone ? null : <span className={s.tile} data-n="full" title={of === 1 ? 'The text is there' : `All ${of} texts are there`}><Check size={15} aria-label="All there" /></span>
    return <Button variant="quiet" inline className={s.tile} data-n={n ? 'some' : 'full'} aria-pressed={is} aria-label={n ? `${name}: ${n} empty` : `${name}: all there, write new ones`} title={n ? `${n} of ${of} texts are empty` : 'All texts are there. Press to write new ones next to them'} onClick={() => flip([key])}>{words}{is && !phone && <Check size={12} aria-hidden />}{n || (is ? of : <Check size={15} aria-hidden />)}</Button>
  }
  const chip = (id: typeof only, label: string) => <FilterChip pressed={only === id} count={page.rows.filter((r) => fits(r, id)).length} onClick={() => { setOnly(id); setShown(STEP) }}>{label}</FilterChip>
  const empty = <EmptyState title={page.rows.length ? 'Nothing matches' : 'Every product has its texts'} description={page.rows.length ? undefined : 'A new product or a new market comes here by itself.'} action={page.rows.length ? <Button size="sm" onClick={() => { setQ(''); setOnly('all') }}>Show all</Button> : undefined} />
  return (
    <div className={s.choose}>
      <section className={s.left} aria-label="Where texts are empty">
        {page.open && <p className={s.openRun}><Sparkles size={14} aria-hidden /><span>{page.open.all - page.open.read} of {plural(page.open.all, 'place')} wait for you to read.</span><Button size="sm" touch={narrow} onClick={onOpen}>Go on reading</Button></p>}
        <div className={s.bar}>
          <Input size={narrow ? 'md' : 'sm'} touch={narrow} type="search" leadingIcon={<Search size={13} aria-hidden />} placeholder="Name or SKU" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          {asked.length > 0 && chip('asked', 'The ones you chose')}{chip('all', 'All with empty texts')}{chip('new', 'New products')}{chip('gaps', 'Some are missing')}
          <span className={s.push}><Button size="sm" variant="link" heldReason={marks.size ? null : 'No mark is set.'} onClick={() => onMarks(new Set())}>Take all marks off</Button></span>
        </div>
        {!rows.length ? empty : narrow ? (
          <>
            <div className={s.langs} role="group" aria-label="Mark a whole place">{places.map((p, i) => { const k = colKeys(i); return <Button key={p.key} touch aria-pressed={all(k)} active={all(k)} heldReason={k.length ? null : 'No text is empty there.'} onClick={() => flip(k)}>{placeWord(p.channel, p.market)}{marketWord(p.market) ? '' : ` ${p.language.toUpperCase()}`}</Button> })}</div>
            {rows.slice(0, shown).map((r) => (
              <section className={s.cardRow} key={r.id} aria-label={r.name || 'No name yet'}>
                <span className={s.prod}><Pic src={r.photo} /><span><b>{r.name || 'No name yet'}</b><small>{r.held ?? r.colours}</small></span></span>
                {!r.held && <span className={s.cardTiles}>{places.map((p, i) => { const t = tile(r, p, i, true); return t && <span key={p.key}>{t}</span> })}</span>}
              </section>
            ))}
          </>
        ) : (
          <div className={s.scroll}>
            <div role="table" aria-label="Where texts are empty" className={s.table} style={{ '--n': places.length } as CSSProperties}>
              <div role="row" aria-hidden className={s.over}><span />{channels.map((c) => { const wide = places.filter((p) => p.channel === c).length; return <span key={c} data-first="" style={{ gridColumn: `span ${wide}` }}>{wide === 1 ? (CHANNEL_NAME[c] ?? c).slice(0, 8) : CHANNEL_NAME[c] ?? c}</span> })}</div>
              <div role="row" className={s.heads}><span role="columnheader">Product</span>{places.map((p, i) => { const k = colKeys(i); return <span role="columnheader" key={p.key} data-first={first(i) ? '' : undefined}><Button variant="quiet" inline className={s.head} aria-pressed={all(k)} title={k.length ? `Mark every ${mode === 'EMPTY' ? 'empty ' : ''}text in ${p.languageName}` : 'No text is empty there'} onClick={() => flip(k)}>{head(p)}<small>{p.languageName}</small></Button></span> })}</div>
              {rows.slice(0, shown).map((r) => (
                <div role="row" className={s.row} key={r.id}>
                  <span role="rowheader"><span className={s.prod}><Checkbox aria-label={`All places of ${r.name || 'the product without a name'}`} disabled={!!r.held || !rowKeys(r).length} checked={all(rowKeys(r))} onChange={() => flip(rowKeys(r))} /><Pic src={r.photo} /><span><b title={r.name}>{r.name || 'No name yet'}</b><small title={r.held ?? undefined}>{r.held ?? (r.colours || r.sku)}</small></span></span></span>
                  {places.map((p, i) => <span role="cell" key={p.key} data-first={first(i) ? '' : undefined}>{tile(r, p, i)}</span>)}
                </div>
              ))}
            </div>
          </div>
        )}
        {rows.length > shown && <div className={s.more}><Button size="sm" onClick={() => setShown((n) => n + STEP)}>Show {Math.min(STEP, rows.length - shown)} more of {rows.length}</Button></div>}
        <div className={s.legend}><span><i className={s.tile} data-n="some">4</i> texts are empty: press to mark</span><span><i className={s.tile} data-n="some" aria-pressed="true" role="img" aria-label="marked">4</i> AI will write them</span><span><Check size={14} aria-hidden className={s.ok} /> all are there</span><span>– not sold there</span><span>Press a language to mark the whole column</span></div>
      </section>
      <aside className={s.rail} aria-label="What to write">
        <div className={s.railBody}>
          <div><h2>What to write</h2><div className={s.ticks}>{KINDS.map(([id, label]) => <Checkbox key={id} label={label} checked={kinds.includes(id)} onChange={() => onKinds(KINDS.map(([k]) => k).filter((k) => (k === id ? !kinds.includes(id) : kinds.includes(k))))} />)}</div></div>
          <div><h2>Where a text stands already</h2><div className={s.stack}>
            <RadioCard name="mode" title="Leave it alone" description="Only empty places get a text." checked={mode === 'EMPTY'} selected={mode === 'EMPTY'} onChange={() => onMode('EMPTY')} />
            <RadioCard name="mode" title="Write a new one next to it" description="You see both and pick one. The old one is not lost." checked={mode === 'NEXT_TO'} selected={mode === 'NEXT_TO'} onChange={() => onMode('NEXT_TO')} />
          </div></div>
          <div><h2>How it sounds</h2><p className={s.quiet}>{page.voice.text ? <><b>Voice of {page.voice.brand ?? 'your brand'}:</b> {page.voice.text}</> : <>Your brand has no voice yet: the AI writes plainly.</>} {page.voice.never > 0 && `${plural(page.voice.never, 'word')} ${page.voice.never === 1 ? 'is' : 'are'} never used. `}<Button asChild variant="link" inline><Link href="/marketing/content/brand-kit">Change it in the Brand kit</Link></Button></p></div>
          <div><h2>What it may say</h2><p className={s.quiet}>Only facts that stand in the product. When a fact is missing, the AI leaves it out and Nexus tells you.</p></div>
        </div>
        <div className={s.go}>
          <dl className={s.sum}><dt>Products and places</dt><dd>{sum.products} × {sum.places}</dd><dt>Texts for empty places</dt><dd>{sum.empty}</dd>{mode === 'NEXT_TO' && <><dt>New ones next to the old</dt><dd>{sum.next}</dd></>}<dt>Takes about</dt><dd>{sum.texts ? `${Math.max(1, Math.round(seconds / 60))} min` : '–'}</dd><dt>Costs about</dt><dd>{cents === null ? 'Not known' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(cents / 100)}</dd></dl>
          <Button variant="primary" touch={narrow} className={s.wide} heldReason={held ?? (busy ? 'One moment…' : !kinds.length ? 'Tick what to write.' : !sum.texts ? 'Mark a place in the table first.' : null)} onClick={onWrite}><Sparkles size={14} aria-hidden /> Write {sum.texts === 1 ? '1 text' : `${sum.texts || ''} texts`}</Button>
          <p className={s.quiet}>{held && !busy ? held : <><Languages size={13} aria-hidden className={s.inline} /> Each text in the language of its place, with an English line for you.</>}</p>
        </div>
      </aside>
    </div>
  )
}
