'use client'

/** A note, a reminder or an own event, with everything it can hold. Taking it away has its Undo. */
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { DateField, Field, Modal } from '@/design-system/components'
import { Button, Input, SegmentedControl, Textarea } from '@/design-system/primitives'
import { typedNumber } from '../../../pricing/_lib/words'
import { addDays } from '../_lib/days'
import s from './calendar.module.css'

export interface Draft { id: string | null; kind: 'NOTE' | 'REMINDER' | 'EVENT'; title: string; from: string; until: string; words: string; lift: string; prep: string; updatedAt?: string }
export function EditWindow({ start, touch, error, busy, onClose, onSave, onRemove }: { start: Draft; touch: boolean; error: string | null; busy: boolean; onClose: () => void; onSave: (draft: Draft) => void; onRemove: (draft: Draft) => void }) {
  const [d, setD] = useState(start)
  const set = (change: Partial<Draft>) => setD((was) => ({ ...was, ...change }))
  const event = d.kind === 'EVENT', lift = typedNumber(d.lift), prep = typedNumber(d.prep)
  const wrong = !d.title.trim() ? 'Write what it is' : !d.from ? 'Choose the day' : d.until && d.until < d.from ? 'The last day must not be before the first day' : event && (lift === null || lift < 1 || lift >= 100) ? 'Orders: a number from 1' : event && (prep === null || !Number.isInteger(prep) || prep > 365) ? 'Days before: from 0 to 365' : null
  const size = touch ? undefined : 'sm' as const
  return (
    <Modal open onClose={onClose} size="sm" sheet title={start.id ? `Change the ${event ? 'event' : d.kind === 'NOTE' ? 'note' : 'reminder'}` : event ? 'New event' : 'Note or reminder'} subtitle={event ? 'It lifts what Nexus expects you to sell, and sets the last day to order.' : undefined} footer={(
      <>
        {start.id && <Button size={size} touch={touch} variant="danger-outline" onClick={() => onRemove(d)}><Trash2 size={13} aria-hidden /> Take away</Button>}
        <span className="grow" /><Button size={size} touch={touch} variant="primary" heldReason={busy ? 'It is being saved' : wrong} onClick={() => onSave(d)}>Save</Button>
      </>
    )}>
      <div className={s.edit}>
        {error && <p className={s.askWarn} role="alert">{error}</p>}
        {!event && <SegmentedControl size="sm" touch={touch} ariaLabel="Kind" value={d.kind} onChange={(v) => set({ kind: v as Draft['kind'] })} options={[{ value: 'REMINDER', label: 'Reminder' }, { value: 'NOTE', label: 'Note' }]} />}
        <Field label={event ? 'Name of the event' : 'What it is'}><Input size={size} touch={touch} data-autofocus value={d.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <div className={s.editDays}>
          <Field label="First day"><DateField size={size} clearable={false} value={d.from} onChange={(v) => set({ from: v, ...(d.until && v > d.until ? { until: '' } : {}) })} /></Field>
          <Field label="Last day"><DateField size={size} min={d.from ? addDays(d.from, 1) : undefined} placeholder="Same day" value={d.until} onChange={(v) => set({ until: v })} /></Field>
        </div>
        {event && <div className={s.editDays}>
          <Field label="Orders, how many times as many"><Input size={size} touch={touch} inputMode="decimal" suffix="×" value={d.lift} onChange={(e) => set({ lift: e.target.value })} /></Field>
          <Field label="Order the goods before"><Input size={size} touch={touch} inputMode="numeric" suffix="days" value={d.prep} onChange={(e) => set({ prep: e.target.value })} /></Field>
        </div>}
        <Field label="More words"><Textarea rows={3} value={d.words} onChange={(e) => set({ words: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}
