import type { Locale } from '../../../../lib/i18n/locales'
import { departmentOfWords, FIXED_DEPARTMENTS, SEED_NAMES, type DepartmentTone } from '../../../../lib/department/model'
import type { BrandStageCode, ProductionBoard, ProductionBoardLane, ProductionList, ProductionRow } from '../api'
import { shares } from '@nexus/factory-domain/production-brand/levels'
import { urgencyCell } from '../model'
import { readsLists } from '../../../../lib/i18n/program-lists'

readsLists('department')

/**
 * N20 (owner round 2026-12-17, session 6) — where the pieces of the customer's orders are, as a board ("Where it is" on its Orders page), pure: the lanes as they are drawn (the department's words, tone
 * and icon; or a plain stage's), the order cards in each, the counts in words, the lane a phone shows, and the orders in no lane.
 *
 * The wall: the server made the lanes from this customer's own orders only (API brand-portal/board.ts); nothing here counts, names or
 * guesses anything the answer does not hold.
 */

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

const NONE: ReadonlySet<string> = new Set()

export interface BoardCard {
  readonly row: ProductionRow
  /** "5 of 12": its pieces in this lane; without a shared count its own "12 pieces". */
  readonly pieces: string
  /** The same for a screen reader and the hint: "5 of 12 pieces are here". */
  readonly said: string
}

export interface BoardLane {
  readonly key: string
  /** The ONE short name; the long one is the hint. */
  readonly name: string
  readonly hint: string | null
  readonly tone: DepartmentTone
  /** A department's icon id, or the plain stage. */
  readonly icon: { readonly department: string } | { readonly stage: BrandStageCode }
  /** The number at the head: its orders; of the lane that is ready to send, its pieces ("19 pieces"). */
  readonly short: string
  /** "3 orders · 23 pcs". */
  readonly count: string
  readonly cards: readonly BoardCard[]
  /** Its place is kept: nobody knows yet what is in it. */
  readonly coming?: true
}

/** The board of an answer, or null (the list's answer: the board is still being read). */
export const boardOf = (read: ProductionList | ProductionBoard | null): ProductionBoard | null => (read && 'lanes' in read ? read : null)

/**
 * The department's name in the page's language by the ONE naming rule (lib/department departmentOfWords). The answer holds no department
 * number, so one of the fixed nine nobody renamed is known by its English name.
 */
function departmentOf(look: NonNullable<ProductionBoardLane['department']>, locale: Locale) {
  const fixed = FIXED_DEPARTMENTS.find((one) => SEED_NAMES[one.no] === look.name.en.trim())
  return departmentOfWords({ no: fixed?.no ?? 0, ...look }, locale)
}

/** The orders the factory has not started. */
export const NOT_STARTED = 'NOT_STARTED'
/** Before it: the orders that were sent and are not confirmed yet; not there when there is none. */
export const SENT = 'SENT'

/**
 * The lanes in their order: the ones of the answer (the fixed departments, then what is ready to send), with "Not started" before them. At
 * the level Status the answer's five plain stages, whose first one holds what is not started. `t`: the production words · `tb`: the board's.
 * `coming`: the orders that were sent are still read, and their lane has its place.
 */
export function lanesOf(board: ProductionBoard, locale: Locale, t: Translate, tb: Translate, sent: ReadonlySet<string> = NONE, coming = false): BoardLane[] {
  const rows = new Map(board.items.map((row) => [row.id, row]))
  const cardOf = (row: ProductionRow, count: number | null): BoardCard => ({
    row,
    pieces: count === null ? tb('board.all', { count: row.pieces }) : tb('board.here', { count, of: row.pieces }),
    said: count === null ? tb('board.all', { count: row.pieces }) : tb('board.hereFor', { count, of: row.pieces }),
  })
  const countOf = (orders: number, pieces: number): string => `${t('list.count', { count: orders })} · ${t('cell.pieces', { count: pieces })}`
  const lanes = board.lanes.map((lane): BoardLane => {
    const held = lane.cards.flatMap((card) => {
      const row = rows.get(card.orderId)
      return row ? [{ row, count: card.pieces }] : []
    })
    const pieces = held.reduce((total, card) => total + (card.count ?? card.row.pieces), 0)
    const look = lane.department ? departmentOf(lane.department, locale) : null
    const stage = lane.stage
    const ready = stage?.code === 'READY'
    return {
      key: lane.key,
      name: look ? look.shortName : ready ? tb('board.ready') : stage ? stage.words[locale] : '—',
      hint: look && look.name !== look.shortName ? look.name : null,
      tone: look ? look.tone : ready ? 'emerald' : 'slate',
      icon: look ? { department: look.icon } : { stage: stage?.code ?? 'PREPARING' },
      short: ready && pieces > 0 ? tb('board.all', { count: pieces }) : String(held.length),
      count: countOf(held.length, pieces),
      cards: held.map((card) => cardOf(card.row, card.count)),
    }
  })
  const simple = (key: string, name: string, held: readonly ProductionRow[]): BoardLane => ({ key, name, hint: null, tone: 'slate', icon: { stage: 'PREPARING' }, short: String(held.length), count: countOf(held.length, held.reduce((total, row) => total + row.pieces, 0)), cards: held.map((row) => cardOf(row, null)) })
  const read = board.items.filter((row) => sent.has(row.id))
  const first: BoardLane[] = read.length > 0 ? [simple(SENT, tb('board.sent'), read)] : coming ? [{ ...simple(SENT, tb('board.sent'), []), short: '', count: '', coming: true }] : []
  if (!shares(board.level, 'progress')) return [...first, ...lanes]
  const waiting = unplacedOf(board, sent).notStarted
  return [
    ...first,
    simple(NOT_STARTED, tb('board.notStarted'), waiting),
    ...lanes,
  ]
}

/** The lane a phone shows: the one picked while it is there, else the first with an order in it (one the factory started, when there is one), else the first. */
export const pickedLane = (lanes: readonly BoardLane[], key: string | null): BoardLane | null => lanes.find((lane) => lane.key === key) ?? lanes.find((lane) => lane.key !== NOT_STARTED && lane.key !== SENT && lane.cards.length > 0) ?? lanes.find((lane) => lane.cards.length > 0) ?? lanes[0] ?? null

/** The orders in no lane: not started yet (no work, or still preparing), and those in work with no department to show (no basket of their own yet). */
export function unplacedOf(board: ProductionBoard, sent: ReadonlySet<string> = NONE): { readonly notStarted: ProductionRow[]; readonly elsewhere: ProductionRow[] } {
  const rows = board.items.filter((row) => board.unplaced.includes(row.id) && !sent.has(row.id))
  const started = (row: ProductionRow) => row.stage !== null && row.stage.code !== 'PREPARING'
  return { notStarted: rows.filter((row) => !started(row)), elsewhere: rows.filter(started) }
}

/** Orders are there and no piece of them stands in a column yet: the board says so, instead of leaving its empty columns to explain themselves. */
export function nothingBegun(board: ProductionBoard, sent: ReadonlySet<string> = NONE): boolean {
  return shares(board.level, 'progress') && board.items.length > 0 && board.lanes.every((lane) => lane.cards.length === 0) && unplacedOf(board, sent).elsewhere.length === 0
}

/** "Urgent 1" of an order marked urgent (nothing while urgency is off, for a Regular one or one only asked of us). */
export const urgentChipOf = (row: ProductionRow, urgencyOn: boolean, locale: Locale): string | null => (urgencyOn && row.urgency?.code === 'URGENT' ? urgencyCell(row.urgency, locale).text : null)

/** "On hold" / "Paused at your request", in the API's words (its marks hold them first). */
export const holdChipsOf = (row: ProductionRow, locale: Locale): string[] => row.marks.words.slice(0, (row.marks.onHold ? 1 : 0) + (row.marks.paused ? 1 : 0)).map((words) => words[locale])
