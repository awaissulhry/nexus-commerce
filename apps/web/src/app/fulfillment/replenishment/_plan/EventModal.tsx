'use client'

/**
 * Plan › Events — "New event" / "Edit event · <name>" (board R13): name, dates, scope (channel, market, product type),
 * lift on sales and prep days; "Last day to PO" follows (start − prep days). Saved for the whole business; suggestions
 * pick it up at the next 04:30 run. Only CUSTOM events open here (Pricing events stay edited in Pricing).
 *
 * Footer: Delete event… (left, edit only) · Cancel · Save event.
 */
import { useState } from 'react'
import { DateField, Field, Modal } from '@/design-system/components'
import { Button, Input, SegmentedControl, Select } from '@/design-system/primitives'
import {
  CHANNELS, DEFAULT_PREP_DAYS, LIFTS, MARKETS, emptyEventForm, eventErrors, eventFormOf, formDeadlineWords,
  type EventForm, type RetailEvent,
} from './eventsModel'
import s from './plan.module.css'

export interface EventModalProps {
  event: RetailEvent | null
  heldReason: string | null
  busy: boolean
  error: string | null
  onClose: () => void
  onSave: (form: EventForm) => void
  onDelete: (event: RetailEvent) => void
}

const OTHER = 'other'

export function EventModal({ event, heldReason, busy, error, onClose, onSave, onDelete }: EventModalProps) {
  const [form, setForm] = useState<EventForm>(() => (event ? eventFormOf(event) : emptyEventForm()))
  const [tried, setTried] = useState(false)
  const preset = LIFTS.map(String).includes(String(Number(form.lift))) && form.lift.trim() !== ''
  const [other, setOther] = useState(!preset)
  const errors = eventErrors(form)
  const shown = tried ? errors : {}
  const set = <K extends keyof EventForm>(k: K, v: EventForm[K]) => setForm(f => ({ ...f, [k]: v }))
  const held = heldReason ?? (busy ? 'Saving…' : null)
  const save = () => {
    setTried(true)
    if (Object.keys(errors).length) return
    onSave(form)
  }
  const deadline = formDeadlineWords(form)
  const markets = MARKETS.includes(form.marketplace as (typeof MARKETS)[number]) ? MARKETS : [...MARKETS, form.marketplace]

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      busy={busy}
      title={event ? `Edit event · ${event.name}` : 'New event'}
      subtitle="Saved for the whole business. Suggestions pick it up at the next 04:30 run, or press Recompute on Health."
      footer={(
        <div className={s.footerSplit}>
          {event ? <Button variant="danger-outline" heldReason={held} onClick={() => onDelete(event)}>Delete event…</Button> : <span />}
          <span className={s.actions}>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" heldReason={held} onClick={save}>Save event</Button>
          </span>
        </div>
      )}
    >
      <div className={s.formStack}>
        <div className={s.formGrid}>
          <Field label="Name" error={shown.name} htmlFor="event-name">
            <Input id="event-name" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Spring season" />
          </Field>
          <Field label="Starts" error={shown.startDate}>
            <DateField value={form.startDate} onChange={v => set('startDate', v)} ariaLabel="Starts" />
          </Field>
          <Field label="Ends" error={shown.endDate}>
            <DateField value={form.endDate} onChange={v => set('endDate', v)} ariaLabel="Ends" min={form.startDate || undefined} />
          </Field>
          <Field label="Channels" htmlFor="event-channel">
            <Select id="event-channel" value={form.channel} onChange={e => set('channel', e.target.value)}>
              {CHANNELS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
          <Field label="Markets" htmlFor="event-market">
            <Select id="event-market" value={form.marketplace} onChange={e => set('marketplace', e.target.value)}>
              {markets.map(m => <option key={m} value={m}>{m || 'All markets'}</option>)}
            </Select>
          </Field>
          <Field label="Products" hint="A product type, like jacket. Empty = every product." htmlFor="event-type">
            <Input id="event-type" value={form.productType} onChange={e => set('productType', e.target.value)} placeholder="jacket" />
          </Field>
        </div>
        <Field label="Lift on sales" error={shown.lift}>
          <SegmentedControl
            ariaLabel="Lift on sales"
            value={other ? OTHER : String(Number(form.lift))}
            onChange={v => {
              if (v === OTHER) { setOther(true); return }
              setOther(false)
              set('lift', v)
            }}
            options={[...LIFTS.map(l => ({ value: String(l), label: `×${l}` })), { value: OTHER, label: 'Other…' }]}
          />
          {other && <Input aria-label="Lift, other" inputMode="decimal" value={form.lift} onChange={e => set('lift', e.target.value)} prefix="×" placeholder="2.5" />}
        </Field>
        <div className={s.formTwo}>
          <Field label="Prep days" hint={`Default ${DEFAULT_PREP_DAYS}. Long enough for the slowest supplier's lead time.`} error={shown.prepDays} htmlFor="event-prep">
            <Input id="event-prep" inputMode="numeric" value={form.prepDays} onChange={e => set('prepDays', e.target.value)} suffix="days" />
          </Field>
          <Field label="Last day to PO">
            <p className={s.muted}>
              {deadline ? <><strong>{deadline}</strong>. Suggestions show &quot;last day to PO&quot; from tomorrow.</> : 'Pick the start and the prep days.'}
            </p>
          </Field>
        </div>
        {error && <p className={s.bad} role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
