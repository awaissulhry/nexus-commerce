'use client'

/**
 * "Now" or "On a day", with the day and the hour on the clock of the business. Its room is the same in both: while "Now" is chosen the
 * sentence for it stands in the place of the fields, so nothing under it moves when a person presses the other one.
 */
import { useEffect, useMemo, useState } from 'react'
import { SegmentedControl } from '@/design-system/primitives'
import { DateField, Listbox } from '@/design-system/components'
import { clockWords, firstOffer, hoursOf, NOW, onDay, shopClock, type PlansAnswer, type WhenChoice } from './plannedModel'
import styles from './planned.module.css'

type Clock = Pick<PlansAnswer, 'timeZone' | 'lastDay'>

/** The day and the hour alone (the window that moves a plan). */
export function DayAndHour({ clock, choice, onChange, disabled }: { clock: Clock; choice: WhenChoice; onChange(next: WhenChoice): void; disabled?: boolean }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(timer) }, [])
  const shop = useMemo(() => shopClock(clock.timeZone, now), [clock.timeZone, now])
  const hours = useMemo(() => hoursOf(choice.day || shop.day, shop), [choice.day, shop])
  // An hour that passed while the window stood open stays shown: the server says that it is over.
  const options = (choice.time && !hours.includes(choice.time) ? [choice.time, ...hours] : hours).map(hour => ({ value: hour, label: hour }))
  return <span className={styles.fields}>
    <span className={styles.day}><DateField size="sm" value={choice.day} min={shop.day} max={clock.lastDay} ariaLabel="Day" disabled={disabled} onChange={day => day && onChange(onDay(choice, day, shop))} /></span>
    <Listbox size="sm" width={92} ariaLabel="Hour" value={choice.time} options={options} disabled={disabled} onChange={time => onChange({ ...choice, on: true, time })} />
    <span className={styles.zone}>{clockWords(clock.timeZone)}</span>
  </span>
}

export function WhenPicker({ clock, choice, onChange, held, disabled, label = 'When' }: { clock: Clock | null; choice: WhenChoice; onChange(next: WhenChoice): void; /** Why "On a day" cannot be chosen, or null. */ held: string | null; disabled?: boolean; label?: string }) {
  const offer = clock ? firstOffer(shopClock(clock.timeZone, new Date())) : null
  const [last, setLast] = useState<WhenChoice | null>(null)
  const shown = choice.on ? choice : last ?? offer
  return <div className={styles.when}>
    <span className={styles.whenLabel}>{label}</span>
    <SegmentedControl size="sm" ariaLabel={label} disabled={disabled} value={choice.on ? 'day' : 'now'}
      options={[{ value: 'now', label: 'Now' }, { value: 'day', label: 'On a day', disabled: !!held || !offer, ...(held ? { title: held } : {}) }]}
      onChange={next => { if (next === 'day' && shown) onChange({ ...shown, on: true }); else { setLast(choice.on ? choice : last); onChange(NOW) } }} />
    <span className={styles.place}>
      <span className={choice.on ? styles.away : styles.here} aria-hidden={choice.on}>{held ?? 'It goes out when you press the button.'}</span>
      {clock && shown && <span className={choice.on ? styles.here : styles.away} aria-hidden={!choice.on} inert={!choice.on}>
        <DayAndHour clock={clock} choice={shown} onChange={onChange} disabled={disabled || !choice.on} /></span>}
    </span>
  </div>
}
