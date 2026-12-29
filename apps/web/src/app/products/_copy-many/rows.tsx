'use client'

/** The lines of "Copy to other markets" for many products: a value old → new, a word to pick for many at once, and what is left out. */
import { useState, type ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { Banner, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, Select } from '@/design-system/primitives'
import { forWhom, placeName } from '../[id]/edit/_studio/copy-markets/model'
import { plural } from '../_tabs/places'
import { isReady, leftLines, some, stopNow, ticksFor, type Lists, type Look, type ManyItem, type ManyPlace, type ManyProduct, type Question, type Typed } from './model'
import s from './copy-many.module.css'

/** Longer than its three lines: a phone holds fewer letters in them. */
const LONG = 150, LONG_NARROW = 100
export function Head({ product, children }: { product: ManyProduct; children?: ReactNode }) {
  return <div className={s.head}><Thumbnail src={product.photo} alt="" size="lg" hoverPreview={false} /><div className={s.who}><h3>{product.name || product.sku}</h3><p className={s.sku}>{product.sku}{product.productIds.length > 0 && ` · only ${plural(product.productIds.length, 'size')}`}</p></div>{children}</div>
}
function All({ keys, label, of, ticks, held, flip }: { keys: readonly string[]; label: string; /** Whose, for a screen reader. */ of?: string; ticks: ReadonlySet<string>; held: boolean; flip: (keys: readonly string[], to: boolean) => void }) {
  const on = keys.filter((k) => ticks.has(k)).length
  return <Checkbox ref={(box) => { if (box) box.indeterminate = on > 0 && on < keys.length }} label={label} aria-label={of && `${label} of ${of}`} checked={keys.length > 0 && on === keys.length} disabled={held} onChange={() => flip(keys, on < keys.length)} />
}
export { All as TickAll }

function Value({ item, place, ticked, held, onFlip }: { item: ManyItem; place: string; ticked: boolean; held: boolean; onFlip: () => void }) {
  const [whole, setWhole] = useState(false), narrow = useNarrow(), long = [item.was, item.value].some((t) => t.length > (narrow ? LONG_NARROW : LONG) || t.split('\n').length > 3)
  return (
    <div className={s.row} data-on={ticked || undefined} data-whole={whole || undefined}>
      <Checkbox aria-label={`${item.label} for ${place}`} checked={ticked} disabled={held} onChange={onFlip} />
      <span className={s.fact}><b>{item.label}</b><small>{forWhom({ ...item, options: null })}</small></span>
      <span className={s.old} data-name="There now"><span className={s.clip}>{item.was || 'empty'}</span></span><ArrowRight size={14} aria-hidden />
      <span className={s.new} data-name="After"><span className={s.clip}>{item.value}</span>{long && <Button variant="link" inline size={narrow ? 'md' : 'sm'} aria-expanded={whole} onClick={() => setWhole((x) => !x)}>{whole ? 'Show less' : 'Show all of it'}</Button>}</span>
    </div>
  )
}

/** One product: what comes over as it is, place by place. */
export function ReadyProduct({ product, look, places, ticks, trouble, held, flip, onAgain }: { product: ManyProduct; look: Look; places: readonly ManyPlace[]; ticks: ReadonlySet<string>; trouble: readonly string[]; held: boolean; flip: (keys: readonly string[], to: boolean) => void; onAgain: () => void }) {
  const ready = look.items.filter(isReady), name = product.name || product.sku
  return (
    <section className={s.product} aria-label={name}>
      <Head product={product}>{ready.length > 1 && <All keys={ready.map((i) => i.key)} label={`All ${ready.length}`} of={name} ticks={ticks} held={held} flip={flip} />}</Head>
      {look.problem && <Banner tone="warning" action={<Button size="sm" heldReason={held ? 'One moment…' : null} onClick={onAgain}>Look again</Button>}>{look.problem}</Banner>}
      {trouble.length > 0 && <Banner tone="warning" title="Not copied"><ul className={s.trouble}>{trouble.map((t) => <li key={t}>{t}</li>)}</ul></Banner>}
      {places.map((p) => { const mine = ready.filter((i) => i.spot === p.spot); return mine.length > 0 && (
        <div className={s.place} key={p.spot}>
          <h4>{placeName(p)}{!product.at.includes(p.spot) && <Pill size="sm" tone="neutral">a draft is made</Pill>}</h4>
          {mine.map((i) => <Value key={i.key} item={i} place={`${name}, ${placeName(p)}`} ticked={ticks.has(i.key)} held={held} onFlip={() => flip([i.key], !ticks.has(i.key))} />)}
        </div>
      ) })}
    </section>
  )
}

/** One word for every product that asks the same. */
export function QuestionRow({ q, place, value, names, lists, ticks, byAi, held, flip, onSay }: { q: Question; place: ManyPlace; value: string; names: (id: string) => string; lists: Lists; ticks: ReadonlySet<string>; byAi: boolean; held: boolean; flip: (keys: readonly string[], to: boolean) => void; onSay: (value: string) => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, typed: Typed = { [q.key]: value }, free = [...ticksFor(new Set(), q, value)], on = free.filter((k) => ticks.has(k)).length, where = placeName(place), options = q.list ? lists[q.list] ?? [] : []
  const stop = free.length ? null : stopNow(q.items[0], typed), label = `${q.label} for ${where}, “${q.from}”`
  return (
    <div className={s.row} data-on={on > 0 || undefined}>
      <Checkbox ref={(box) => { if (box) box.indeterminate = on > 0 && on < free.length }} aria-label={label} checked={free.length > 0 && on === free.length} disabled={held || !free.length} onChange={() => flip(free, on < free.length)} />
      <span className={s.fact}><b>{q.label}</b><small>{where}</small><small title={q.products.map(names).join('\n')}>{q.products.length === 1 ? names(q.products[0]) : plural(q.products.length, 'product')}</small></span>
      <span className={s.old} data-name="It says"><span className={s.clip}>{q.from}</span></span><ArrowRight size={14} aria-hidden />
      <span className={s.new} data-name={`For ${where}`}>
        {q.list && !q.open ? <Select size={size} touch={narrow} aria-label={label} value={value} disabled={held} onChange={(e) => onSay(e.target.value)}><option value="">Pick a word…</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
          : <Input size={size} touch={narrow} aria-label={label} placeholder={`in ${place.languageName}`} value={value} disabled={held} onChange={(e) => onSay(e.target.value)} />}
        <small>{byAi ? 'Proposed by AI. Look, then tick' : value.trim() && stop ? stop : q.note ?? `Write it in ${place.languageName}`}</small>
      </span>
    </div>
  )
}

/** What does not come over, and why. */
export function LeftProduct({ product, look, places }: { product: ManyProduct; look: Look; places: readonly ManyPlace[] }) {
  return (
    <section className={s.product} aria-label={product.name || product.sku}>
      <Head product={product} />
      {places.map((p) => { const lines = leftLines(look.items, p.spot); return lines.length > 0 && <div className={s.place} key={p.spot}><h4>{placeName(p)}</h4><ul className={s.left}>{lines.map((l) => <li key={l}>{l}.</li>)}</ul></div> })}
    </section>
  )
}
export const NotThere = ({ place, products }: { place: ManyPlace; products: readonly ManyProduct[] }) => products.length > 0 && <p className={s.quiet}>Not listed on {placeName(place)}, so there is nothing to copy from: {some(products.map((p) => p.name || p.sku))}.</p>
