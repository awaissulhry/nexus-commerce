import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { departmentOfAnswer, type Department } from '../../../lib/department/model'
import type { RowPicture } from '../../../lib/record-picture/model'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import type { Board, BoardCard, DepartmentRow, RouteStep } from './api'

/**
 * owb-fl9 — the Baskets board's rules, without React or the network, so the tests hold them (design § 2 "a column for each department
 * in use", § 6; P/ui.js boardHTML, basketCard; P/office.js the page `board` and the basket window).
 *
 *   columns      one per department IN USE (the server's: the six and every other on the route of a running basket), in the server's
 *                order, then Ready to ship; an empty column says so (one dash), never vanishes (the board keeps its shape). owb-fl-lm3b:
 *                no filter row (the prototype has none)
 *   the card     the office names the customer (only for people allowed that customer: the server leaves the name out otherwise);
 *                the floor names the CODE, never the name; no price anywhere
 *   Move it to   only a step of ITS route (a skipped step is not offered) and Ready to ship; the step it is at is not a target; back
 *                asks why; Ready to ship is held until the route's last step is done (settle 7: "Pack it first")
 */

export const BASKETS_NAMESPACE = 'production-baskets'
export const BASKETS_NAMESPACES = [BASKETS_NAMESPACE] as const

/** The Ready to ship column's key (it has no department). */
export const READY = 'READY'

export interface BoardColumn {
  readonly key: string
  /** null: Ready to ship. */
  readonly department: Department | null
  readonly cards: readonly BoardCard[]
}

/** The board's columns: each department in use (the server's order), then Ready to ship. */
export function columnsOf(board: Board, locale: string): BoardColumn[] {
  return [
    ...board.columns.map((column) => ({ key: column.department.id, department: departmentOf(column.department, locale), cards: column.baskets })),
    { key: READY, department: null, cards: board.readyToShip },
  ]
}

export const departmentOf = (row: DepartmentRow, locale: string): Department => departmentOfAnswer({ ...row, shortName: row.shortName ?? null, nameI18n: row.nameI18n ?? null, status: row.status ?? null }, locale)

/** Every basket of the board once (the phone's one-column list and the counts). */
export const allCards = (board: Board): BoardCard[] => [...board.columns.flatMap((column) => column.baskets), ...board.readyToShip]

/** Who the card names: the office the customer's name (when the server gave it), else its code; the floor ALWAYS the code. */
export function customerWords(card: BoardCard, door: 'office' | 'floor'): string {
  const code = card.customer?.code ?? card.customerCode ?? ''
  if (door === 'floor') return code
  return card.customer?.name?.trim() || code
}

export type CardState = 'WAITING' | 'WORKING' | 'PAUSED' | 'READY'

/** The card's state chip: Ready to ship in that column, else the work's state (an unknown one reads Waiting). */
export function cardStateOf(card: BoardCard, ready: boolean): CardState {
  if (ready) return 'READY'
  return card.state === 'WORKING' || card.state === 'PAUSED' ? card.state : 'WAITING'
}

export const hasProblem = (card: BoardCard): boolean => Boolean(card.flags?.problem)
export const isLate = (card: BoardCard): boolean => Boolean(card.lateBy) || card.flags?.late === true

// ---- Move it to (the window) -----------------------------------------------------------------------------------------------

export interface MoveTarget {
  /** null: Ready to ship. */
  readonly operationId: string | null
  readonly step: RouteStep | null
  readonly kind: 'FORWARD' | 'BACK'
  /** Why it cannot be chosen now (null: it can). */
  readonly held: 'PACK_FIRST' | null
}

/**
 * The places a basket may be moved to by hand: every step of ITS route that is not skipped and not where it is, then Ready to ship.
 * Forward or back by the route's order (back asks why). Ready to ship waits until the route's last step is done (settle 7).
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C42; P/office.js:177 Move it to … Ready to ship): `passPackFirst` —
 * the reader holds production.baskets.route: Ready to ship is offered before the last report, and the API's 409 `override/PACK_FIRST`
 * opens "Ready to ship anyway" (the reason). Anyone else waits as before.
 */
export function moveTargets(steps: readonly RouteStep[], placeOperationId: string | null, options: { readonly passPackFirst?: boolean } = {}): MoveTarget[] {
  const route = steps.filter((step) => step.state !== 'SKIPPED')
  const hereIndex = placeOperationId === null ? route.length : route.findIndex((step) => step.operationId === placeOperationId)
  const targets: MoveTarget[] = route.flatMap((step, index) => (step.operationId === placeOperationId ? [] : [{ operationId: step.operationId, step, kind: hereIndex >= 0 && index < hereIndex ? ('BACK' as const) : ('FORWARD' as const), held: null }]))
  const last = route[route.length - 1]
  if (placeOperationId !== null) targets.push({ operationId: null, step: null, kind: 'FORWARD', held: last && last.state !== 'DONE' && !options.passPackFirst ? 'PACK_FIRST' : null })
  return targets
}

/** One button of the window's "Move it to" row (P/office.js the basket window): every department of ITS route, then Ready to ship. */
export interface MoveEntry {
  /** null: Ready to ship. */
  readonly operationId: string | null
  readonly step: RouteStep | null
  /** The basket is here now: drawn filled in its department's colour, not a button. */
  readonly here: boolean
  /** Where a tap moves it (null: here). */
  readonly target: MoveTarget | null
}

/** "Move it to" as the prototype draws it: the route's steps in order (never a skipped one), the one it is at filled, then Ready to ship. */
export function moveRow(steps: readonly RouteStep[], placeOperationId: string | null, options: { readonly passPackFirst?: boolean } = {}): MoveEntry[] {
  const targets = moveTargets(steps, placeOperationId, options)
  const targetOf = (operationId: string | null) => targets.find((target) => target.operationId === operationId) ?? null
  return [
    ...steps.filter((step) => step.state !== 'SKIPPED').map((step) => ({ operationId: step.operationId, step, here: step.operationId === placeOperationId, target: step.operationId === placeOperationId ? null : targetOf(step.operationId) })),
    { operationId: null, step: null, here: placeOperationId === null, target: placeOperationId === null ? null : targetOf(null) },
  ]
}

/** Where a move goes, by its department's short name; null: Ready to ship (or a step this read of the route does not hold). */
export function movedTo(steps: readonly RouteStep[], toOperationId: string | null, locale: string): string | null {
  const step = toOperationId === null ? null : (steps.find((one) => one.operationId === toOperationId) ?? null)
  return step ? (step.department ? departmentOf(step.department, locale).shortName : step.name) : null
}

/**
 * owr-s5-ov-c4-web (BLOCKS.md C42, C45): the basket window's "Do it anyway…" lines — the page's own words for Pack it first and a skill hold,
 * else the API's words.
 */
export function basketAnywayWords(warnings: readonly OverrideWarning[], say: (key: string) => string): OverrideWarning[] {
  const own: Readonly<Record<string, string>> = { PACK_FIRST: 'window.packFirst', COUNT_WAITS: 'window.countWaits', NOT_QUALIFIED: 'window.notQualified' }
  return warnings.map((warning) => ({ code: warning.code, words: own[warning.code] ? say(own[warning.code]!) : warning.words }))
}

/** The window's "Move it to" offers the route's steps only: the test holds that nothing else is a target. */
export const targetIds = (targets: readonly MoveTarget[]): (string | null)[] => targets.map((target) => target.operationId)

// ---- Print its card and pages again… (S3's window, by the base's slot) ----------------------------------------------------------

/** S3's slot says it is built (`PRINT_AGAIN_READY = true` beside the filled window); a stub says nothing → the door is hidden. */
export const printAgainReady = (slot: Readonly<Record<string, unknown>>): boolean => slot.PRINT_AGAIN_READY === true

/** The order's page, at a tab (the office's address of an order). */
export const orderHref = (prefix: string, salesOrderId: string, tab?: string): string => `${prefix}/sales/orders/${encodeURIComponent(salesOrderId)}${tab ? `?tab=${encodeURIComponent(tab)}` : ''}`

// ---- owb-fl-lm3b (look match): the pictures and the card's words ----------------------------------------------------------------

/** The picture part's row picture of a basket (its order's picture), with the address the read holds. */
export function cardPictureOf(code: string, id: string, picture: { readonly fileId?: string | null; readonly src: string } | null | undefined): { readonly picture: RowPicture; readonly held: { readonly url: string; readonly expiresAt: string } } | null {
  if (!picture) return null
  return { picture: { styleId: id, styleCode: code, styleName: '', fileId: picture.fileId ?? id, small: true }, held: { url: picture.src, expiresAt: new Date(Date.now() + 60_000).toISOString() } }
}

/** The basket's words as the prototype's card says them: "label · leather" (each only when the read names it). owb-fl-lm10 row 29: never
 *  the size (P/ui.js basketWin title and basketCardPrint: the label, then "· leather"). */
export const basketWordsOf = (words: { readonly label?: string | null; readonly leather?: string | null } | null | undefined): string =>
  [words?.label ?? null, words?.leather ?? null].filter((part): part is string => Boolean(part && part.trim())).join(' · ')

/** owb-fl-lm8 (look G6; P/ui.js basketCard `.bt`): what the basket is under its number — "Race suit No. 19", "Knee slider, molded · 20
 * pieces" (`piecesWord` says the pieces in the page's language); '' when the read names nothing. */
export const cardWhatOf = (card: Pick<BoardCard, 'label' | 'pieces'>, piecesWord: (count: number) => string): string =>
  [card.label?.trim() ?? '', typeof card.pieces === 'number' ? piecesWord(card.pieces) : ''].filter((part) => part !== '').join(' · ')

/** What the card says under its number, with the size: "Race jacket · size 52". */
export const cardWhatWithSize = (what: string, size: string | undefined, sizeWord: (size: string) => string): string => [what, size?.trim() ? sizeWord(size.trim()) : ''].filter((part) => part !== '').join(' · ')

/** The promised day when it is near: today or tomorrow. A day that is over is "late" (lateBy), never this; a farther day is not on the card. */
export function nearDayOf(card: Pick<BoardCard, 'due' | 'lateBy'>, today: string): 'today' | 'tomorrow' | null {
  if (!card.due || card.lateBy?.why === 'DAY_OVER') return null
  if (card.due === today) return 'today'
  return card.due === plusDays(today, 1) ? 'tomorrow' : null
}

/** owb-fl-lm8 (look row 29): the number the window's facts line starts with — the order's office number, else the work order's. */
export const windowNumberOf = (read: { readonly basket: { readonly salesOrderNumber?: string | null; readonly workOrderNumber?: string } } | null): string | null =>
  read?.basket.salesOrderNumber ?? read?.basket.workOrderNumber ?? null

// ---- owb-fl-lm11 (look rows 28, 29; P/core.js leatherWord, P/ui.js basketCard `.bs` + basketCardPrint `.cl`, P/office.js the basket window) --

/**
 * The basket's material in words (P/core.js leatherWord): the read's, trimmed; `none` (the prototype's "Leather not decided") when the
 * read says it names nothing (null or blank); null when the read does not say (an older answer: nothing is drawn).
 */
export const leatherWordOf = (material: string | null | undefined, none: string): string | null => (material === undefined ? null : material?.trim() || none)

/** The office card's line under what the basket is (P/ui.js basketCard `.bs`): "customer · leather" — "Seed Racing · Black". */
export const cardWhoOf = (card: BoardCard, none: string): string => [customerWords(card, 'office'), leatherWordOf(card.material, none)].filter((part): part is string => Boolean(part)).join(' · ')
