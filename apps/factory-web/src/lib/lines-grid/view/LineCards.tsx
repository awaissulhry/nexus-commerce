'use client'

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { ChevronDown, MoreHorizontal, Plus } from 'lucide-react'
import { Button, Checkbox, Input } from '@nexus/ui/primitives'
import { Card, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Modal } from '../../i18n/ds-parts'
import { useLocale, useT } from '../../i18n/provider'
import { inputOfEdit, LINES_GRID_NS, type CellInput, type GridRow, type GridRowActions, type LinesGridColumn, type RowTone } from '../model'
import { choicesOf } from '../choices'
import { ChangeWords, markOf, nothingOf, refusalOf, savedSeen, typedNumberOf, typedSeen, type GridCellContext } from './cells'
import { ChipsCellEditor } from './ChipsCellEditor'
import { ListCellEditor, type ListEditorWords } from './ListCellEditor'
import { PriceCellEditor } from './PriceCellEditor'
import { QuickCard } from './QuickCard'

/** The ⋯ of a row, in the grid and on a phone's card: what the host offers on a line (an empty row has none). */
export function rowMenuOf<R>(row: GridRow<R>, actions: GridRowActions<R> | undefined, t: (key: string) => string): MenuItemDef[] {
  if (!row.line || !actions) return []
  const held = actions.takeOutHeld?.(row) ?? null
  const isOut = actions.out?.is(row) ?? false
  return [
    ...(actions.onCopy ? [{ id: 'copy', label: t('row.copy'), onSelect: () => actions.onCopy?.(row) }] : []),
    ...(isOut ? [{ id: 'putBack', label: t('row.putBack'), onSelect: () => actions.out?.putBack([row]) }] : []),
    ...(actions.onTakeOut && !isOut ? [{ id: 'takeOut', label: actions.takeOutWords?.(row) ?? t('row.takeOut'), ...(held ? { disabled: true, description: held } : {}), onSelect: () => actions.onTakeOut?.(row) }] : []),
    ...(actions.onHistory ? [{ id: 'history', label: t('row.history'), onSelect: () => actions.onHistory?.(row) }] : []),
    ...(actions.more?.(row) ?? []).map((act) => ({ id: act.id, label: act.label, ...(act.held ? { disabled: true, description: act.held } : {}), onSelect: act.onSelect })),
  ]
}

/**
 * Session 2 PR 2 (design 6) — the grid on a phone (< 640 px): ONE card per row — the product on top with its ⋯ (Status as a chip beside
 * it), then the row's fields in pairs (Size and Pieces first), the files under them. A list opens as a bottom sheet with the same search
 * and New… / Other; words and numbers are typed in place and written on leaving the field. Empty rows are cards too ("Choose or type…").
 * A refused row says why under the field it is about; what was typed stays in it. A line has a tick where the ticked ones can be taken out.
 */
export function LineCards<R>(props: {
  readonly rows: readonly GridRow<R>[]
  readonly columns: readonly LinesGridColumn<R>[]
  readonly labels: Readonly<Record<string, string>>
  readonly writes: boolean
  readonly context: GridCellContext
  readonly onInput: (row: GridRow<R>, columnId: string, input: CellInput) => void
  readonly onNew: (row: GridRow<R>, column: LinesGridColumn<R>, typed: string) => void
  readonly actions?: GridRowActions<R>
  /** The ticks (the bar says them: "3 rows ticked · Take out 3"); absent: nothing to do with a ticked row. */
  readonly ticks?: { readonly ticked: readonly string[]; readonly onTick: (key: string, on: boolean) => void }
  readonly wordsOfList: (column: LinesGridColumn<R>) => ListEditorWords
  readonly title?: ReactNode
  readonly count?: ReactNode
  readonly barAside?: ReactNode
  readonly toolbarRight?: ReactNode
  readonly foot?: ReactNode
  readonly rowTone?: (line: R) => RowTone | null
  /** The short way (LinesGridProps.quick): one small form a line, and one empty card. */
  readonly quick?: readonly string[] | null
  /** The short way: what the host asks on a card beside its cells. */
  readonly quickAside?: ((row: GridRow<R>) => ReactNode) | undefined
  /** The short way: "Another size" of the last line, made by the host; absent: the line is copied. */
  readonly quickLike?: { readonly words: (row: GridRow<R>) => string; readonly run: (row: GridRow<R>) => void } | undefined
  /** The empty card's list opens now (a new time: again). */
  readonly opens?: { readonly at: number } | null
}): ReactElement {
  const t = useT(LINES_GRID_NS)
  const locale = useLocale()
  const [asked, setOpen] = useState<{ readonly row: GridRow<R>; readonly column: LinesGridColumn<R> } | null>(null)
  // The row and the column as they are NOW: the choices may come, and the line may be saved, while its list is open.
  const open = asked ? { row: props.rows.find((row) => row.key === asked.row.key) ?? asked.row, column: props.columns.find((column) => column.colId === asked.column.colId) ?? asked.column } : null
  const head = props.columns.find((column) => column.band === 'what') ?? props.columns[0]
  const chip = props.columns.find((column) => column.band === 'state')
  const labelOf = (column: LinesGridColumn<R>) => props.labels[column.colId] ?? column.label
  const joined = (column: LinesGridColumn<R>) => props.columns.filter((other) => other.cardJoins === column.colId)
  const fields = props.columns
    .map((column, index) => ({ column, at: column.cardAt ?? 100 + index }))
    .filter(({ column }) => column !== head && column !== chip && !(column.cardJoins && props.columns.some((other) => other.colId === column.cardJoins)))
    .sort((a, b) => a.at - b.at)
    .map(({ column }) => column)
  const may = (row: GridRow<R>, column: LinesGridColumn<R>) => props.writes && !!column.edit && (column.editable?.(row.line) ?? true)
  const edit = open?.column.edit
  const typedOf = (row: GridRow<R>) => props.context.unsaved.get(row.key)?.cells
  const keep = open && edit?.kind === 'number' ? (edit.keep?.(open.row.line) ?? null) : null
  const quick = props.quick ?? null
  // The short way: the rows with something in them, then one empty card.
  const isBare = (row: GridRow<R>) => row.line === null && !typedOf(row)
  const firstBare = props.rows.find(isBare) ?? null
  const filled = props.rows.filter((row) => !isBare(row))
  const atOnce = (column: LinesGridColumn<R>, row: GridRow<R>) => !!quick?.includes(column.colId) && (column.quickWhen?.(row.line) ?? true)
  // One empty card, and only while there is no line: after that "Another product" opens its list.
  const rows = quick ? (filled.length > 0 || !firstBare ? filled : [firstBare]) : props.rows
  const last = quick ? ([...props.rows].reverse().find((row) => row.line !== null) ?? null) : null
  const opened = useRef<number | null>(null)
  useEffect(() => {
    if (!props.opens || opened.current === props.opens.at || !firstBare || !head) return
    opened.current = props.opens.at
    setOpen({ row: firstBare, column: head })
  }, [props.opens, firstBare, head])
  const report = (raw: unknown) => {
    if (!open || !edit) return
    const input = inputOfEdit(raw, edit, edit.kind === 'list' ? choicesOf(edit, open.row.line, typedOf(open.row)) : [])
    if (input.kind === 'new') props.onNew(open.row, open.column, input.typed)
    else props.onInput(open.row, open.column.colId, input)
  }
  const fieldList = (list: readonly LinesGridColumn<R>[], row: GridRow<R>, value: (column: LinesGridColumn<R>, placeholder: string) => ReactNode) => (
    <dl className="fw-lg-cardfields">
      {list.map((column) => (
        <div key={column.colId} data-col={column.colId} className={`fw-lg-cardfield${column.cardWide ? ' is-wide' : ''}`}>
          <dt>{[column, ...joined(column)].map(labelOf).join(' · ')}</dt>
          <dd>
            {value(column, '—')}
            {row.line ? joined(column).map((other) => <span key={other.colId}>{other.renderer ? other.renderer({ row, column: other }) : other.text(row.line)}</span>) : null}
          </dd>
        </div>
      ))}
    </dl>
  )
  return (
    <div className={`fw-lg-cards${quick ? ' is-quick' : ''}`}>
      <div className="fw-lg-cardsbar">
        <span className="fw-lg-bar">
          {props.title ? <strong className="fw-lg-title">{props.title}</strong> : null}
          {props.count ? <span className="fw-lg-count">{props.count}</span> : null}
        </span>
        {props.barAside}
        <span className="fw-lg-cardsright">{props.toolbarRight}</span>
      </div>
      {rows.map((row, index) => {
        const menu = rowMenuOf(row, props.actions, t)
        const tone = row.line ? (props.rowTone?.(row.line) ?? null) : null
        const value = (column: LinesGridColumn<R>, placeholder: string) => (
          <CardValue changed={props.context.changed} row={row} column={column} may={may(row, column)} label={labelOf(column)} placeholder={placeholder} typed={typedOf(row)?.[column.colId]} refusal={refusalOf(row, column.colId, props.context) ?? markOf(row, column.colId, props.context)} onPick={() => setOpen({ row, column })} onInput={props.onInput} />
        )
        return (
          <Card key={row.key} padded className={`fw-lg-card${tone ? ` is-${tone}` : ''}`} data-row={row.key}>
            <div className="fw-lg-cardhead" data-col={head?.colId}>
              {props.ticks && row.line && !quick ? <Checkbox className="fw-lg-cardtick" aria-label={t('row.tickN', { n: index + 1 })} checked={props.ticks.ticked.includes(row.key)} onChange={(event) => props.ticks?.onTick(row.key, event.target.checked)} /> : null}
              {head ? value(head, t(quick ? 'quick.choose' : 'cell.choose')) : null}
              {chip && row.line ? <span className="fw-lg-cardchip">{chip.renderer ? chip.renderer({ row, column: chip }) : chip.text(row.line)}</span> : null}
              {menu.length > 0 ? <Menu label={<MoreHorizontal size={16} aria-hidden />} items={menu} align="right" touch triggerProps={{ 'aria-label': t('row.moreN', { n: index + 1 }) }} /> : null}
            </div>
            {chip && row.line && chip.hint?.(row.line) ? <p className="fw-lg-cardhint">{chip.hint(row.line)}</p> : null}
            {quick && isBare(row) ? null : quick ? (
              <QuickCard
                row={row}
                order={quick.flatMap((colId) => props.columns.filter((column) => column.colId === colId && column !== head && atOnce(column, row)))}
                columns={fields.filter((column) => !atOnce(column, row))}
                labels={labelOf}
                typed={typedOf(row)}
                // Only waiting for its pieces is no refusal here: the empty field is the question, and nothing moves as it is left.
                refusal={(colId) => (props.context.unsaved.get(row.key)?.refusal?.waits ? null : refusalOf(row, colId, props.context)) ?? markOf(row, colId, props.context)}
                may={(column) => may(row, column)}
                value={(column) => value(column, '—')}
                onInput={(colId, input) => props.onInput(row, colId, input)}
                onList={(column) => setOpen({ row, column })}
                rest={fieldList(fields.filter((column) => !atOnce(column, row)), row, value)}
                aside={props.quickAside?.(row)}
              />
            ) : (
              fieldList(fields, row, value)
            )}
          </Card>
        )
      })}
      {quick && last && props.writes ? (
        <div className="fw-lg-quickadd">
          {props.quickLike || props.actions?.onCopy ? (
            <Button size="sm" variant="secondary" onClick={() => (props.quickLike ? props.quickLike.run(last) : props.actions?.onCopy?.(last))}>
              <Plus size={14} aria-hidden />
              {props.quickLike?.words(last) ?? t('quick.anotherSize')}
            </Button>
          ) : null}
          {firstBare && head ? (
            <Button size="sm" variant="secondary" onClick={() => setOpen({ row: firstBare, column: head })}>
              <Plus size={14} aria-hidden />
              {t('quick.anotherProduct')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {props.foot && !quick ? <p className="fw-lg-cardsfoot">{props.foot}</p> : null}
      {open && (edit?.kind === 'list' || keep) ? (
        <Modal open onClose={() => setOpen(null)} title={t('cards.listTitle', { column: labelOf(open.column), n: props.rows.findIndex((row) => row.key === open.row.key) + 1 })} size="sm" sheet>
          {edit?.kind !== 'list' ? (
            <PriceCellEditor value={savedSeen(open.column, open.row.line, locale)} keep={keep!} label={labelOf(open.column)} onValueChange={report} stopEditing={() => setOpen(null)} inSheet />
          ) : edit.chips ? (
            <ChipsCellEditor done={t('quick.done')} value={(open.column.editText ?? open.column.text)(open.row.line)} options={edit.options(open.row.line, typedOf(open.row))} more={edit.chips.more(open.row.line)} title={edit.chips.title(open.row.line, typedOf(open.row))} ownWords={edit.chips.ownWords} ownWordsHint={edit.chips.ownWordsHint} foot={edit.chips.foot} label={labelOf(open.column)} onValueChange={report} stopEditing={() => setOpen(null)} inSheet />
          ) : (
            <ListCellEditor reading={edit.loading?.() ?? false} options={edit.options(open.row.line, typedOf(open.row))} words={!!edit.words} offersNew={!!edit.onNew} labels={props.wordsOfList(open.column)} label={labelOf(open.column)} onValueChange={report} stopEditing={() => setOpen(null)} inSheet />
          )}
        </Modal>
      ) : null}
    </div>
  )
}

/** One field of a card: a list opens the sheet; words and numbers are typed in place (written on leaving the field). */
function CardValue<R>({ changed, row, column, may, label, placeholder, typed, refusal, onPick, onInput }: { readonly changed: GridCellContext['changed']; readonly row: GridRow<R>; readonly column: LinesGridColumn<R>; readonly may: boolean; readonly label: string; readonly placeholder: string; readonly typed: CellInput | undefined; readonly refusal: string | null; readonly onPick: () => void; readonly onInput: (row: GridRow<R>, columnId: string, input: CellInput) => void }): ReactElement {
  /** The open field: what is in it, and the row and its words as it was opened (a colleague may write the same field meanwhile: ../opened-cell.ts). */
  const [editing, setEditing] = useState<{ readonly text: string; readonly start: string; readonly row: GridRow<R>; readonly typed: boolean } | null>(null)
  const locale = useLocale()
  const typedWords = typed ? typedSeen(typed, locale) : null
  const number = typedNumberOf(typed)
  const text = typedWords === null ? column.text(row.line) : number !== null && column.typedNumber ? column.typedNumber(number) : typedWords
  const start = typedWords ?? savedSeen(column, row.line, locale)
  const sub = typed ? null : (column.sub?.(row.line) ?? null)
  const change = typed || row.line === null ? null : (column.change?.(row.line) ?? null)
  const own = typed ? typed.kind === 'words' && column.edit?.kind === 'list' : (column.ownWords?.(row.line) ?? false)
  const reason = refusal ? (
    <span className="fw-lg-cardreason" role="alert">
      {refusal}
    </span>
  ) : null
  // The host's own field; undefined from it: the words, as the grid's cell (N22: the Deliver-to field draws only a hidden address itself).
  const drawn = column.renderer && row.line && !typed && !change && !(column.alwaysShown && text === '') ? column.renderer({ row, column }) : undefined
  const body =
    drawn !== undefined ? (
      drawn
    ) : (
      <span className={`fw-lg-cellwords${own ? ' is-own' : ''}${change ? ` is-${change.tone}` : ''}`}>
        {change ? <ChangeWords change={change} words={changed} /> : <span className={text ? 'fw-lg-celltext' : 'fw-lg-quiet'}>{text || nothingOf(column, row.line) || (row.line && !may ? '—' : placeholder)}</span>}
        {sub && !change ? <small className="fw-lg-cellsub">{sub}</small> : null}
      </span>
    )
  const className = `fw-lg-cardpick${refusal ? ' is-refused' : ''}`
  if (may && (column.edit?.kind === 'list' || (column.edit?.kind === 'number' && column.edit.keep?.(row.line)))) {
    return (
      <>
        <button type="button" className={className} onClick={onPick} aria-label={text ? `${label}: ${text}` : label}>
          {body}
          {column.edit.kind === 'list' ? <ChevronDown size={14} aria-hidden /> : null}
        </button>
        {reason}
      </>
    )
  }
  if (may && column.edit) {
    const edit = column.edit
    const leave = () => {
      // Only what was typed is written: a field left as it was opened never lays its old words over what came in. Held back once, the same typed again goes.
      if (editing?.typed && (editing.text !== editing.start || typed?.kind === 'unclear')) {
        const input = inputOfEdit(editing.text, edit, [])
        if (input.kind !== 'new') onInput(editing.row, column.colId, input)
      }
      setEditing(null)
    }
    return (
      <>
        {editing === null ? (
          <button type="button" className={className} onClick={() => setEditing({ text: start, start, row, typed: false })} aria-label={text ? `${label}: ${text}` : label}>
            {body}
          </button>
        ) : (
          <Input size="sm" autoFocus {...(column.money ? { className: 'fw-money-input' } : {})} aria-label={label} inputMode={edit.kind === 'number' ? 'decimal' : undefined} value={editing.text} onChange={(event) => setEditing({ ...editing, text: event.target.value, typed: true })} onBlur={leave} onKeyDown={(event) => (event.key === 'Enter' ? leave() : event.key === 'Escape' ? setEditing(null) : undefined)} />
        )}
        {reason}
      </>
    )
  }
  return (
    <>
      {body}
      {reason}
    </>
  )
}
