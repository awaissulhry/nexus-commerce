import { departmentOfAnswer, type Department } from '../../lib/department/model'
import type { RowLook } from '../leader/view/parts'
import type { BoardDepartment, FloorBoard, FloorBoardCard } from './api'

/**
 * owb-fl9 step 2 — the phone's Board, pure (design § 5zf C, § 5zg C; P/floor.js floorBoard; P/fsteps.js lbRow): ONLY a team leader has
 * the tab (a worker has none); My team · Whole floor; one chip per department in use and Ready to ship, each with its count; the list of
 * the picked chip (the "Do this first" baskets on top, then a problem, then the rest by number); a tap opens the basket. The floor card
 * names the customer's CODE, never the name.
 */

/** The Board tab is the team leader's (floor.lead): a worker's phone has none. */
export const boardTabShown = (permissions: readonly string[]): boolean => permissions.includes('floor.lead')

/**
 * owr-s5-4 F1 (P/floor.js floorApp `probs`: the baskets with a problem that are not shipped) — the red count on the team leader's Board
 * tab: the open problems of the floor's baskets, from the Whole floor's board (every column and Ready to ship). No new read: the Board's
 * own `GET /production/baskets/board?scope=floor`.
 */
export const problemsOf = (board: Pick<FloorBoard, 'columns' | 'readyToShip'>): number =>
  [...board.columns.flatMap((column) => column.baskets), ...board.readyToShip].filter((card) => Boolean(card.flags?.problem)).length

export const READY_CHIP = 'READY'

export interface BoardChip {
  /** A department's id, or READY. */
  readonly key: string
  readonly department: FloorBoard['columns'][number]['department'] | null
  readonly count: number
}

/** One chip per department in use (the server's order), then Ready to ship. */
export function chipsOf(board: FloorBoard): BoardChip[] {
  return [...board.columns.map((column) => ({ key: column.department.id, department: column.department, count: column.baskets.length })), { key: READY_CHIP, department: null, count: board.readyToShip.length }]
}

/**
 * The chip a board opens on: the phone's department (owb-fl-lm7, P/floor.js floorBoard `UI.dept`: even with no basket there, and it
 * stays when the leader turns to Whole floor), else the first chip with baskets, else the first.
 */
export function firstChip(chips: readonly BoardChip[], departmentId: string | null): string {
  const mine = departmentId ? chips.find((chip) => chip.key === departmentId) : undefined
  return (mine ?? chips.find((chip) => chip.count > 0) ?? chips[0])?.key ?? READY_CHIP
}

/** The picked chip's baskets: Do this first on top, then a problem, then by number. */
export function listOf(board: FloorBoard, chip: string): FloorBoardCard[] {
  const cards = chip === READY_CHIP ? board.readyToShip : (board.columns.find((column) => column.department.id === chip)?.baskets ?? [])
  const rank = (card: FloorBoardCard) => (card.flags?.first ? 0 : card.flags?.problem ? 1 : 2)
  return [...cards].sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code))
}

/** The floor names the customer's code, never the name. */
export const customerCodeOf = (card: FloorBoardCard): string => card.customer?.code ?? card.customerCode ?? ''

/**
 * owb-fl-lm11 (look row 26; P/ui.js basketCard `.bs`, the floor door; P/core.js leatherWord): the PC card's line under what the basket
 * is — the customer's CODE, then what it is made of ("SEED-C1 · Black"); `none` ("Leather not decided") when the read says it names
 * nothing; the code alone when an older read does not say.
 */
export function cardSubOf(card: FloorBoardCard, none: string): string {
  const material = card.material === undefined ? null : card.material?.trim() || none
  return [customerCodeOf(card), material].filter((part): part is string => Boolean(part)).join(' · ')
}

/** The basket's page on the phone. */
export const basketPath = (code: string): string => `/floor/basket/${encodeURIComponent(code)}`

// ---- owb-fl-lm3a (look match: P/floor.js floorBoard, P/ui.js boardHTML + basketCard) -----------------------------------------------

/** A department of the board in the page's language. */
export const boardDeptOf = (department: BoardDepartment, locale: string): Department => departmentOfAnswer({ ...department, shortName: department.shortName ?? null, nameI18n: department.nameI18n ?? null }, locale)

const WORK = ['WAITING', 'WORKING', 'PAUSED'] as const

/** A board card as the leader's rows draw it (a card in Ready to ship says so; the worker only where the site names workers). */
export function lookOf(card: FloorBoardCard, ready: boolean, locale: string): RowLook {
  const state = ready ? 'READY' : ((WORK as readonly string[]).includes(card.state ?? '') ? (card.state as (typeof WORK)[number]) : 'WAITING')
  const department = card.step?.department ?? null
  return {
    key: card.bundleId,
    code: card.code,
    picture: card.picture ?? null,
    state,
    first: Boolean(card.flags?.first),
    problem: Boolean(card.flags?.problem),
    worker: card.worker?.name ?? null,
    dept: department ? boardDeptOf(department, locale) : null,
    // owb-fl-lm8 (G6): what the basket is, a new design, "Mine".
    label: card.label ?? null,
    pieces: card.pieces ?? null,
    size: card.size ?? null,
    toMeasure: Boolean(card.toMeasure),
    newDesign: Boolean(card.flags?.newDesign),
    sentBack: Boolean(card.sentBack),
    mine: Boolean(card.worker?.mine),
    // owr-s5-6 (F5): the Restricted and On hold chips.
    restricted: Boolean(card.restricted),
    repair: Boolean(card.repair),
    onHold: Boolean(card.onHold),
  }
}

export interface BoardColumn {
  /** A department's id, or READY. */
  readonly key: string
  readonly dept: Department | null
  readonly cards: readonly FloorBoardCard[]
}

/** The PC's columns: one per department in use (the server's order), then Ready to ship; inside, as the phone's list. */
export function columnsOf(board: FloorBoard, locale: string): BoardColumn[] {
  return chipsOf(board).map((chip) => ({ key: chip.key, dept: chip.department ? boardDeptOf(chip.department, locale) : null, cards: listOf(board, chip.key) }))
}
