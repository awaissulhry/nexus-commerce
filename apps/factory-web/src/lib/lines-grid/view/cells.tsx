'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Hourglass } from 'lucide-react'
import { Button, Tag, Tooltip } from '@nexus/ui/primitives'
import type { ICellRendererParams } from '@nexus/ui/grid'
import type { Locale } from '../../i18n/locales'
import { useLocale } from '../../i18n/provider'
import { typedShown } from '../../i18n/typed-decimal'
import { type CellChange, type CellInput, type CellMark, type GridRow, type LinesGridColumn, type Unsaved } from '../model'
import { plainNumber } from '../numbers'
import { stateFaceOf, type LineState, type PriceCheck } from '../prices'

/** What every cell of the grid reads from the grid's context. */
export interface GridCellContext {
  /** The column whose cell says "Choose or type…" while it is empty (the first list column). */
  readonly firstChoice: string | null
  readonly placeholder: string
  /** "Not saved: …" — how a refusal is said to a screen reader. */
  readonly notSaved: (words: string) => string
  /** What is typed and not saved yet, by row, and why the row's last write was refused. */
  readonly unsaved: Unsaved
  /** The row the person is in, while its refusal only waits for its next cell (null: none): not red yet. */
  readonly waitsHere?: string | null
  /** What the host says of saved cells. */
  readonly marks?: readonly CellMark[]
  /** How a changed cell is said: "was 3" under a typed value, "3 now, 5 asked" to a screen reader. */
  readonly changed: { readonly was: (before: string) => string; readonly spoken: (change: CellChange) => string }
  /** The columns on screen (a refusal about a hidden one stands in the Product cell). */
  readonly shown: ReadonlySet<string>
  /** The writes the grid may make now (false: read only, or held). */
  readonly writes: boolean
}

/**
 * Why this cell was not saved, in words (null: it was, or the row's refusal is about another cell). A refusal stands in the cell it is
 * about, else in the row's first choice (Product); when the whole call failed (the connection), in every cell typed since.
 */
export function refusalOf(row: Pick<GridRow<unknown>, 'key'> | null | undefined, colId: string, context: Pick<GridCellContext, 'unsaved' | 'shown' | 'firstChoice' | 'waitsHere'> | undefined): string | null {
  const unsaved = row ? context?.unsaved.get(row.key) : undefined
  const refusal = unsaved?.refusal
  if (!context || !unsaved || !refusal || row!.key === context.waitsHere) return null
  if (refusal.cell === null) return colId in unsaved.cells ? refusal.words : null
  return (context.shown.has(refusal.cell) ? refusal.cell : context.firstChoice) === colId ? refusal.words : null
}

/** What the host says of this saved cell (null: nothing, or it is being typed anew); a hidden column's words stand in the first choice, as a refusal's. */
export function markOf(row: Pick<GridRow<unknown>, 'key'> | null | undefined, colId: string, context: Pick<GridCellContext, 'unsaved' | 'shown' | 'firstChoice' | 'marks'> | undefined): string | null {
  if (!row || !context?.marks || colId in (context.unsaved.get(row.key)?.cells ?? {})) return null
  const said = context.marks.filter((mark) => mark.key === row.key && (context.shown.has(mark.cell) ? mark.cell : context.firstChoice) === colId)
  return said.length > 0 ? said.map((mark) => mark.words).join(' ') : null
}

/** A typed cell's words, until its write is answered. */
export const typedText = (input: CellInput): string => (input.kind === 'words' || input.kind === 'unclear' ? input.text : input.kind === 'pick' ? input.label : input.kind === 'number' ? (typedNumberOf(input) === null ? (input.text ?? '') : String(input.value)) : '')

/** A typed cell's number (null: cleared, no number, or no number cell). */
export const typedNumberOf = (input: CellInput | undefined): number | null => (input?.kind === 'number' && input.value !== null && !Number.isNaN(input.value) ? input.value : null)

/** A typed cell as its person reads and types it: a number with the mark of their language; other words, and a number nobody can read, as they were typed. */
export const typedSeen = (input: CellInput, locale: Locale): string => {
  const number = typedNumberOf(input)
  return number === null ? typedText(input) : typedShown(plainNumber(number), locale)
}

/**
 * What a line says as the editor opens with it. For showing only: what is compared stays the plain words of `editText`. A number column that shows thousands or a
 * currency needs an `editText` with the plain number: here only the point of a plain one may be turned.
 */
export const savedSeen = <R,>(column: LinesGridColumn<R>, line: R | null, locale: Locale): string => {
  const text = (column.editText ?? column.text)(line)
  return column.edit?.kind === 'number' ? typedShown(text, locale) : text
}

type Params<R> = ICellRendererParams<GridRow<R>, unknown, GridCellContext> & { readonly gridColumn: LinesGridColumn<R> }

/**
 * The grid's ONE cell: the host's own cell (`renderer`: the product cell, the files cell) or its words — a second line under them
 * (a kind), the person's own words in italics ("Other", "54 long"), and the ▾ a list cell wears at rest where it may be typed. What is
 * typed shows at once. A refused row's words, and the host's own about a saved cell (`marks`), are on the cell they are about: on hover, on
 * keyboard focus and for a screen reader.
 */
export function GridCell<R>(params: Params<R>): ReactElement | null {
  const row = params.data
  const column = params.gridColumn
  if (!row || !column) return null
  const context = params.context
  const refused = refusalOf(row, column.colId, context)
  const marked = refused === null ? markOf(row, column.colId, context) : null
  const editable = context.writes && column.edit !== undefined && (column.editable?.(row.line) ?? true)
  const held = refused === null && marked === null && context.writes && column.edit !== undefined && !editable ? (column.heldWhy?.(row.line) ?? null) : null
  const body = <CellBody row={row} column={column} context={context} editable={editable} />
  const reason = refused ?? marked ?? held ?? (row.line === null ? null : (column.hint?.(row.line) ?? null))
  if (reason === null) return body
  return (
    <CellReason words={reason} spoken={refused !== null ? context.notSaved(refused) : reason} cell={params.eGridCell}>
      {body}
    </CellReason>
  )
}

/** What stands for "nothing here" on a line; an empty row says none. */
export const nothingOf = <R,>(column: LinesGridColumn<R>, line: R | null): string => (line === null ? '' : typeof column.nothing === 'function' ? column.nothing(line) : (column.nothing ?? ''))

function CellBody<R>({ row, column, context, editable }: { readonly row: GridRow<R>; readonly column: LinesGridColumn<R>; readonly context: GridCellContext; readonly editable: boolean }): ReactElement {
  const locale = useLocale()
  const typed = context.unsaved.get(row.key)?.cells[column.colId]
  const change = typed || row.line === null ? null : (column.change?.(row.line) ?? null)
  // The first choice still to be made says so, in an empty row and in a line without a product.
  if (!typed && editable && context.firstChoice === column.colId && column.text(row.line) === '') {
    return <span className="fw-lg-cell is-placeholder">{context.placeholder}</span>
  }
  // The host's own cell; undefined from it: this line's words as any cell (N22: the Deliver-to cell draws only a hidden address itself).
  const drawn = column.renderer && row.line !== null && !typed && !change ? column.renderer({ row, column }) : undefined
  if (drawn !== undefined) return <>{drawn}</>
  const number = typedNumberOf(typed)
  const text = typed ? (number !== null && column.typedNumber ? column.typedNumber(number) : typedSeen(typed, locale)) : column.text(row.line)
  const sub = typed || row.line === null ? null : (column.sub?.(row.line) ?? null)
  const list = editable && column.edit?.kind === 'list'
  const own = typed ? typed.kind === 'words' && column.edit?.kind === 'list' : (column.ownWords?.(row.line) ?? false)
  const nothing = text === '' ? nothingOf(column, row.line) : ''
  const body = (
    <>
      <span className="fw-lg-cellwords">
        {change ? <ChangeWords change={change} words={context.changed} /> : nothing ? <span className="fw-lg-celltext is-nothing">{nothing}</span> : <span className="fw-lg-celltext">{text}</span>}
        {sub && !change ? <small className="fw-lg-cellsub">{sub}</small> : null}
      </span>
      {list && row.line !== null ? <ChevronDown size={14} className="fw-lg-chevron" aria-hidden /> : null}
    </>
  )
  const className = `fw-lg-cell${own ? ' is-own' : ''}${column.number ? ' is-num' : ''}`
  // A cell that is not typed here but opens a window (a line by person: its people) is a button to it (F2 / Enter too).
  if (!editable && column.onOpen && row.line !== null) {
    const open = column.onOpen
    return (
      <button type="button" className={`${className} is-door`} tabIndex={-1} aria-label={text === '' && nothing === '' ? column.label : undefined} onClick={() => open(row)}>
        {body}
      </button>
    )
  }
  return <span className={className}>{body}</span>
}

/**
 * A value that is not the line's yet: asked — the line's own, struck, then ⧗ and the value asked ("3 ⧗ 5"); typed and not saved — the typed
 * value over "was € 560.00". A screen reader hears both values in words.
 */
export function ChangeWords({ change, words }: { readonly change: CellChange; readonly words: GridCellContext['changed'] }): ReactElement {
  return (
    <>
      <span className="fw-lg-celltext" aria-hidden>
        {change.tone === 'asked' ? (
          <>
            {change.before ? <s className="fw-lg-was">{change.before}</s> : null}
            <Hourglass size={11} className="fw-lg-waits" /> {change.after || '—'}
          </>
        ) : (
          change.after || '—'
        )}
      </span>
      {change.tone === 'mine' && change.before ? (
        <small className="fw-lg-cellsub" aria-hidden>
          {words.was(change.before)}
        </small>
      ) : null}
      <span className="fw-sr-only">{words.spoken(change)}</span>
    </>
  )
}

/**
 * Why a cell is refused or held: the design system's tooltip under the pointer, the same bubble while the cell has the keyboard's focus
 * (the grid focuses its cell, not what is drawn in it), and the words in the cell for a screen reader.
 */
function CellReason({ words, spoken, cell, children }: { readonly words: string; readonly spoken: string; readonly cell?: HTMLElement; readonly children: ReactNode }): ReactElement {
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!cell) return
    const on = () => setFocused(document.activeElement === cell && cell.matches(':focus-visible'))
    const off = () => setFocused(false)
    on()
    cell.addEventListener('focus', on)
    cell.addEventListener('blur', off)
    cell.addEventListener('keydown', off)
    return () => {
      cell.removeEventListener('focus', on)
      cell.removeEventListener('blur', off)
      cell.removeEventListener('keydown', off)
    }
  }, [cell])
  return (
    <>
      <Tooltip label={words} portal className="fw-lg-reason">
        {children}
      </Tooltip>
      <span className="fw-sr-only">{spoken}</span>
      {focused && cell ? <FocusBubble words={words} cell={cell} /> : null}
    </>
  )
}

/** The design system's tooltip bubble over a focused cell (as NexusGrid shows a cut cell's words). */
function FocusBubble({ words, cell }: { readonly words: string; readonly cell: HTMLElement }): ReactElement {
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  const [place, setPlace] = useState<{ readonly left: number; readonly top: number; readonly arrow: number; readonly below: boolean } | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const tip = ref.current?.getBoundingClientRect()
      if (!tip || !cell.isConnected) return
      const at = cell.getBoundingClientRect()
      const center = at.left + at.width / 2
      const left = Math.max(8, Math.min(center - tip.width / 2, document.documentElement.clientWidth - tip.width - 8))
      const below = at.top - tip.height - 8 < 8
      setPlace({ left, top: below ? at.bottom + 8 : at.top - 8 - tip.height, arrow: Math.max(10, Math.min(center - left, tip.width - 10)), below })
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [cell, words])
  return createPortal(
    <span className="nds-tooltip nds-tooltip--portal" data-placement={place?.below ? 'bottom' : 'top'} style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden', '--nds-tooltip-arrow-x': `${place?.arrow ?? 0}px` } as CSSProperties}>
      <span ref={ref} id={id} className="tip" role="tooltip">
        {words}
      </span>
    </span>,
    document.body,
  ) as unknown as ReactElement
}

/** The Status cell (O1): a chip in the state's tone; the office's waiting rows add Confirm… / Answer… (the host's window). */
export function StateChip({ state, door, words, onVerb, verbWords }: { readonly state: LineState; readonly door: 'office' | 'portal'; readonly words: string; readonly onVerb?: () => void; readonly verbWords?: string }): ReactElement {
  const face = stateFaceOf(state, door)
  const waiting = state === 'NEW' || state === 'CHANGE'
  return (
    <span className="fw-lg-state">
      <Tag tone={face.tone}>
        {state === 'CONFIRMED' ? <Check size={12} aria-hidden /> : waiting ? <Hourglass size={12} aria-hidden /> : null}
        {words}
      </Tag>
      {face.verb && onVerb && verbWords ? (
        <Button size="xs" variant="link" onClick={onVerb}>
          {verbWords}
        </Button>
      ) : null}
    </span>
  )
}

/** The Same? cell (O5): "✓ same" green, "≠ +15.00" amber, the rest quiet words. */
export function PriceCheckChip({ check, words }: { readonly check: PriceCheck; readonly words: string }): ReactElement {
  if (check.kind === 'same' || check.kind === 'differs') return <Tag tone={check.kind === 'same' ? 'success' : 'warning'}>{words}</Tag>
  return <span className="fw-lg-quiet">{words}</span>
}
