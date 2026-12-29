'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { DateFieldProps } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { DateField as Calendar } from '../i18n/ds-parts'
import { holdThisClick } from '../number-field/hold-click'
import { NEVER_WAIT, PRESSES } from '../number-field/number-field'
import { problemOf, readDay, shownDay, withSlashes, type DayProblem } from './date-text'
import { useDateFieldWords } from './words'
import './date-field.css'

/**
 * The date field of the Factory: a day is typed, or picked in the calendar behind the small button. The design system's field is only the calendar: a year back
 * was eleven presses, the end of a certificate in five years sixty. The same props, so a page changes one import.
 *
 * What it shows is what counts, as in the number field (lib/number-field): a text that is no day never counts and never stays. When the field is left the day
 * from before comes back and the field says why; a press or Enter straight from such a text waits, and nothing is sent that nobody saw.
 */
export function DateField({ id, 'aria-describedby': describedBy, value, onChange, min, max, placeholder, clearable = true, ariaLabel, className, size, disabled, ...calendar }: DateFieldProps) {
  const words = useDateFieldWords()
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  /** The text while somebody types; null: the day that counts is shown. */
  const [text, setText] = useState<string | null>(null)
  const [problem, setProblem] = useState<DayProblem | null>(null)
  const [inside, setInside] = useState(false)
  const limits = { min, max, clearable }

  const type = (next: string): void => {
    const now = withSlashes(next, text ?? shownDay(value))
    setText(now)
    setProblem(null)
    const read = readDay(now)
    if (problemOf(now, limits)) return
    if (read.kind === 'empty' && value !== '') onChange('')
    // A year of two figures may go on ("20" of 2026): it counts when the field is left.
    if (read.kind === 'day' && read.whole && read.iso !== value) onChange(read.iso)
  }
  /** The field is left, or Enter: true when its text counts. */
  const settle = (keep = false): boolean => {
    if (text === null) return true
    const why = problemOf(text, limits)
    setProblem(why)
    if (!why || !keep) setText(null)
    if (why) return false
    const read = readDay(text)
    const next = read.kind === 'day' ? read.iso : ''
    if (next !== value) onChange(next)
    return true
  }

  // The page itself put another day in, or allows other days now: what was said of the text before is no longer true.
  useEffect(() => setProblem(null), [value, min, max])

  // A press outside while the text does not count: it waits, the day from before is back, and the field says why.
  const waits = text !== null && problemOf(text, limits) !== null
  const pressed = useRef<(event: PointerEvent) => void>(() => undefined)
  pressed.current = (event) => {
    const target = event.target as Element | null
    if (box.current?.contains(target)) return
    settle()
    if (target?.closest?.(PRESSES) && !target.closest(NEVER_WAIT)) holdThisClick(() => input.current?.focus())
  }
  useEffect(() => {
    if (!waits) return undefined
    const heard = (event: PointerEvent): void => pressed.current(event)
    window.addEventListener('pointerdown', heard, true)
    return () => window.removeEventListener('pointerdown', heard, true)
  }, [waits])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      box.current?.querySelector<HTMLButtonElement>('.nds-datefield > button')?.click()
    } else if (event.key === 'Enter' && !settle(true)) {
      event.preventDefault()
      event.stopPropagation()
    } else if (event.key === 'Escape' && text !== null && text !== shownDay(value)) {
      // Takes back what was typed; the window it stands in closes with the next one.
      event.preventDefault()
      event.stopPropagation()
      setText(null)
      setProblem(null)
      // Marked: what is typed next takes its place.
      setTimeout(() => input.current?.select())
    }
  }
  const hint = words('hint')
  return (
    <div className={['fw-date', className].filter(Boolean).join(' ')} ref={box}>
      <Input
        ref={input}
        {...(id ? { id } : {})}
        {...(describedBy ? { 'aria-describedby': describedBy } : {})}
        {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
        {...(size ? { size } : {})}
        {...(problem ? { 'aria-invalid': true } : {})}
        disabled={disabled}
        inputMode="numeric"
        autoComplete="off"
        value={text ?? shownDay(value)}
        // At rest the page's own word ("not set"); with the cursor in it, how a day is written.
        placeholder={inside ? hint : (placeholder ?? hint)}
        onChange={(event) => type(event.currentTarget.value)}
        onFocus={(event) => {
          setInside(true)
          event.currentTarget.select()
        }}
        // Also on the way to its own calendar button: "30.11.31" and Tab is a day.
        onBlur={() => {
          setInside(false)
          settle()
        }}
        onKeyDown={onKeyDown}
        trailing={
          <Calendar
            {...calendar}
            value={value}
            onChange={(next) => {
              setText(null)
              setProblem(null)
              onChange(next)
            }}
            {...(min ? { min } : {})}
            {...(max ? { max } : {})}
            {...(size ? { size } : {})}
            {...(disabled ? { disabled } : {})}
            clearable={clearable}
            ariaLabel={words('calendar')}
          />
        }
      />
      {problem && (
        <span className="fw-date-note" role="alert">
          {problem.key === 'wrong' ? words('wrong', { text: problem.text }) : problem.key === 'year' ? words('year', { year: problem.year }) : problem.key === 'needed' ? words('needed') : words(problem.key, { day: problem.day })}
        </span>
      )}
    </div>
  )
}
