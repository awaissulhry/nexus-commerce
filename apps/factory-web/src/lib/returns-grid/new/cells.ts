import type { Locale } from '../../i18n/locales'
import type { Translate } from '../../i18n/messages'
import { plainWords } from '../../lines-grid/choices'
import type { GridListOption, RowCells, RowResult, RowWrite } from '../../lines-grid/model'
import { plainNumber } from '../../lines-grid/numbers'
import { AMOUNT_MAX, WISHES, amountText, amountTyped, say, type Door, type ReasonOption, type Wish } from '../model'
import { unclearWords } from '../words'
import { NEW_LIMITS, blankRow, changedRow, comesOver, refusalOfChange, standsIn, withRow, type CellChange, type DeliveredItem, type DraftItem, type DraftRow, type ReturnDraft } from './model'
import { sized } from '../../size'

/**
 * s4 (N29) — the rows of "New return or claim" on session 2's lines grid, the pure part: what each list offers (the delivered items, the
 * sizes of one, the reasons, the wishes) and what a typed, picked or pasted cell does to the draft. The grid writes whole rows: a row with one
 * refused cell keeps all its typed cells in the grid until they are right, the other rows go. Nothing is sent from here.
 */

/** The grid's columns in their order; the draft's own cells (`NewColumn`) have the same names. */
export type LineColumn = 'item' | 'size' | 'reason' | 'wish' | 'note' | 'pieces' | 'photos' | 'amount'

export interface CellHost {
  readonly door: Door
  readonly t: Translate
  readonly locale: Locale
  readonly items: readonly DeliveredItem[]
  readonly reasons: readonly ReasonOption[] | null
}

/** "Let us decide": the draft holds it as no wish. */
export const NO_WISH = 'NONE'

export const itemWords = (item: DraftItem): string => (item.kind === 'FREE' ? item.words : [item.item.description, sized(item.item.size)].filter(Boolean).join(' · '))

/** One delivered piece in its sizes: the same words of the same order. */
const samePiece = (one: DeliveredItem, other: DeliveredItem): boolean => one.description === other.description && (one.order?.id ?? null) === (other.order?.id ?? null)
const sold = (item: DeliveredItem): DraftItem => ({ kind: 'SOLD', item })

// ---- the lists ---------------------------------------------------------------------------------------------------------------------------

/** How much of a delivered item may still come back, and the row that has some of it already. */
export function leftWords(t: Translate, item: DeliveredItem, rows: readonly DraftRow[], rowKey: string | null): string {
  const { takenBy, left } = standsIn(item, rows, rowKey)
  if (item.canReturn < 1) return t('new.pick.asked')
  if (takenBy === null) return t('new.pick.left', { count: left })
  return left < 1 ? t('new.pick.inRow', { row: takenBy }) : `${t('new.pick.left', { count: left })} · ${t('new.pick.inRow', { row: takenBy })}`
}

/** What was delivered, each with its order and how much may come back; one that cannot be picked says why, and the pick says it again. */
export function itemOptions(rows: readonly DraftRow[], rowKey: string | null, { door, t, locale, items }: CellHost): GridListOption[] {
  return items.map((item) => {
    const over = item.canReturn > 0 && comesOver(rows, rowKey ?? '', item)
    const left = over ? t('new.pick.fromRow', { row: standsIn(item, rows, rowKey).takenBy ?? 1 }) : leftWords(t, item, rows, rowKey)
    return {
      value: item.key,
      label: itemWords(sold(item)),
      group: t(`new.cell.delivered.${door}`),
      sub: [item.order ? say(item.order.label, locale) : null, left].filter(Boolean).join(' · '),
      searchText: [item.description, item.size, sized(item.size)].filter(Boolean).join(' '),
      ...(item.warning ? { note: t(`new.pick.late.${door}`) } : {}),
    }
  })
}

/** The delivered sizes of a row's item (its own first in the read's order); a free row has none: its words say the size. */
export function sizeOptions(row: DraftRow | null, items: readonly DeliveredItem[]): GridListOption[] {
  const held = row?.item?.kind === 'SOLD' ? row.item.item : null
  return held === null ? [] : items.filter((item) => item.size !== null && samePiece(item, held)).map((item) => ({ value: item.key, label: sized(item.size)! }))
}

export const reasonOptions = ({ reasons, locale }: CellHost): GridListOption[] => (reasons ?? []).map((reason) => ({ value: reason.code, label: say(reason.words, locale) }))
export const wishOptions = ({ t }: CellHost): GridListOption[] => [...WISHES.map((wish) => ({ value: wish, label: t(`wish.${wish}`) })), { value: NO_WISH, label: t('wish.none') }]

export function reasonWords(row: DraftRow | null, { reasons, locale }: CellHost): string {
  if (!row?.reason) return ''
  const found = reasons?.find((reason) => reason.code === row.reason)
  return found ? say(found.words, locale) : row.reason
}
/** The reason asks for a note and there is none yet. */
export const noteMissing = (row: DraftRow | null, reasons: readonly ReasonOption[] | null): boolean => !!row && row.note.trim() === '' && !!reasons?.find((reason) => reason.code === row.reason)?.needsNote

// ---- a written row -----------------------------------------------------------------------------------------------------------------------

interface Refused {
  readonly cell: LineColumn
  readonly words: string
}

/** The item a row's Item and Size cells name together; `undefined`: they change nothing. */
function itemOf(row: DraftRow, cells: RowCells, { items, t }: CellHost): DraftItem | null | undefined | Refused {
  const { item: typed, size } = cells
  const sizeWords = size?.kind === 'words' ? plainWords(size.text) : null
  if (typed?.kind === 'clear') return null
  if (typed?.kind === 'words') {
    if (size?.kind !== 'words') return { kind: 'FREE', words: typed.text }
    // Pasted beside its size: the delivered item of that name and size, else the person's own words with the size in them.
    const named = items.filter((item) => plainWords(item.description) === plainWords(typed.text) && plainWords(item.size ?? '') === sizeWords)
    if (named.length > 1) return { cell: 'item', words: t('new.refused.which', { count: named.length }) }
    return named[0] ? sold(named[0]) : { kind: 'FREE', words: `${typed.text.trim()}, ${size.text.trim()}` }
  }
  const held = row.item?.kind === 'SOLD' ? row.item.item : null
  const picked = typed?.kind === 'pick' ? (items.find((item) => item.key === typed.value) ?? (held?.key === typed.value ? held : null)) : held
  if (typed?.kind === 'pick' && picked === null) return { cell: 'item', words: t('new.refused.gone') }
  if (size === undefined || size.kind === 'clear') return typed && picked ? sold(picked) : undefined
  if (picked === null) return { cell: 'item', words: t('new.needs.item') }
  const sized = items.find((item) => (size.kind === 'pick' ? item.key === size.value : samePiece(item, picked) && plainWords(item.size ?? '') === sizeWords))
  return sized ? sold(sized) : { cell: 'size', words: t('new.refused.size') }
}

const refusedIn = (found: object | null | undefined): found is Refused => !!found && 'cell' in found

/** A row's typed cells as the draft's changes (the item first: it says how many pieces may come back), or the first one refused. */
function changesOf(row: DraftRow, cells: RowCells, host: CellHost): readonly CellChange[] | Refused {
  const { door, t, locale } = host
  const changes: CellChange[] = []
  const item = itemOf(row, cells, host)
  if (refusedIn(item)) return item
  if (item !== undefined) changes.push({ column: 'item', item })
  const { reason, wish, note, pieces, amount } = cells
  if (reason?.kind === 'words') return { cell: 'reason', words: t('new.refused.choose') }
  if (reason) changes.push({ column: 'reason', code: reason.kind === 'pick' ? reason.value : null })
  if (wish?.kind === 'words') return { cell: 'wish', words: t('new.refused.choose') }
  if (wish) changes.push({ column: 'wish', wish: wish.kind === 'pick' && wish.value !== NO_WISH ? (wish.value as Wish) : null })
  if (note) changes.push({ column: 'note', text: note.kind === 'words' ? note.text : '' })
  if (pieces) changes.push({ column: 'pieces', pieces: pieces.kind === 'number' ? pieces.value : null })
  if (amount) {
    const typed = amount.kind === 'number' && amount.value !== null ? amountTyped(amount.text ?? plainNumber(amount.value)) : ({ kind: 'empty' } as const)
    if (typed.kind === 'bad') return { cell: 'amount', words: t('new.refused.amount') }
    if (typed.kind === 'unclear') return { cell: 'amount', words: unclearWords(typed, door, locale) }
    if (typed.kind === 'big') return { cell: 'amount', words: t('refused.big', { amount: amountText(AMOUNT_MAX, null, locale) }) }
    changes.push({ column: 'amount', amount: typed.kind === 'value' ? typed.minor : null })
  }
  return changes
}

/** The draft with every good row of a write in it, and the grid's answer per row (a refused row: its cell and the reason in words). */
export function writtenRows(draft: ReturnDraft, writes: readonly RowWrite[], host: CellHost): { readonly draft: ReturnDraft; readonly results: readonly RowResult[] } {
  const { t } = host
  let now = draft
  const results = writes.map(({ key, cells }): RowResult => {
    const refuse = (cell: LineColumn, words: string): RowResult => ({ key, ok: false, cell, words })
    const before = now.rows.find((row) => row.key === key)
    if (!before && now.rows.length >= NEW_LIMITS.rows) return refuse('item', t('new.refused.rowsFull', { max: NEW_LIMITS.rows }))
    const changes = changesOf(before ?? blankRow(key), cells, host)
    if (refusedIn(changes)) return refuse(changes.cell, changes.words)
    let row = before ?? blankRow(key)
    for (const change of changes) {
      const refusal = refusalOfChange(before ? now.rows.map((entry) => (entry.key === key ? row : entry)) : [...now.rows, row], key, change)
      if (refusal) return refuse(change.column, t(`new.${refusal.key}`, refusal.params))
      row = changedRow(row, change)
    }
    now = withRow(now, key, changes)
    return { key, ok: true }
  })
  return { draft: now, results }
}
