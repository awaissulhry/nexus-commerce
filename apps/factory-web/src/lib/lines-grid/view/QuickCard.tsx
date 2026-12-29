'use client'

import { Fragment, useState, type ReactElement, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../i18n/provider'
import { inputOfEdit, LINES_GRID_NS, type CellInput, type GridRow, type LinesGridColumn, type RowCells } from '../model'
import { choicesOf } from '../choices'
import { quickChoicesOf } from '../quick'
import { typedSeen } from './cells'
import { heldBack } from '../opened-cell'
import { QuickField } from './QuickField'

/** As many choices as a thumb sees at once; more of them are a list. */
const CHOICES_MOST = 18

/**
 * A line on a phone, the short way: its product, then what is still to say as buttons (the leather, the colour, the size: one press each)
 * and the pieces in a field that is always there. The rest of the line — a note, its files, where it goes, a price — waits under "More of
 * this line". `value`: the field as every card draws it (it opens the list, with the person's own words in it).
 */
export function QuickCard<R>({ row, order, columns, labels, typed, refusal, may, value, onInput, onList, rest, aside }: {
  readonly row: GridRow<R>
  /** The short way's columns after the product. */
  readonly order: readonly LinesGridColumn<R>[]
  readonly columns: readonly LinesGridColumn<R>[]
  readonly labels: (column: LinesGridColumn<R>) => string
  readonly typed: RowCells | undefined
  readonly refusal: (columnId: string) => string | null
  readonly may: (column: LinesGridColumn<R>) => boolean
  readonly value: (column: LinesGridColumn<R>) => ReactNode
  readonly onInput: (columnId: string, input: CellInput) => void
  readonly onList: (column: LinesGridColumn<R>) => void
  readonly rest: ReactNode
  /** What the host asks beside the cells (for whom a suit is). */
  readonly aside?: ReactNode
}): ReactElement {
  const t = useT(LINES_GRID_NS)
  const locale = useLocale()
  const [more, setMore] = useState(false)
  // A refusal about a field that is folded away opens it: nobody looks for a red field that is not there.
  const folded = columns.some((column) => refusal(column.colId) !== null)
  const shown = more || folded
  return (
    <div className="fw-lg-quick">
      {order.map((column, index) => {
        // The host's own question comes after what is typed and before what is only opened (the files).
        const before = index === order.findIndex((entry) => !entry.edit) ? aside : null
        const cells = typed ?? {}
        // A list is read as its choices are written ("Made to measure"), not as a narrow cell shows it.
        const now = cells[column.colId] ? typedSeen(cells[column.colId]!, locale) : (column.edit?.kind === 'list' ? (column.editText ?? column.text) : column.text)(row.line)
        const words = refusal(column.colId)
        const reason = words ? (
          <span className="fw-lg-cardreason" role="alert">
            {words}
          </span>
        ) : null
        const label = labels(column)
        if (may(column) && column.edit?.kind === 'number') {
          return (
            <label key={column.colId} className="fw-lg-quickrow is-number" data-col={column.colId}>
              <span className="fw-lg-quicklabel">{label}</span>
              <QuickField numeric value={now} waiting={cells[column.colId] !== undefined} label={label} refused={words !== null} onSave={(text, over) => {
                if (over !== null) return onInput(column.colId, heldBack(text, over, 'again'))
                const input = inputOfEdit(text, column.edit!, [])
                if (input.kind !== 'new') onInput(column.colId, input)
              }} />
              {reason}
            </label>
          )
        }
        const choices = may(column) ? quickChoicesOf(column, row.line, cells, CHOICES_MOST) : []
        const chips = column.edit?.kind === 'list' && column.edit.chips !== undefined
        if (choices.length < 2 && !(chips && choices.length === 1)) {
          // One thing or nothing to choose: the value itself (a list still opens for the person's own words).
          if (now === '' && choices.length === 0 && column.edit?.kind === 'list' && !column.edit.chips) return null
          return (
            <Fragment key={column.colId}>
              {before}
              <div className="fw-lg-quickrow" data-col={column.colId}>
                <span className="fw-lg-quicklabel">{label}</span>
                <span className="fw-lg-quickvalue">{value(column)}</span>
              </div>
            </Fragment>
          )
        }
        const known = column.edit?.kind === 'list' ? choicesOf(column.edit, row.line, cells).some((choice) => choice.label === now) : false
        const own = column.edit?.kind === 'list' && (column.edit.chips || column.edit.words)
        return (
          <div key={column.colId} className="fw-lg-quickrow" data-col={column.colId} role="group" aria-label={label}>
            <span className="fw-lg-quicklabel">{label}</span>
            <span className="fw-lg-quickchoices">
              {choices.map((choice) => (
                <Button key={choice.value} size="sm" variant="secondary" className={`fw-lg-quickchoice${choice.label === now ? ' is-on' : ''}`} aria-pressed={choice.label === now} onClick={() => onInput(column.colId, { kind: 'pick', value: choice.value, label: choice.label })}>
                  {choice.label}
                </Button>
              ))}
              {own ? (
                <Button size="sm" variant="quiet" className={`fw-lg-quickown${now !== '' && !choices.some((choice) => choice.label === now) ? ' is-on' : ''}`} onClick={() => onList(column)}>
                  {now !== '' && (!known || !choices.some((choice) => choice.label === now)) ? now : t(column.edit?.kind === 'list' && column.edit.chips ? 'quick.ownSize' : 'quick.own')}
                </Button>
              ) : null}
            </span>
            {reason}
          </div>
        )
      })}
      {order.every((entry) => entry.edit) ? aside : null}
      <Button size="sm" variant="quiet" className="fw-lg-quickmore" aria-expanded={shown} onClick={() => setMore(!more)}>
        {t(shown ? 'quick.less' : 'quick.more')}
        {shown ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
      </Button>
      {shown ? rest : null}
    </div>
  )
}
