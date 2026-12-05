'use client'

import { Fragment, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Check, Columns3, Copy, Eye, FileText, Hourglass, Image as ImageIcon, Info, MessageSquare, Plus, Undo2, X } from 'lucide-react'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { useRoomWidth } from '../../order-cells/use-room-width'
import type { Room } from '../../window-shell/model'
import { FIXED_COLUMNS, modelChoiceOf, modelGroupsOf, modeHeldOf, orderMaterialsOf, piecesOfRows, piecesTyped, priceHintOf, type LinePrices, type LineRow, type LinesLayout, type LinesMode, type ModelChoice, type ModelStyle, type NewDesignKind } from '../model'
import { cleanOwnValue, ownValueText } from '../own-columns/rules'
import { useCell, useHeldModel } from '../redraw'
import type { OwnColumn, OwnValue, RemovedLine } from '../schema'
import { useLinesWords, type LinesWords } from '../words'
import { todayIn } from '../../order-draft/model' // owr-s2-7: the agreed prices' year (the one the Prices pages say)
import '../order-lines.css'

/**
 * owb-po3.2 — THE ONE LINES TABLE (design § 5zi B, § 5j; prototype portal.js `composeWin` rows, oplus.js): the same part in the New order
 * window, the portal order's Lines tab (web B, po6) and the office Lines tab (S2). Columns: Model · Material · Sizes · Pieces · the
 * record's own columns · Your price (ONLY when the host passes `prices`: no column, no key without money). A new line takes the model
 * and the material of the line above (the host's `onAdd`); the first one asks "Choose the model…" — nothing is chosen for you. Copy a
 * line · Take out → Put it back. In a narrow room (a phone, a docked panel) each line is one card with its fields. Tab and the arrows
 * move through the cells. Modes: draft (saves) · sent (reads, says why) · confirmed (typing makes an ASK: the host's `onAsk`) ·
 * shipped (reads: "It left the factory. A change now is a return."). Own values apply at once in every mode but shipped.
 * The trap "type then click": a field keeps what you typed while you are in it (`useCell`) and the rows wait while a pointer is down
 * (`useHeldModel`), so the first click after typing does its work and a Tab keeps the next field's keys. Draws what it is given.
 */

export interface OrderLinesModel {
  readonly rows: readonly LineRow[]
  readonly mode: LinesMode
  /** The record's own columns, in their order (drawn after Pieces). */
  readonly columns: readonly OwnColumn[]
  /** The Model cell's choices: the customer's styles (own label = Your designs) and the kinds of a new design. */
  readonly styles: readonly ModelStyle[]
  readonly kinds: readonly NewDesignKind[]
  /** Money: null = the reader has no price grain — no Your price column, no price anywhere. */
  readonly prices: LinePrices | null
  /** "Add a line" drew a row with nothing chosen yet (saved on its first pick). */
  readonly pending: boolean
  /** Lines taken out (DRAFT only): each comes back with "Put it back". */
  readonly removed: readonly RemovedLine[]
  /** Why nothing can be written now (words: a preview, offline), or null. */
  readonly writeHeld: string | null
  /** Rows being saved. */
  readonly saving: readonly string[]
  /** The "Columns · 3…" / "Add a column…" door is offered (the reader may change the record's columns). */
  readonly columnsDoor: boolean
  /** A line's refusal said on leaving its field (line id → words). */
  readonly refusals?: Readonly<Record<string, string>>
  /** The design index and the tests: the room as given; absent: measured (`useRoomWidth`). */
  readonly room?: Room
  /** The office reads its own word for a few keys (`office.<key>`: "Price", "Sent by the customer…"); absent: the portal's. */
  readonly door?: 'portal' | 'office'
  /** owb-po-lm2: the fixed columns' order — 'draft' (the New order window, the default) or 'record' (the order page: Line · Sizes · Pieces ·
   * Material, then Factory price · Line total · Your price when `prices.factory`). */
  readonly layout?: LinesLayout
  /** owr-s2-12 (walk 106; prototype composeWin foot "5 pieces · about € 225 (1 line with no price yet)"): the order's sum in words (money
   * only) and the lines with no price yet; absent or null: the pieces only. */
  readonly sum?: { readonly words: string; readonly noPrice: number } | null
  /** owr-s2-12 step 6 (walk 49; prototype rec.js — the changed cell in orange): a confirmed order's asks typed and not sent yet (line id →
   * the pieces asked): the Pieces cell keeps the asked number and is marked; absent: none. */
  readonly asked?: Readonly<Record<string, number>>
  /**
   * owb-of-wf3 (the Owner 2026-11-30 "Follow the design": prototype core.js:496 canEditOrder, the office adds a piece to a draft, a sent
   * or a confirmed order): in 'sent' the host may still ADD a line — "Add a line", the new line's Model picked and saved on that first
   * pick (as in a draft). owb-of-wf5 (canEditOrder again; sheet.js `can`, rec.js mayOut): and the saved lines write as a draft's too —
   * Model, Material, Sizes, Pieces — and a line is taken out (never the last one); no Copy and no "Put it back" there (the design has
   * neither on a sent order), and no mode line. Absent: a sent order reads (the portal's).
   */
  readonly sentAdds?: boolean
  /**
   * owr-s2-17 (S1's look round 09:4x: the order page's Lines cut at the right at a 974 px page; prototype rec.js linesTab "THE TABLE
   * FOLLOWS ITS ROOM": `data-stackw` = the columns' least widths, fitTables) — 'least': the table turns into one card a line as soon as
   * its room is narrower than its columns' least widths (never cut, never a hidden sideways scroll); absent: cards only in a phone-sized
   * room (the New order window keeps its table).
   */
  readonly stack?: 'least'
  /**
   * owr-s2-27b (the office's SENT order page as the design; prototype rec.js linesTab — ONE card per kind + material): the lines split by
   * group, each group drawn inside the host's own card (the table's `card`). The rules stay the table's, over ALL its lines (take-out while
   * the ORDER has more than one line, the held words); the new line "Add a line" drew goes in the last group; no foot (the host draws its
   * "Add a line" in its own answer line). Absent (the portal, the New order window): ONE table, as before.
   */
  readonly groups?: readonly LinesGroup[]
  /**
   * owr-s2-31 (look M-109; prototype rec.js linesTab `cell()` on a confirmed order: Sizes an input, Material a select, "€" + Your price an
   * input) — true: a confirmed order that asks (`onAsk`) draws Sizes as a field (a size run typed is an ask: `onAsk(row, 'sizes', words)`;
   * made to measure, people or a size file read in a field's box), Material as its select (the host's `material.options`; a pick is an
   * ask) and Your price as the "€" field the host saves at once (`prices.edit` + `onPrice`: the customer's own price is hers, D6). Absent:
   * those cells read as before (the office's order page keeps its face).
   */
  readonly confirmedFields?: boolean
  /** owr-s2-31: a confirmed order's size runs asked and not sent yet (line id → the run typed): the Sizes field keeps it, in orange. */
  readonly askedSizes?: Readonly<Record<string, string>>
  /** owr-s2-31: a confirmed order's materials asked and not sent yet (line id → the option's value): the select keeps it, in orange. */
  readonly askedMaterials?: Readonly<Record<string, string>>
  /**
   * owr-s2-30 (look round 5, F; prototype rec.js linesTab: Pieces is a field in every row, `input.cin.le.num`) — opt-in: a line's pieces
   * COUNTED from its sizes (a row whose pieces are not typed, in a draft or a sent order the host writes) are drawn as the Sizes door's
   * field face (the design's white field), and a press opens the line's sizes (`onSizes`), where the count is changed. Absent (the portal,
   * the New order window): the grey read-only box, as before.
   */
  readonly countedOpensSizes?: boolean
  /**
   * owr-s2-36 (look round 6 M-109; prototype rec.js:68 / :373 linesTab `eur(it.price) <span class="ptag">agreed</span>`, `td.num.b`, :364
   * `COLW`) — opt-in: the design's Lines face of an order page: the Factory price's "agreed" a small grey chip INLINE after the price
   * ("€ 560 agreed"), not a line of words under it; the Line total bold; the columns in the design's widths (DESIGN_COLUMN_PX: Sizes
   * twice as wide as Pieces, so a size run is read whole). Absent: today's face (the other hosts).
   */
  readonly designFace?: boolean
}

/** owr-s2-27b: one group of lines (a card of the order page: a kind + material) — its key and its lines' ids. */
export interface LinesGroup {
  readonly key: string
  readonly rowIds: readonly string[]
}

/** The keys the office says in its own words. owb-of-wf5: 'mode.sentAdds' gone (a sent order the office writes has no mode line).
 * owr-s2-27b: + 'col.factory' (the office's "Unit price", prototype rec.js linesTab; no office host drew it before). */
const OFFICE_KEYS: ReadonlySet<string> = new Set(['col.price', 'col.factory', 'mode.sent', 'mode.confirmed', 'price.factory', 'price.aria', 'pieces.counted', /* owr-s2-30: prototype rec.js:376 `the customer sees it` */ 'notes.onOrder'])

/** owb-po-lm2d: a column's least width in rem (the model wide; the Material select whole: "Not decided yet"; the rest as before). */
export const COLUMN_MIN_REM: Readonly<Record<string, number>> = { model: 11, material: 10.5, other: 7.5 }

/**
 * owr-s2-36 (look round 6 M-109; prototype rec.js:364 linesTab `COLW` in px: Line 180 · Sizes 150 · Pieces 72 · Material 150 · an own
 * column 128 · Factory price 124 · Line total 92 · Your price 112): the design face's columns — each at least its design width, and
 * sharing the room in the same proportions (the design's colgroup percentages).
 */
export const DESIGN_COLUMN_PX: Readonly<Record<string, number>> = { model: 180, sizes: 150, pieces: 72, material: 150, own: 128, factory: 124, lineTotal: 92, price: 112 }

/** The grid's columns: the line mark, each head at its least width (the model 2 shares, the rest 1; or the head's own `share`), the row's buttons. */
export function gridStyleOf(heads: ReadonlyArray<{ readonly min: number; readonly share?: number }>): CSSProperties {
  const tracks = heads.map((head, index) => `minmax(${head.min}rem, ${head.share ?? (index === 0 ? 2 : 1)}fr)`).join(' ')
  return { '--fw-ol-template': `2.75rem ${tracks} 5rem`, '--fw-ol-least': `${leastRemOf(heads)}rem` } as CSSProperties
}

/** owr-s2-17: the table's least width in rem — the line mark, each column at its least, the row's buttons. */
export const leastRemOf = (heads: ReadonlyArray<{ readonly min: number }>): number => 2.75 + 5 + heads.reduce((sum, head) => sum + head.min, 0)

export type AskField = 'model' | 'material' | 'sizes' | 'pieces' // owr-s2-31: + 'sizes' (the `confirmedFields` Sizes field)

export interface OrderLinesActions {
  /** A model picked: `rowId` null = the row "Add a line" drew. */
  readonly onModel?: (rowId: string | null, choice: ModelChoice) => void
  /** A Material picked: a colourway id or the line's Material option value ('' = not decided yet). */
  readonly onMaterial?: (rowId: string, value: string) => void
  /** "Add the material…": the host opens the line's options with a Material option. */
  readonly onAddMaterial?: (rowId: string) => void
  /** owr-s2-12 (walk 106): a line with no Material yet picks one of the materials this order names — the host adds the option, picked. */
  readonly onMaterialNew?: (rowId: string, choice: { readonly topic: string; readonly options: readonly string[]; readonly picked: string }) => void
  /** The Sizes cell: the host opens the line's sizes (a size run, made to measure, people, a size file). */
  readonly onSizes?: (rowId: string) => void
  /** A typed total (null = not given yet), on leaving the cell. */
  readonly onPieces?: (rowId: string, count: number | null) => void
  readonly onOwnValue?: (rowId: string, columnId: string, value: OwnValue['value'], version: number | null) => void
  /** Your price typed (money only), on leaving the cell: the host checks and saves it. */
  readonly onPrice?: (rowId: string, text: string) => void
  readonly onCopy?: (rowId: string) => void
  readonly onTakeOut?: (rowId: string) => void
  readonly onPutBack?: (lineId: string) => void
  readonly onAdd?: () => void
  readonly onDropPending?: () => void
  readonly onColumns?: () => void
  /** A refusal said on leaving a field (the host shows it under the line). */
  readonly onRefused?: (rowId: string, words: string) => void
  /** Confirmed: a typed change becomes an ask (web B wires it, po6); absent: a confirmed order reads. */
  readonly onAsk?: (rowId: string, field: AskField, value: string) => void
  /** owr-s2-19 step 2: a line's picture pressed (a row with `opensBig`): the host opens its design file big; the picture gets the focus back. */
  readonly onOpenBig?: (rowId: string, returnTo: HTMLElement | null) => void
}

/**
 * owb-po-lm2 (look match, design § 5zi B: "On a phone each line is one small card"): the table draws cards only in a phone-sized room;
 * any wider room keeps the TABLE (it scrolls inside its box) — the New order window's lines column (~560 px) is a table, as the prototype.
 */
export const LINES_CARDS_BELOW = 520
export const linesRoomOf = (width: number): Room => (width > 0 && width < LINES_CARDS_BELOW ? 'narrow' : 'wide')

/** owr-s2-17 (`stack: 'least'`): cards below the columns' least widths (1 rem = 16 px), and always in a phone-sized room; 0 = not measured. */
export const stackRoomOf = (width: number, leastRem: number): Room => (width > 0 && width < Math.max(LINES_CARDS_BELOW, leastRem * 16) ? 'narrow' : 'wide')

/** The room's width as measured (a module's own function: `useRoomWidth` measures again only when it changes). */
const widthOf = (width: number): number => width

/** The arrow keys: ← → in a row, ↑ ↓ between rows (a text field keeps ← → for its caret; a list keeps ↑ ↓ for its choices). */
function moveInGrid(event: KeyboardEvent<HTMLDivElement>) {
  const target = event.target as HTMLElement
  const cell = target.closest<HTMLElement>('[data-cell]')
  if (!cell) return
  const [row, col] = (cell.dataset.cell ?? '0:0').split(':').map(Number) as [number, number]
  const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
  const listing = target.tagName === 'SELECT'
  let next: [number, number] | null = null
  if (event.key === 'ArrowLeft' && !typing) next = [row, col - 1]
  else if (event.key === 'ArrowRight' && !typing) next = [row, col + 1]
  else if (event.key === 'ArrowUp' && !listing) next = [row - 1, col]
  else if (event.key === 'ArrowDown' && !listing) next = [row + 1, col]
  if (!next) return
  const control = event.currentTarget.querySelector<HTMLElement>(`[data-cell="${next[0]}:${next[1]}"] :is(input, select, button)`)
  if (!control) return
  event.preventDefault()
  control.focus()
}

/** The door's words (the office's own keys where it says them otherwise). */
function useDoorWords(door: OrderLinesModel['door']): LinesWords {
  const own = useLinesWords()
  return door === 'office' ? { ...own, t: (key, params) => own.t(OFFICE_KEYS.has(key) ? `office.${key}` : key, params) } : own
}

/**
 * owb-po-lm2d (prototype `composeWin`: "Columns · 3…" at the right of the Lines head): the own columns' door, for a host that draws it
 * in its own head (it then passes `columnsDoor="host"` to the table). Nothing when the record has no door or is shipped.
 */
export function OrderLinesColumnsDoor({ model, actions }: { model: OrderLinesModel; actions?: OrderLinesActions }) {
  const { t } = useDoorWords(model.door)
  if (!model.columnsDoor || model.mode === 'shipped') return null
  return (
    <Button size="sm" heldReason={model.writeHeld} onClick={() => actions?.onColumns?.()}>
      <Columns3 size={14} aria-hidden /> {model.columns.length > 0 ? t('columns.some', { n: model.columns.length }) : t('columns.none')}
    </Button>
  )
}

/** owr-s2-27b: the lines of each group, in the table's order; a line no group names goes in the last group (never lost). */
export function groupRowsOf(rows: readonly LineRow[], groups: readonly LinesGroup[]): LineRow[][] {
  const named = new Set(groups.flatMap((group) => group.rowIds))
  return groups.map((group, index) => {
    const ids = new Set(group.rowIds)
    return rows.filter((row) => ids.has(row.id) || (index === groups.length - 1 && !named.has(row.id)))
  })
}

export function OrderLinesTable({ model: given, actions, foot, columnsDoor = 'foot', card }: { model: OrderLinesModel; actions?: OrderLinesActions; foot?: ReactNode; columnsDoor?: 'foot' | 'host'; /** owr-s2-27b: the host's card around a group's lines (`model.groups`). */ card?: (group: LinesGroup, lines: ReactNode) => ReactNode }) {
  const model = useHeldModel(given)
  const words = useDoorWords(model.door)
  const { t } = words
  const measured = useRoomWidth(widthOf, 0)
  const asks = model.mode === 'confirmed' && actions?.onAsk !== undefined
  const draft = model.mode === 'draft'
  // owb-of-wf3: a sent order that still takes a new line (the office): "Add a line" and the new line's row write as in a draft.
  // owb-of-wf5: and its saved lines too (the design's canEditOrder): no mode line, take-out while more than one line, no Copy.
  const sentAdds = model.mode === 'sent' && model.sentAdds === true
  const modeHeld = sentAdds ? null : modeHeldOf(model.mode, asks)
  const lineHeld = model.writeHeld ?? (modeHeld ? t(modeHeld) : null)
  const ownHeld = model.writeHeld ?? (model.mode === 'shipped' ? t('mode.shipped') : null)
  const adds = draft || sentAdds
  const fixed = FIXED_COLUMNS[model.layout ?? 'draft']
  const factory = model.prices?.factory === true
  // owb-po-lm2d (look S1 row 3 item 6): each column's least width — the Material select says "Not decided yet" whole.
  // owr-s2-36 (M-109): the design face's columns at the design's widths and proportions (DESIGN_COLUMN_PX), else today's least widths.
  const sized = (key: string, today: number): { readonly min: number; readonly share?: number } => (model.designFace ? { min: DESIGN_COLUMN_PX[key]! / 16, share: DESIGN_COLUMN_PX[key]! } : { min: today })
  const heads = [
    ...fixed.map((id) => ({ words: t(id === 'model' && model.layout === 'record' ? 'col.line' : `col.${id}`), num: id === 'pieces', ...sized(id, COLUMN_MIN_REM[id] ?? COLUMN_MIN_REM.other) })),
    ...model.columns.map((column) => ({ words: column.name, num: false, ...sized('own', COLUMN_MIN_REM.other) })),
    ...(model.prices ? [...(factory ? [{ words: t('col.factory'), num: true, ...sized('factory', COLUMN_MIN_REM.other) }, { words: t('col.lineTotal'), num: true, ...sized('lineTotal', COLUMN_MIN_REM.other) }] : []), ...(model.prices.ownPrice === false ? [] : [{ words: t('col.price'), num: true, ...sized('price', COLUMN_MIN_REM.other) }])] : []),
  ]
  // owr-s2-17: the room — given (the design index, the tests), else measured: by the columns' least widths (`stack`), else a phone's.
  const room = model.room ?? (model.stack === 'least' ? stackRoomOf(measured.value, leastRemOf(heads)) : linesRoomOf(measured.value))
  const pieces = piecesOfRows(model.rows)
  // owr-s2-19 step 3 (P/rec.js:375 `leNote`): which lines show their notes row — a line that holds a note opens at first; the icon toggles.
  const [notesShown, setNotesShown] = useState<Readonly<Record<string, boolean>>>({})
  const notes: RowNotes = {
    open: (row) => notesShown[row.id] ?? Boolean(row.note),
    toggle: (rowId, open) => setNotesShown((current) => ({ ...current, [rowId]: !open })),
  }
  // owb-of-wf5: every row of a sent order the office writes, the new line's and the saved ones, writes as a draft's (rec.js mayOut:
  // take-out on draft · sent while more than one line; Copy is the draft's only).
  const ctx: RowContext = { words, model, actions, lineHeld, ownHeld, draft: adds, asks, copies: draft, takesOut: draft || (sentAdds && model.rows.length > 1), notes, fields: asks && model.confirmedFields === true }
  /** The lines given (all of them, or one group's), with the new line's row when `pending`: one card a line in a narrow room, else the grid. */
  const linesOf = (rows: readonly LineRow[], pending: boolean): ReactNode =>
    rows.length === 0 && !pending ? (
      // owr-s2-17 (look S2-5; P/portal.js composeWin `cmp-none`): "ⓘ No line yet. …" — the info mark before the words.
      <p className="fw-ol-quiet fw-ol-none">
        <Info size={14} aria-hidden /> {t('empty')}
      </p>
    ) : room === 'narrow' ? (
      <ul className="fw-ol-cards" aria-label={t('title')}>
        {rows.map((row, index) => (
          <li key={row.id} className={`fw-ol-card${model.saving.includes(row.id) ? ' is-saving' : ''}`} id={`line-${row.id}`}>
            <Cells ctx={ctx} row={row} index={index} card />
          </li>
        ))}
        {pending ? (
          <li className="fw-ol-card" id="line-new">
            <Cells ctx={ctx} row={null} index={rows.length} card />
          </li>
        ) : null}
      </ul>
    ) : (
      <div className="fw-ol-scroll">
        <div className="fw-ol-grid" role="grid" aria-label={t('title')} aria-rowcount={rows.length + (pending ? 1 : 0) + 1} style={gridStyleOf(heads)} onKeyDown={moveInGrid}>
          <div className="fw-ol-row fw-ol-head" role="row">
            <span role="columnheader" className="fw-ol-n">
              <span className="fw-ol-sr">{t('col.line')}</span>
            </span>
            {heads.map((head, index) => (
              <span key={index} role="columnheader" className={head.num ? 'fw-ol-num' : undefined}>
                {head.words}
              </span>
            ))}
            <span role="columnheader" className="fw-ol-acts" />
          </div>
          {rows.map((row, index) => (
            <div key={row.id} role="row" id={`line-${row.id}`} className={`fw-ol-row${model.saving.includes(row.id) ? ' is-saving' : ''}`} aria-rowindex={index + 2}>
              <Cells ctx={ctx} row={row} index={index} />
            </div>
          ))}
          {pending ? (
            <div role="row" id="line-new" className="fw-ol-row" aria-rowindex={rows.length + 2}>
              <Cells ctx={ctx} row={null} index={rows.length} />
            </div>
          ) : null}
        </div>
      </div>
    )
  // owr-s2-27b: the grouped face — each group's lines in the host's card (the new line in the last one); no foot (the host's answer line
  // holds "Add a line"). No group yet (no line): the lines as one, with the new line's row.
  const groups = model.groups
  if (groups) {
    const byGroup = groupRowsOf(model.rows, groups)
    return (
      <section ref={measured.ref} className={`fw-ol fw-ol-${room} is-grouped`} aria-label={t('title')}>
        {modeHeld ? <p className="fw-ol-mode">{t(modeHeld)}</p> : null}
        {groups.length === 0
          ? linesOf(model.rows, model.pending)
          : groups.map((group, index) => {
              const lines = linesOf(byGroup[index]!, model.pending && index === groups.length - 1)
              return <Fragment key={group.key}>{card ? card(group, lines) : lines}</Fragment>
            })}
        <Removed ctx={ctx} />
      </section>
    )
  }
  return (
    <section ref={measured.ref} className={`fw-ol fw-ol-${room}`} aria-label={t('title')}>
      {modeHeld ? <p className="fw-ol-mode">{t(modeHeld)}</p> : null}
      {linesOf(model.rows, model.pending)}
      <div className="fw-ol-foot">
        {adds ? (
          <Button size="sm" heldReason={model.writeHeld ?? (model.pending ? t('pending') : null)} onClick={() => actions?.onAdd?.()}>
            <Plus size={14} aria-hidden /> {t('add')}
          </Button>
        ) : null}
        {columnsDoor === 'foot' && model.columnsDoor && model.mode !== 'shipped' ? (
          <Button size="sm" variant="quiet" heldReason={model.writeHeld} onClick={() => actions?.onColumns?.()}>
            <Columns3 size={14} aria-hidden /> {model.columns.length > 0 ? t('columns.some', { n: model.columns.length }) : t('columns.none')}
          </Button>
        ) : null}
        {foot}
        <span className="fw-ol-grow" />
        {model.rows.length > 0 ? (
          (model.layout ?? 'draft') === 'draft' ? (
            // owr-s2-12 (walk 106; moved on purpose: "N pieces in all"): "5 pieces · about € 225 (1 line with no price yet)".
            <span className="fw-ol-total is-draft">
              <strong>{t('totalDraft', { count: pieces, n: words.count(pieces) })}</strong>
              {model.sum ? (
                <>
                  {' · '}
                  {t('about')} <strong>{model.sum.words}</strong>
                  {model.sum.noPrice > 0 ? <span className="fw-ol-quiet"> {t('noPrice', { count: model.sum.noPrice })}</span> : null}
                </>
              ) : null}
            </span>
          ) : // owr-s2-17 (look M-49 / M-109; prototype rec.js linesTab): the order page's card says its pieces in its head — no "N pieces in all".
          null
        ) : null}
      </div>
      <Removed ctx={ctx} />
    </section>
  )
}

/** The lines taken out (a draft only: "Put it back"); the last three. */
function Removed({ ctx }: { ctx: RowContext }) {
  const { model, actions, words } = ctx
  const { t } = words
  if (model.mode !== 'draft' || model.removed.length === 0 || !actions?.onPutBack) return null
  return (
    <ul className="fw-ol-removed" aria-label={t('removed.title')}>
      {model.removed.slice(-3).map((line) => (
        <li key={line.id}>
          <span>{t('removed.line', { seq: line.seq, words: line.words || t('removed.noWords') })}</span>
          <Button size="sm" variant="quiet" heldReason={model.writeHeld} onClick={() => actions?.onPutBack?.(line.id)}>
            <Undo2 size={14} aria-hidden /> {t('putBack')}
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** owr-s2-19 step 3: a line's notes row — shown or not, and the icon's toggle. */
interface RowNotes {
  readonly open: (row: LineRow) => boolean
  readonly toggle: (rowId: string, open: boolean) => void
}

interface RowContext {
  readonly words: LinesWords
  readonly model: OrderLinesModel
  readonly actions?: OrderLinesActions
  /** Why the line's own cells write nothing (words), or null. */
  readonly lineHeld: string | null
  /** Why the own values write nothing (words), or null. */
  readonly ownHeld: string | null
  /** The line's cells write (a draft; owb-of-wf5: a sent order the office writes). */
  readonly draft: boolean
  readonly asks: boolean
  /** owb-of-wf5: Copy a line (a draft's only). */
  readonly copies: boolean
  /** owb-of-wf5: Take out (a draft; a sent order the office writes, while it has more than one line: never the last one). */
  readonly takesOut: boolean
  /** owr-s2-19 step 3: the line's notes row. */
  readonly notes: RowNotes
  /** owr-s2-31: a confirmed order that asks draws Sizes, Material and Your price as the design's fields (`model.confirmedFields`). */
  readonly fields: boolean
}

/** One line's cells: a grid row's cells, or a card's labelled fields (`card`). */
function Cells({ ctx, row, index, card = false }: { ctx: RowContext; row: LineRow | null; index: number; card?: boolean }) {
  const { words, model, actions, lineHeld, ownHeld, draft, fields } = ctx
  const { t } = words
  const seq = row?.seq ?? index + 1
  const cell = (col: number) => `${index}:${col}`
  const label = (text: string) => (card ? <span className="fw-ol-label">{text}</span> : null)
  const refusal = row ? model.refusals?.[row.id] : undefined
  let col = 0
  return (
    <>
      {card ? (
        // owr-s2-12 (walk 112; prototype composeWin phone card — moved on purpose: a "Line 1" heading over a full-width Model): the line's
        // picture, then its model and its buttons on ONE row; its fields two by two under them (order-lines.css).
        <span className="fw-ol-cardhead" aria-label={t('line', { seq })}>
          <LinePic row={row} seq={seq} words={words} actions={actions} />
        </span>
      ) : (
        <span role="rowheader" className="fw-ol-n" aria-label={t('line', { seq })}>
          {/* owb-po-lm2: the line's picture place (the prototype's 40 px picture): its model's kind until the style's picture is read. */}
          <LinePic row={row} seq={seq} words={words} actions={actions} />
        </span>
      )}
      {FIXED_COLUMNS[model.layout ?? 'draft'].map((id) =>
        id === 'model' ? (
          <div key={id} role={card ? undefined : 'gridcell'} className="fw-ol-cell" data-cell={cell(col++)} data-field="model">
            {label(t(model.layout === 'record' ? 'col.line' : 'col.model'))}
            <ModelCell ctx={ctx} row={row} seq={seq} />
            {refusal ? (
              <p className="fw-ol-refused" role="alert">
                {refusal}
              </p>
            ) : null}
          </div>
        ) : id === 'material' ? (
          <div key={id} role={card ? undefined : 'gridcell'} className={fields && row && model.askedMaterials?.[row.id] !== undefined ? 'fw-ol-cell is-asked' : 'fw-ol-cell'} data-cell={cell(col++)} data-field="material">
            {label(t('col.material'))}
            {row ? <MaterialCell ctx={ctx} row={row} seq={seq} /> : <span className="fw-ol-quiet">—</span>}
          </div>
        ) : id === 'sizes' ? (
          <div key={id} role={card ? undefined : 'gridcell'} className={draft && row ? 'fw-ol-cell is-field' : fields && row && model.askedSizes?.[row.id] !== undefined ? 'fw-ol-cell is-asked' : 'fw-ol-cell'} data-cell={cell(col++)} data-field="sizes">
            {label(t('col.sizes'))}
            {row && fields ? (
              // owr-s2-31 (look M-109; P/rec.js linesTab `cell(i, 'size', …)`): on a confirmed order that asks, the Sizes field.
              <SizesAskCell ctx={ctx} row={row} seq={seq} />
            ) : row ? (
              // owb-po-lm2e (prototype `composeWin`: a field in every row): in a draft the Sizes door looks like a field ("Can come later"
              // as its empty words); it still opens the line's sizes (a run, a size file, the people).
              <button type="button" className="fw-ol-cellbtn" aria-haspopup="dialog" aria-label={`${t('col.sizes')} · ${t('line', { seq })}`} onClick={() => actions?.onSizes?.(row.id)}>
                {sizesWords(row, words) ?? (draft ? <span className="fw-ol-quiet">{t('later')}</span> : <Later words={words} />)}
              </button>
            ) : (
              <span className="fw-ol-quiet">—</span>
            )}
          </div>
        ) : (
          <div key={id} role={card ? undefined : 'gridcell'} className={row && model.asked?.[row.id] !== undefined ? 'fw-ol-cell fw-ol-num is-asked' : row && draft && model.countedOpensSizes && !row.pieces.typed ? 'fw-ol-cell fw-ol-num is-field' : 'fw-ol-cell fw-ol-num'} data-cell={cell(col++)} data-field="pieces">
            {label(t('col.pieces'))}
            {row ? <PiecesCell ctx={ctx} row={row} seq={seq} /> : <span className="fw-ol-quiet">—</span>}
          </div>
        ),
      )}
      {model.columns.map((column) => (
        <div key={column.id} role={card ? undefined : 'gridcell'} className="fw-ol-cell" data-cell={cell(col++)}>
          {label(column.name)}
          {row ? <OwnCell column={column} row={row} seq={seq} held={ownHeld} words={words} actions={actions} /> : <span className="fw-ol-quiet">—</span>}
        </div>
      ))}
      {model.prices?.factory ? (
        <>
          <div role={card ? undefined : 'gridcell'} className="fw-ol-cell fw-ol-num" data-cell={cell(col++)}>
            {label(t('col.factory'))}
            {row ? <FactoryPriceCell prices={model.prices} row={row} words={words} inline={model.designFace === true} /> : <span className="fw-ol-quiet">—</span>}
          </div>
          <div role={card ? undefined : 'gridcell'} className="fw-ol-cell fw-ol-num" data-cell={cell(col++)}>
            {label(t('col.lineTotal'))}
            {row ? <span className={model.designFace ? 'fw-ol-linetotal' : undefined}>{lineTotalOf(model.prices, row, words) ?? '—'}</span> : <span className="fw-ol-quiet">—</span>}
          </div>
        </>
      ) : null}
      {model.prices && model.prices.ownPrice !== false ? (
        <div role={card ? undefined : 'gridcell'} className="fw-ol-cell fw-ol-num" data-cell={cell(col++)}>
          {label(t('col.price'))}
          {/* owb-of-wf5: the customer's own price is typed in a draft only (a sent order the office writes keeps it frozen: the money wall) */}
          {/* owr-s2-31 (look M-109; P/rec.js linesTab `may.yprice`): with `confirmedFields` the customer's own price is typed on a confirmed
              order too (hers: the host saves it at once, D6); the office's order page passes no `confirmedFields` and keeps it frozen. */}
          {row ? <PriceCell prices={model.prices} row={row} seq={seq} held={model.mode === 'draft' ? lineHeld : fields ? model.writeHeld : t('price.frozen')} words={words} actions={actions} hint={model.prices.factory !== true} /> : <span className="fw-ol-quiet">—</span>}
        </div>
      ) : null}
      <div role={card ? undefined : 'gridcell'} className="fw-ol-acts" data-cell={cell(col++)}>
        {row && row.note !== undefined ? <NotesButton row={row} words={words} notes={ctx.notes} /> : null}
        {draft && row ? (
          <>
            {ctx.copies && actions?.onCopy ? (
              <Button size="sm" variant="quiet" aria-label={t('copy', { seq })} heldReason={lineHeld} onClick={() => actions.onCopy?.(row.id)}>
                <Copy size={14} aria-hidden />
              </Button>
            ) : null}
            {ctx.takesOut ? (
              <Button size="sm" variant="quiet" aria-label={t('takeOut', { seq })} heldReason={lineHeld} onClick={() => actions?.onTakeOut?.(row.id)}>
                <X size={14} aria-hidden />
              </Button>
            ) : null}
          </>
        ) : draft && !row ? (
          <Button size="sm" variant="quiet" aria-label={t('dropPending')} onClick={() => actions?.onDropPending?.()}>
            <X size={14} aria-hidden />
          </Button>
        ) : null}
      </div>
      {row && row.note !== undefined && ctx.notes.open(row) ? <NotesRow row={row} words={words} card={card} /> : null}
    </>
  )
}

/**
 * owr-s2-19 step 3 (look M-49; prototype rec.js:375 `ibtn('leNote', …, 'msg', open ? 'Hide the notes of this line' : 'Notes of this line',
 * 'ghost')`): the line's notes icon, first of the row's buttons; it says whether its row is open.
 */
function NotesButton({ row, words, notes }: { row: LineRow; words: LinesWords; notes: RowNotes }) {
  const open = notes.open(row)
  const name = words.t(open ? 'notes.hide' : 'notes.show')
  return (
    <Button size="sm" variant="quiet" aria-label={name} title={name} aria-expanded={open} aria-controls={`line-notes-${row.id}`} onClick={() => notes.toggle(row.id, open)}>
      <MessageSquare size={14} aria-hidden />
    </Button>
  )
}

/**
 * owr-s2-19 step 3 (prototype rec.js:376 `tr.lnote`): under the line, across its cells — the eye, "On the order — the factory sees it" and the
 * line's note (the customer and the factory both read it), or "—". Read only here: the line's note is written by the factory.
 */
function NotesRow({ row, words, card }: { row: LineRow; words: LinesWords; card: boolean }) {
  return (
    <div role={card ? undefined : 'gridcell'} id={`line-notes-${row.id}`} className="fw-ol-notes">
      <span className="fw-ol-notes-h">
        <Eye size={14} aria-hidden /> {words.t('notes.onOrder')}
      </span>
      {row.note ? <p className="fw-ol-note">{row.note}</p> : <p className="fw-ol-note fw-ol-quiet">—</p>}
    </div>
  )
}

/**
 * The line's picture place: its picture (else its model's kind). owr-s2-19 step 2 (prototype rec.js:370 `btnpic` "Open the mockup of line
 * N"): a row the host can open big (`opensBig`) makes the picture a button to `onOpenBig` (zoom-in); else it is a picture, hidden from
 * a reader (the row's header names the line).
 */
function LinePic({ row, seq, words, actions }: { row: LineRow | null; seq: number; words: LinesWords; actions?: OrderLinesActions | undefined }) {
  const face = row?.picture ? <img src={row.picture.url} alt="" /> : row?.model.kind === 'TEXT' ? <FileText size={16} aria-hidden /> : <ImageIcon size={16} aria-hidden />
  if (row?.opensBig && actions?.onOpenBig) {
    const name = words.t('openBig', { seq })
    return (
      <button type="button" className="fw-ol-pic is-big" aria-label={name} title={name} onClick={(event) => actions.onOpenBig?.(row.id, event.currentTarget)}>
        {face}
      </button>
    )
  }
  return (
    <span className="fw-ol-pic" aria-hidden>
      {face}
    </span>
  )
}

function Later({ words }: { words: LinesWords }) {
  return (
    <span className="fw-ol-quiet">
      <Hourglass size={12} aria-hidden /> {words.t('later')}
    </span>
  )
}

/** The Sizes cell's words: the size run · made to measure · n people · in the size file; null = can come later. */
/** owb-po-lm2f: the line name's small second line — "4 pieces", "1 piece · made to measure"; null: nothing to say yet. */
export function lineSubOf(row: Pick<LineRow, 'pieces' | 'sizes'>, words: Pick<LinesWords, 't' | 'count'>): string | null {
  const parts = [row.pieces.count !== null ? words.t('name.pieces', { count: row.pieces.count, n: words.count(row.pieces.count) }) : null, row.sizes.mode === 'MTM' ? words.t('name.mtm') : null].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

export function sizesWords(row: Pick<LineRow, 'sizes'>, words: Pick<LinesWords, 't'>): string | null {
  switch (row.sizes.mode) {
    case 'SIZES':
      return row.sizes.run
    case 'MTM':
      return row.sizes.people > 0 ? words.t('sizes.mtmPeople', { count: row.sizes.people }) : words.t('sizes.mtm')
    case 'PEOPLE':
      return words.t('sizes.people', { count: row.sizes.people })
    case 'FILE':
      return words.t('sizes.file')
    default:
      return null
  }
}

function ModelCell({ ctx, row, seq }: { ctx: RowContext; row: LineRow | null; seq: number }) {
  const { words, model, actions, lineHeld, draft, asks } = ctx
  const { t } = words
  // A catalogue line keeps its style (its model is fixed: take it out and add another to change it); a confirmed order asks.
  if (row?.model.fixed || (!draft && !asks)) {
    // owb-po-lm2f (prototype `rec.js linesTab`: "Race suit 1 · No. 27" + "1 piece · made to measure"): the name at body size, a small
    // grey line under it with the pieces (and "made to measure").
    const sub = row ? lineSubOf(row, words) : null
    return (
      <span className="fw-ol-name">
        <span className="fw-ol-strong">{row?.model.words ?? (row?.model.kind === 'TEXT' ? t('model.text') : '—')}</span>
        {sub ? <span className="fw-ol-sub">{sub}</span> : null}
      </span>
    )
  }
  const groups = modelGroupsOf(model.styles, model.kinds)
  const value = row?.model.value ?? ''
  // The line's own style or kind, when the catalogue read does not list it (never an empty select for a chosen model).
  const listed = groups.some((group) => group.options.some((option) => option.value === value))
  return (
    <Select
      value={value}
      aria-label={t('model.aria', { seq })}
      disabled={lineHeld !== null}
      className={value === '' ? 'fw-ol-open' : undefined}
      onChange={(event) => {
        const choice = modelChoiceOf(event.target.value)
        if (!choice) return
        if (draft) actions?.onModel?.(row?.id ?? null, choice)
        else if (row) actions?.onAsk?.(row.id, 'model', event.target.value)
      }}
    >
      {value === '' ? <option value="">{t('model.choose')}</option> : null}
      {value !== '' && !listed ? <option value={value}>{row?.model.words ?? value}</option> : null}
      {groups.map((group) => (
        <optgroup key={group.kind} label={t(group.key)}>
          {group.options.map((option) => (
            <option key={option.value} value={option.value}>
              {group.kind === 'NEW' ? t('model.new', { kind: option.words }) : group.kind === 'TEXT' ? t('model.text') : option.words}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  )
}

/** owr-s2-12: the Material select's last choice, "Add the material…" (never a material's own name). */
const ADD_MATERIAL = 'fw:add-material'

function MaterialCell({ ctx, row, seq }: { ctx: RowContext; row: LineRow; seq: number }) {
  const { words, actions, lineHeld, draft, asks } = ctx
  const { t } = words
  const material = row.material
  // owr-b-83 (F16; prototype rec.js:372 / sheet.js:98): a line whose leather the server reads — Material says the leather, read only ("Not
  // decided yet" while none); a colourway select it keeps changes the COLOUR (a draft's pick, a confirmed order's ask) and is labelled so.
  if (material.leather !== undefined && material.how !== 'CHOICE') {
    const leather = material.leather === null ? <span className="fw-ol-quiet">{t('material.open')}</span> : <span>{material.leather}</span>
    if (material.how !== 'COLOURWAY' || (!draft && !asks)) return leather
    return (
      <>
        {leather}
        <span className="fw-ol-sub">{t('colour.label')}</span>
        <Select
          value={ctx.model.askedMaterials?.[row.id] ?? material.value /* owr-s2-31: an asked colour stays picked, in orange, until sent */}
          aria-label={t('colour.aria', { seq })}
          disabled={lineHeld !== null}
          className={material.value === '' ? 'fw-ol-open' : undefined}
          onChange={(event) => (draft ? actions?.onMaterial?.(row.id, event.target.value) : actions?.onAsk?.(row.id, 'material', event.target.value))}
        >
          <option value="">{t('material.open')}</option>
          {material.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.words}
            </option>
          ))}
        </Select>
      </>
    )
  }
  if (material.how === 'NONE') {
    if (row.model.kind === 'TEXT' || row.model.kind === null) return <span className="fw-ol-quiet">{material.words ?? '—'}</span>
    if (!draft) return <span>{material.words ?? '—'}</span>
    // owr-s2-12 (walk 106; prototype composeWin — moved on purpose: a "New: …" line had a button "Add the material…" only): a select like
    // every line's — "Not decided yet", the materials this order already names, and "Add the material…" (the line's options window).
    const known = orderMaterialsOf(ctx.model.rows)
    return (
      <Select
        value=""
        aria-label={t('material.aria', { seq })}
        disabled={lineHeld !== null}
        className="fw-ol-open"
        onChange={(event) => {
          const value = event.target.value
          if (value === ADD_MATERIAL) actions?.onAddMaterial?.(row.id)
          else if (value !== '' && known) actions?.onMaterialNew?.(row.id, { topic: known.topic, options: known.options, picked: value })
        }}
      >
        <option value="">{material.words ?? t('material.open')}</option>
        {(known?.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
        <option value={ADD_MATERIAL}>{t('material.add')}</option>
      </Select>
    )
  }
  if (!draft && !asks) return <span>{material.words ?? t('later')}</span>
  return (
    <Select
      value={ctx.model.askedMaterials?.[row.id] ?? material.value /* owr-s2-31: an asked material stays picked, in orange, until sent */}
      aria-label={t('material.aria', { seq })}
      disabled={lineHeld !== null}
      className={material.value === '' ? 'fw-ol-open' : undefined}
      onChange={(event) => (draft ? actions?.onMaterial?.(row.id, event.target.value) : actions?.onAsk?.(row.id, 'material', event.target.value))}
    >
      <option value="">{t('material.open')}</option>
      {material.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.words}
        </option>
      ))}
    </Select>
  )
}

function PiecesCell({ ctx, row, seq }: { ctx: RowContext; row: LineRow; seq: number }) {
  const { words, actions, lineHeld, draft, asks } = ctx
  const { t } = words
  // owr-s2-12 step 6 (walk 49): an ask typed and not sent yet keeps its number in the cell (marked orange: order-lines.css).
  const asked = ctx.model.asked?.[row.id]
  const value = asked !== undefined ? String(asked) : row.pieces.count === null ? '' : String(row.pieces.count)
  const field = useCell(value, (text) => {
    const typed = piecesTyped(text)
    if ('problem' in typed) {
      field.onChange(value) // the value from before comes back; the refusal says what to type
      actions?.onRefused?.(row.id, t(typed.problem))
      return
    }
    if (draft) actions?.onPieces?.(row.id, typed.count)
    else actions?.onAsk?.(row.id, 'pieces', text.trim())
  })
  // owr-s2-30 (opt-in `countedOpensSizes`): the counted pieces in the design's field face; a press opens where they are counted.
  if (!row.pieces.typed && draft && ctx.model.countedOpensSizes && actions?.onSizes)
    return (
      <button type="button" className="fw-ol-cellbtn" aria-haspopup="dialog" aria-label={`${t('col.pieces')} · ${t('line', { seq })}`} title={t('pieces.counted')} onClick={() => actions.onSizes?.(row.id)}>
        {row.pieces.count === null ? '—' : words.count(row.pieces.count)}
      </button>
    )
  // owb-po-lm2e: in a draft, pieces counted from the sizes or the people show in a read-only field (the prototype's field in every row).
  if (!row.pieces.typed && draft)
    return (
      <span className="fw-ol-fieldbox" title={t('pieces.counted')}>
        {row.pieces.count === null ? '—' : words.count(row.pieces.count)}
      </span>
    )
  if (!row.pieces.typed || (!draft && !asks)) return <span>{row.pieces.count === null ? '—' : words.count(row.pieces.count)}</span>
  return (
    <Input
      value={field.text}
      inputMode="numeric"
      aria-label={t('pieces.aria', { seq })}
      disabled={lineHeld !== null}
      className="fw-ol-numin"
      onFocus={field.onFocus}
      onChange={(event) => field.onChange(event.target.value)}
      onBlur={field.onBlur}
      onKeyDown={(event) => {
        if (event.key === 'Escape') field.onEscape()
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
      }}
    />
  )
}

/**
 * owr-s2-31 (look M-109; prototype rec.js linesTab `cell(i, 'size', it.size, { ph: 'Sizes — they can come later' })`): a confirmed order's
 * Sizes as a field — the run as the line holds it (or as asked, in orange); a new run typed is an ask (`onAsk(row, 'sizes', words)`), the
 * host reads it. Made to measure, people or a size file are no run to type over: their words in a field's box.
 */
function SizesAskCell({ ctx, row, seq }: { ctx: RowContext; row: LineRow; seq: number }) {
  const { words, actions, lineHeld } = ctx
  const { t } = words
  const now = sizesWords(row, words)
  const asked = ctx.model.askedSizes?.[row.id]
  const field = useCell(asked ?? now ?? '', (text) => actions?.onAsk?.(row.id, 'sizes', text.trim()))
  if (row.sizes.mode !== 'SIZES' && row.sizes.mode !== 'TOTAL' && row.sizes.mode !== 'NONE') return <span className="fw-ol-fieldbox is-text">{now ?? '—'}</span>
  return (
    <Input
      value={field.text}
      aria-label={`${t('col.sizes')} · ${t('line', { seq })}`}
      placeholder={t('later')}
      disabled={lineHeld !== null}
      onFocus={field.onFocus}
      onChange={(event) => field.onChange(event.target.value)}
      onBlur={field.onBlur}
      onKeyDown={(event) => {
        if (event.key === 'Escape') field.onEscape()
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
      }}
    />
  )
}

/** owr-s2-f2a (S1's yes 2026-12-03): exported for the confirmed order's editor (StyleTable) — ONE cell, never a copy. */
export function OwnCell({ column, row, seq, held, words, actions }: { column: OwnColumn; row: LineRow; seq: number; held: string | null; words: LinesWords; actions?: OrderLinesActions }) {
  const { t } = words
  const value = ownValueText(row.own[column.id])
  const version = row.ownVersions[column.id] ?? null
  const save = (text: string) => {
    const clean = cleanOwnValue(column, text)
    if ('problem' in clean) {
      field.onChange(value)
      actions?.onRefused?.(row.id, `${column.name}: ${t(clean.problem)}`)
      return
    }
    actions?.onOwnValue?.(row.id, column.id, clean.value, version)
  }
  const field = useCell(value, save)
  const aria = t('own.aria', { name: column.name, seq })
  if (held !== null) return <span>{value === '' ? '—' : column.kind === 'YES_NO' ? t(value === 'yes' ? 'own.yes' : 'own.no') : value}</span>
  if (column.kind === 'YES_NO' || column.kind === 'CHOICE') {
    return (
      <Select value={value} aria-label={aria} onChange={(event) => save(event.target.value)}>
        <option value="">—</option>
        {column.kind === 'YES_NO' ? (
          <>
            <option value="yes">{t('own.yes')}</option>
            <option value="no">{t('own.no')}</option>
          </>
        ) : (
          column.choices.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))
        )}
      </Select>
    )
  }
  return (
    <Input
      value={field.text}
      type={column.kind === 'DATE' ? 'date' : 'text'}
      inputMode={column.kind === 'NUMBER' ? 'decimal' : undefined}
      aria-label={aria}
      onFocus={field.onFocus}
      onChange={(event) => field.onChange(event.target.value)}
      onBlur={field.onBlur}
      onKeyDown={(event) => {
        if (event.key === 'Escape') field.onEscape()
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
      }}
    />
  )
}

function PriceCell({ prices, row, seq, held, words, actions, hint: withHint = true }: { prices: LinePrices; row: LineRow; seq: number; held: string | null; words: LinesWords; actions?: OrderLinesActions; /** owr-s2-12: false on the order page (its Factory price column says "agreed"; the design draws no hint under Your price there). */ hint?: boolean }) {
  const { t } = words
  const mine = prices.byLine[row.id]
  const hint = priceHintOf(row, mine)
  const field = useCell(mine?.own ?? '', (text) => actions?.onPrice?.(row.id, text))
  // owr-s2-12 (walks 106 + 112; prototype composeWin `hint` — moved on purpose: plain grey words): a green pill "✓ agreed € 520", a dashed
  // pill "choose the material" / "no agreed price yet" (its tip: the factory answers with a price); nothing before a model is chosen.
  const hintWords = hint.kind === 'AGREED' ? t('price.agreed', { amount: words.money(hint.amount, prices.currency) ?? hint.amount }) : hint.kind === 'MATERIAL' ? t('price.material') : t('price.none')
  const mark = currencyMarkOf(words, prices.currency)
  return (
    <span className="fw-ol-price is-own">
      {prices.edit && held === null ? (
        <span className="fw-ol-pricein">
          <span className="fw-ol-cur" aria-hidden>
            {mark}
          </span>
          <Input
          value={field.text}
          inputMode="decimal"
          aria-label={t('price.aria', { seq })}
          placeholder={hint.kind === 'AGREED' ? hint.amount : ''}
          className="fw-ol-numin"
          onFocus={field.onFocus}
          onChange={(event) => field.onChange(event.target.value)}
          onBlur={field.onBlur}
          onKeyDown={(event) => {
            if (event.key === 'Escape') field.onEscape()
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
          }}
        />
        </span>
      ) : (
        <span>{words.money(mine?.own ?? null, prices.currency) ?? '—'}</span>
      )}
      {!withHint || row.model.kind === null || row.model.kind === 'TEXT' ? null : (
        <span className={`fw-ol-hint is-pill${hint.kind === 'AGREED' ? ' is-ok' : ' is-ask'}`} title={hint.kind === 'FACTORY' ? t('price.noneTip') : hint.kind === 'MATERIAL' ? t('price.materialTip') : t('price.agreedTip', { year: todayIn().slice(0, 4) }) /* owr-s2-7 (prototype portal.js:76): the agreed price's tip */}>
          {hint.kind === 'AGREED' ? <Check size={12} aria-hidden /> : null}
          {hintWords}
        </span>
      )}
    </span>
  )
}

/** owr-s2-12: the currency's mark before Your price ("€"), from the page's own money words. */
export function currencyMarkOf(words: Pick<LinesWords, 'money'>, currency: string): string {
  const mark = (words.money('0', currency) ?? currency).replace(/[\d.,\s\u00a0\u202f-]/g, '')
  return mark === '' ? currency : mark
}

/** owb-po-lm2 (web B's ask): Factory price — today's list price with its "agreed" tag, else "the factory answers". owr-s2-27b: no tag
 * where the host says its read cannot tell an agreed price from one typed by hand (`agreedTag: false`). */
function FactoryPriceCell({ prices, row, words, inline = false }: { prices: LinePrices; row: LineRow; words: LinesWords; /** owr-s2-36 (M-109): "€ 560 agreed" on one line, the chip after. */ inline?: boolean }) {
  const { t } = words
  const list = prices.byLine[row.id]?.list ?? null
  const money = words.money(list, prices.currency)
  return money ? (
    <span className={inline ? 'fw-ol-price is-inline' : 'fw-ol-price'}>
      <span>{money}</span>
      {prices.agreedTag === false ? null : <span className={inline ? 'fw-ol-ptag' : 'fw-ol-hint is-ok'}>{t('price.agreedTag')}</span>}
    </span>
  ) : (
    <span className="fw-ol-hint">{t('price.factory')}</span>
  )
}

/** Line total: the list price × the line's pieces (null: no list price or no pieces yet). */
export function lineTotalOf(prices: LinePrices, row: Pick<LineRow, 'id' | 'pieces'>, words: Pick<LinesWords, 'money'>): string | null {
  const list = prices.byLine[row.id]?.list ?? null
  const each = list === null ? Number.NaN : Number(list)
  if (!Number.isFinite(each) || !row.pieces.count) return null
  return words.money((each * row.pieces.count).toFixed(2), prices.currency)
}
