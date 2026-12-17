'use client'

import type { ReactElement } from 'react'
import { Check, ChevronDown, Hourglass } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import type { ICellRendererParams } from '@nexus/ui/grid'
import { numberOf, type GridRow, type LinesGridColumn } from '../model'
import { stateFaceOf, type LineState, type PriceCheck } from '../prices'

/** What every cell of the grid reads from the grid's context. */
export interface GridCellContext {
  /** The column whose empty-row cell says "Choose or type…" (the first list column). */
  readonly firstChoice: string | null
  readonly placeholder: string
  /** The row's refusal (its last write), by row key. */
  readonly refused: ReadonlyMap<string, string>
  /** The writes the grid may make now (false: read only, or held). */
  readonly writes: boolean
}

type Params<R> = ICellRendererParams<GridRow<R>, unknown, GridCellContext> & { readonly gridColumn: LinesGridColumn<R> }

/**
 * The grid's ONE cell: the host's own cell (`renderer`: the product cell, the files cell) or its words — a second line under them
 * (a kind), the person's own words in italics ("Other", "54 long"), and the ▾ a list cell wears at rest where it may be typed.
 */
export function GridCell<R>(params: Params<R>): ReactElement | null {
  const row = params.data
  const column = params.gridColumn
  if (!row || !column) return null
  const context = params.context
  // An empty row shows what was typed in it at once (the grid's value), until its line comes back; a line draws the host's own cell.
  if (column.renderer && row.line !== null) {
    const Own = column.renderer
    return <Own row={row} column={column} />
  }
  const typed = row.line === null && typeof params.value === 'string' ? params.value : ''
  const typedNumber = typed !== '' && column.typedNumber ? numberOf(typed) : null
  const text = row.line === null ? (typedNumber !== null && !Number.isNaN(typedNumber) ? column.typedNumber!(typedNumber) : typed) : column.text(row.line)
  const sub = row.line === null ? null : (column.sub?.(row.line) ?? null)
  const editable = context.writes && column.edit !== undefined && (column.editable?.(row.line) ?? true)
  const list = editable && column.edit?.kind === 'list'
  if (text === '' && row.line === null && context.firstChoice === column.colId && editable) {
    return <span className="fw-lg-cell is-placeholder">{context.placeholder}</span>
  }
  const body = (
    <>
      <span className="fw-lg-cellwords">
        <span className="fw-lg-celltext">{text}</span>
        {sub ? <small className="fw-lg-cellsub">{sub}</small> : null}
      </span>
      {list ? <ChevronDown size={14} className="fw-lg-chevron" aria-hidden /> : null}
    </>
  )
  const className = `fw-lg-cell${column.ownWords?.(row.line) ? ' is-own' : ''}${column.number ? ' is-num' : ''}`
  // A cell that is not typed here but opens a window (several sizes: the sizes window) is a button to it (F2 / Enter too).
  if (!editable && column.onOpen && row.line !== null) {
    const open = column.onOpen
    return (
      <button type="button" className={`${className} is-door`} tabIndex={-1} onClick={() => open(row)}>
        {body}
      </button>
    )
  }
  return <span className={className}>{body}</span>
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
