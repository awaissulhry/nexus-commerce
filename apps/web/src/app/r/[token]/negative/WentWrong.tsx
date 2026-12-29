'use client'

/**
 * "What went wrong?": six big answers, what would help, a few words and photos if the buyer wants. It becomes a chat with a person
 * of the shop. The link to a public review stands here too, the same one that a happy buyer gets.
 */
import { useEffect, useRef, useState } from 'react'
import { Camera, CircleHelp, ExternalLink, HeartCrack, ImageOff, MessageSquareText, PackageX, Ruler, Send, Truck, X } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { PortalActionBar } from '@/design-system/patterns/PortalActionBar'
import { Button, Input, Spinner, Textarea, ToolbarButton } from '@/design-system/primitives'
import { fill, REASONS, WISHES, type Reason, type Wish } from '../../../_outside/buyerWords'
import { BUYER_LANGS, type Lang } from '../../../_outside/languages'
import { OutsideFrame, type Seller } from '../../../_outside/OutsideFrame'
import { useBuyerLang } from '../../../_outside/useBuyerLang'
import { sayUnhappy, type AnswerPage } from '../answers'
import s from '../../../_outside/outside.module.css'

const ICON: Record<Reason, typeof Ruler> = { SIZE: Ruler, LATE: Truck, BROKEN: HeartCrack, PHOTO: ImageOff, WRONG_ITEM: PackageX, OTHER: CircleHelp }
const PHOTO_MAX = 10 * 1024 * 1024
/** Kinds a phone sends as they are; asked like this, an iPhone turns its own kind into JPEG. */
const PHOTO_KINDS = ['image/jpeg', 'image/png', 'image/webp']
interface Photo { file: File; url: string }

export function WentWrong({ lang: first, seller, token, page }: { lang: Lang; seller: Seller | null; token: string; page: AnswerPage }) {
  const { lang, setLang, w } = useBuyerLang(first)
  const u = w.unhappy
  const [reason, setReason] = useState<Reason | null>(null)
  const [wish, setWish] = useState<Wish | null>(null)
  const [words, setWords] = useState('')
  const [photos, setPhotos] = useState<Photo[]>([])
  const [state, setState] = useState<'open' | 'busy' | 'sent'>('open')
  const [problem, setProblem] = useState<string | null>(null)
  const [press, setPress] = useState(() => '')
  const pressed = useRef(false)
  const picker = useRef<HTMLInputElement>(null)
  const kept = useRef<Photo[]>([])
  kept.current = photos
  useEffect(() => () => kept.current.forEach((photo) => URL.revokeObjectURL(photo.url)), [])

  const send = async () => {
    if (pressed.current || !reason) return
    pressed.current = true; setState('busy'); setProblem(null)
    // One number for this answer: when it is sent again after a fault, the shop still gets it once.
    const pressId = press || crypto.randomUUID()
    setPress(pressId)
    const done = await sayUnhappy(token, { reason, wish, words, language: lang, photos: photos.map((photo) => photo.file), pressId })
    pressed.current = false
    if (done === 'ok') { setState('sent'); return }
    setState('open'); setProblem(done === 'big' ? u.photoBig : u.failed)
  }
  const add = (files: FileList | null) => {
    const picked = [...(files ?? [])]
    if (picker.current) picker.current.value = ''
    const wrong = picked.find((file) => !PHOTO_KINDS.includes(file.type)), big = picked.find((file) => file.size > PHOTO_MAX)
    setProblem(wrong ? u.photoKind : big ? u.photoBig : photos.length + picked.length > page.photos ? fill(u.photoMax, { n: page.photos }) : null)
    const fine = picked.filter((file) => PHOTO_KINDS.includes(file.type) && file.size <= PHOTO_MAX).slice(0, page.photos - photos.length)
    setPhotos([...photos, ...fine.map((file) => ({ file, url: URL.createObjectURL(file) }))]); setPress('')
  }
  const drop = (photo: Photo) => { URL.revokeObjectURL(photo.url); setPhotos(photos.filter((p) => p !== photo)); setPress('') }
  const again = () => { photos.forEach((photo) => URL.revokeObjectURL(photo.url)); setPhotos([]); setWords(''); setReason(null); setWish(null); setPress(''); setState('open') }

  const shop = seller?.name ?? w.shop
  const review = page.reviewUrl
  const frame = { who: seller, lang, langs: BUYER_LANGS, onLang: setLang }
  if (state === 'sent') {
    return (
      <OutsideFrame {...frame} says="sent" tone="green" icon={<MessageSquareText size={24} />} title={u.done} sub={wish === 'NOTHING' ? u.doneNothing : u.doneS} ask={{ words: w.ask, button: w.write }}>
        {review && <section className={`${s.block} ${s.pad} ${s.form}`}><p className={s.quiet}>{u.review}</p><Button asChild size="lg" touch className={s.big}><a href={review} target="_blank" rel="noopener noreferrer">{u.reviewButton} <ExternalLink size={14} aria-hidden /></a></Button></section>}
        <Button variant="link" touch className={s.link} onClick={again}>{u.more}</Button>
      </OutsideFrame>
    )
  }
  const busy = state === 'busy'
  const held = busy ? u.sending : reason ? null : u.pick
  return (
    <OutsideFrame {...frame} says="open" tone="plain" icon={<MessageSquareText size={24} />} title={u.title} sub={fill(u.sub, { shop })}>
      <Choice label={u.title} className={s.reasons} values={REASONS} value={reason} onPick={(next) => { setReason(next); setPress('') }} draw={(key) => { const Icon = ICON[key]; return <><Icon size={19} aria-hidden /><span>{u.reasons[key]}</span></> }} item={s.reason} />
      <div className={s.form}>
        <h2 className={s.h}>{u.want}</h2>
        <Choice label={u.want} className={s.wants} values={WISHES} value={wish} onPick={(next) => { setWish(next); setPress('') }} draw={(key) => u.wishes[key]} item={s.want} />
      </div>
      <Textarea rows={2} honourRows aria-label={u.words} placeholder={u.words} maxLength={4000} value={words} onChange={(e) => { setWords(e.target.value); setPress('') }} />
      {page.photos > 0 && (
        <div className={s.photos}>
          {photos.map((photo) => (
            <span key={photo.url} className={s.photo}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the buyer's own photo, still on their phone */}
              <img src={photo.url} alt={photo.file.name} />
              <ToolbarButton className={s.photoOff} icon={<X size={14} aria-hidden />} label={u.photoOff} tooltip={false} onClick={() => drop(photo)} />
            </span>
          ))}
          {photos.length < page.photos && <Button touch className={s.photoAdd} onClick={() => picker.current?.click()}><Camera size={16} aria-hidden /> {u.photo}</Button>}
          <Input ref={picker} fieldClassName={s.hiddenFile} type="file" accept={PHOTO_KINDS.join(',')} multiple tabIndex={-1} aria-hidden onChange={(e) => add(e.target.files)} />
        </div>
      )}
      {review && <p className={s.quiet}>{u.review} <a href={review} target="_blank" rel="noopener noreferrer">{u.reviewButton}</a></p>}
      {problem && <div className={s.onlyWide}><Banner tone="danger">{problem}</Banner></div>}
      <div className={s.onlyWide}><Button variant="primary" size="lg" touch className={s.big} heldReason={held} onClick={() => void send()}>{busy ? <Spinner size={16} /> : <Send size={16} aria-hidden />} {busy ? u.sending : u.send}</Button></div>
      <div className={s.onlyPhone}>
        {/* The words stand in the bar: below it nobody saw that the answer did not arrive. */}
        <PortalActionBar aboveBottomBar={false} note={problem && <span role="alert" className={s.barProblem}>{problem}</span>} label={u.send} labels={{ busy: u.sending }} action={{ label: u.send, icon: <Send size={16} aria-hidden />, busy, heldReason: reason ? null : u.pick, onClick: () => void send() }} />
      </div>
    </OutsideFrame>
  )
}

interface ChoiceProps<T extends string> { label: string; className: string; item: string; values: readonly T[]; value: T | null; onPick: (value: T) => void; draw: (value: T) => React.ReactNode }
/** One of a few big buttons. By keyboard: Tab comes in, the arrows move and pick, as in every group of one choice. */
function Choice<T extends string>({ label, className, item, values, value, onPick, draw }: ChoiceProps<T>) {
  const group = useRef<HTMLDivElement>(null)
  const move = (event: React.KeyboardEvent, at: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = (at + step + values.length) % values.length
    onPick(values[next])
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
  }
  return (
    <div ref={group} className={className} role="radiogroup" aria-label={label}>
      {values.map((key, i) => <Button key={key} touch role="radio" aria-checked={value === key} tabIndex={value === key || (value === null && i === 0) ? 0 : -1} className={item} onClick={() => onPick(key)} onKeyDown={(event) => move(event, i)}>{draw(key)}</Button>)}
    </div>
  )
}
