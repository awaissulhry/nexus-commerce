'use client'

/** A special day: its name, from and to with the hour, one level or a whole week, and what changes before it is saved. */
import { useMemo, useState } from 'react'
import { AlertTriangle, ShieldCheck } from 'lucide-react'
import { Banner, DateTimeField, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard } from '@/design-system/primitives'
import { useRead } from '../_data/api'
import { clockOf, daySaid } from '../_model/clock'
import { clickCosts, isLow, levelIn, levelSays, type Level, type PriceKit } from '../_model/levels'
import { oneLevel, sameHours, specialHeld, specialHours, weekOfSpecial, type SpecialDraft } from '../_model/special'
import { readyWeeks, type WeekTemplate } from '../_model/starters'
import { emptyWeek, type Week } from '../_model/week'
import { WeekMini } from './bits'
import { weekSaid } from './TemplatesWindow'

const HOUR = 3_600_000
/** From the next midnight, for two days: a first answer a person changes. */
export function firstSpecial(level: string): SpecialDraft {
  const d = new Date(); d.setHours(24, 0, 0, 0)
  return { name: '', startsAt: d.toISOString(), endsAt: new Date(d.getTime() + 48 * HOUR).toISOString(), windows: [], defaultTargetKey: level, enabled: true }
}
const words = (a: string, b: string, tz: string) => `${daySaid(a, tz)} to ${daySaid(b, tz, true)}`

export interface SpecialWindowProps {
  start: SpecialDraft
  others: readonly SpecialDraft[]
  plan: { week: Week; rest: string }
  timezone: string
  levels: readonly Level[]; prices: PriceKit
  campaigns: number
  /** Campaigns Nexus may not change; null while it is read. */
  closed: number | null
  /** The plan runs now: saving this counts from its first hour. */
  running: boolean
  onClose: () => void
  /** Saves it; the words when it could not. */
  onSave: (s: SpecialDraft) => Promise<string | null>
}
export function SpecialWindow({ start, others, plan, timezone, levels, prices, campaigns, closed, running, onClose, onSave }: SpecialWindowProps) {
  const [s, setS] = useState(start), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const read = useRead<{ items: WeekTemplate[] }>('rank-templates')
  const templates = useMemo(() => [...readyWeeks(new Set(levels.map((l) => l.key))), ...(read.data?.items ?? [])], [levels, read.data])
  const one = oneLevel(s), [kind, setKind] = useState<'level' | 'week'>(one === null && Array.isArray(s.windows) && s.windows.length ? 'week' : 'level')
  const [template, setTemplate] = useState(kind === 'week' && s.id ? 'kept' : '')
  const takeWeek = (id: string) => { const t = templates.find((x) => x.id === id); setTemplate(id); if (t) setS({ ...s, windows: t.windows, defaultTargetKey: t.defaultTargetKey }) }
  const choose = (k: 'level' | 'week') => {
    setKind(k)
    if (k === 'level') setS({ ...s, windows: [], defaultTargetKey: levels.some((l) => l.key === start.defaultTargetKey) ? start.defaultTargetKey : levels[0]?.key ?? null })
    else if (start.id && oneLevel(start) === null) { setTemplate('kept'); setS({ ...s, windows: start.windows, defaultTargetKey: start.defaultTargetKey }) } else takeWeek(templates[0]?.id ?? '')
  }
  const held = specialHeld(s), hours = useMemo(() => (held && /start|when|over/.test(held) ? null : specialHours(s, plan, timezone)), [s, plan, timezone, held])
  const special = weekOfSpecial(s), low = one !== null && isLow(levelIn(levels, one)), top = hours ? Math.max(0, ...hours.keys.map((k) => clickCosts(levelIn(levels, k), prices.normal ?? 0))) : 0
  const nights = hours && one !== null && !low ? hours.nights.filter((k) => !isLow(levelIn(levels, k))) : [], twins = sameHours(s, others)
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone, otherClock = words(s.startsAt, s.endsAt, timezone) !== words(s.startsAt, s.endsAt, mine)
  const save = async () => { setBusy(true); setError(''); const no = await onSave({ ...s, name: s.name.trim() }); setBusy(false); if (no) setError(no); else onClose() }
  return (
    <Modal open onClose={onClose} busy={busy} size="xl" title="Special day" subtitle="These hours replace the week. After them the week goes on by itself."
      footer={<><Checkbox checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} label="It works when its time comes" /><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save special day</Button></>}>
      {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
      <div className="ads-special">
        <div>
          <Field label="Name"><Input value={s.name} maxLength={80} placeholder="For example: Winter sales" onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
          <div className="ads-two">
            <Field label="From"><DateTimeField value={s.startsAt} onChange={(v) => setS({ ...s, startsAt: v })} stepMinutes={60} defaultTime="00:00" ariaLabel="From" /></Field>
            <Field label="To"><DateTimeField value={s.endsAt} onChange={(v) => setS({ ...s, endsAt: v })} min={s.startsAt || undefined} stepMinutes={60} defaultTime="00:00" ariaLabel="To" /></Field>
          </div>
          {otherClock && !Number.isNaN(Date.parse(s.startsAt)) && !Number.isNaN(Date.parse(s.endsAt)) && <p className="ads-sub">In the clock of the plan ({clockOf(timezone).short}): {words(s.startsAt, s.endsAt, timezone)}.</p>}
          <div className="ads-col" role="radiogroup" aria-label="What it does">
            <RadioCard name="special-kind" checked={kind === 'level'} selected={kind === 'level'} onChange={() => choose('level')} title="One level, all the time" description="Every hour of these days holds the same level." />
            <RadioCard name="special-kind" checked={kind === 'week'} selected={kind === 'week'} onChange={() => choose('week')} title="Another week" description="Take a template for these days." />
          </div>
          {kind === 'level'
            ? <Field label="Level"><Listbox width="100%" ariaLabel="Level" value={s.defaultTargetKey ?? ''} onChange={(v) => setS({ ...s, windows: [], defaultTargetKey: v || null })} options={levels.map((l) => ({ value: l.key, label: l.name, note: levelSays(l, prices.money ?? ((c) => (c / 100).toFixed(2))) }))} /></Field>
            : <Field label="Template" hint={read.error && !read.data ? 'Your own templates could not be read' : undefined}><Listbox width="100%" searchable ariaLabel="Template" value={template} onChange={takeWeek} options={[...(start.id && oneLevel(start) === null ? [{ value: 'kept', label: 'The week it has now' }] : []), ...templates.map((t) => ({ value: t.id, label: t.name }))]} /></Field>}
        </div>
        <div className="look">
          <div className="ads-h">The week now</div>
          <WeekMini size="lg" week={plan.week} rest={plan.rest} levels={levels} label={`The week now. ${weekSaid(plan.week, plan.rest, levels)}`} />
          <div className="ads-h">{hours ? words(s.startsAt, s.endsAt, timezone) : 'The special days'}</div>
          <WeekMini size="lg" week={one !== null ? emptyWeek(one) : special.week} rest={special.rest} levels={levels} label={one !== null ? `The special days: ${levelIn(levels, one).name} in every hour` : `The special days. ${weekSaid(special.week, special.rest, levels)}`} />
          {hours && <p className="ads-sub"><b>{hours.all} {hours.all === 1 ? 'hour' : 'hours'}, {hours.change} of them {hours.change === 1 ? 'changes' : 'change'}.</b>{prices.money && prices.normal != null && top > 0 && ` A click costs at most about ${prices.money(top)}.`}</p>}
          {nights.length > 0 && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>Nights also hold “{levelIn(levels, nights[0]!).name}”. Choose “Another week” to keep the night low.</span></span>}
          {twins.length > 0 && s.enabled && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>“{twins[0]!.name}” works in some of these hours too. The one that begins later counts.</span></span>}
          {!running && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>The plan is off, so its special days set nothing either.</span></span>}
          {campaigns > 0 && closed != null && (closed ? <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>Nexus may not change {closed} of the {campaigns} campaigns.</span></span> : <span className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span>Nexus may write to {campaigns === 1 ? 'its campaign' : `all ${campaigns} campaigns`}.</span></span>)}
        </div>
      </div>
    </Modal>
  )
}
