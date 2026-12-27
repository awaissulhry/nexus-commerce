'use client'

/** At the right: in words, what "Done" does, before it does it. The money and the note are two questions; what a channel cannot do is said in the same place. */
import type { KeyboardEvent, ReactNode } from 'react'
import { Check, CornerDownLeft } from 'lucide-react'
import { placeOf, type Happens, type StationView } from '@nexus/shared/returns'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { cash, eur, firstName, plural } from '../_lib/words'
import { HappensSign } from '../_parts/parts'
import { goodsLine, oneGrade, paysNow, placeFor, type Given, type PayChoice } from './stationModel'
import s from './scan.module.css'

interface Shared { /** What went wrong with the press, in a place of its own above the button. */ wrong: ReactNode; view: StationView; given: Given; list: ReadonlyArray<Given | undefined>; pay: PayChoice; note: boolean; words: string; held: string | null; busy: boolean; onDone: () => void }
export function DoesSide({ wrong, view, given, list, pay, note, words, held, more, waits, busy, enter, payHint, touch, onPay, onNote, onDone }: Shared & { more: boolean; waits: number; /** Enter does what the button says. */ enter: boolean; /** The button pays by a "Yes" of this moment: it wants a press, not Enter. */ payHint: boolean; touch: boolean; onPay: (pay: PayChoice) => void; onNote: (note: boolean) => void }) {
  const ready = !!(given.grade || given.odd)
  const effect = view.grades.find((g) => g.grade === given.grade)
  const odd = list.some((g) => g?.odd)
  const same = oneGrade(list)
  const lines: Array<Happens & { ask?: 'pay' | 'note' }> = []
  if (odd) lines.push(...view.odd.happens)
  else if (effect) {
    const goods = goodsLine(view, given, list.length === 1)
    if (goods) lines.push(goods)
    const [, money, ...rest] = effect.happens
    if (list.length > 1 && !same) lines.push({ icon: 'money', words: 'Money later, in the return', sub: 'The pieces are not all the same: there you say how much for each' })
    else if (money) lines.push(view.pay.mode === 'NOW' && view.pay.held ? { ...money, words: 'No money from here now', sub: view.pay.held } : { ...money, ask: view.pay.mode === 'NOW' || view.pay.mode === 'THERE' ? 'pay' : undefined })
    lines.push(...rest)
  }
  const name = firstName(view.row)
  const text = view.note.text?.replace(/\s+/g, ' ').trim()
  const noteLine: Happens & { ask?: 'note' } = view.note.mode === 'NONE' || view.note.held ? { icon: 'mail', words: 'No note from here', sub: view.note.held ?? view.note.words } : { icon: 'mail', words: odd ? `Write to ${name}?` : `Send ${name} a note?`, sub: `${view.note.language ? `In ${view.note.language}: ` : ''}${odd ? '“We found another item in the parcel.”' : text ? `“${text.length > 110 ? `${text.slice(0, 107)}…` : text}”` : view.note.words}${view.note.mode === 'COPY' ? ' Copy it: the channel lets no tool write.' : ''}`, ask: 'note' }
  if (ready) lines.splice(odd ? lines.length : 2, 0, noteLine)
  const key = (event: KeyboardEvent) => { if (event.key === 'Enter' && payHint && !more) { event.preventDefault(); event.stopPropagation() } }
  return (
    <>
      <div className={s.head}>Done does this</div>
      <div className={s.body}>
        {!ready ? (!touch && <div className={s.wait}><span>Press a number from <b>1</b> to <b>5</b>.<br />Then you read here what happens.</span></div>) : (
          <ul className={s.does}>
            {lines.map((line) => (
              <li key={line.words}>
                <span aria-hidden><HappensSign icon={line.icon} size={16} /></span>
                <span><b>{line.words}</b><small>{line.sub}</small>
                  {line.ask === 'pay' && <span className={s.q}><SegmentedControl size="sm" touch={touch} ariaLabel={line.words} value={pay ?? ''} onChange={(v) => onPay(v as PayChoice)} options={view.pay.mode === 'NOW' ? [{ value: 'yes', label: 'Yes, pay it' }, { value: 'later', label: 'Later' }] : [{ value: 'yes', label: 'Open it after Done' }, { value: 'later', label: 'Later' }]} /></span>}
                  {line.ask === 'note' && <span className={s.q}><SegmentedControl size="sm" touch={touch} ariaLabel={line.words} value={note ? 'yes' : 'no'} onChange={(v) => onNote(v === 'yes')} options={[{ value: 'yes', label: view.note.mode === 'COPY' ? 'Yes, copy it' : 'Yes, send it' }, { value: 'no', label: 'No' }]} /></span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!wrong && ready && !odd && effect && effect.costEur !== undefined && <div className={s.cost}><span>This return costs us</span><b>{eur(effect.costEur)}</b><small>{effect.costWords}</small></div>}
        {wrong && <div className={s.wrongHere}>{wrong}</div>}
        <div className={s.done}>
          <Button variant="primary" size="lg" heldReason={held} onKeyDown={key} onClick={onDone}><Check size={17} aria-hidden /> {busy ? 'One moment…' : words} {enter && <CornerDownLeft size={15} role="img" aria-label="Enter" />}</Button>
          <span className={s.sub} role="status">{!ready ? (waits ? `${plural(waits, 'more')} ${waits === 1 ? 'waits' : 'wait'} after this one.`.replace('mores', 'more') : 'This is the last one that waits.') : payHint && !more ? 'Press the button: Enter does not pay. Money cannot be taken back.' : 'Grade and stock: Undo for 10 seconds. Money: no.'}</span>
        </div>
      </div>
    </>
  )
}

/** On the phone: one line of what happens, and the button, always in reach of the thumb. */
export function PhoneBar({ wrong, view, given, list, pay, note, words, held, busy, onDone }: Shared) {
  const odd = list.some((g) => g?.odd)
  const paid = paysNow(view, list, pay)
  const place = placeOf(placeFor(given, view.grades))
  const line = odd ? 'No stock, no money. The photos go to the claim.' : given.grade ? [`${place?.short ?? ''}${place?.id === 'SELLABLE' && list.length === 1 ? ` +${view.row.count}` : ''}`, paid && `pays ${firstName(view.row)} ${cash(paid.toPay)}`, note && !view.note.held && view.note.mode !== 'NONE' && 'sends a note'].filter(Boolean).join(' · ') : null
  return <div className={s.bar}>{wrong ?? (line && <span>{line}</span>)}<Button variant="primary" touch heldReason={held} onClick={onDone}><Check size={17} aria-hidden /> {busy ? 'One moment…' : words}</Button></div>
}
