'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { memo, type ReactNode } from 'react'
import Link from 'next/link'
import { Banknote, BarChart3, Check, ChevronDown, ChevronRight, CircleAlert, CircleMinus, Clock, FolderOpen, Images, Lock, MessageSquareQuote, NotebookPen, Plus, Undo2, Wrench } from 'lucide-react'
import { Button, Pill, Tooltip } from '@nexus/ui/primitives'
import type { MenuItemDef } from '@nexus/ui/components'
import type { PreferencesColumnSpec, PreferencesValue } from '@nexus/ui/patterns'
import { actionsColumn, type ColDef, type ICellRendererParams, type RowVerbs } from '@nexus/ui/grid'
import { ABOVE_VALUE_WORDS } from '@nexus/factory-domain/sales/returns/amounts'
import type { Locale } from '../../i18n/locales'
import { typedShown } from '../../i18n/typed-decimal'
import { MediaStrip } from '../../i18n/ds-parts'
import type { Translate } from '../../i18n/messages'
import {
  AMOUNT_MAX,
  OPTIONAL_COLUMNS,
  amountDraft,
  amountText,
  amountTyped,
  diffText,
  ownColumn,
  piecesOf,
  sameOf,
  sameOfRows,
  say,
  creditedApart,
  factoryOf,
  sumOf,
  takeOf,
  theirColumn,
  type ColumnId,
  type Door,
  type ReasonOption,
  type RowChange,
  type Same,
  type SheetCase,
  type SheetLine,
  type SheetPhoto,
  type SheetRow,
  type Wish,
} from '../model'
import { unclearWords } from '../words'
import { DropPhotos } from './DropPhotos'
import { sized } from '../../size'

/**
 * s4 (N28) — the RETURNS SHEET's cells: the pinned case column (chevron, P / C, the case's photo, its number as a door, "Row 1 of 3"), the
 * row's item (an order line or a free row), its wish, its photos (DS MediaStrip, first = main, "+N"), where it is, the office band, the
 * MONEY band in session 2's words (Your / Brand amount · Same? · Factory amount; "✓ same", "≠ −40.00" = factory − brand, "✓ agreed",
 * "— no brand amount"), and the act column (the design system's actionsColumn: ✓ and ⋯). They draw what the grid's context says; they
 * fetch nothing. What a typed cell means (`typedOf`) and why one is held (`heldOf`) is here too: the grid and the phone cards ask the same.
 */

/** A case by name: the portal's own number stands alone in the read ("#7"), so its word goes before it ("Case #7", "Claim #3"). */
export const caseNameOf = (item: Pick<SheetCase, 'kind' | 'number'>, t: Translate): string => (item.number.startsWith('#') && item.kind !== 'REPAIR' ? t(`id.named.${item.kind}`, { number: item.number }) : item.number)

export interface CellContext {
  readonly door: Door
  readonly locale: Locale
  readonly t: Translate
  readonly shut: ReadonlySet<string>
  /** The cases the totals row adds up: the ticked ones, else every case on the sheet. */
  readonly totals: { readonly cases: readonly SheetCase[]; readonly selected: boolean }
  readonly onToggle: (key: string) => void
  /** Opens "The two amounts differ" on the row. */
  readonly onAmounts: (item: SheetCase, line: SheetLine) => void
  /** Opens the big view of a row's photos (a case's own photos: no line); absent: the photos are a picture only. */
  readonly onPhotos?: OpenPhotos
  /** The page's small mark beside a case's number (the person's new messages); null: nothing. */
  readonly caseMark?: (item: SheetCase) => ReactNode
}

/** Opens a row's photos (a case's own: no line) on the photo at `index`; `dropped`: photos dropped on its cell, they go up at once. */
export type OpenPhotos = (item: SheetCase, line: SheetLine | null, index: number, dropped?: readonly File[]) => void

type CellParams = ICellRendererParams<SheetRow, unknown, CellContext>
type Say = Pick<CellContext, 'door' | 'locale' | 't'>

const muted = (words: ReactNode) => <span className="fw-prs-muted">{words}</span>
const dash = () => muted('—')

// ---- a row in words -------------------------------------------------------------------------------------------------------------

/** "Touring jacket · 52", or a free row's own words. */
export const lineWords = (line: SheetLine): string => (line.free ? line.item.description : [line.item.description, sized(line.item.size)].filter(Boolean).join(' · '))

/** "Your order 13 · Touring jacket · TJ-01 · Black · 52": every part the row has. */
export const lineFullWords = (line: SheetLine, locale: Locale): string =>
  line.free ? line.item.description : [line.item.order ? say(line.item.order.label, locale) : null, line.item.description, line.item.style, line.item.colourway, sized(line.item.size)].filter(Boolean).join(' · ')

export const wishWordsOf = (wish: Wish | null, t: Translate): string => t(`wish.${wish ?? 'none'}`)

// ---- who may type where, and what a typed cell means ------------------------------------------------------------------------------

export type EditKind = 'words' | 'pieces' | 'reason' | 'wish' | 'amount'

/** What typing in this cell changes; null: the cell holds no field of the row (the status, the other side's amount …). */
export function editKindOf(door: Door, column: ColumnId, item: SheetCase, line: SheetLine): EditKind | null {
  if (item.readOnly) return null
  if (column === 'item') return line.free ? 'words' : null
  if (column === 'pieces' || column === 'reason' || column === 'wish') return column
  return column === ownColumn(door) && line.money !== null ? 'amount' : null
}

/** Why a cell that holds a field may not be typed now, in words; null: it may, or it holds no field. */
export function heldOf(door: Door, locale: Locale, column: ColumnId, item: SheetCase, line: SheetLine): string | null {
  const kind = editKindOf(door, column, item, line)
  if (kind === null) return null
  const held = kind === 'amount' ? line.may.amount : line.may.change
  return held === null ? null : say(held, locale)
}

export const mayType = (door: Door, column: ColumnId, row: SheetRow | undefined): boolean => {
  if (!row || row.kind !== 'C') return false
  const kind = editKindOf(door, column, row.item, row.line)
  return kind !== null && (kind === 'amount' ? row.line.may.amount : row.line.may.change) === null
}

export const aboveValueWords = (line: SheetLine, { t, locale }: Pick<Say, 't' | 'locale'>): string | null => {
  const money = line.money
  if (!money?.aboveValue) return null
  return money.lineValue === null ? say(ABOVE_VALUE_WORDS, locale) : `${say(ABOVE_VALUE_WORDS, locale)} ${t('amount.worth', { amount: amountText(money.lineValue, money.currency, locale) })}`
}

/** What a cell says about itself (why it is held, whose amount it is, an amount above the row's value): its tip, and the foot on focus. */
export function cellSaysOf(ctx: Say, column: ColumnId, row: SheetRow | undefined): string | null {
  if (!row || row.kind !== 'C' || row.item.readOnly) return null
  const held = column === 'photos' ? row.line.may.photos && say(row.line.may.photos, ctx.locale) : heldOf(ctx.door, ctx.locale, column, row.item, row.line)
  const theirs = column === theirColumn(ctx.door) && row.line.money !== null ? ctx.t(`amount.theirs.${ctx.door}`) : null
  const above = column === ownColumn(ctx.door) ? aboveValueWords(row.line, ctx) : null
  return [held, theirs, above].filter(Boolean).join('\n\n') || null
}

/** The cell's tip on hover: what it says about itself first, then the words a narrow cell may cut. */
export function cellTipOf(ctx: Say, column: ColumnId, row: SheetRow | undefined): string | undefined {
  if (!row || row.kind === 'T') return undefined
  const { locale } = ctx
  const whole =
    column === 'next' && row.kind === 'P'
      ? row.item.next && say(row.item.next.words, locale)
      : column === 'customer' && row.kind === 'P'
        ? row.item.customer?.name
        : row.kind === 'C' && column === 'item'
          ? lineFullWords(row.line, locale)
          : row.kind === 'C' && column === 'reason'
            ? row.line.reasonNote
            : row.kind === 'C' && column === 'decision'
              ? row.line.decision && say(row.line.decision, locale)
              : null
  return [cellSaysOf(ctx, column, row), whole].filter(Boolean).join('\n\n') || undefined
}

/** The limits a typed cell keeps (the server's RETURN_LIMITS). */
const WORDS_MAX = 300
export const NOTE_MAX = 500

export type Typed =
  | { readonly kind: 'none' }
  | { readonly kind: 'refused'; readonly words: string }
  | { readonly kind: 'change'; readonly change: RowChange }
  | { readonly kind: 'amount'; readonly amount: number | null }
  /** A reason that needs its note first ("say what is wrong"). */
  | { readonly kind: 'note'; readonly reason: ReasonOption }

/** The head of a column: two of them are said from the reader's side. */
export const headWords = (door: Door, id: ColumnId, t: Translate): string => (id === 'wish' || id === 'brand' ? t(`col.${id}.${door}`) : t(`col.${id}`))

/** What a typed field says as its editor opens with it ('' = nothing). */
export function draftOf(kind: EditKind, line: SheetLine, door: Door): string {
  if (kind === 'words') return line.item.description
  if (kind === 'pieces') return String(line.pieces)
  if (kind === 'reason') return line.reason.code
  return kind === 'wish' ? (line.wish.code ?? '') : amountDraft(line.money?.[ownColumn(door)] ?? null)
}

/** The same as its person reads and types it. For showing only: what is compared stays `draftOf`. */
export const draftSeen = (kind: EditKind, line: SheetLine, door: Door, locale: Locale): string => (kind === 'amount' ? typedShown(draftOf(kind, line, door), locale) : draftOf(kind, line, door))

/** A row's reason with its words: both are one answer, and either may be changed by somebody else. */
export const reasonSays = (code: string, note: string | null): string => `${code}\n${(note ?? '').trim()}`

/** What a cell says, to know whether somebody else changed it: a reason with its words. */
export const cellSays = (kind: EditKind, line: SheetLine, door: Door): string => (kind === 'reason' ? reasonSays(line.reason.code, line.reasonNote) : draftOf(kind, line, door))

/** The same in words, for the sentence that says what somebody else wrote there. */
export function draftWords(kind: EditKind, line: SheetLine, { door, t, locale }: Say): string {
  if (kind === 'reason') return [say(line.reason.words, locale), ...(line.reasonNote ? [line.reasonNote] : [])].join(': ')
  if (kind === 'wish') return wishWordsOf(line.wish.code, t)
  const amount = line.money?.[ownColumn(door)] ?? null
  return kind === 'amount' && line.money && amount !== null ? amountText(amount, line.money.currency, locale) : draftOf(kind, line, door)
}

/** What a typed cell means: nothing new, a refusal in words (the text stays typed), or the ONE write. */
export function typedOf(kind: EditKind, line: SheetLine, raw: string, reasons: readonly ReasonOption[], { door, t, locale }: Say): Typed {
  const text = raw.trim()
  switch (kind) {
    case 'words':
      if (text === line.item.description.trim()) return { kind: 'none' }
      return text === '' || text.length > WORDS_MAX ? { kind: 'refused', words: t('refused.words') } : { kind: 'change', change: { words: text } }
    case 'pieces': {
      const pieces = /^\d{1,6}$/.test(text) ? Number(text) : 0
      if (pieces < 1) return { kind: 'refused', words: t('refused.pieces') }
      return pieces === line.pieces ? { kind: 'none' } : { kind: 'change', change: { pieces } }
    }
    case 'reason': {
      if (text === '' || text === line.reason.code) return { kind: 'none' }
      const reason = reasons.find((option) => option.code === text)
      return reason?.needsNote ? { kind: 'note', reason } : { kind: 'change', change: { reason: { code: text, note: null } } }
    }
    case 'wish': {
      const wish = text === '' ? null : (text as Wish)
      return wish === line.wish.code ? { kind: 'none' } : { kind: 'change', change: { wish } }
    }
    case 'amount': {
      if (line.money === null) return { kind: 'none' }
      const typed = amountTyped(raw)
      if (typed.kind === 'bad') return { kind: 'refused', words: t('refused.amount') }
      if (typed.kind === 'unclear') return { kind: 'refused', words: unclearWords(typed, door, locale) }
      if (typed.kind === 'big') return { kind: 'refused', words: t('refused.big', { amount: amountText(AMOUNT_MAX, line.money.currency, locale) }) }
      const amount = typed.kind === 'empty' ? null : typed.minor
      return amount === line.money[ownColumn(door)] ? { kind: 'none' } : { kind: 'amount', amount }
    }
  }
}

// ---- the pinned case column -------------------------------------------------------------------------------------------------------

export const CaseCell = memo(function CaseCell(params: CellParams) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t } = ctx
  if (row.kind === 'T') {
    return (
      <span className="fw-prs-id fw-prs-id-total">
        <BarChart3 size={14} aria-hidden />
        <span>{t('totals.head')}</span>
      </span>
    )
  }
  const item = row.item
  if (row.kind === 'P') {
    const shut = ctx.shut.has(item.key)
    return (
      <span className="fw-prs-id fw-prs-id-order fw-rgr-id">
        {item.readOnly || item.lines.length === 0 ? (
          <span className="fw-prs-chev fw-rgr-nochev" aria-hidden />
        ) : (
          <button type="button" className="fw-prs-chev" onClick={() => ctx.onToggle(item.key)} aria-expanded={!shut} aria-label={t(shut ? 'id.show' : 'id.hide')}>
            {shut ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          </button>
        )}
        <span className="fw-prs-badge">P</span>
        <StoreThumbnail key={item.pictureUrl} src={item.pictureUrl} alt="" hoverPreview={false} icon={item.kind === 'REPAIR' ? Wrench : undefined} />
        <Link href={item.href} className="fw-prs-door fw-prs-strong" data-case={item.key} title={`${caseNameOf(item, ctx.t)} · ${t(item.readOnly ? 'id.openPage' : 'id.open')}`}>
          {caseNameOf(item, ctx.t)}
        </Link>
        {ctx.caseMark?.(item)}
      </span>
    )
  }
  return (
    <span className="fw-prs-id fw-prs-id-line">
      <span className="fw-prs-badge is-line">C</span>
      {muted(t('id.row', { place: row.line.place, count: item.lines.length }))}
    </span>
  )
})

// ---- the data columns ---------------------------------------------------------------------------------------------------------------

export const ValueCell = memo(function ValueCell(params: CellParams & { readonly sheetColumn: ColumnId }) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  if (row.kind === 'T') return <TotalsCell column={params.sheetColumn} ctx={ctx} />
  if (row.kind === 'P') return <CaseValue column={params.sheetColumn} item={row.item} ctx={ctx} />
  return <LineValue column={params.sheetColumn} item={row.item} line={row.line} ctx={ctx} />
})

function CaseValue({ column, item, ctx }: { column: ColumnId; item: SheetCase; ctx: CellContext }) {
  const { locale, door, t } = ctx
  switch (column) {
    case 'customer':
      return item.customer ? (
        <span className="fw-rgr-two">
          <span className="fw-prs-ell">{item.customer.name}</span>
          <span className="fw-rgr-sub">
            <span className="fw-prs-code">{item.customer.code}</span>
            {item.channel === 'PORTAL' || item.channel === 'LINK' ? `· ${t(`channel.${item.channel}`)}` : null}
          </span>
        </span>
      ) : (
        dash()
      )
    case 'item': {
      if (item.readOnly)
        return (
          <span className="fw-rgr-two">
            <span className="fw-prs-ell">{t(item.kind === 'REPAIR' ? 'item.repair' : 'item.claim')}</span>
            <span className="fw-rgr-sub">{t('item.ownPage')}</span>
          </span>
        )
      const rows = t('toolbar.rows', { count: item.lines.length })
      return (
        <span className="fw-rgr-two">
          <span className="fw-prs-ell">
            {item.yourRef ? (
              <>
                <span className="fw-prs-muted">{t(`item.yourRef.${door}`)}</span> <span className="fw-prs-code">{item.yourRef}</span>
              </>
            ) : (
              rows
            )}
          </span>
          <span className="fw-rgr-sub">
            {item.yourRef ? rows : null}
            {door === 'office' && item.note ? (
              <Tooltip portal label={t('item.noteTip', { note: item.note })}>
                <span className="fw-rgr-note" tabIndex={0}>
                  <MessageSquareQuote size={12} aria-hidden /> {t('item.note')}
                </span>
              </Tooltip>
            ) : null}
          </span>
        </span>
      )
    }
    case 'pieces':
      return piecesOf(item.lines) === 0 ? null : <b className="fw-prs-num">{piecesOf(item.lines)}</b>
    case 'reason':
      // A read-only group draws no rows of its own: its one line's reason stands here.
      return item.readOnly && item.lines[0] ? <span className="fw-rgr-clamp">{say(item.lines[0].reason.words, locale)}</span> : null
    case 'wish':
      return item.wish ? <span className="fw-rgr-clamp fw-prs-muted">{say(item.wish, locale)}</span> : null
    case 'photos':
      return item.photos.length > 0 ? <Photos photos={item.photos} label={caseNameOf(item, ctx.t)} limit={1} onOpen={ctx.onPhotos ? () => ctx.onPhotos?.(item, null, 0) : undefined} openWords={caseNameOf(item, ctx.t)} /> : null
    case 'status':
      return (
        <span className="fw-rgr-statusline">
          <Pill tone={item.status.tone} className="fw-rgr-status">
            {say(item.status.words, locale)}
          </Pill>
          {item.late ? <Clock size={13} className="fw-rgr-late" role="img" aria-label={t('late')} /> : null}
        </span>
      )
    case 'next':
      return item.next ? (
        <span className="fw-rgr-clamp">
          {item.next.yours ? <b className="fw-rgr-yours">{t(`next.yours.${door}`)} </b> : null}
          {say(item.next.words, locale)}
        </span>
      ) : (
        dash()
      )
    case 'brand':
    case 'factory':
      return item.readOnly ? null : <SumValue lines={item.lines} side={column} locale={locale} empty={dash()} />
    case 'same':
      return item.readOnly ? null : <SameOfMany lines={item.lines} ctx={ctx} empty={dash()} />
    case 'owner':
      return item.owner ? <span className="fw-prs-ell">{item.owner}</span> : dash()
    default:
      return null
  }
}

function LineValue({ column, item, line, ctx }: { column: ColumnId; item: SheetCase; line: SheetLine; ctx: CellContext }) {
  const { locale, t } = ctx
  const money = line.money
  switch (column) {
    case 'item':
      if (line.free)
        return (
          <span className="fw-rgr-clamp">
            <span className="fw-rgr-free">{t('item.free')}</span> {line.item.description}
          </span>
        )
      return (
        <span className="fw-rgr-two">
          <span className="fw-prs-ell">
            {line.item.description}
            {line.item.size ? <span className="fw-prs-muted"> · {sized(line.item.size)}</span> : null}
          </span>
          <span className="fw-rgr-sub">{line.item.order ? say(line.item.order.label, locale) : null}</span>
        </span>
      )
    case 'pieces':
      return <span className="fw-prs-num">{line.pieces}</span>
    case 'reason':
      return line.reasonNote ? (
        <span className="fw-rgr-two">
          <span className="fw-prs-ell">{say(line.reason.words, locale)}</span>
          <span className="fw-rgr-sub">
            <span className="fw-prs-ell">{line.reasonNote}</span>
          </span>
        </span>
      ) : (
        <span className="fw-rgr-clamp">{say(line.reason.words, locale)}</span>
      )
    case 'wish':
      return <span className={line.wish.code === null || line.wish.code === 'NOTICE_ONLY' ? 'fw-rgr-clamp fw-prs-muted' : 'fw-rgr-clamp'}>{say(line.wish.words, locale)}</span>
    case 'photos':
      return <RowPhotos item={item} line={line} limit={1} t={t} onPhotos={ctx.onPhotos} />
    case 'status': {
      // The row's own state only when it says more than its case's.
      const state = say(line.state, locale)
      return state && state !== say(item.status.words, locale) ? <span className="fw-rgr-clamp fw-prs-muted">{state}</span> : null
    }
    case 'brand':
    case 'factory':
      return money === null || item.readOnly ? null : <AmountValue side={column} line={line} ctx={ctx} />
    case 'same':
      return money === null || item.readOnly ? null : <SameValue same={sameOf(money)} ctx={ctx} onOpen={money.match === 'NONE' ? undefined : () => ctx.onAmounts(item, line)} />
    case 'received':
      return line.received === null ? dash() : <span className="fw-prs-ell">{t('received', { received: line.received, pieces: line.pieces })}</span>
    case 'decision':
      return line.decision ? <span className="fw-rgr-clamp">{say(line.decision, locale)}</span> : dash()
    default:
      return null
  }
}

/** A row's Photos, the sheet's cell and the phone's card: its photos, or "Add" while it has none and may have one; photos dropped here go up. */
export function RowPhotos({ item, line, limit, t, onPhotos }: { item: SheetCase; line: SheetLine; limit: number; t: Translate; onPhotos: OpenPhotos | undefined }) {
  const free = onPhotos !== undefined && item.kind === 'RETURN' && line.may.photos === null
  if (line.photos.length === 0 && !free) return null
  return (
    <DropPhotos free={free} onFiles={(files) => onPhotos?.(item, line, 0, files)}>
      {line.photos.length > 0 ? (
        <Photos photos={line.photos} label={t('photos.name', { place: line.place })} limit={limit} onOpen={onPhotos ? () => onPhotos(item, line, 0) : undefined} openWords={t('photos.open', { place: line.place })} />
      ) : (
        <Button size="sm" variant="ghost" aria-label={t('photos.addTo', { place: line.place })} onClick={() => onPhotos?.(item, line, 0)}>
          <Plus size={14} aria-hidden /> {t('photos.add')}
        </Button>
      )}
    </DropPhotos>
  )
}

/** A row's photos: the first (main) and "+N"; a press opens the big view where the page has one. */
export function Photos({ photos, label, limit, onOpen, openWords }: { photos: readonly SheetPhoto[]; label: string; limit: number; onOpen?: () => void; openWords: string }) {
  // A new address after a failed one: the strip is drawn again (its picture keeps "failed" otherwise).
  const strip = <MediaStrip key={photos.map((photo) => photo.url ?? '').join('|')} items={photos.map((photo) => ({ id: photo.id, type: 'IMAGE', preview: photo.url }))} label={label} limit={limit} />
  return (
    <span className="fw-rgr-photos">
      {onOpen ? (
        <button type="button" className="fw-rgr-photobtn" aria-label={openWords} title={openWords} onClick={onOpen}>
          {strip}
        </button>
      ) : (
        strip
      )}
    </span>
  )
}

/** One amount of a row: the other side's with its lock; this side's, or that none is there yet; above the row's value: a warning mark. */
export function AmountValue({ side, line, ctx }: { side: 'brand' | 'factory'; line: SheetLine; ctx: Say }) {
  const { door, locale, t } = ctx
  const money = line.money
  if (money === null) return null
  const amount = side === 'factory' ? factoryOf(money) : money.brand
  const note = side === 'factory' && money.factory === null && money.creditNote ? t('amount.creditNote', { number: money.creditNote }) : undefined
  const own = side === ownColumn(door)
  const above = own ? aboveValueWords(line, ctx) : null
  const apart = side === 'factory' ? creditedApart(money) : null
  const value = (
    <span className="fw-prs-fprice">
      {above ? <CircleAlert size={13} className="fw-rgr-above" role="img" aria-label={above} /> : null}
      {own ? null : <Lock size={12} aria-hidden className="fw-prs-lockmark" />}
      {amount !== null ? <span className="fw-prs-num" title={note}>{amountText(amount, money.currency, locale)}</span> : side === 'factory' ? muted(t(own ? 'amount.set' : 'amount.follow')) : dash()}
    </span>
  )
  // The note that is out gives another sum than the factory's amount: both are said.
  return apart === null ? (
    value
  ) : (
    <span className="fw-rgr-apart">
      {value}
      <span className="fw-prs-muted">{t('amount.noteGives', { amount: amountText(apart, money.currency, locale) })}</span>
    </span>
  )
}

function SumValue({ lines, side, locale, empty }: { lines: readonly SheetLine[]; side: 'brand' | 'factory'; locale: Locale; empty: ReactNode }) {
  const sum = sumOf(lines)
  const amount = sum?.[side] ?? null
  return sum === null || amount === null ? empty : <b className="fw-prs-num">{amountText(amount, sum.currency, locale)}</b>
}

/** Same? of many rows. Rows in different currencies have no sum, so their difference is said as "≠ 2 of 5", never an added-up number. */
function SameOfMany({ lines, ctx, empty }: { lines: readonly SheetLine[]; ctx: CellContext; empty: ReactNode }) {
  const { t, locale } = ctx
  const same = sameOfRows(lines)
  if (same.kind === 'none') return empty
  if (same.kind !== 'differs') return <SameValue same={same} ctx={ctx} />
  return (
    <Pill tone="warning" className="fw-rgr-same" title={t('same.rowsDiffer', { rows: same.rows, of: same.of })}>
      {sumOf(lines) === null ? t('same.some', { rows: same.rows, of: same.of }) : t('same.differs', { diff: diffText(same.diff, locale) })}
    </Pill>
  )
}

/**
 * Same? in session 2's words: "✓ same" · "≠ −40.00" · "✓ agreed" · "— no brand amount" / "— no factory amount" · "—". With `onOpen` the ≠ and
 * the agreed pill are buttons that open the two amounts (an agreed one offers "Take it back" there).
 */
export function SameValue({ same, ctx, onOpen }: { same: Same; ctx: Say; onOpen?: () => void }) {
  const { t, locale } = ctx
  switch (same.kind) {
    case 'same':
      return (
        <Pill tone="success" icon={<Check size={11} aria-hidden />} className="fw-rgr-same">
          {t('same.same')}
        </Pill>
      )
    case 'agreed': {
      const pill = (
        <Pill tone="success" icon={<Check size={11} aria-hidden />} className="fw-rgr-same">
          {t('same.agreed')}
        </Pill>
      )
      return onOpen ? (
        <button type="button" className="fw-rgr-same-btn" title={t('same.openAgreed')} aria-label={t('same.openAgreed')} onClick={onOpen}>
          {pill}
        </button>
      ) : (
        pill
      )
    }
    case 'differs': {
      const diff = diffText(same.diff, locale)
      const pill = (
        <Pill tone="warning" className="fw-rgr-same">
          {t('same.differs', { diff })}
        </Pill>
      )
      return onOpen ? (
        <button type="button" className="fw-rgr-same-btn" title={t('same.open')} aria-label={t('same.openDiffers', { diff })} onClick={onOpen}>
          {pill}
        </button>
      ) : (
        pill
      )
    }
    case 'noBrand':
      return <span className="fw-rgr-clamp fw-prs-muted">{t('same.noBrand')}</span>
    case 'noFactory':
      return <span className="fw-rgr-clamp fw-prs-muted">{t('same.noFactory')}</span>
    case 'none':
      return dash()
  }
}

function TotalsCell({ column, ctx }: { column: ColumnId; ctx: CellContext }) {
  const { t, locale, totals } = ctx
  // A claim and a repair are looked at here, never counted: the pieces, the money and Same? are of the same rows.
  const lines = totals.cases.filter((item) => !item.readOnly).flatMap((item) => item.lines)
  switch (column) {
    case 'item':
      return <span className="fw-prs-strong">{t(totals.selected ? 'totals.selected' : 'totals.all', { count: totals.cases.length })}</span>
    case 'pieces':
      return piecesOf(lines) === 0 ? null : <b className="fw-prs-num">{piecesOf(lines)}</b>
    case 'brand':
    case 'factory':
      return <SumValue lines={lines} side={column} locale={locale} empty={null} />
    case 'same':
      return <SameOfMany lines={lines} ctx={ctx} empty={null} />
    default:
      return null
  }
}

// ---- the act column: ✓ take the other side's amount, then ⋯ ------------------------------------------------------------------------

/** What a row's acts need when they are drawn, and what they call. */
export interface RowHands extends Say {
  readonly onTake: (item: SheetCase, line: SheetLine, amount: number) => void
  readonly onAmounts: (item: SheetCase, line: SheetLine) => void
  readonly onTakeOut: (item: SheetCase, line: SheetLine) => void
  readonly onPutBack: (item: SheetCase, line: SheetLine) => void
  readonly onNote: (item: SheetCase, line: SheetLine) => void
  readonly onPhotos: OpenPhotos
  /** The page's own acts of a case, after Open (its messages; the office's Mark received, Close …). */
  readonly caseItems?: (item: SheetCase) => readonly MenuItemDef[]
}

export const takeWords = ({ t, door, locale }: Say, line: SheetLine, amount: number): string => t(`act.take.${door}`, { amount: amountText(amount, line.money?.currency ?? null, locale) })

/**
 * The ⋯ of a case or a row — the grid's and the phone card's, the same acts: Open the case; a row's See the amounts, Take it back… (both open
 * the two amounts), Change the note…, Take out…; a case's rows taken out, each "Put back: …". A held act stays in the menu and says why.
 */
export function rowItemsOf(hands: RowHands, row: SheetRow): MenuItemDef[] {
  const { t, locale } = hands
  if (row.kind === 'T') return []
  const { item } = row
  const open: MenuItemDef = { id: 'open', label: t(item.readOnly ? 'id.openPage' : 'id.open'), icon: <FolderOpen size={14} aria-hidden />, href: item.href }
  if (row.kind === 'P')
    return [
      open,
      ...(item.kind === 'RETURN' ? [{ id: 'photos', label: t('photos.whole'), icon: <Images size={14} aria-hidden />, onSelect: () => hands.onPhotos(item, null, 0) } satisfies MenuItemDef] : []),
      ...(hands.caseItems?.(item) ?? []),
      ...item.out.map((line): MenuItemDef => {
        const held = line.may.putBack
        return { id: `back:${line.id}`, label: t('act.putBack', { words: lineWords(line) }), icon: <Undo2 size={14} aria-hidden />, ...(held ? { disabled: true, description: say(held, locale) } : { onSelect: () => hands.onPutBack(item, line) }) }
      }),
    ]
  const { line } = row
  const money = line.money
  const held = line.may.takeOut
  return [
    open,
    ...(money !== null && (money.brand !== null || money.factory !== null) ? [{ id: 'see', label: t('act.see'), icon: <Banknote size={14} aria-hidden />, onSelect: () => hands.onAmounts(item, line) } satisfies MenuItemDef] : []),
    ...(money?.match === 'AGREED' && line.may.amount === null ? [{ id: 'takeBack', label: t('act.takeBack'), icon: <Undo2 size={14} aria-hidden />, onSelect: () => hands.onAmounts(item, line) } satisfies MenuItemDef] : []),
    ...(line.reasonNote !== null && line.may.change === null ? [{ id: 'note', label: t('act.note'), icon: <NotebookPen size={14} aria-hidden />, onSelect: () => hands.onNote(item, line) } satisfies MenuItemDef] : []),
    { id: 'takeOut', label: t('act.takeOut'), icon: <CircleMinus size={14} aria-hidden />, ...(held ? { disabled: true, description: say(held, locale) } : { onSelect: () => hands.onTakeOut(item, line) }) },
  ]
}

/**
 * The act column (N12): the design system's actionsColumn — last, pinned right, as wide as its buttons. `handsOf` is read when a row draws, so
 * the sheet's columns do not rebuild for a new language or a new act.
 */
export function actColumnOf(handsOf: () => RowHands): ColDef<SheetRow> {
  return actionsColumn<SheetRow>({
    primary: (row): RowVerbs<SheetRow> => {
      if (row.kind !== 'C' || row.item.readOnly) return []
      const hands = handsOf()
      const { item, line } = row
      const amount = takeOf(hands.door, line)
      if (amount === null) return []
      const words = takeWords(hands, line, amount)
      return [
        {
          id: 'take',
          label: (
            <span className="fw-rgr-take" title={words}>
              <Check size={15} aria-hidden />
            </span>
          ),
          ariaLabel: () => words,
          onClick: () => hands.onTake(item, line, amount),
        },
      ]
    },
    items: (row) => rowItemsOf(handsOf(), row),
    menuLabel: (row) => (row.kind === 'C' ? handsOf().t('act.moreRow', { place: row.line.place }) : row.kind === 'P' ? handsOf().t('act.moreCase', { number: caseNameOf(row.item, handsOf().t) }) : ''),
  })
}

// ---- Customise: the design system's ONE dialog (PreferencesModal), as the orders sheet uses it -------------------------------------------

/**
 * The columns as the dialog lists them: the case and the money are the grid's own pinned ends (locked), the item and the status are always
 * shown, every other one (`OPTIONAL_COLUMNS`) may be hidden.
 */
export const columnChoicesOf = (columns: readonly ColumnId[], nameOf: (column: ColumnId) => string): PreferencesColumnSpec[] =>
  columns.map((column) => ({
    key: column,
    label: nameOf(column),
    ...(column === 'case' ? { locked: true } : column === 'brand' || column === 'same' || column === 'factory' ? { locked: true, lockSide: 'right' as const } : OPTIONAL_COLUMNS.includes(column) ? {} : { alwaysShown: true }),
  }))

/** The dialog's value for the columns shown now. */
export const preferencesOf = (columns: readonly ColumnId[], hidden: ReadonlySet<ColumnId>): PreferencesValue => ({
  visibleColumns: columns.filter((column) => !hidden.has(column)),
  columnOrder: [...columns],
  stickyFirstColumn: false,
  stickyLastColumn: false,
  pageSize: 0,
  sortBy: '',
  sortDir: 'asc',
})

/** What the dialog's answer changes: each optional column newly shown or hidden (the order on the sheet is the bands' own). */
export const columnChangesOf = (next: Pick<PreferencesValue, 'visibleColumns'>, columns: readonly ColumnId[], hidden: ReadonlySet<ColumnId>): { readonly column: ColumnId; readonly shown: boolean }[] =>
  columns.flatMap((column) => {
    const shown = next.visibleColumns.includes(column)
    return OPTIONAL_COLUMNS.includes(column) && shown === hidden.has(column) ? [{ column, shown }] : []
  })
