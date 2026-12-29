'use client'

/**
 * Where is my parcel? What a buyer opens from our mail, without a sign-in. The goods show only when the link proves that our mail
 * made it; a number typed by hand shows the towns and the times (the server decides, not this page).
 */
import { useRef, useState, type FormEvent } from 'react'
import { Check, Copy, ExternalLink, Home, MapPin, Package, PackageCheck, PackageOpen, PackageSearch, PackageX, RotateCw, Search, Truck, Undo2, Warehouse, TriangleAlert } from 'lucide-react'
import { Field } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { fill } from '../../_outside/buyerWords'
import { stampWords } from '../../_outside/days'
import { Goods } from '../../_outside/Goods'
import { BUYER_LANGS, type Lang } from '../../_outside/languages'
import { OutsideFrame, type Seller } from '../../_outside/OutsideFrame'
import { useBuyerLang } from '../../_outside/useBuyerLang'
import { parcelSays, TONE, type ParcelPage } from './parcelSays'
import s from '../../_outside/outside.module.css'

export interface ParcelProps {
  lang: Lang
  seller: Seller | null
  /** The number as the buyer knows it, without our mark of the business in front. */
  number: string
  /** Our mark of the business ("w.<business>."), or nothing: a number typed again stays in the same shop. */
  mark: string
  page: ParcelPage | null
  /** Null while the parcel was found; else why not. */
  fail: 'missing' | 'down' | null
  /** The server's clock when it answered: the page says "tomorrow" by it, the same in both pictures. */
  now: number
}
const ICON = { soon: PackageOpen, way: Truck, late: Truck, here: PackageCheck, missed: Truck, problem: TriangleAlert, back: Undo2, cancelled: PackageX }
const NO_WAY = ['back', 'cancelled']

export function Parcel({ lang: first, seller, number, mark, page, fail, now }: ParcelProps) {
  const { lang, setLang, w } = useBuyerLang(first)
  const p = w.parcel
  const frame = { who: seller, lang, langs: BUYER_LANGS, onLang: setLang, ask: { words: w.ask, button: w.write } }

  if (fail === 'down' || (!page && fail !== 'missing')) {
    return <OutsideFrame {...frame} tone="amber" icon={<TriangleAlert size={24} />} title={w.down} sub={w.downS}><Button variant="primary" size="lg" touch className={s.big} onClick={() => window.location.reload()}><RotateCw size={16} aria-hidden /> {w.again}</Button></OutsideFrame>
  }
  if (!page) {
    return (
      <OutsideFrame {...frame} tone="plain" icon={<PackageSearch size={24} />} title={p.lost} sub={seller ? p.lostS : p.lostS0}>
        <Again number={number} mark={mark} lang={lang} words={{ label: p.again, look: p.look, type: p.type }} />
      </OutsideFrame>
    )
  }
  const Icon = ICON[page.state]
  const here = page.state === 'here', gone = page.steps.find((step) => step.key === 'left')?.is === 'done'
  const stamp = (at: string) => stampWords(at, lang, page.timeZone)
  return (
    <OutsideFrame
      {...frame} tone={TONE[page.state]} icon={<Icon size={24} />} {...parcelSays(page, w, lang, now)}
      art={NO_WAY.includes(page.state) ? undefined : (
        <>
          <ol className={s.way} data-stops="3" aria-hidden>
            <li className={s.stop} data-now={gone ? undefined : ''}><Warehouse size={17} /></li><li className={s.line} data-next={gone ? undefined : ''} />
            <li className={s.stop} data-now={gone && !here ? '' : undefined} data-next={gone ? undefined : ''}><Truck size={18} /></li><li className={s.line} data-next={here ? undefined : ''} />
            <li className={s.stop} data-now={here ? '' : undefined} data-next={here ? undefined : ''}><Home size={17} /></li>
          </ol>
          <div className={s.places}>
            <Place town={page.places.from} words={gone ? p.from : p.fromNext} />
            <Place town={gone && !here ? page.nowPlace : null} words={gone && !here && page.nowPlace ? p.now : ''} />
            <Place town={page.places.to} words={p.to} />
          </div>
        </>
      )}
    >
      {page.carrier.url && gone && !here && page.state !== 'cancelled' && (
        <Button asChild variant="primary" size="lg" touch className={s.big}><a href={page.carrier.url} target="_blank" rel="noopener noreferrer"><MapPin size={17} aria-hidden /> {page.carrier.name ? fill(p.carrier, { carrier: page.carrier.name }) : p.carrierOnly} <ExternalLink size={14} aria-hidden /></a></Button>
      )}
      <section className={s.block} aria-label={p.items}>
        {page.goods && <Goods goods={page.goods} w={w} />}
        <div className={s.facts}>
          <span><small>{[p.number, page.carrier.name].filter(Boolean).join(' · ')}</small><span className={s.mono}>{number}</span></span>
          <CopyNumber number={number} copy={p.copy} copied={p.copied} />
        </div>
      </section>
      {page.state !== 'cancelled' && (
        <section className={s.block} aria-label={p.path}>
          <ol className={s.steps}>
            {page.steps.map((step) => {
              const now_ = step.is === 'now', bad = now_ && TONE[page.state] === 'amber'
              return (
                <li key={step.key} data-s={bad ? 'bad' : step.is} aria-current={now_ ? 'step' : undefined}>
                  <i aria-hidden>{step.is === 'done' ? <Check size={13} /> : now_ ? gone ? <Truck size={11} /> : <Package size={11} /> : null}</i>
                  <span><b>{p.steps[step.key]}</b>{now_ && gone && page.nowPlace && <small>{page.nowPlace}</small>}</span>
                  {step.at ? <time dateTime={step.at}>{stamp(step.at)}</time> : <span />}
                </li>
              )
            })}
          </ol>
        </section>
      )}
    </OutsideFrame>
  )
}

const Place = ({ town, words }: { town: string | null; words: string }) => <span>{town && <b>{town}</b>}{words && <span>{words}</span>}</span>

function CopyNumber({ number, copy, copied }: { number: string; copy: string; copied: string }) {
  const [done, setDone] = useState(false)
  const press = async () => { try { await navigator.clipboard.writeText(number); setDone(true); window.setTimeout(() => setDone(false), 3000) } catch { /* no right to the clipboard: the number stands beside the button */ } }
  return <Button touch onClick={() => void press()}>{done ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} <span aria-live="polite">{done ? copied : copy}</span></Button>
}

function Again({ number, mark, lang, words }: { number: string; mark: string; lang: Lang; words: { label: string; look: string; type: string } }) {
  const [empty, setEmpty] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const typed = (field.current?.value ?? '').replace(/\s+/g, '')
    if (!typed) { setEmpty(true); field.current?.focus(); return }
    window.location.assign(`/track/${encodeURIComponent(`${mark}${typed}`)}?lang=${lang}`)
  }
  return (
    <form className={s.form} onSubmit={submit} noValidate>
      <Field label={words.label} error={empty ? words.type : undefined}><Input ref={field} touch name="parcel" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={64} defaultValue={number} onChange={() => setEmpty(false)} /></Field>
      <Button type="submit" variant="primary" size="lg" touch className={s.big}><Search size={16} aria-hidden /> {words.look}</Button>
    </form>
  )
}
