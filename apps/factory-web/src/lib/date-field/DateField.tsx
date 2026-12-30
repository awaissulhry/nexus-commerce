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
  /**
   * For a field that acts at once (it writes to the server, or it is the address of a board): a typed day counts when the field is left or at Enter, never on
   * the way there ("5/01/2027" while 15 becomes 25). The day picked in the calendar counts at once. In a form with its own Save it is not needed.
   */
  readonly whenLeft?: boolean | undefined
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
/** A press and its click are over by then. */
const THIS_PRESS_MS = 500

/**
 * The date field of the Factory: a day is typed, or picked in the calendar behind the small button. The design system's field is only the calendar: a year back
 * was eleven presses, the end of a certificate in five years sixty. The same props; every page has it from lib/i18n/ds-parts, with the words of its language.
 *
 * While somebody types, it says at once which day it understood, with the month as a word ("5 January 2027"): 5/1/27 is another day for an American.
 *
 * What it shows is what counts, as in the number field (lib/number-field): a text that is no day never counts and never stays. When the field is left the day
 * from before comes back and the field says why; a press or Enter straight from such a text waits, and nothing is sent that nobody saw.
 */
export function DateField({ id, 'aria-describedby': describedBy, value, onChange, min, max, placeholder, clearable = true, ariaLabel, className, size, disabled, locale = 'en-GB', typed = TYPED_DATE_LABELS, 'aria-invalid': invalid, whenLeft = false, ...calendar }: TypedDateFieldProps) {
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  /** The text while somebody types; null: the day that counts is shown. */
  const [text, setText] = useState<string | null>(null)
  const [problem, setProblem] = useState<DayProblem | null>(null)
  const [inside, setInside] = useState(false)
  /** There is room in the field for the day in words; else it stands under it. */
  const [roomy, setRoomy] = useState(false)
  /** How tall the field is: what stands under it begins there. */
  const [below, setBelow] = useState(0)
  /** In a toolbar the red line lies over the page: a button beside it never moves away from under the press. In a form it takes its own place. */
  const [over, setOver] = useState(false)
  const complain = (why: DayProblem | null): void => {
    setProblem(why)
    if (why) setOver(!box.current?.closest('.nds-field-w, .nds-datetimefield'))
  }
  /** What was told last and is not `value` yet: the same day is told once, also when its answer takes long. */
  const told = useRef<string | null>(null)
  const tell = (next: string): void => {
    if (next === (told.current ?? value)) return
    told.current = next
    onChange(next)
  }
  const limits = { min, max, clearable }

  const type = (next: string): void => {
    const now = withSlashes(next, text ?? shownDay(value))
    setText(now)
    setRoomy((box.current?.offsetWidth ?? 0) >= ROOMY_PX)
    setBelow(box.current?.querySelector<HTMLElement>('.nds-field')?.offsetHeight ?? 0)
    const read = readDay(now)
    const why = problemOf(now, limits)
    // Eight figures that are no day, a year nobody means, or a day that is not allowed, are said at once; what is not finished waits.
    complain(why && (read.kind === 'wrong' || read.kind === 'year' || (read.kind === 'day' && read.whole)) ? why : null)
    // An empty field may be on its way to another day, and a year of two figures may go on ("20" of 2026): both count when the field is left.
    if (!why && !whenLeft && read.kind === 'day' && read.whole) tell(read.iso)
  }
  /** The field is left, or Enter: true when its text counts. */
  const settle = (keep = false): boolean => {
    if (text === null) return true
    const why = problemOf(text, limits)
    complain(why)
    if (!why || !keep) setText(null)
    if (why) return false
    const read = readDay(text)
    tell(read.kind === 'day' ? read.iso : '')
    return true
  }

  // Another day is another board or list in some places: the page takes the field away under the hand and draws it anew. Or it is off while it saves. It has
  // the focus again.
  useLayoutEffect(() => {
    const field = box.current
    if (field && !disabled) takeFocusBack(field)
    return () => {
      if (field) rememberFocus(field, going.current ?? document.activeElement)
    }
  }, [disabled])

  // At the lower edge of a window the word under the field would be out of sight.
  const under = text !== null && !roomy && !problem && readDay(text).kind === 'day'
  useEffect(() => {
    if (problem || under) box.current?.querySelector('.fw-date-note, .fw-date-said.is-under')?.scrollIntoView?.({ block: 'nearest' })
  }, [problem, under])

  // Over the page it is gone when the person goes on: the day that counts stands in the field. Not by the press that brought it.
  useEffect(() => {
    if (!problem || !over) return undefined
    const wentOn = (event: Event): void => {
      if (!box.current?.contains(event.target as Node | null)) setProblem(null)
    }
    const later = setTimeout(() => {
      document.addEventListener('pointerdown', wentOn, true)
      document.addEventListener('focusin', wentOn)
    }, THIS_PRESS_MS)
    return () => {
      clearTimeout(later)
      document.removeEventListener('pointerdown', wentOn, true)
      document.removeEventListener('focusin', wentOn)
    }
  }, [problem, over])

  // The page itself put another day in, or allows other days now: what was said of the text before is no longer true.
  useEffect(() => setProblem(null), [value, min, max])
  useEffect(() => {
    told.current = null
  }, [value])

  /** Where the focus is on its way to, while the page may already draw its answer. */
  const going = useRef<Element | null>(null)
  // A press outside while the text does not count: it waits, the day from before is back, and the field says why. Where a day acts at once, a press straight
  // from the text waits too as long as the page has not taken the day over: "Print the list" beside it would print the list of the day before.
  const waits = text !== null && (problemOf(text, limits) !== null || (whenLeft && text !== shownDay(value)))
  const pressed = useRef<(event: PointerEvent) => void>(() => undefined)
  pressed.current = (event) => {
    const target = event.target as Element | null
    if (box.current?.contains(target)) return
    // The person goes there: the focus does not come back from it.
    going.current = target
    setTimeout(() => (going.current = null))
    const counts = settle()
    if (!target?.closest?.(PRESSES) || target.closest(NEVER_WAIT)) return
    if (!counts) holdThisClick(() => input.current?.focus())
    else holdThisClick(() => undefined, () => told.current !== null)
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
    } else if (event.key === 'Enter') {
      const before = told.current
      const counts = settle(true)
      // Ctrl+Enter (⌘+Enter) saves the window in this same press, and the window does not hold the new day yet: the press goes on once it has it.
      const goesOn = counts && (event.ctrlKey || event.metaKey) && told.current !== before
      if (counts && !goesOn) return
      event.preventDefault()
      event.stopPropagation()
      event.nativeEvent.stopImmediatePropagation()
      if (goesOn) {
        const [field, { ctrlKey, metaKey }] = [event.currentTarget, event]
        setTimeout(() => field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey, metaKey, bubbles: true, cancelable: true })))
      }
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
    <span className={roomy ? 'fw-date-said' : 'fw-date-said is-under'} role="status" style={roomy ? undefined : { insetBlockStart: below + 2 }}>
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
          // A day that was refused can be typed once more.
          told.current = null
          event.currentTarget.select()
        }}
        // Also on the way to its own calendar button: "30.11.31" and Tab is a day.
        onBlur={(event) => {
          setInside(false)
          // Until the page has drawn the answer to this day the focus is still on its way.
          going.current = event.relatedTarget
          setTimeout(() => (going.current = null))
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
                told.current = next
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
        <span className={over ? 'fw-date-note is-under' : 'fw-date-note'} role="alert" style={over ? { insetBlockStart: below + 2 } : undefined}>
          {wordsOf(problem, typed)}
        </span>
      )}
    </div>
  )
}
