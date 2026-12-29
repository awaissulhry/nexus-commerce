'use client'

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { Pencil, Plus, Search } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { ListboxPanel } from '../../i18n/ds-parts'
import type { ListboxPanelOption } from '@nexus/ui/components'
import { newValue, pickValue, wordsValue, type GridListOption } from '../model'
import { enterTakes, filterChoices, isCurrent, takesRow } from '../choices'
import { useInsideScreen } from '../use-inside-screen'

/** The editor's words (the grid's catalogue, passed in: the popup is drawn under the page's body). */
export interface ListEditorWords {
  readonly search: string
  readonly keysHint: string
  readonly newLabel: string
  readonly newHint: string
  readonly other: string
  readonly otherHint: string
  /** "use your own words: “suit t”" */
  readonly otherWords: (typed: string) => string
  readonly none: string
  /** "Other" pressed first: what the field asks for, the button that takes it, and the way back to the list. */
  readonly ownWords: string
  readonly takeWords: string
  readonly backToList: string
  /** What a screen reader hears of the open list: how to choose, and how to leave it. */
  readonly spoken: string
  /** The same in a phone's sheet, which Escape closes. */
  readonly spokenSheet: string
  /** While the choices are read. */
  readonly reading: string
  /** Enter on a word that fits several choices: how many, and how to take one. */
  readonly several: (count: number) => string
}

export interface ListCellEditorProps {
  readonly value?: unknown
  readonly eventKey?: string | null
  readonly onValueChange?: (value: unknown) => void
  readonly stopEditing?: (cancel?: boolean) => void
  readonly options: readonly GridListOption[]
  /** The choices as they are now, and whether they are still being read: an open list fills itself when they come. */
  readonly reading?: boolean
  readonly live?: { readonly options: () => readonly GridListOption[]; readonly loading: () => boolean }
  /** Tab on a list nobody typed or moved in: true when it went on to the control beside the grid, else the grid opens its next cell. */
  readonly onPass?: (backwards: boolean) => boolean
  /** Other: the person's own words are taken. */
  readonly words?: boolean
  /** New…: the host's small window. */
  readonly offersNew?: boolean
  readonly labels: ListEditorWords
  /** The list's name for a screen reader (the column's name). */
  readonly label?: string
  /** In a phone's bottom sheet (no grid ends the edit there: Enter itself leaves). */
  readonly inSheet?: boolean
}

const NEW = '\u0000new'
const OTHER = '\u0000other'

/** The key that opened the cell by typing starts the search (AG consumed it to start the edit). */
const typedStart = (key: string | null | undefined): string => (key && key.length === 1 ? key : '')

/**
 * Session 2 PR 2 (N4, N5; design 1 and 2: the list IN the cell) — a list cell's editor: a search field on top ("↑↓ Enter"), the
 * choices in their groups (Your designs · The factory's range, each with its picture and kind), then New… (the host's small window,
 * the typed words as its start) and Other (the typed words as the cell's value). The design system's Input + ListboxPanel inside the
 * grid's own custom editor — factory code never imports the grid engine (check-ag-grid-import-boundary): like the orders sheet's day
 * picker, it reports each choice through AG's `onValueChange` and ends with `stopEditing`. Enter takes the highlighted row: the one the
 * arrows are on, else the only one that the typed word means (../choices enterTakes); none is highlighted while several fit. Esc
 * leaves the cell as it was. Tab takes a row only when the person typed or moved in the list: who only passes by takes nothing.
 */
export function ListCellEditor({ value, eventKey, onValueChange, stopEditing, options: given, reading: readingNow = false, live, onPass, words, offersNew, labels, label, inSheet }: ListCellEditorProps): ReactElement {
  const [waits, setReading] = useState(() => live?.loading() ?? false)
  const reading = waits || readingNow
  useEffect(() => {
    if (!waits || !live) return
    const timer = setInterval(() => (live.loading() ? undefined : setReading(false)), 200)
    return () => clearInterval(timer)
  }, [waits, live])
  // Once read, the newest choices: the list was opened before they were there.
  const options = useMemo(() => (live ? live.options() : given), [live, given, waits])
  const [query, setQuery] = useState(() => typedStart(eventKey))
  const current = typeof value === 'string' ? value : ''
  // The row the person marked with the arrows; null: none yet.
  const [marked, setMarked] = useState<number | null>(null)
  // Enter was pressed while several fit: the list says so and stays.
  const [several, setSeveral] = useState(false)
  const id = useId()
  // "Other" pressed before a word is typed: the same field asks for the words, and a button takes them.
  const [asks, setAsks] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useInsideScreen(box)
  useEffect(() => {
    // In a phone's sheet the keyboard would cover the choices: it comes when the field is touched.
    if (!inSheet) input.current?.focus({ preventScroll: true })
  }, [inSheet])
  const typed = query.trim()
  const found = useMemo(() => filterChoices(query, options), [query, options])
  const panel = useMemo<ListboxPanelOption[]>(() => {
    if (asks) return []
    const rows = found.map((option) => ({
      value: option.value,
      label: option.label,
      ...(option.group ? { group: option.group } : {}),
      ...(option.sub ? { trailing: option.sub } : {}),
      ...(option.note ? { note: option.note } : {}),
      ...(option.leading ? { leading: option.leading } : {}),
    }))
    const more: ListboxPanelOption[] = [
      ...(offersNew ? [{ value: NEW, label: labels.newLabel, ...(labels.newHint ? { trailing: labels.newHint } : {}), leading: <Plus size={14} aria-hidden /> }] : []),
      ...(words ? [{ value: OTHER, label: labels.other, trailing: typed ? labels.otherWords(typed) : labels.otherHint, leading: <Pencil size={14} aria-hidden /> }] : []),
    ]
    return [...rows, ...more]
  }, [asks, found, typed, offersNew, words, labels])
  // Nothing typed: the cell's own value, or the only choice there is. A word that no choice has: the row below them (New…, or the words themselves).
  const own = options.findIndex((option) => isCurrent(option, current))
  const active = marked ?? (typed === '' && own >= 0 ? own : found.length === 0 && typed !== '' ? 0 : enterTakes(query, found))

  /** What a row reports: a pick, New… with the typed words, or the typed words (Other without words reports nothing). */
  const reportOf = (chosen: string): string | null => {
    if (chosen === NEW) return newValue(typed)
    if (chosen === OTHER) return typed ? wordsValue(typed) : null
    return chosen === current ? null : pickValue(chosen)
  }
  const choose = (chosen: string) => {
    const report = reportOf(chosen)
    if (report === null) {
      if (chosen === OTHER) {
        setAsks(true)
        input.current?.focus()
      } else stopEditing?.(true)
      return
    }
    onValueChange?.(report)
    stopEditing?.()
  }
  // Enter and Tab are AG's (its popup listener ends the edit with what was reported last): report in the CAPTURE phase.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      setSeveral(false)
      setMarked(event.key === 'ArrowDown' ? Math.min(panel.length - 1, active + 1) : Math.max(0, active - 1))
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      const row = active < 0 ? undefined : panel[active]
      const meant = marked !== null || typed !== ''
      if (event.key === 'Tab' && !meant && onPass?.(event.shiftKey)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      // Several fit, or the choices are still on their way: the key takes nothing, and the typed word stays.
      if (typed !== '' && !asks && (active < 0 || (reading && found.length === 0 && marked === null))) {
        event.preventDefault()
        event.stopPropagation()
        setSeveral(found.length > 0)
        return
      }
      const report = !takesRow(event.key, { meant, own: row !== undefined && isCurrent(row, current) }) ? null : row ? reportOf(row.value) : words && typed ? wordsValue(typed) : null
      if (report !== null) onValueChange?.(report)
      if (inSheet && event.key === 'Enter') {
        // As in ChipsCellEditor: the same press must not open the sheet again.
        event.preventDefault()
        stopEditing?.()
      }
    }
  }
  return (
    <div ref={box} className={inSheet ? 'fw-lg-listeditor is-sheet' : 'fw-lg-listeditor'} role="group" aria-label={label}>
      <Input
        ref={input}
        size="sm"
        leadingIcon={asks ? <Pencil size={14} aria-hidden /> : <Search size={14} aria-hidden />}
        {...(inSheet || asks ? {} : { suffix: <span className="fw-lg-quiet">{labels.keysHint}</span> })}
        value={query}
        aria-label={asks ? labels.ownWords : labels.search}
        {...(asks ? {} : { role: 'combobox', 'aria-expanded': true, 'aria-autocomplete': 'list' as const, 'aria-controls': `${id}-listbox`, 'aria-describedby': `${id}-how`, ...(panel.length > 0 && active >= 0 ? { 'aria-activedescendant': `${id}-o${active}` } : {}) })}
        placeholder={asks ? labels.ownWords : labels.search}
        onChange={(event) => {
          setQuery(event.target.value)
          setMarked(null)
          setSeveral(false)
        }}
        onKeyDownCapture={onKeyDownCapture}
      />
      {asks ? (
        <span className="fw-lg-listown">
          <Button size="sm" variant="primary" heldReason={typed ? null : labels.ownWords} onClick={() => choose(OTHER)}>
            {labels.takeWords}
          </Button>
          <Button size="sm" variant="quiet" onClick={() => setAsks(false)}>
            {labels.backToList}
          </Button>
        </span>
      ) : null}
      {asks ? null : <span id={`${id}-how`} className="fw-sr-only">{inSheet ? labels.spokenSheet : labels.spoken}</span>}
      {asks ? null : <ListboxPanel
        idPrefix={id}
        options={panel}
        value={current}
        query=""
        autoFocus={false}
        optionTabIndex={-1}
        activeIndex={active}
        onActiveIndexChange={setMarked}
        onCommit={choose}
        onCancel={() => stopEditing?.(true)}
        emptyLabel={undefined}
        ariaLabel={label}
        className={`fw-lg-listpanel has-more-${(offersNew ? 1 : 0) + (words ? 1 : 0)}`}
      />}
      {several ? <p className="fw-lg-quiet" role="alert">{labels.several(found.length)}</p> : null}
      {reading && !asks ? <p className="fw-lg-quiet" role="status">{labels.reading}</p> : null}
      {panel.length === 0 && !asks && !reading ? <p className="fw-lg-quiet">{labels.none}</p> : null}
    </div>
  )
}
