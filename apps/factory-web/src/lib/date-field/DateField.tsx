'use client'

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DateField as Calendar, type DateFieldProps } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { holdThisClick } from '../number-field/hold-click'
import { NEVER_WAIT, PRESSES } from '../number-field/number-field'
import { problemOf, readDay, saidDay, shownDay, withSlashes, type DayProblem } from './date-text'
import { rememberFocus, takeFocusBack } from './focus-again'
import { TYPED_DATE_LABELS, type TypedDateLabels } from './labels'
import './date-field.css'

export interface TypedDateFieldProps extends DateFieldProps {
  readonly typed?: TypedDateLabels | undefined
  /** `Field` says it of its control when the page found something wrong. */
  readonly 'aria-invalid'?: boolean | 'true' | 'false' | undefined
}

function wordsOf(problem: DayProblem, typed: TypedDateLabels): string {
  switch (problem.key) {
    case 'wrong':
      return typed.wrong(problem.text)
    case 'year':
      return typed.year(problem.year)
    case 'early':
    case 'late':
      return typed[problem.key](problem.day)
    default:
      return typed[problem.key]
  }
}

/** So wide a field has room for "30/09/2027  30 settembre 2027" and its button. */
const ROOMY_PX = 264

/**
 * The date field of the Factory: a day is typed, or picked in the calendar behind the small button. The design system's field is only the calendar: a year back
 * was eleven presses, the end of a certificate in five years sixty. The same props; every page has it from lib/i18n/ds-parts, with the words of its language.
 *
 * While somebody types, it says at once which day it understood, with the month as a word ("5 January 2027"): 5/1/27 is another day for an American.
 *
 * What it shows is what counts, as in the number field (lib/number-field): a text that is no day never counts and never stays. When the field is left the day
 * from before comes back and the field says why; a press or Enter straight from such a text waits, and nothing is sent that nobody saw.
 */
export function DateField({ id, 'aria-describedby': describedBy, value, onChange, min, max, placeholder, clearable = true, ariaLabel, className, size, disabled, locale = 'en-GB', typed = TYPED_DATE_LABELS, 'aria-invalid': invalid, ...calendar }: TypedDateFieldProps) {
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  /** The text while somebody types; null: the day that counts is shown. */
  const [text, setText] = useState<string | null>(null)
  const [problem, setProblem] = useState<DayProblem | null>(null)
  const [inside, setInside] = useState(false)
  /** There is room in the field for the day in words; else it stands under it. */
  const [roomy, setRoomy] = useState(false)
  const limits = { min, max, clearable }

  const type = (next: string): void => {
    const now = withSlashes(next, text ?? shownDay(value))
    setText(now)
    setRoomy((box.current?.offsetWidth ?? 0) >= ROOMY_PX)
    const read = readDay(now)
    const why = problemOf(now, limits)
    // Eight figures that are no day, a year nobody means, or a day that is not allowed, are said at once; what is not finished waits.
    setProblem(why && (read.kind === 'wrong' || read.kind === 'year' || (read.kind === 'day' && read.whole)) ? why : null)
    if (why) return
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

  // Another day is another board or list in some places: the page takes the field away under the hand and draws it anew. It has the cursor again.
  useLayoutEffect(() => {
    const field = box.current
    if (field) takeFocusBack(field)
    return () => {
      if (field) rememberFocus(field)
    }
  }, [])

  // At the lower edge of a window the word under the field would be out of sight.
  const under = text !== null && !roomy && !problem && readDay(text).kind === 'day'
  useEffect(() => {
    if (problem || under) box.current?.querySelector('.fw-date-note, .fw-date-said.is-under')?.scrollIntoView?.({ block: 'nearest' })
  }, [problem, under])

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
  const { hint } = typed
  const read = text === null || problem ? null : readDay(text)
  const said = read?.kind === 'day' ? (
    <span className={roomy ? 'fw-date-said' : 'fw-date-said is-under'} role="status">
      {saidDay(read.iso, locale)}
    </span>
  ) : null
  return (
    <div className={['fw-date', className].filter(Boolean).join(' ')} ref={box}>
      <Input
        ref={input}
        {...(id ? { id } : {})}
        {...(describedBy ? { 'aria-describedby': describedBy } : {})}
        {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
        {...(size ? { size } : {})}
        {...(problem ? { 'aria-invalid': true } : invalid !== undefined ? { 'aria-invalid': invalid } : {})}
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
          <>
            {roomy && said}
            <Calendar
              {...calendar}
              locale={locale}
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
              ariaLabel={typed.calendar}
            />
          </>
        }
      />
      {!roomy && said}
      {problem && (
        <span className="fw-date-note" role="alert">
          {wordsOf(problem, typed)}
        </span>
      )}
    </div>
  )
}
