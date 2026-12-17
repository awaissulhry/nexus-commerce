'use client'

import { useState, type ReactElement, type ReactNode } from 'react'
import { ChevronDown, Copy, Trash2 } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { Card } from '@nexus/ui/components'
import { Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { inputOfEdit, LINES_GRID_NS, type CellInput, type GridRow, type GridRowActions, type LinesGridColumn } from '../model'
import { ListCellEditor, type ListEditorWords } from './ListCellEditor'

/**
 * Session 2 PR 2 (design 6) — the grid on a phone (< 640 px): ONE card per row with the same fields (the first column on top with
 * its second line, Status as a chip at the card's right), a list opens as a bottom sheet (the design system's Modal, a sheet on a
 * phone) with the same search and New… / Other; words and numbers are typed in place and written on leaving the field. Empty rows
 * are cards too ("Choose or type…").
 */
export function LineCards<R>(props: {
  readonly rows: readonly GridRow<R>[]
  readonly columns: readonly LinesGridColumn<R>[]
  readonly labels: Readonly<Record<string, string>>
  readonly writes: boolean
  readonly onInput: (row: GridRow<R>, columnId: string, input: CellInput) => void
  readonly onNew: (row: GridRow<R>, column: LinesGridColumn<R>, typed: string) => void
  readonly actions?: GridRowActions<R>
  readonly editorWords: ListEditorWords
  readonly title?: ReactNode
  readonly count?: ReactNode
  readonly barAside?: ReactNode
  readonly toolbarRight?: ReactNode
  readonly foot?: ReactNode
}): ReactElement {
  const t = useT(LINES_GRID_NS)
  const [open, setOpen] = useState<{ readonly row: GridRow<R>; readonly column: LinesGridColumn<R> } | null>(null)
  const head = props.columns.find((column) => column.band === 'what') ?? props.columns[0]
  const chip = props.columns.find((column) => column.band === 'state')
  const fields = props.columns.filter((column) => column !== head && column !== chip)
  const may = (row: GridRow<R>, column: LinesGridColumn<R>) => props.writes && !!column.edit && (column.editable?.(row.line) ?? true)
  return (
    <div className="fw-lg-cards">
      <div className="fw-lg-cardsbar">
        <span className="fw-lg-bar">
          {props.title ? <strong className="fw-lg-title">{props.title}</strong> : null}
          {props.count ? <span className="fw-lg-count">{props.count}</span> : null}
        </span>
        {props.barAside}
        <span className="fw-lg-cardsright">{props.toolbarRight}</span>
      </div>
      {props.rows.map((row, index) => (
        <Card key={row.key} padded className="fw-lg-card">
          <div className="fw-lg-cardhead">
            {head ? <CardValue row={row} column={head} may={may(row, head)} label={props.labels[head.colId] ?? head.label} placeholder={t('cell.choose')} onPick={() => setOpen({ row, column: head })} onInput={props.onInput} /> : null}
            {chip && row.line ? <span className="fw-lg-cardchip">{chip.renderer ? <chip.renderer row={row} column={chip} /> : chip.text(row.line)}</span> : null}
          </div>
          <dl className="fw-lg-cardfields">
            {fields.map((column) => (
              <div key={column.colId} className="fw-lg-cardfield">
                <dt>{props.labels[column.colId] ?? column.label}</dt>
                <dd>
                  <CardValue row={row} column={column} may={may(row, column)} label={props.labels[column.colId] ?? column.label} placeholder="" onPick={() => setOpen({ row, column })} onInput={props.onInput} />
                </dd>
              </div>
            ))}
          </dl>
          {row.line && (props.actions?.onCopy || props.actions?.onTakeOut) ? (
            <div className="fw-lg-cardacts">
              {props.actions.onCopy ? (
                <Button size="sm" variant="ghost" onClick={() => props.actions?.onCopy?.(row)} aria-label={t('row.copyN', { n: index + 1 })}>
                  <Copy size={14} aria-hidden />
                  {t('row.copy')}
                </Button>
              ) : null}
              {props.actions.onTakeOut ? (
                <Button size="sm" variant="ghost" onClick={() => props.actions?.onTakeOut?.(row)} aria-label={t('row.takeOutN', { n: index + 1 })}>
                  <Trash2 size={14} aria-hidden />
                  {t('row.takeOut')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </Card>
      ))}
      {props.foot ? <p className="fw-lg-foot">{props.foot}</p> : null}
      {open && open.column.edit?.kind === 'list' ? (
        <Modal open onClose={() => setOpen(null)} title={t('cards.listTitle', { column: props.labels[open.column.colId] ?? open.column.label, n: props.rows.indexOf(open.row) + 1 })} size="sm">
          <ListCellEditor
            options={open.column.edit.options(open.row.line)}
            words={!!open.column.edit.words}
            offersNew={!!open.column.edit.onNew}
            labels={props.editorWords}
            label={props.labels[open.column.colId] ?? open.column.label}
            onValueChange={(raw) => {
              const target = open
              const edit = target.column.edit
              if (!edit) return
              const input = inputOfEdit(raw, edit, edit.kind === 'list' ? edit.options(target.row.line) : [])
              if (input.kind === 'new') props.onNew(target.row, target.column, input.typed)
              else props.onInput(target.row, target.column.colId, input)
            }}
            stopEditing={() => setOpen(null)}
          />
        </Modal>
      ) : null}
    </div>
  )
}

/** One field of a card: a list opens the sheet; words and numbers are typed in place (written on leaving the field). */
function CardValue<R>({ row, column, may, label, placeholder, onPick, onInput }: { readonly row: GridRow<R>; readonly column: LinesGridColumn<R>; readonly may: boolean; readonly label: string; readonly placeholder: string; readonly onPick: () => void; readonly onInput: (row: GridRow<R>, columnId: string, input: CellInput) => void }): ReactElement {
  const text = column.text(row.line)
  const start = (column.editText ?? column.text)(row.line)
  const sub = column.sub?.(row.line) ?? null
  const [typed, setTyped] = useState<string | null>(null)
  if (column.renderer && (!may || column.edit?.kind !== 'list')) return <column.renderer row={row} column={column} />
  if (may && column.edit?.kind === 'list') {
    return (
      <button type="button" className="fw-lg-cardpick" onClick={onPick} aria-label={label}>
        {column.renderer && row.line ? (
          <column.renderer row={row} column={column} />
        ) : (
          <span className="fw-lg-cellwords">
            <span className={text ? 'fw-lg-celltext' : 'fw-lg-quiet'}>{text || placeholder}</span>
            {sub ? <small className="fw-lg-cellsub">{sub}</small> : null}
          </span>
        )}
        <ChevronDown size={14} aria-hidden />
      </button>
    )
  }
  if (may && column.edit) {
    const edit = column.edit
    return (
      <Input
        size="sm"
        {...(column.money ? { className: 'fw-money-input' } : {})}
        aria-label={label}
        inputMode={edit.kind === 'number' ? 'decimal' : undefined}
        value={typed ?? start}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={() => {
          if (typed === null || typed === start) return
          const input = inputOfEdit(typed, edit, [])
          setTyped(null)
          if (input.kind !== 'new') onInput(row, column.colId, input)
        }}
      />
    )
  }
  return (
    <span className="fw-lg-cellwords">
      <span className="fw-lg-celltext">{text || '—'}</span>
      {sub ? <small className="fw-lg-cellsub">{sub}</small> : null}
    </span>
  )
}
