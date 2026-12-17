'use client'

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { ChevronDown, ChevronRight, FileImage, Lock, MessageSquare, Plus, Ruler } from 'lucide-react'
import { Card, Menu } from '@nexus/ui/components'
import { Button, InfoTip, Input, Tag } from '@nexus/ui/primitives'
import { Textarea } from '../../../../../../lib/i18n/ds-parts'
import { formatBareMoney, formatDate, formatMoney } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { RecordPicture } from '../../../../../../lib/record-picture/view/RecordPicture'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { tabHref } from '../../../../../_shared/record-frame/address'
import { TabLink } from '../../../../../../lib/tab-link/TabLink'
import type { StyleDetail } from '../../../../quotes/api'
import type { Order, OrderLine } from '../../../api'
import type { CellFloors } from '../../../daily-model'
import { NAMESPACE as DEPTH } from '../../../depth/model'
import type { Freeze } from '../../../depth/api'
import { dayInstant } from '../../../model'
import { rowAnchor } from '../../dock/discuss'
import { artworkOfGroup } from '../../production'
import { autoReasonOf, badPriceText, clashKey, type Clash, type LinesDraft, type NoteField } from '../../lines-draft'
import {
  cardChangedOf,
  cellId,
  cellOfRow,
  closedFiguresOf,
  columnsOf,
  lineAmountOf,
  locksOfCard,
  mtmOf,
  notesOf,
  offeredOf,
  patternOf,
  priceCellId,
  priceLockOf,
  flowLineSubOf, // owr-s4-f7c
  flowSizesOf, // owr-s4-f7c
  sizesPricedApart,
  unitPriceOf,
  type CardRow,
  type CellLock,
  type Column,
  type LinesReader,
  type ServerFigures,
  type StyleCardModel,
  type TaxBasis,
} from '../../lines-table'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { useFlowWords } from '../../flow-words' // owr-s2-4 step 3 (O10)
import { LineMenuButton, type LineMenu } from '../LineMenu'
import { money } from '../../../../quotes/model' // owr-s2-37a step 2: "€ 560" as the design writes money (eur())
import { currencyMarkOf } from '../../lines-charge' // owr-s2-37a step 2: the "€" before the price field
import { OwnCell, useLinesWords, type LineRow, type OrderLinesActions, type OwnColumn } from '../../../../../../lib/order-lines' // owr-s2-f2a: S1's ONE own cell

/**
 * F-OL-02 (Order LINES lane; 10-design-tab §3–§8) — one style's card: its head (the picture opens large, the name opens the style,
 * "Pattern v3 · approved", the artwork chip, ONE lock line) and ONE native table — Colour | sizes | + Size | Pieces | Unit price | Line
 * total | Ready by | ⋯ — whose cells are thin DS boxes for who changes lines (accessible names "{colour}, size {size}") and plain
 * numbers for everyone else. Marks: a changed cell tinted with "was 3", a new colour "New", a removed one struck with Put back, "min 3"
 * only where cut or shipped binds, the company lock said on the cell before typing. Notes fold under the row as two one-line fields.
 * A made-to-measure unit reads "1 unit · base size 52"; a closed line "10 ordered · 9 to make · 1 cancelled". Fetches nothing.
 */

export interface LinesCtx {
  readonly order: Order
  readonly model: OrderRecordModel
  readonly actions?: OrderRecordActions
  readonly draft: LinesDraft
  readonly reader: LinesReader
  /** Writers see boxes now (not held by the order's state, no save running). */
  readonly boxes: boolean
  readonly readyBy: boolean
  readonly floors: CellFloors
  readonly freeze: Freeze | null
  readonly menu: LineMenu
  readonly clashes: readonly Clash[]
  readonly moved: readonly string[]
  readonly styles: Readonly<Record<string, StyleDetail | null | undefined>>
  readonly basis: TaxBasis
  /** Who saved meanwhile (the clash words "Bea 5"). */
  readonly colleague: string | null
  /** F-OL-09: the server's figures of THIS draft once its preview answered (price readers); null: the client estimate fills the gap. */
  readonly figures: ServerFigures | null
  /** owr-s2-f2a (finish row 5): the customer's own columns on the order; absent: none drawn. */
  readonly own?: LinesOwn
}

/**
 * owr-s2-f2a (finish row 5; prototype rec.js:372, oplus.js:24): the customer's own columns on a confirmed order's lines — the columns
 * in order, each saved line's values as the ONE lines table's row (`orderLineRowsOf`), why they are held (null: a value saves at once,
 * through `actions.onOwnValue`), and the writes. A new or removed row reads "—".
 */
export interface LinesOwn {
  readonly columns: readonly OwnColumn[]
  readonly rows: ReadonlyMap<string, LineRow>
  readonly held: string | null
  readonly actions?: OrderLinesActions
}

type Translate = (key: string, params?: Record<string, string | number>) => string

// N18: the older face's amounts without a mark, written by the money writer's bare twin (noted, so the eye hides them).
const amountText = (minor: number | null, locale: 'it' | 'en'): string => (minor === null ? '—' : formatBareMoney(minor / 100, locale))
const priceText = (price: string | null, locale: 'it' | 'en'): string => (price === null ? '—' : formatBareMoney(Number(price), locale, { maximumFractionDigits: 4 }))
/** owr-s2-37a step 2 (prototype rec.js:378 `num(it.price)` = eur()): a unit price as the design writes money — "€ 560", "€ 12.3456". */
const designPrice = (price: string | null, currency: string, locale: 'it' | 'en'): string => (price === null ? '—' : formatMoney(Number(price), currency, locale, { maximumFractionDigits: 4 }))

/** A colour row's name ("BLK · Black"); a new row says its own. */
export const rowName = (row: CardRow): string => (row.kind === 'new' ? row.row.colour : row.line.colourway ? `${row.line.colourway.code} · ${row.line.colourway.name}` : '—')

/** A thin DS box: typing goes to the draft at once; Esc puts the box back as before this edit; Enter / Shift+Enter go down / up. */
function Box({ id, label, value, decimal, onType, below, above, invalid, describedBy, lead, refused }: { id: string; label: string; value: string; decimal?: boolean; onType: (text: string) => void; below?: string | null; above?: string | null; invalid?: boolean; describedBy?: string; lead?: ReactNode; /** gh-s1-lines (B9): words while the typed text is not taken (null: it is). */ refused?: (text: string) => string | null }) {
  const [text, setText] = useState<string | null>(null)
  // gh-s1-lines (glitch hunt 12-07, B9): "2.5", "-3" or "abc" were shown and silently not taken; the box now says why while it holds them.
  const notTaken = text !== null && refused ? refused(text) : null
  const start = useRef('')
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      setText(start.current)
      onType(start.current)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const to = event.shiftKey ? above : below
      if (to) document.getElementById(to)?.focus()
    }
  }
  return (
    <Input
      id={id}
      size="xs"
      fieldClassName="fw-lt-box"
      className={decimal ? 'fw-money-input' : undefined} /* N18: the price box (the only decimal one) hides its typed value with the amounts */
      leadingIcon={lead}
      inputMode={decimal ? 'decimal' : 'numeric'}
      autoComplete="off"
      aria-label={label}
      aria-invalid={invalid || notTaken !== null || undefined}
      aria-describedby={describedBy}
      title={notTaken ?? undefined}
      placeholder={decimal ? undefined : '–'}
      value={text ?? value}
      onFocus={(event) => {
        start.current = value
        setText(value)
        event.currentTarget.select()
      }}
      onChange={(event) => {
        setText(event.target.value)
        onType(event.target.value)
      }}
      onBlur={() => setText(null)}
      onKeyDown={onKeyDown}
    />
  )
}

/** A typed count ("" is none, a non-number is not taken). */
const piecesOfText = (text: string): number | null => {
  const trimmed = text.trim()
  if (trimmed === '') return 0
  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : null
}

function lockWords(lock: CellLock, t: Translate, d: Translate): string {
  const stage = lock.stage ? d(`stage.${lock.stage}`) : d('stage.none')
  return t(lock.state === 'BLOCKED' ? 'lines.cell.lockedForGood' : 'lines.cell.locked', { stage })
}

export function StyleTable({ card, first, ctx }: { card: StyleCardModel; first: boolean; ctx: LinesCtx }) {
  const t = useT('orders')
  const d = useT(DEPTH)
  const { model, actions, reader } = ctx
  const style = ctx.styles[card.styleId]
  // owr-s2-4 step 3 (O10; prototype rec.js linesTable): on the real page each line has ONE Sizes cell ("S 2 · M 3 · L 1"); a press opens
  // today's per-size editor for the card (its first box focused). A card the draft changed opens on the per-size editor by itself.
  const [perSize, setPerSize] = useState<string | null>(null)
  const oneSizes = !!model.flow && perSize === null && !cardChangedOf(card, ctx.draft)
  const columns = columnsOf(reader, card.sizes, ctx.readyBy, oneSizes, !!model.flow /* owr-s2-16b: the design's Material column */, !!model.flow /* owr-s2-30: the notes icon at the row's end */, ctx.own?.columns ?? [] /* owr-s2-f2a */)
  const locks = locksOfCard(card, ctx.freeze)
  useEffect(() => {
    if (perSize === null) return
    const first = card.sizes.map((size) => document.getElementById(cellId(perSize, size))).find((box) => box !== null)
    first?.focus()
  }, [perSize]) // eslint-disable-line react-hooks/exhaustive-deps -- once per press
  // OL fix 3: who changes lines reads the style's sizes with the tab (not on the first focus), so "Add a size" is there at once.
  const onReadStyle = actions?.linesTab?.onReadStyle
  useEffect(() => {
    if (ctx.boxes) onReadStyle?.(card.styleId)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per style while boxes show
  }, [ctx.boxes, card.styleId])
  const keyOf = (row: CardRow) => row.key
  // Enter / Shift+Enter: the same size of the row below / above (a row with no box there is skipped).
  const boxBelow = (index: number, size: string, step: 1 | -1): string | null => {
    for (let at = index + step; at >= 0 && at < card.rows.length; at += step) {
      const row = card.rows[at]!
      if (row.kind === 'line' && (!row.typeable || row.removed)) continue
      return cellId(keyOf(row), size)
    }
    return null
  }
  return (
    <Card padded className="fw-lt-card" aria-label={`${card.code} · ${card.name}`}>
      <CardHead card={card} ctx={ctx} />
      {locks.length > 0 && (
        <p className="fw-lt-quiet">
          <Lock size={13} aria-hidden /> {t('lines.locks', { count: locks.length })}
          <InfoTip tip={locks.map((entry) => t('lines.lockOf', { colour: rowName(card.rows.find((row) => row.key === entry.lineId)!), size: entry.size, stage: entry.lock.stage ? d(`stage.${entry.lock.stage}`) : d('stage.none') })).join(' · ')} />
        </p>
      )}
      {model.depth?.freeze?.problem && <p className="fw-lt-quiet">{t('lines.freezeUnread')}</p>}
      {/* owr-s2-39a (S1's look L10): the table's box turns its rows into cards when it is narrower than the table needs. */}
      <StackBox min={tableMinWidth(columns)}>
        <table className={`fw-lt-table${ctx.boxes ? ' has-boxes' : ''}`} style={{ ['--fw-lt-min' as string]: `${tableMinWidth(columns)}px` } as CSSProperties}>
          <caption className="nds-vh">{t('lines.gridCaption', { style: card.code })}</caption>
          <colgroup>
            {columns.map((column, index) => (
              <col key={`${column.key}-${column.size ?? index}`} style={column.key === 'colour' ? undefined : { width: `${COL_WIDTH[column.key]}px` }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((column, index) => (
                <HeadCell key={`${column.key}-${column.size ?? index}`} column={column} ctx={ctx} />
              ))}
            </tr>
          </thead>
          {card.rows.map((row, index) => (
            <Row key={row.key} row={row} card={card} columns={columns} ctx={ctx} style={style} below={(size) => boxBelow(index, size, 1)} above={(size) => boxBelow(index, size, -1)} onPerSize={() => setPerSize(row.key)} />
          ))}
          {/* owr-s4-f7 (OFFICE-ORDERS row 24; P rec.js:379 no table foot): the design face has no totals row — the Totals card says them. */}
          {model.flow ? null : <Foot card={card} columns={columns} ctx={ctx} first={first} />}
        </table>
      </StackBox>
      {ctx.boxes && <CardFoot card={card} ctx={ctx} style={style} first={first} />}
    </Card>
  )
}

/**
 * OL fix 3: each column's width in px. They fit the DS boxes (a size box, the price box with its 🔒, the row's ⋯), so nothing sticks
 * out of its cell. The colour column takes the rest and never goes under COLOUR_MIN: on a narrow screen the table scrolls inside its
 * card (the colour column and the row's ⋯ stay in view), instead of crushing the colour names.
 */
const COL_WIDTH: Readonly<Record<Exclude<Column['key'], 'colour'>, number>> = Object.freeze({ size: 64, sizes: 200, pieces: 64, material: 140 /* owr-s2-16b */, own: 128 /* owr-s2-f2a (prototype rec.js:364) */, unitPrice: 150 /* owr-s2-16b: room for its "agreed" tag; owr-s2-30: the tag before the box, on its line (prototype rec.js:378) */, lineTotal: 108, readyBy: 92, notes: 44 /* owr-s2-30 */, more: 44 })
const COLOUR_MIN = 160
const tableMinWidth = (columns: readonly Column[]): number => columns.reduce((sum, column) => sum + (column.key === 'colour' ? COLOUR_MIN : COL_WIDTH[column.key]), 0)

/** owr-s2-39a (prototype app.js fitTables `w < +t.dataset.stackw`): the rows stand as cards while the box is narrower than the table needs. */
export const stackOf = (width: number, min: number): boolean => width > 0 && width < min
const useBoxLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * owr-s2-39a (S1's look L10 / r13: at a 614 px page — the chat docked — the design's lines are cards, the real table was cut at the right):
 * the table's box, as the design's `fitTables`: it measures its own width (before the paint, and on every resize) and sets `is-stack`
 * while it is narrower than the table's columns need (`--fw-lt-min`), so lines.css draws each colour row as a small card — on a phone and
 * in a narrow page alike. Wide enough: the table, as before.
 */
function StackBox({ min, children }: { min: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [stack, setStack] = useState(false)
  useBoxLayoutEffect(() => {
    const box = ref.current
    if (!box) return undefined
    const fit = () => setStack(stackOf(box.clientWidth, min))
    fit()
    if (typeof ResizeObserver === 'undefined') return undefined
    const watch = new ResizeObserver(fit)
    watch.observe(box)
    return () => watch.disconnect()
  }, [min])
  return (
    <div ref={ref} className={`fw-lt-scroll${stack ? ' is-stack' : ''}`}>
      {children}
    </div>
  )
}

/**
 * Under the table, for who changes lines: Add a colour, and Add a size when the style has sizes not on the order yet. owr-s4-f7
 * (OFFICE-ORDERS row 24; P rec.js:369-379 no card foot; the lead's Q1: only the parts with another door go): on the design face
 * "+ Add a colour" goes (Add a line adds a new colour of a model on the order); "+ Add a size" stays (the only door to a size not on the
 * order yet); the first card's keys tip moves here from the table foot (the Owner's rule: the keys in ONE info icon in the table's foot).
 */
function CardFoot({ card, ctx, style, first }: { card: StyleCardModel; ctx: LinesCtx; style: StyleDetail | null | undefined; first: boolean }) {
  const t = useT('orders')
  const more = (style?.sizes ?? []).filter((size) => !card.sizes.includes(size))
  const design = !!ctx.model.flow
  const keys = design && first ? <InfoTip tip={`${t('lines.keys')}: ${t('lines.keysList')}`} /> : null
  if (design && keys === null && more.length === 0) return null
  return (
    <div className="fw-lt-card-foot">
      {design ? (
        keys
      ) : (
        <Button size="sm" variant="quiet" onClick={() => ctx.actions?.linesTab?.onAddColourOpen?.(card.styleId)}>
          <Plus size={13} aria-hidden /> {t('lines.addColour')}
        </Button>
      )}
      {more.length > 0 && (
        <Menu
          label={
            <>
              <Plus size={13} aria-hidden /> {t('lines.addSizeLabel')}
            </>
          }
          triggerProps={{ className: 'nds-btn quiet sm' }}
          items={more.map((size) => ({ id: size, label: size, onSelect: () => ctx.actions?.linesTab?.onAddSize?.(card.styleId, size) }))}
        />
      )}
    </div>
  )
}

/** The card's head: the picture (it opens large in the thread's viewer), the style's name (its page), the pattern, the artwork chip. */
function CardHead({ card, ctx }: { card: StyleCardModel; ctx: LinesCtx }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-16b
  const frame = useRecordFrame()
  const search = useSearchParams()?.toString() ?? ''
  const { order, model } = ctx
  const lines = card.rows.flatMap((row) => (row.kind === 'line' ? [row.line] : []))
  const firstLine = lines[0] ?? null
  const artwork = artworkOfGroup(lines)
  const pattern = patternOf(card.revision)
  const picture = firstLine?.picture ?? null
  const openLarge = picture && frame?.openFiles ? () => frame.openFiles?.({ files: [{ id: picture.fileId, name: `${card.code} · ${card.name}`, contentType: picture.contentType, sizeBytes: 0 }], fileId: picture.fileId }) : undefined
  return (
    <div className="fw-lt-card-head">
      {firstLine && (
        <RecordPicture
          source="order"
          recordId={order.id}
          number={`${card.code} · ${card.name}`}
          size="lineLarge"
          picture={firstLine.style ? { styleId: firstLine.styleId, styleCode: firstLine.style.code, styleName: firstLine.style.name, fileId: picture?.fileId ?? null, small: !!picture?.small } : null}
          held={picture?.small ?? null}
          onOpen={openLarge}
        />
      )}
      <h2 className="fw-lt-style">
        <a href={`${model.prefix}/products/styles/${encodeURIComponent(card.styleId)}`} title={t('lines.style.open', { code: card.code })}>
          {card.code} · {card.name}
        </a>
      </h2>
      {/* owr-s2-16b (prototype rec.js:376 .lcard head): the card's material as the design's dark tag, or "Material: not decided" (yellow). */}
      {model.flow && card.material !== undefined && lines.length > 0 ? card.material ? <span className="fw-lt-szb">{card.material.name}</span> : <Tag tone="warning">{f('owr.lines.notDecidedFlag')}</Tag> : null}
      {/* owb-of-lm4 (LOOK MATCH; prototype rec.js linesTable .ltb-h): the group's pieces as a chip beside its name. */}
      {model.flow ? <Tag tone="neutral">{t('lines.head.pieces', { count: lines.reduce((sum, line) => sum + (line.takenOut ? 0 : line.quantity), 0) })}</Tag> : null}
      {/* owr-s2-39a step 6 (look round 7 S2-13; P/rec.js:376 the card head: name · material · pieces, no pattern chip): on the design face the
          pattern version is not in the card head — Production › "What we make it to" says it per style (MakeToSection, the same words). */}
      {model.flow ? null : pattern.kind === 'none' ? <Tag tone="neutral">{t('lines.pattern.none')}</Tag> : <Tag tone={pattern.kind === 'approved' ? 'success' : 'warning'}>{t(`lines.pattern.${pattern.kind}`, { revision: pattern.revision })}</Tag>}
      {card.leaves && <Tag tone="danger">{t('lines.leaves')}</Tag>}
      {card.fresh && <Tag tone="info">{t('lines.row.new')}</Tag>}
      <span className="fw-lt-grow" />
      {/* owr-s4-f7 (OFFICE-ORDERS row 24; P rec.js:376 the card head: name · material · pieces): no artwork chip on the design face —
          the line's ⋯ "Options and artwork…" is its door. */}
      {!model.flow && artwork.count > 0 &&
        (frame?.openFiles && artwork.files.length > 0 ? (
          <Button size="sm" variant="quiet" title={t('lines.artworkOpen')} onClick={(event) => frame.openFiles?.({ files: artwork.files.map((file) => ({ id: file.fileId, name: file.name, contentType: file.contentType, sizeBytes: file.sizeBytes })), fileId: artwork.files[0]!.fileId, returnTo: event.currentTarget })}>
            <FileImage size={13} aria-hidden /> {t('lines.artwork', { count: artwork.count })}
          </Button>
        ) : (
          <Button size="sm" variant="quiet" asChild>
            <TabLink href={tabHref(`${model.prefix}/sales/orders/${order.id}`, 'files', search)}>
              <FileImage size={13} aria-hidden /> {t('lines.artwork', { count: artwork.count })}
            </TabLink>
          </Button>
        ))}
    </div>
  )
}

function HeadCell({ column, ctx }: { column: Column; ctx: LinesCtx }) {
  const t = useT('orders')
  const vat = ctx.basis.kind !== 'gross'
  switch (column.key) {
    case 'colour':
      // owr-s2-30 (look round 5 S2-13; prototype rec.js:379 `<th>Line</th>`): on the design face the first column is the order's Line.
      return <th scope="col">{ctx.model.flow ? <LineHead /> : t('lines.col.colour')}</th>
    case 'size':
      return (
        <th scope="col" className="fw-lt-size">
          {column.size}
        </th>
      )
    case 'sizes':
      return <SizesHead />
    case 'material':
      return <MaterialHead />
    case 'own':
      // owr-s2-f2a (finish row 5; prototype rec.js:379 `own.map((c) => <th>${c.name}</th>)`): the customer's own column, by its name.
      return (
        <th scope="col" className="fw-lt-own">
          {column.own?.name}
        </th>
      )
    case 'pieces':
      return (
        <th scope="col" className="fw-lt-num">
          {t('lines.col.pieces')}
        </th>
      )
    case 'unitPrice':
      return (
        <th scope="col" className="fw-lt-num fw-lt-price">
          {ctx.basis.kind === 'gross' ? t('lines.col.unitGross') : t('lines.col.unitPrice')}
          {vat && !ctx.model.flow /* owr-s2-37a step 2 (prototype rec.js:379: "Unit price", no second line) */ && <small>{t('lines.col.exVat')}</small>}
        </th>
      )
    case 'lineTotal':
      return (
        <th scope="col" className="fw-lt-num">
          {t('lines.col.lineTotal')}
          {vat && !ctx.model.flow /* owr-s2-37a step 2 (prototype rec.js:379: "Line total") */ && <small>{t('lines.col.exVat')}</small>}
        </th>
      )
    case 'readyBy':
      return (
        <th scope="col" className="fw-lt-num">
          {t('lines.col.readyBy')}
        </th>
      )
    case 'notes':
      return <NotesHead />
    default:
      return (
        <th scope="col" className="fw-lt-more">
          <span className="nds-vh">{t('wo.col.acts')}</span>
        </th>
      )
  }
}

/** One colour row: its main row (every column) and, when open, its notes fold. */
function Row({ row, card, columns, ctx, style, below, above, onPerSize }: { row: CardRow; card: StyleCardModel; columns: readonly Column[]; ctx: LinesCtx; style: StyleDetail | null | undefined; below: (size: string) => string | null; above: (size: string) => string | null; /** owr-s2-4 step 3: the Sizes cell opens the per-size editor. */ onPerSize?: () => void }) {
  const t = useT('orders')
  // owr-s2-30 (prototype rec.js:375 `open = … || it.note || it.fnote`): on the design face a line that holds a note shows it at first.
  // owr-s2-37a step 2 (look round 6 S2-13: "the notes rows OPEN at first · design behind the chat icon"): closed at first — the line's
  // description is no typed note (the server fills it with the style and colour when nobody typed one: quotes/lines.ts
  // defaultLineDescription), so it opened every line. Only a note for the floor (always typed by a person; the design's `it.fnote`) opens it.
  const [open, setOpen] = useState(() => !!ctx.model.flow && notesOf(row, ctx.draft).note.trim() !== '')
  const { draft } = ctx
  const isNew = row.kind === 'new'
  const removed = row.kind === 'line' && row.removed
  const line = row.kind === 'line' ? row.line : null
  const mtm = line ? mtmOf(line) : null
  const offered = offeredOf(row, style)
  const typeable = ctx.boxes && !removed && (isNew || (row.kind === 'line' && row.typeable))
  const moved = row.kind === 'line' && ctx.moved.includes(row.key)
  const classes = ['fw-lt-line', isNew ? 'is-new' : '', removed ? 'is-removed' : '', line?.closedShort ? 'is-closed' : '', moved ? 'is-moved' : ''].filter(Boolean).join(' ')
  const sizeColumns = columns.filter((column) => column.key === 'size')
  const notes = notesOf(row, draft)
  const span = columns.length
  return (
    <tbody className={classes} id={line ? rowAnchor('SalesOrderLine', line.id) : undefined} tabIndex={line ? -1 : undefined}>
      <tr className="fw-lt-main">
        {columns.map((column, index) => {
          if (column.key === 'sizes') return <SizesCell key="sizes" row={row} card={card} ctx={ctx} mtm={mtm} onOpen={onPerSize} />
          if (column.key === 'size') {
            if (mtm) {
              // A made-to-measure unit: ONE cell over every size column (its size and price stay; only its notes change here).
              if (column !== sizeColumns[0]) return null
              return (
                <td key="mtm" colSpan={sizeColumns.length} className="fw-lt-span" title={t('lines.mtm.fixed')}>
                  <span className="fw-lt-mtm">
                    <Ruler size={14} aria-hidden /> {mtm.baseSize ? t('lines.mtm.unit', { count: mtm.units, size: mtm.baseSize }) : t('lines.mtm.units', { count: mtm.units })}
                  </span>
                </td>
              )
            }
            return <SizeCell key={`s-${column.size}`} row={row} size={column.size!} ctx={ctx} offered={offered} typeable={typeable} below={below(column.size!)} above={above(column.size!)} />
          }
          return <FactCell key={`${column.key}-${index}`} column={column} row={row} card={card} ctx={ctx} typeable={typeable} notes={notes} open={open} onOpen={() => setOpen((on) => !on)} onPerSize={columns.some((entry) => entry.key === 'sizes') ? onPerSize : undefined} />
        })}
      </tr>
      {open && !removed && (
        <tr className="fw-lt-fold">
          <td colSpan={span}>
            <NotesFold row={row} ctx={ctx} notes={notes} typeable={ctx.boxes && !removed} />
          </td>
        </tr>
      )}
    </tbody>
  )
}

function SizeCell({ row, size, ctx, offered, typeable, below, above }: { row: CardRow; size: string; ctx: LinesCtx; offered: readonly string[] | null; typeable: boolean; below: string | null; above: string | null }) {
  const t = useT('orders')
  const d = useT(DEPTH)
  const cell = cellOfRow(row, size, { draft: ctx.draft, offered, floors: ctx.floors, freeze: ctx.freeze })
  const name = rowName(row)
  if (!cell.offered)
    return (
      <td className="fw-lt-size fw-lt-na" data-label={size}>
        <span aria-hidden>–</span>
        <span className="nds-vh">{t('lines.cell.notOffered')}</span>
      </td>
    )
  const clash = row.kind === 'line' ? ctx.clashes.find((entry) => entry.lineId === row.key && entry.field.kind === 'size' && entry.field.size === size) : undefined
  const lockedForGood = cell.lock?.state === 'BLOCKED'
  const lockTitle = cell.lock ? lockWords(cell.lock, t, d) : undefined
  const floorTitle = cell.floor ? (cell.floor.by === 'shipped' ? t('lines.cell.minShipped', { count: cell.floor.count, shipped: cell.floor.count }) : t('lines.cell.minCut', { count: cell.floor.count })) : undefined
  // Typed under a floor: under what shipped it cannot go (the bar waits); under what is cut its extra pieces get a home in Review.
  const own = row.kind === 'line' ? ctx.floors[row.key]?.[size] : undefined
  const under = row.kind === 'line' && cell.was !== null && own ? (cell.value < own.shipped ? 'shipped' : cell.value < own.cut ? 'cut' : null) : null
  const box = typeable && !lockedForGood
  const id = cellId(row.key, size)
  const label = t('lines.cell.label', { colour: name, size })
  return (
    <td className={`fw-lt-size${cell.was !== null ? ' fw-lt-changed' : ''}`} data-label={size} title={lockTitle ?? (box ? floorTitle : undefined)}>
      <span className="fw-lt-cell">
        <span className="fw-lt-cell-value">
          {box ? (
            <Box
              id={id}
              label={label}
              lead={cell.lock ? <Lock size={11} aria-label={lockTitle} /> : undefined}
              value={cell.value === 0 ? '' : String(cell.value)}
              onType={(text) => {
                const pieces = piecesOfText(text)
                if (pieces !== null) ctx.actions?.linesTab?.onCell?.(row.key, size, pieces)
              }}
              refused={(text) => (piecesOfText(text) === null ? t('lines.cell.wholeOnly') : null)}
              below={below}
              above={above}
              invalid={under === 'shipped'}
            />
          ) : (
            // OL fix 4: the 🔒 hangs left of the number, so the number stays on the column's centre (as the size above it).
            <span className="fw-lt-plainnum">
              {cell.lock && <Lock size={12} aria-label={lockTitle} />}
              <span aria-label={label}>{cell.value === 0 ? '–' : cell.value}</span>
            </span>
          )}
        </span>
        {clash ? (
          <ClashChoice clash={clash} ctx={ctx} />
        ) : cell.was !== null ? (
          <span className="fw-lt-was">{t('lines.cell.was', { value: cell.was })}</span>
        ) : box && cell.floor && !cell.lock ? (
          <span className="fw-lt-floor">{t('lines.cell.min', { count: cell.floor.count })}</span>
        ) : null}
        {under === 'shipped' && own && <span className="fw-lt-issue">{t('edit.floor.shipped', { count: own.shipped })}</span>}
        {under === 'cut' && own && <span className="fw-lt-warn">{t('lines.cell.cutBeyond', { count: own.cut - cell.value })}</span>}
      </span>
    </td>
  )
}

/** A cell both of us changed: "you 4 · Bea 5" and Keep mine / Take theirs (the bar waits until chosen). */
function ClashChoice({ clash, ctx }: { clash: Clash; ctx: LinesCtx }) {
  const t = useT('orders')
  return (
    <span className="fw-lt-both" data-clash={clashKey(clash)}>
      <span>{t('lines.clash', { mine: clash.mine, name: ctx.colleague ?? t('dates.someone'), theirs: clash.theirs })}</span>
      <Button size="xs" variant="primary" onClick={() => ctx.actions?.linesTab?.onKeepMine?.(clash)}>
        {t('lines.keepMine')}
      </Button>
      <Button size="xs" onClick={() => ctx.actions?.linesTab?.onTakeTheirs?.(clash)}>
        {t('lines.takeTheirs')}
      </Button>
    </span>
  )
}

function FactCell({ column, row, card, ctx, typeable, notes, open, onOpen, onPerSize }: { column: Column; row: CardRow; card: StyleCardModel; ctx: LinesCtx; typeable: boolean; notes: ReturnType<typeof notesOf>; open: boolean; onOpen: () => void; /** owr-s2-37a step 2: the ONE Sizes cell's door (the per-size editor), when the line draws it. */ onPerSize?: () => void }) {
  const t = useT('orders')
  const d = useT(DEPTH)
  const locale = useLocale()
  const { order, draft } = ctx
  const line = row.kind === 'line' ? row.line : null
  const removed = row.kind === 'line' && row.removed
  switch (column.key) {
    case 'colour':
      return (
        <td className="fw-lt-colour">
          <ColourCell row={row} ctx={ctx} notes={notes} open={open} onOpen={onOpen} />
        </td>
      )
    case 'pieces': {
      const pieces = row.kind === 'new' ? Object.values(row.row.sizes).reduce((sum, value) => sum + value, 0) : piecesNow(row, draft)
      const was = row.kind === 'line' && !removed && pieces !== row.line.quantity ? row.line.quantity : null
      const shipped = line?.progress.shipped ?? 0
      // owr-s2-37a step 2 (look round 6 S2-13; prototype rec.js:372 `cell(i, 'qty', …, { num: true })`: Pieces is a field): on the design
      // face, for who changes the line (its boxes), the pieces stand in the design's field face — they are counted from the sizes, so a
      // press opens where they are counted (the ONE Sizes door: the per-size editor), as F's `countedOpensSizes`. Anyone else reads the
      // number (the design's plain `cell` for who may not edit: not bold).
      const field = ctx.model.flow && typeable && onPerSize && line && !mtmOf(line)
      return (
        <td className={`fw-lt-fact fw-lt-num${was !== null ? ' fw-lt-changed' : ''}`} data-label={t('lines.col.pieces')}>
          <span className="fw-lt-cell">
            <span className="fw-lt-cell-value">
              {field ? <PiecesField pieces={pieces} name={rowName(row)} onOpen={onPerSize} /> : ctx.model.flow ? <span>{pieces}</span> : <strong>{pieces}</strong>}
            </span>
            {was !== null && <span className="fw-lt-was">{t('lines.cell.was', { value: was })}</span>}
            {shipped > 0 && <span className="fw-lt-sub">{t('lines.row.shipped', { count: shipped })}</span>}
          </span>
        </td>
      )
    }
    case 'material':
      return <MaterialCell row={row} ctx={ctx} />
    case 'own':
      return <OwnFactCell column={column} row={row} ctx={ctx} />
    case 'notes':
      // owr-s2-30 (look round 5 S2-13; prototype rec.js:375 `lacts`): the line's notes icon at the row's end — it opens the notes fold.
      return (
        <td className="fw-lt-notecell fw-lt-keep">
          {removed ? null : <NotesIcon name={rowName(row)} open={open} onOpen={onOpen} />}
        </td>
      )
    case 'unitPrice': {
      const price = unitPriceOf(row, draft)
      const lock = line ? priceLockOf(ctx.freeze, line.id) : null
      const typed = row.kind === 'new' ? row.row.price : line ? draft.lines[line.id]?.price : undefined
      const changed = row.kind === 'line' && typed !== undefined
      const shipped = (line?.progress.shipped ?? 0) > 0
      const apart = line ? sizesPricedApart(line) : 0
      const box = typeable && !shipped && lock?.state !== 'BLOCKED' && !(line && mtmOf(line))
      const clash = line ? ctx.clashes.find((entry) => entry.lineId === line.id && entry.field.kind === 'price') : undefined
      const name = rowName(row)
      return (
        <td className={`fw-lt-fact fw-lt-num fw-lt-price${changed ? ' fw-lt-changed' : ''}`} data-label={t('lines.col.unitPrice')} title={shipped ? t('lines.cell.priceShipped', { count: line!.progress.shipped }) : lock ? lockWords(lock, t, d) : undefined}>
          <span className="fw-lt-cell">
            <span className="fw-lt-cell-value">
              {/* owr-s2-30 (look round 5 S2-13; prototype rec.js:378 `<span class="ptag">agreed</span><span class="muted">€</span>[box]`): on the
                  design face the tag stands before the price, on its line */}
              {ctx.model.flow && line && !changed && line.priceSource ? <PriceSourceTag source={line.priceSource} inline /> : null}
              {ctx.model.flow && line && !changed && line.priceToFollow ? <PriceToFollowTag inline /> : null /* owr-s4-ov4c (A19; S2's yes) */}
              {(lock || shipped) && !box && <Lock size={12} aria-hidden />}
              {/* owr-s2-37a step 2 (look round 6 S2-13; prototype rec.js:378 `<span class="muted">€</span>[box]`): the currency mark before the field */}
              {box && ctx.model.flow ? (
                <span className="fw-lt-cur" aria-hidden>
                  {currencyMarkOf(order.currency, locale)}
                </span>
              ) : null}
              {box ? (
                <Box id={priceCellId(row.key)} label={t('editor.priceOf', { colour: name })} value={typed ?? (price === null ? '' : price)} decimal onType={(text) => ctx.actions?.linesTab?.onPrice?.(row.key, text)} invalid={badPriceText(typed)} lead={lock ? <Lock size={11} aria-hidden /> : undefined} />
              ) : (
                <span className="fw-lt-plain">{ctx.model.flow ? designPrice(price, order.currency, locale) /* owr-s2-37a step 2 (rec.js:378 `num(it.price)`: "€ 560") */ : priceText(price, locale)}</span>
              )}
            </span>
            {clash ? <ClashChoice clash={clash} ctx={ctx} /> : changed && line ? <span className="fw-lt-was">{t('lines.cell.was', { value: priceText(line.unitPrice ?? null, locale) })}</span> : null}
            {/* owr-s2-16b (prototype rec.js:378): where the saved price came from — "agreed" (the customer's agreed price) or "by hand"; gone once typed */}
            {!ctx.model.flow && line && !changed && line.priceSource ? <PriceSourceTag source={line.priceSource} /> : null}
            {!ctx.model.flow && line && !changed && line.priceToFollow ? <PriceToFollowTag /> : null /* owr-s4-ov4c (A19; S2's yes) */}
            {apart > 0 && <span className="fw-lt-sub">{t('lines.row.sizesApart', { count: apart })}</span>}
          </span>
        </td>
      )
    }
    case 'lineTotal': {
      const amount = lineAmountOf(row, draft, ctx.figures) // F-OL-09
      return (
        <td className={`fw-lt-fact fw-lt-num${amount.was !== null ? ' fw-lt-changed' : ''}`} data-label={t('lines.col.lineTotal')}>
          <span className="fw-lt-cell">
            {/* owr-s2-37a step 2 (look round 6 S2-13; prototype rec.js:378 `<td class="num b">eurN(p * q)`): "€ 560", bold, on the design face */}
            <span className="fw-lt-cell-value">{ctx.model.flow ? <strong>{money(amount.now, order.currency, locale)}</strong> : amountText(amount.now, locale)}</span>
            {amount.was !== null && <span className="fw-lt-was">{t('lines.cell.was', { value: ctx.model.flow ? money(amount.was, order.currency, locale) : amountText(amount.was, locale) })}</span>}
          </span>
        </td>
      )
    }
    case 'readyBy': {
      const own = line?.promiseDate && line.promiseDate !== order.promiseDate ? line.promiseDate : null
      const date = own ?? order.promiseDate
      return (
        <td className="fw-lt-fact fw-lt-num" data-label={t('lines.col.readyBy')}>
          <span className="fw-lt-cell">
            <span className="fw-lt-cell-value">{date ? own ? <strong>{formatDate(dayInstant(date), { locale })}</strong> : <span className="fw-lt-muted" title={t('lines.row.orderDate')}>{formatDate(dayInstant(date), { locale })}</span> : '—'}</span>
          </span>
        </td>
      )
    }
    default:
      return (
        <td className="fw-lt-more fw-lt-keep">
          <RowMore row={row} card={card} ctx={ctx} />
        </td>
      )
  }
}

/**
 * owr-s2-f2a (finish row 5; prototype rec.js:372 `cell(i, 'x.' + c.id, …, { lc: c, lock: !lcMay(o.cust) })`): one own column's value of a
 * saved line — S1's ONE cell (a select for yes / no and a choice, a field else; held: the value as words). A new or removed row: "—".
 */
function OwnFactCell({ column, row, ctx }: { column: Column; row: CardRow; ctx: LinesCtx }) {
  const words = useLinesWords()
  const own = column.own
  const line = row.kind === 'line' && !row.removed ? (ctx.own?.rows.get(row.line.id) ?? null) : null
  return (
    <td className="fw-lt-fact fw-lt-own" data-label={own?.name}>
      {line && own ? <OwnCell column={own} row={line} seq={line.seq} held={ctx.own?.held ?? null} words={words} actions={ctx.own?.actions} /> : <span className="fw-lt-muted">—</span>}
    </td>
  )
}

/** A line's pieces with my cells (a removed line: its pieces as saved). */
function piecesNow(row: Extract<CardRow, { kind: 'line' }>, draft: LinesDraft): number {
  if (row.removed || row.line.kind !== 'SIZE_GRID') return row.line.quantity
  const edit = draft.lines[row.line.id]?.sizes
  if (!edit) return row.line.quantity
  const sizes: Record<string, number> = Object.fromEntries(row.line.sizes.flatMap((size) => (size.size === null ? [] : [[size.size, size.quantity]])))
  return Object.values({ ...sizes, ...edit }).reduce((sum, value) => sum + value, 0)
}

/** The colour cell: picture, "BLK · Black", tags, Put back, and ONE quiet line (notes, a closed line's figures, the rider). */
function ColourCell({ row, ctx, notes, open, onOpen }: { row: CardRow; ctx: LinesCtx; notes: ReturnType<typeof notesOf>; open: boolean; onOpen: () => void }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-37a step 2
  const locale = useLocale()
  const { order, model } = ctx
  const line = row.kind === 'line' ? row.line : null
  const removed = row.kind === 'line' && row.removed
  const closed = line ? closedFiguresOf(line) : null
  const mtm = line ? mtmOf(line) : null
  // F-OL-03: a reason nobody typed is the server's automatic words: said in the reader's words (who and when are said beside it).
  const autoReason = (reason: string) => {
    const auto = autoReasonOf(reason)
    return auto ? t(auto.key) : reason
  }
  const quiet: ReactNode[] = []
  // owr-s2-37a step 2 (look round 6 S2-13; prototype rec.js:371 `.lname > .small.muted` "1 piece · made to measure"): on the design face the
  // Line cell's second line — the line's pieces, and "made to measure" for a made-to-measure unit (the portal's lineSubOf says the same).
  if (model.flow && !removed) {
    const count = row.kind === 'new' ? Object.values(row.row.sizes).reduce((sum, value) => sum + value, 0) : piecesNow(row, ctx.draft)
    // owr-s4-f7c (the last walk; P rec.js:371): "1 piece · made to measure" | "Mockup: <file>" | "No mockup yet" | else the pieces.
    const sub = flowLineSubOf(row, count)
    const subWords = sub.kind === 'mtm' ? `${t('lines.head.pieces', { count: sub.count })} · ${f('owr.lines.mtm')}` : sub.kind === 'mockup' ? f('owr.lines.mockup', { name: sub.name }) : sub.kind === 'noMockup' ? f('owr.lines.noMockup') : t('lines.head.pieces', { count: sub.count })
    quiet.push(<span key="sub">{subWords}</span>)
  }
  if (removed && line && line.progress.inWorkOrders > 0) quiet.push(<span key="close">{t('lines.row.closesShort')}</span>)
  if (closed && line?.closedShort) {
    const by = line.closedShort.byId ? (order.people.find((person) => person.id === line.closedShort!.byId)?.name ?? t('dates.someone')) : null
    quiet.push(
      <span key="closed">
        {t('lines.short.figures', closed)}
        {by ? ` · ${t('lines.short.by', { name: by, day: line.closedShort.at ? formatDate(line.closedShort.at, { locale }) : '—' })}` : ''}
        {line.closedShort.reason ? ` · ${autoReason(line.closedShort.reason)}` : ''}
      </span>,
    )
  }
  // The rider is named only when the read gives it (sales.measurements.view); without the right only "Made to measure" (F-SA-231b).
  // OL fix 3: a new row with no price typed says where its price comes from on its quiet line (the price cell is too narrow).
  if (row.kind === 'new' && ctx.reader.prices && unitPriceOf(row, ctx.draft) === null) quiet.push(<span key="list">{t('lines.row.listPrice', { customer: order.party?.legalName ?? '' })}</span>)
  if (mtm && line?.rider) quiet.push(<span key="rider">{t('lines.rider', { rider: line.rider.name, garment: line.rider.garmentType, revision: line.rider.revision })}</span>)
  const hasNotes = notes.notes > 0 || notes.files > 0
  // owr-s2-30: on the design face the notes open from the icon at the row's end (the Notes column), not from a link under the name.
  if (!removed && (hasNotes || ctx.boxes) && !model.flow)
    quiet.push(
      <Button key="notes" variant="link" inline wrap className="fw-lt-notes-toggle" aria-expanded={open} onClick={onOpen}>
        {hasNotes ? [notes.notes > 0 ? t('lines.notes.count', { count: notes.notes }) : null, notes.files > 0 ? t('lines.notes.files', { count: notes.files }) : null].filter(Boolean).join(' · ') : t('lines.notes.add')}
        {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
      </Button>,
    )
  return (
    <span className="fw-lt-cc">
      {line && (
        <RecordPicture
          source="order"
          recordId={order.id}
          number={`${line.style?.code ?? '—'} · ${rowName(row)}`}
          size="line"
          picture={line.style ? { styleId: line.styleId, styleCode: line.style.code, styleName: line.style.name, fileId: line.picture?.fileId ?? null, small: !!line.picture?.small } : null}
          held={line.picture?.small ?? null}
        />
      )}
      <span className="fw-lt-cc-text">
        <span className="fw-lt-cc-name">
          <span className="fw-lt-cc-label">{rowName(row)}</span>
          {row.kind === 'new' && <Tag tone="info">{t('lines.row.new')}</Tag>}
          {mtm && <Tag tone="neutral">{t('record.madeToMeasure')}</Tag>}
          {closed && <Tag tone="warning">{t('lines.short.tag')}</Tag>}
          {removed && <Tag tone="danger">{t('lines.row.removed')}</Tag>}
          {removed && ctx.reader.writes && (
            <Button size="xs" onClick={() => ctx.actions?.linesTab?.onPutBack?.(row.key)}>
              {t('lineMenu.putBack')}
            </Button>
          )}
          {line && model.lineCost?.(line) /* B-W2b-380: cost changed since priced */}
        </span>
        {quiet.length > 0 && <span className="fw-lt-quietline">{quiet}</span>}
      </span>
    </span>
  )
}

/** The notes fold: two one-line fields that grow (never the 168 px floor), and the line's files. */
function NotesFold({ row, ctx, notes, typeable }: { row: CardRow; ctx: LinesCtx; notes: ReturnType<typeof notesOf>; typeable: boolean }) {
  const t = useT('orders')
  const frame = useRecordFrame()
  const line = row.kind === 'line' ? row.line : null
  const files = line?.artwork ?? []
  const field = (which: NoteField, label: string, value: string, max: number) => (
    <label className="fw-so-stack-tight">
      <span className="fw-so-hint">{label}</span>
      {typeable ? <Textarea rows={1} honourRows value={value} maxLength={max} aria-label={`${label} · ${rowName(row)}`} onChange={(event) => ctx.actions?.linesTab?.onText?.(row.key, which, event.target.value)} /> : <span>{value.trim() || '—'}</span>}
    </label>
  )
  return (
    <div className="fw-lt-fold-body">
      {field('description', t('lines.notes.customer'), notes.description, 1000)}
      {field('note', t('lines.notes.floor'), notes.note, 2000)}
      {files.length > 0 && (
        <div className="fw-lt-files">
          <span className="fw-so-hint">{t('lines.notes.filesLabel')}</span>
          {files.map((file) =>
            frame?.openFiles ? (
              <Button key={file.fileId} size="sm" variant="quiet" onClick={(event) => frame.openFiles?.({ files: files.map((entry) => ({ id: entry.fileId, name: entry.name, contentType: entry.contentType, sizeBytes: entry.sizeBytes })), fileId: file.fileId, returnTo: event.currentTarget })}>
                <FileImage size={13} aria-hidden /> {file.name}
              </Button>
            ) : (
              <span key={file.fileId}>{file.name}</span>
            ),
          )}
        </div>
      )}
    </div>
  )
}

/** The row's ⋯ (the ONE line list); a removed row: Put back (its quiet button); a new row: Remove. Read-only: nothing. */
function RowMore({ row, card, ctx }: { row: CardRow; card: StyleCardModel; ctx: LinesCtx }) {
  const t = useT('orders')
  if (!ctx.reader.moves) return null
  const name = `${card.code} ${rowName(row)}`
  if (row.kind === 'line' && row.removed && ctx.reader.writes) return null // OL fix 3: Put back sits beside the row's "Removed" tag
  const moves = ctx.menu.movesOf([row.key], row.kind === 'new' ? { isNew: true } : row.removed ? { removed: true } : undefined)
  if (moves.length === 0) return null
  const seq = row.kind === 'line' ? row.line.seq : 0
  const label = row.kind === 'line' ? t('progress.moves', { seq, name }) : t('lines.row.newActions', { name })
  return <LineMenuButton label={label} items={ctx.menu.itemsOf(moves, { seq, name })} />
}

/** The card's totals row: "Total" (+ the ONE keys tip in the first card, + Add a colour for writers), per size, pieces, line totals. */
function Foot({ card, columns, ctx, first }: { card: StyleCardModel; columns: readonly Column[]; ctx: LinesCtx; first: boolean }) {
  const t = useT('orders')
  const locale = useLocale()
  const { draft } = ctx
  const live = card.rows.filter((row) => !(row.kind === 'line' && row.removed))
  const sizeTotal = (size: string) => live.reduce((sum, row) => sum + (row.kind === 'line' && row.line.kind !== 'SIZE_GRID' ? 0 : cellOfRow(row, size, { draft, offered: null }).value), 0)
  const pieces = live.reduce((sum, row) => sum + (row.kind === 'new' ? Object.values(row.row.sizes).reduce((total, value) => total + value, 0) : piecesNow(row, draft)), 0)
  const amounts = live.map((row) => lineAmountOf(row, draft, ctx.figures).now) // F-OL-09
  const sum = amounts.every((amount) => amount !== null) ? amounts.reduce<number>((total, amount) => total + (amount ?? 0), 0) : null
  return (
    <tfoot>
      <tr>
        {columns.map((column, index) => {
          switch (column.key) {
            case 'colour':
              return (
                <td key="c" className="fw-lt-colour">
                  <span className="fw-lt-foot">
                    {t('lines.total')}
                    {first && ctx.boxes && <InfoTip tip={`${t('lines.keys')}: ${t('lines.keysList')}`} />}
                  </span>
                </td>
              )
            case 'size':
              return (
                <td key={`s-${column.size}`} className="fw-lt-size">
                  {sizeTotal(column.size!) || '–'}
                </td>
              )
            case 'sizes': {
              // owr-s2-4 step 3: the card's sizes in one cell, as each line says them.
              const words = card.sizes.filter((size) => sizeTotal(size) > 0).map((size) => `${size} ${sizeTotal(size)}`)
              return (
                <td key="sizes" className="fw-lt-sizes">
                  {words.length > 0 ? words.join(' · ') : '–'}
                </td>
              )
            }
            case 'pieces':
              return (
                <td key="p" className="fw-lt-fact fw-lt-num" data-label={t('lines.col.pieces')}>
                  {pieces}
                </td>
              )
            case 'lineTotal':
              return (
                <td key="t" className="fw-lt-fact fw-lt-num" data-label={t('lines.col.lineTotal')}>
                  {ctx.model.flow ? money(sum, ctx.order.currency, locale) /* owr-s2-37a step 2: "€ 5,040" as the lines say it */ : amountText(sum, locale)}
                </td>
              )
            default:
              return <td key={`${column.key}-${index}`} className={column.key === 'more' ? 'fw-lt-empty fw-lt-more' : 'fw-lt-empty'} />
          }
        })}
      </tr>
    </tfoot>
  )
}

/** The line a cell's words name ("BLK · Black"), for the bar's held reasons. */
export const lineNameOf = (order: Pick<Order, 'lines'>, draft: LinesDraft, key: string): string => {
  const line: OrderLine | undefined = order.lines.find((entry) => entry.id === key)
  if (line) return line.colourway ? `${line.colourway.code} · ${line.colourway.name}` : String(line.seq)
  return draft.added.find((entry) => entry.key === key)?.colour ?? key
}

// ---- owr-s2-4 step 3 (O10; prototype rec.js linesTable "Sizes"): ONE Sizes cell per line ----------------------------------------
function SizesHead() {
  const f = useFlowWords()
  return (
    <th scope="col" className="fw-lt-sizes">
      {f('owr.lines.sizes')}
    </th>
  )
}

/**
 * "S 2 · M 3 · L 1" — the line's sizes in one cell (owr-s4-f7c: a made-to-measure unit "Made to measure", sizes to follow "Sizes come later"). A press opens today's per-size editor for the
 * card (the data stays per size: baskets, the print and the prices read it).
 */
function SizesCell({ row, card, ctx, mtm, onOpen }: { row: CardRow; card: StyleCardModel; ctx: LinesCtx; mtm: ReturnType<typeof mtmOf>; onOpen?: () => void }) {
  const t = useT('orders')
  const f = useFlowWords()
  // owr-s4-f7c (the last walk; P rec.js:372): "Made to measure" (not "1 unit · base size 52"), "S 2 · M 3", "Sizes come later" (ov2b).
  const said = flowSizesOf(row, card.sizes, ctx.draft)
  const words = said?.kind === 'mtm' ? t('record.madeToMeasure') : said?.kind === 'sizes' ? said.words : said?.kind === 'later' ? f('owr.lines.sizesLater') : null
  if (mtm || !onOpen)
    return (
      <td className="fw-lt-sizes" data-label={f('owr.lines.sizes')}>
        {words ?? '–'}
      </td>
    )
  return (
    <td className="fw-lt-sizes" data-label={f('owr.lines.sizes')}>
      <button type="button" className="fw-lt-sizesbtn" aria-label={f('owr.lines.sizesOpen', { line: rowName(row) })} title={f('owr.lines.sizesOpen', { line: rowName(row) })} onClick={onOpen}>
        {words ?? '–'}
      </button>
    </td>
  )
}
// ---- end owr-s2-4 step 3

// ---- owr-s2-16b (look round 2 S2-13; prototype rec.js:376-378 linesTab): the Material column and the price's "agreed" / "by hand" tag ----
function MaterialHead() {
  const f = useFlowWords()
  return <th scope="col">{f('owr.lines.material')}</th>
}

/**
 * The line's material (its MATERIAL option, owr-s2-2), "Not decided yet" when none is picked; a new colour row: "—" (picked later).
 * owr-s2-30 (look round 5 S2-13; prototype rec.js:368 `select.cin.le` "Not decided yet" + the materials, `.open` dashed while none): on the
 * design face, for who may change the line's options (its ⋯ "Options and artwork…" offered and not held), the cell is the design's
 * select face — the material with its chevron — and a press opens that line's Options window, where the material is picked (the line's
 * MATERIAL option: no other write of it exists). Anyone else reads the words.
 */
function MaterialCell({ row, ctx }: { row: CardRow; ctx: LinesCtx }) {
  const f = useFlowWords()
  const material = row.kind === 'line' ? row.line.material : undefined
  const words = material ? material.name : material === null ? f('owr.lines.notDecided') : '—'
  const door = ctx.model.flow && row.kind === 'line' && !row.removed && ctx.reader.moves ? ctx.menu.movesOf([row.key]).find((move) => move.id === 'options' && move.held === null) : undefined
  return (
    <td className="fw-lt-fact" data-label={f('owr.lines.material')}>
      <span className="fw-lt-cell">
        <span className="fw-lt-cell-value">
          {door ? (
            <button type="button" className={material ? 'fw-lt-matbtn' : 'fw-lt-matbtn is-open'} aria-haspopup="dialog" aria-label={f('owr.lines.materialOpen', { line: rowName(row), material: words })} onClick={() => ctx.actions?.linesTab?.onOptions?.(door.lineId)}>
              <span className="fw-lt-matbtn-v">{words}</span>
              <ChevronDown size={14} aria-hidden />
            </button>
          ) : material ? (
            material.name
          ) : material === null ? (
            <span className="fw-lt-muted">{words}</span>
          ) : (
            '—'
          )}
        </span>
      </span>
    </td>
  )
}

/** "agreed" (neutral) or "by hand" (warning), as the design's small price tag; `inline` (owr-s2-30): before the price, on its line. */
function PriceSourceTag({ source, inline = false }: { source: 'AGREED' | 'HAND'; inline?: boolean }) {
  const f = useFlowWords()
  const tag = <Tag tone={source === 'HAND' ? 'warning' : 'neutral'}>{f(source === 'HAND' ? 'owr.lines.byHand' : 'owr.lines.agreed')}</Tag>
  return inline ? tag : <span className="fw-lt-sub">{tag}</span>
}

/** owr-s4-ov4c (BLOCKS A19): the line was saved with its price to follow — a price holder sets it before the invoice. */
function PriceToFollowTag({ inline = false }: { inline?: boolean }) {
  const f = useFlowWords()
  const tag = <Tag tone="warning">{f('owr.lines.priceToFollow')}</Tag>
  return inline ? tag : <span className="fw-lt-sub">{tag}</span>
}

/** owr-s2-30 (prototype rec.js:379 `<th>Line</th>`): the first column's head on the design face. */
function LineHead() {
  const f = useFlowWords()
  return <>{f('owr.lines.line')}</>
}

/** owr-s2-30 (prototype rec.js:379: the last heads are empty): the notes column's head, said to a screen reader only. */
function NotesHead() {
  const f = useFlowWords()
  return (
    <th scope="col" className="fw-lt-notecell">
      <span className="nds-vh">{f('owr.lines.notes')}</span>
    </th>
  )
}

/** owr-s2-30 (prototype rec.js:375 `ibtn('leNote', …, 'msg', open ? 'Hide the notes of this line' : 'Notes of this line', 'ghost')`). */
function NotesIcon({ name, open, onOpen }: { name: string; open: boolean; onOpen: () => void }) {
  const f = useFlowWords()
  const words = f(open ? 'owr.lines.notesHide' : 'owr.lines.notesShow', { line: name })
  return (
    <Button size="sm" variant="quiet" aria-label={words} title={words} aria-expanded={open} onClick={onOpen}>
      <MessageSquare size={14} aria-hidden />
    </Button>
  )
}
// ---- end owr-s2-16b

/**
 * owr-s2-37a step 2 (look round 6 S2-13; prototype rec.js:372 Pieces `input.cin.le.num`): the line's pieces in the design's field face. They
 * are counted from the sizes, so a press opens where they are counted — the ONE Sizes door (the per-size editor), as F's
 * `countedOpensSizes` on the Sent Lines.
 */
function PiecesField({ pieces, name, onOpen }: { pieces: number; name: string; onOpen: () => void }) {
  const f = useFlowWords()
  const words = f('owr.lines.piecesOpen', { line: name })
  return (
    <button type="button" className="fw-lt-piecesbtn" aria-label={`${words} · ${pieces}`} title={words} onClick={onOpen}>
      {pieces}
    </button>
  )
}
