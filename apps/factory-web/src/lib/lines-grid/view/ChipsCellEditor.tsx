'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { Pencil } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { pickValue, wordsValue, type GridListOption } from '../model'
import { matchChoice } from '../choices'
import { useInsideScreen } from '../use-inside-screen'

export interface ChipsCellEditorProps {
  readonly value?: unknown
  readonly eventKey?: string | null
  readonly onValueChange?: (value: unknown) => void
  readonly stopEditing?: (cancel?: boolean) => void
  /** The choices, as chips ("Sizes of Race suit No. 27": 44 · 46 · 48…). */
  readonly options: readonly GridListOption[]
  /** Choices of their own under the chips ("Made to measure — measures in Files"). */
  readonly more: readonly GridListOption[]
  readonly title: string
  readonly ownWords: string
  readonly ownWordsHint: string
  readonly foot: string
  readonly label?: string
  /** The button that ends a phone's sheet. */
  readonly done?: string
  /** In a phone's bottom sheet (no grid ends the edit there: Enter itself leaves). */
  readonly inSheet?: boolean
}

/**
 * Session 2 PR 2 (design 2, the open Size list) — a cell with ONE value of few: the product's sizes as chips, "Made to measure" under
 * them, the person's own words ("54 long"), and the rule in one line ("One size per row. Another size = another row."). What is typed
 * goes into the own words; typing a size of the list picks it. Arrows move over the choices, Enter takes the one they are on (else the
 * typed words), Esc leaves the cell as it was.
 */
export function ChipsCellEditor({ value, eventKey, onValueChange, stopEditing, options, more, title, ownWords, ownWordsHint, foot, label, done, inSheet }: ChipsCellEditorProps): ReactElement {
  const current = typeof value === 'string' ? value : ''
  const all = [...options, ...more]
  const known = all.some((option) => option.label === current)
  const typedStart = eventKey && eventKey.length === 1 ? eventKey : null
  const [typed, setTyped] = useState(() => typedStart ?? (known ? '' : current))
  const [active, setActive] = useState(() => (typedStart === null ? all.findIndex((option) => option.label === current) : -1))
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useInsideScreen(box)
  useEffect(() => {
    if (!inSheet) input.current?.focus({ preventScroll: true })
  }, [inSheet])
  const words = typed.trim()
  const match = matchChoice(words, all)

  const report = (): string | null => {
    if (active >= 0) return pickValue(all[active]!.value)
    if (match) return pickValue(match.value)
    return words !== '' ? wordsValue(words) : current !== '' ? wordsValue('') : null
  }
  const choose = (option: GridListOption) => {
    onValueChange?.(pickValue(option.value))
    stopEditing?.()
  }
  // Enter and Tab are the grid's (its popup ends the edit with what was reported last): report in the CAPTURE phase.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
    if (step !== 0 && !(sideways && words !== '')) {
      event.preventDefault()
      event.stopPropagation()
      setActive((at) => Math.max(-1, Math.min(all.length - 1, at + step)))
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      const said = report()
      if (said !== null) onValueChange?.(said)
      if (inSheet && event.key === 'Enter') {
        // The sheet closes and the focus goes back to the button that opened it: the same press must not press that one.
        event.preventDefault()
        stopEditing?.()
      }
    }
  }
  return (
    <div ref={box} className={inSheet ? 'fw-lg-chips is-sheet' : 'fw-lg-chips'} role="group" aria-label={label}>
      <p className="fw-lg-chipshead">{title}</p>
      {options.length > 0 ? (
        <div className="fw-lg-chiprow">
          {options.map((option, index) => (
            <Button key={option.value} size="sm" variant="secondary" tabIndex={-1} className={`fw-lg-chip${option.label === current ? ' is-on' : ''}${index === active || (active < 0 && match === option) ? ' is-active' : ''}`} aria-pressed={option.label === current} onClick={() => choose(option)}>
              {option.label}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="fw-lg-chipsmore">
        {more.map((option, index) => (
          <button key={option.value} type="button" tabIndex={-1} className={`fw-lg-chipsline${options.length + index === active ? ' is-active' : ''}`} onClick={() => choose(option)}>
            <span className="fw-lg-chipsword">{option.label}</span>
            {option.sub ? <span className="fw-lg-quiet">{option.sub}</span> : null}
          </button>
        ))}
        <label className="fw-lg-chipsline">
          <span className="fw-lg-chipsword">
            <Pencil size={14} aria-hidden />
            {ownWords}
          </span>
          <Input
            ref={input}
            size="sm"
            value={typed}
            placeholder={ownWordsHint}
            aria-label={ownWords}
            onChange={(event) => {
              setTyped(event.target.value)
              setActive(-1)
            }}
            onKeyDownCapture={onKeyDownCapture}
          />
        </label>
        {inSheet ? (
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              const said = words === '' ? null : report()
              if (said !== null) onValueChange?.(said)
              stopEditing?.()
            }}
          >
            {done}
          </Button>
        ) : null}
      </div>
      <p className="fw-lg-quiet">{foot}</p>
    </div>
  )
}
