'use client'

/** Suppliers › a supplier › Follow-ups: what to do and when. The ones that are due stand under "Do today" too. */
import { useState } from 'react'
import { Check, Plus, X } from 'lucide-react'
import { useToast } from '@/design-system/components'
import { Button, Input, Pill } from '@/design-system/primitives'
import { DayField } from '../_buying/DayField'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { isoDay, relativeDay, shortDay } from '../_buying/buyingWords'
import { followTone } from './supplierColumns'
import type { SupplierWindowRead } from './supplierTypes'
import s from '../_buying/buying.module.css'

const inDays = (n: number) => isoDay(new Date(Date.now() + n * 86_400_000))

export function SupplierFollowUps({ w, narrow, held, onChanged }: { w: SupplierWindowRead; narrow: boolean; held: string | null; onChanged: () => void }) {
  const { toast } = useToast()
  const [words, setWords] = useState('')
  const [date, setDate] = useState(inDays(7))
  const [busy, setBusy] = useState(false)
  const url = `${SUPPLIERS_API}/${w.supplier.id}/followups`
  const run = async (work: () => Promise<unknown>) => { setBusy(true); try { await work() } catch (e) { toast(wordsOf(e), 'danger') } finally { setBusy(false) } onChanged() }
  const add = () => { if (words.trim() && date) void run(async () => { await request('POST', url, { title: words, dueDate: date }); setWords('') }) }
  const undo = (text: string, body: () => Promise<unknown>) => toast(<span className={s.row}>{text} <Button size="sm" onClick={() => void run(body)}>Undo</Button></span>, 'success', { duration: 8000 })
  const done = (id: string, what: string) => void run(async () => { await request('PATCH', `${url}/${id}`, { status: 'DONE' }); undo(`${what}: done.`, () => request('PATCH', `${url}/${id}`, { status: 'OPEN' })) })
  const tomorrow = (id: string, was: string) => void run(async () => { await request('PATCH', `${url}/${id}`, { dueDate: inDays(1) }); undo('Moved to tomorrow.', () => request('PATCH', `${url}/${id}`, { dueDate: was })) })
  const open = w.followUps.filter((f) => f.status === 'OPEN')
  const finished = w.followUps.filter((f) => f.status === 'DONE').sort((a, b) => Date.parse(b.completedAt ?? b.dueDate) - Date.parse(a.completedAt ?? a.dueDate)).slice(0, 20)
  return (
    <>
      <div className={s.tools}>
        <Input size="sm" touch={narrow} fieldClassName={s.grow} aria-label="What to do" placeholder="What to do: ask for the photos" maxLength={300} value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <div className={s.when}><DayField size="sm" value={date} onChange={setDate} ariaLabel="When" /></div>
        <Button size="sm" variant="primary" touch={narrow} heldReason={held ?? (busy ? 'Saving…' : !words.trim() ? 'Write what to do first' : date ? null : 'Set the day first')} onClick={add}><Plus size={13} aria-hidden /> Add</Button>
      </div>
      <section className={s.sheet} aria-label="Follow-ups">
        <div className={s.list}>
          {!open.length && !finished.length && <span className={s.muted}>Nothing to do. Write above what you want to remember.</span>}
          {open.map((f) => {
            const tone = followTone(f.dueDate)
            return (
              <div className={s.item} key={f.id}>
                <Pill tone={tone === 'bad' ? 'danger' : tone === 'warn' ? 'warning' : 'neutral'} size="sm" dot>{relativeDay(f.dueDate)}</Pill>
                <span className={s.stack}><b className={s.whole}>{f.words}</b>{(f.next || f.by) && <span className={`${s.sub} ${s.whole}`}>{[f.next, f.by].filter(Boolean).join(' · ')}</span>}</span><span className={s.grow} />
                <Button size="sm" touch={narrow} heldReason={held ?? (busy ? 'One moment' : null)} onClick={() => tomorrow(f.id, f.dueDate)}>Tomorrow</Button>
                <Button size="sm" variant={tone ? 'primary' : 'secondary'} touch={narrow} heldReason={held ?? (busy ? 'One moment' : null)} onClick={() => done(f.id, f.words)}><Check size={13} aria-hidden /> Done</Button>
              </div>
            )
          })}
          {finished.map((f) => <div className={s.item} key={f.id}><Pill tone="success" size="sm">Done {shortDay(f.completedAt ?? f.dueDate)}</Pill><span className={s.muted}>{f.words}</span><span className={s.grow} />{!held && <Button variant="quiet" size="sm" touch={narrow} aria-label={`Remove ${f.words}`} onClick={() => void run(() => request('DELETE', `${url}/${f.id}`))}><X size={13} aria-hidden /></Button>}</div>)}
        </div>
      </section>
    </>
  )
}
