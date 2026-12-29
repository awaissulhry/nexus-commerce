'use client'

/** The chosen day: add something, then every date of the day; the chosen one is open, with the button to the page that owns it. */
import { useEffect, useRef, useState } from 'react'
import { Lock, PackageOpen, Plus } from 'lucide-react'
import { Button, Input } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { DayAnswer, Entry } from '../_lib/answers'
import { dayNo, dayWords, monthName, onDay, progress, spanWords, weekday } from '../_lib/days'
import { kindOf } from './kinds'
import s from './panel.module.css'

export type AddKind = 'Sale' | 'Price change' | 'Event' | 'Reminder' | 'Note'
export const ADD_KINDS: AddKind[] = ['Sale', 'Price change', 'Event', 'Reminder', 'Note']
export interface DayPanelProps {
  day: string; today: string; entries: readonly Entry[]; /** Dates of the day that the chips hide. */ hidden: number; /** Set while the dates are not here: "nothing" is not known then. */ unread?: string; daily: DayAnswer | null; picked: string | null; adding: 'Reminder' | 'Note' | null
  held: Record<AddKind, string | null>
  onPick: (id: string | null) => void; onAdd: (k: AddKind) => void; onSave: (k: 'Reminder' | 'Note', text: string) => void; onMore: (k: 'Reminder' | 'Note', text: string) => void; onStopAdd: () => void; onMove: (e: Entry) => void; onEdit: (e: Entry) => void; onDone: (e: Entry) => void
}

export function AddRow({ held, adding, touch, onAdd }: { held: Record<AddKind, string | null>; adding: string | null; touch?: boolean; onAdd: (k: AddKind) => void }) {
  return (
    <div className={s.add} role="group" aria-label="Add">
      {!touch && <Plus size={13} aria-hidden />}
      {ADD_KINDS.map((k) => <Button key={k} size={touch ? undefined : 'xs'} touch={touch} aria-label={`Add: ${k}`} aria-pressed={adding === k} heldReason={held[k]} onClick={() => onAdd(k)}>{k}</Button>)}
    </div>
  )
}
export function AddForm({ kind, day, touch, onSave, onMore, onStop }: { kind: 'Reminder' | 'Note'; day: string; touch?: boolean; onSave: (text: string) => void; onMore: (text: string) => void; onStop: () => void }) {
  const [text, setText] = useState('')
  const box = useRef<HTMLFormElement>(null)
  useEffect(() => { box.current?.querySelector('input')?.focus() }, [kind, day])
  const size = touch ? undefined : 'sm' as const
  return (
    <form ref={box} className={s.form} onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSave(text.trim()) }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onStop() } }}>
      <Input size={size} touch={touch} aria-label={`${kind} for ${dayWords(day)}`} placeholder={kind === 'Reminder' ? 'What must you not forget?' : 'Your note'} value={text} onChange={(e) => setText(e.target.value)} />
      <Button size={size} touch={touch} variant="primary" type="submit" heldReason={text.trim() ? null : 'Write something first'}>Save</Button>
      <Button size={size} touch={touch} variant="link" onClick={() => onMore(text.trim())}>More…</Button>
    </form>
  )
}

export function DayPanel(p: DayPanelProps) {
  const { day, today, entries, picked, daily } = p
  const mine = entries.filter((e) => onDay(e, day) && !(e.tone === 'late' && e.kind === 'arrive' && day === today)).sort((a, b) => Number(b.tone !== null) - Number(a.tone !== null) || Number(!!a.until) - Number(!!b.until) || b.from.localeCompare(a.from))
  const late = day === today ? entries.filter((e) => e.kind === 'arrive' && e.tone === 'late') : []
  const old = day === today ? entries.filter((e) => e.kind !== 'arrive' && e.tone === 'late' && e.from < today && !onDay(e, day)) : []
  const lateOpen = picked === 'late' || late.some((e) => e.id === picked)
  return (
    <aside className={s.panel} aria-label={`The day: ${dayWords(day)}`}>
      <header className={s.top}><h2>{weekday(day)} {dayNo(day)} {monthName(day)}</h2><span>{day === today ? 'Today' : progress({ from: day, until: null }, day, today)}</span></header>
      <AddRow held={p.held} adding={p.adding} onAdd={p.onAdd} />
      {p.adding && <AddForm kind={p.adding} day={day} onSave={(text) => p.onSave(p.adding!, text)} onMore={(text) => p.onMore(p.adding!, text)} onStop={p.onStopAdd} />}
      <div className={s.scroll}>
        {mine.length + late.length + old.length === 0 && <p className={s.empty}>{p.unread ?? 'Nothing on this day'}{p.hidden > 0 ? `. ${p.hidden} hidden by the kinds above` : ''}.</p>}
        <ul className={s.list}>
          {late.length > 0 && (
            <li className={s.item} data-kind="arrive" data-tone="late" data-open={lateOpen || undefined}>
              <Button variant="quiet" className={s.line} aria-expanded={lateOpen} onClick={() => p.onPick(lateOpen ? null : 'late')}><PackageOpen size={14} aria-hidden /><span><b>{late.length === 1 ? late[0].text : `${late.length} deliveries are late`}</b><small>{late.length === 1 ? late[0].detail : late.map((e) => e.text.replace('Late: ', '')).join(', ')}</small></span></Button>
              {lateOpen && <div className={s.more}>{late.map((e) => <div key={e.id} className={s.late}><span><b>{e.title}</b><small>{e.detail}</small></span>{e.owner && <Button size="sm" asChild><Link href={e.owner.href}>{e.owner.label}</Link></Button>}</div>)}</div>}
            </li>
          )}
          {[...old, ...mine].map((e) => <Item key={e.id} e={e} day={day} today={today} open={picked === e.id} onPick={p.onPick} onMove={p.onMove} onEdit={p.onEdit} onDone={p.onDone} />)}
        </ul>
        {!!daily && (daily.lines.length > 0 || daily.failed.length > 0) && daily.day === day && (
          <><h3 className={s.sub}>Every day</h3><ul className={s.daily}>{daily.lines.map((l) => <li key={l.words}>{l.href ? <Link href={l.href}>{l.words}</Link> : l.words}</li>)}{daily.failed.map((f) => <li key={f}>{f} could not be read</li>)}</ul></>
        )}
      </div>
    </aside>
  )
}

function Item({ e, day, today, open, onPick, onMove, onEdit, onDone }: { e: Entry; day: string; today: string; open: boolean } & Pick<DayPanelProps, 'onPick' | 'onMove' | 'onEdit' | 'onDone'>) {
  const k = kindOf(e.kind), Icon = k.icon
  const box = useRef<HTMLLIElement>(null)
  useEffect(() => { if (open) box.current?.scrollIntoView({ block: 'nearest' }) }, [open])
  return (
    <li ref={box} className={s.item} data-kind={e.kind} data-tone={e.tone ?? undefined} data-open={open || undefined} data-done={e.own?.done || undefined}>
      <Button variant="quiet" className={s.line} aria-expanded={open} onClick={() => onPick(open ? null : e.id)}>
        <Icon size={14} aria-hidden />
        <span><b>{e.title}</b><small>{e.until ? `${spanWords(e)} · ${progress(e, day, today)}` : e.tone === 'late' ? `Since ${dayWords(e.from)}` : k.one}{e.own?.done ? ' · done' : ''}{e.source ? ` · ${e.source}` : ''}</small></span>
      </Button>
      {open && <EntryBody e={e} onMove={onMove} onEdit={onEdit} onDone={onDone} />}
    </li>
  )
}
export function EntryBody({ e, touch, onMove, onEdit, onDone }: { e: Entry; touch?: boolean } & Pick<DayPanelProps, 'onMove' | 'onEdit' | 'onDone'>) {
  const size = touch ? undefined : 'sm' as const
  return (
    <div className={s.more}>
      {e.detail && <p>{e.detail}</p>}
      {e.facts.length > 0 && <dl>{e.facts.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>}
      <div className={s.buttons}>
        {e.owner && <Button size={size} touch={touch} variant="primary" asChild><Link href={e.owner.href}>{e.owner.label}</Link></Button>}
        {e.own && e.kind === 'reminder' && <Button size={size} touch={touch} variant={e.own.done ? undefined : 'primary'} onClick={() => onDone(e)}>{e.own.done ? 'Not done yet' : 'Done'}</Button>}
        {!e.lock && <Button size={size} touch={touch} onClick={() => onMove(e)}>Move</Button>}
        {e.own && <Button size={size} touch={touch} onClick={() => onEdit(e)}>Change</Button>}
      </div>
      {e.lock && <p className={s.lock}><Lock size={12} aria-hidden /> {e.lock}</p>}
    </div>
  )
}
