import type { SheetFilter, SheetRowRead, SheetTiles } from '../../../sales/orders/list/office-sheet/api'
import { TILES, pageOf, problemsOf, tileDoorOf, tileTermOf } from '../../../sales/orders/list/office-sheet/map'
import { departmentNoOf } from '../../../../lib/orders-sheet/rows'
import { shortWhenOf, whoViewOf, type LatestChange } from '../../../../lib/change-log/model'
import type { MailNow } from '../../../../lib/mail-now/context'
import { departmentByNo, type Department } from '../../../../lib/department/model'
import { customerNameOf } from '../../../../lib/order-cells/customer-name' // owr-s2-38 step 4: the customer's SHORT name, the ONE rule

/**
 * owb-of4 step 2 — Today re-faced (design § 5zk, § 5zl: "the same counter tile as Orders and Today"), pure: the six tiles of the
 * orders sheet (Incoming · Waiting for the print · In production · Problems · Late · Ready to ship), each a door to the sheet's own
 * filter; "The factory now" — the pieces of the orders in production, department by department (their stage); "Last changes" — owr-s2-5:
 * the 7 newest log lines across the orders the reader sees (`GET /sales/orders/latest-changes`). Every number is a read's own; a read
 * that did not answer is one quiet line, never a made-up number.
 */

export const TODAY_NS = 'today'

/**
 * The sheet's address with its filter (`/sales/orders?life=…`; All is the sheet itself) and, video fix PR-1 (O1), its filter bar's term
 * (`f`, as the sheet writes it itself: Late = `?f=promised%3Alate`).
 */
export function sheetHrefOf(prefix: string, filter: SheetFilter, f = ''): string {
  const search = new URLSearchParams()
  if (filter !== 'all') search.set('life', filter)
  if (f) search.set('f', f)
  const tail = search.toString()
  return `${prefix}/sales/orders${tail ? `?${tail}` : ''}`
}

/** Before the orders are read a tile has its door and its place, and no number (`counting`). */
export const NOT_COUNTED: SheetTiles = Object.freeze({ incoming: 0, waitingForPrint: 0, inProduction: 0, problems: 0, late: 0, readyToShip: 0 })

/**
 * The six tiles as Today draws them: the sheet's own tiles and doors (one map, `office-sheet/map.ts` TILES), so "Problems" and "Late" open exactly
 * the orders they counted; one problem opens itself (`rows`: the orders Today has read). `seesWork`: the reader may see the work (workorders.view).
 */
export function todayTilesOf(tiles: SheetTiles, prefix: string, seesWork = false, rows: readonly SheetRowRead[] = []): Array<{ readonly id: keyof SheetTiles; readonly count: number; readonly tone: (typeof TILES)[number]['tone']; readonly href: string; readonly filter: SheetFilter }> {
  const only = seesWork && tiles.problems === 1 ? rows.find((row) => problemsOf(row) > 0) : undefined
  return TILES.map((tile) => {
    const door = tileDoorOf(tile, seesWork)
    const href = tile.id === 'problems' && only ? pageOf(prefix, only, 'production') : sheetHrefOf(prefix, door.filter, tileTermOf('', door.bar))
    return { id: tile.id, count: tiles[tile.id], tone: tile.tone, filter: door.filter, href }
  })
}

/** "The factory now": the pieces of the orders in production in each fixed department (by the order's stage); null: none in production. */
export function piecesByDepartmentOf(rows: readonly SheetRowRead[]): ReadonlyMap<number, number> | null {
  const out = new Map<number, number>()
  for (const row of rows) {
    const no = departmentNoOf(row)
    if (no === null) continue
    out.set(no, (out.get(no) ?? 0) + row.pieces)
  }
  return out.size > 0 ? out : null
}

/**
 * owr-s2-18 (look round 2, S2-21; prototype office.js:49 `${s.n} · ${esc(s.short)}`): a tile of Today's "The factory now" names its
 * department's number before the short name ("7 · Design", "1 · Pattern"). The order page's strip keeps the short name alone (ui.js:73).
 * `label` composes the words (the page's translator); the long name stays the hint.
 */
export const numberedDeptOf = (dept: Department, label: (no: number, name: string) => string): Department => ({ ...dept, shortName: label(dept.no, dept.shortName) })

/**
 * owr-s2-18 (look round 2, S2-21; prototype office.js:46-51): "Needs you" of a person who does the orders' next acts holds these ONLY —
 * today's queue (approvals, alerts, tasks, mentions) is read and drawn for everyone else, where it is the card's only content: a reader of
 * no order, and one who reads the orders but may do none of their acts (Finance), whose card would else say that nothing needs them.
 */
export const readsTodayQueue = (doesOrderActs: boolean): boolean => !doesOrderActs

/**
 * L1 (the look of the next round 2026-12-18, row 0): the Baskets board's own right — its page's (Production › Baskets board,
 * `production-baskets` in areas/production/nav.ts) and its read's (the API's `boardRight`: workorders.view in the office). "The factory
 * now" asks the board only for a person who holds it; anyone else (Finance) counts the pieces from the sheet at once — no forbidden
 * request first (it was a 403 in the console on every Today, then the same pieces).
 */
export const BOARD_RIGHT = 'workorders.view'
export const readsBoard = (permissions: readonly string[]): boolean => permissions.includes(BOARD_RIGHT)

/** The page of a row: an order's own page; a draft or a sent order today's office page (L3). */
export const rowHrefOf = (prefix: string, row: Pick<SheetRowRead, 'kind' | 'id'>): string => (row.kind === 'REQUEST' ? `${prefix}/sales/orders/new?draft=${encodeURIComponent(row.id)}` : `${prefix}/sales/orders/${encodeURIComponent(row.id)}`)

// ---- owb-of-lm1 (LOOK MATCH, prototype office.js officeToday): "Needs you" — the orders' next acts, in the prototype's order ----------

export type NeedKind = 'confirm' | 'askYes' | 'creditAgain' | 'yesAgain' | 'yesUnknown' | 'measures' | 'waitsYes' | 'designChange' | 'designBefore' | 'designBack' | 'print' | 'designWaits' | 'problem' | 'ship' | 'labelHere' | 'labelWaits'

/**
 * owr-s2-5 step 1 (O5 a; prototype office.js:46 "Problem on B-…: <kind>") — one basket's open problem as the board read sends it
 * (S5's board: `code`, `flags.problem.typeCode` — a floor problem code: MATERIAL · DAMAGED · UNCLEAR · MACHINE · PAPER), its order and
 * its customer's name (the office reads it only for a customer it reaches).
 */
export interface BasketProblem {
  readonly bundleId: string
  /** The basket's number ("B-0405"). */
  readonly code: string
  readonly typeCode: string
  readonly salesOrderId: string | null
  readonly customer: string | null
}

export interface Need {
  readonly kind: NeedKind
  /** The order's sheet row; null: a basket's problem whose order is not among the sheet's first rows (its order id is the basket's). */
  readonly row: SheetRowRead | null
  /** problem without the board (a reader who has no board): how many problems the floor reported on the order. */
  readonly problems?: number
  /** problem with the board: the ONE basket it is on ("Problem on B-0405: Material missing"). */
  readonly basket?: BasketProblem
}
const NEED_RANK: Readonly<Record<NeedKind, number>> = { confirm: 0, askYes: 0, creditAgain: 0, yesAgain: 0, yesUnknown: 0, measures: 0, waitsYes: 0, designChange: 1, designBefore: 1, designBack: 1, print: 2, designWaits: 3, problem: 4, ship: 5, labelHere: 6, labelWaits: 6 }
/**
 * The rights behind each card of "Needs you", any one of them: the ones its act asks on the order's page and on the server. Confirm: who
 * manages the order; so is a design the customer wants changed, or has not answered. The measures of a rider: who reviews them for the factory. Print and start: its own right. A problem on the floor: who answers the floor's calls, and who manages the order (they
 * ask the customer). How to ship: who plans or manages shipments; sending on from our warehouse: who manages them.
 */
const NEED_RIGHTS: Readonly<Record<NeedKind, readonly string[]>> = {
  confirm: ['orders.manage'],
  askYes: ['orders.manage'],
  creditAgain: ['orders.manage'],
  yesAgain: ['orders.manage'],
  yesUnknown: ['orders.manage'],
  measures: ['sales.mtm.review'],
  waitsYes: ['orders.manage'],
  designChange: ['orders.manage'],
  designBefore: ['orders.manage'],
  designBack: ['orders.manage'],
  designWaits: ['orders.manage'],
  print: ['production.print.start'],
  problem: ['production.calls.answer', 'orders.manage'],
  ship: ['shipping.manage', 'shipping.plan'],
  labelHere: ['shipping.manage'],
  labelWaits: ['shipping.manage', 'shipping.plan'],
}
const mayDoNeed = (kind: NeedKind, permissions: readonly string[]): boolean => NEED_RIGHTS[kind].some((right) => permissions.includes(right))
/** What needs THIS person: the cards whose act they may do. The tiles above still count every order. */
export const needsOfReader = (needs: readonly Need[], permissions: readonly string[]): readonly Need[] => needs.filter((need) => mayDoNeed(need.kind, permissions))
/** The person may do one act at least of the orders' cards (else the card holds today's queue: readsTodayQueue). */
export const doesOrderActs = (permissions: readonly string[]): boolean => (Object.keys(NEED_RIGHTS) as NeedKind[]).some((kind) => mayDoNeed(kind, permissions))

/** What waits for somebody else, a customer or a colleague: nothing to press for the reader. */
export const WAITS_FOR_OTHERS: ReadonlySet<NeedKind> = new Set<NeedKind>(['waitsYes', 'designWaits', 'labelWaits'])

/** Its tone (the prototype's: blue · violet · red · emerald · slate). */
export const NEED_TONE = { confirm: 'blue', askYes: 'blue', creditAgain: 'yellow', yesAgain: 'yellow', yesUnknown: 'blue', measures: 'blue', waitsYes: 'slate', designChange: 'yellow', designBefore: 'yellow', designBack: 'yellow', print: 'violet', designWaits: 'slate', problem: 'red', ship: 'emerald', labelHere: 'slate', labelWaits: 'slate' } as const

/** The floor's problem codes Today words (prototype core.js PROBLEMS); another code says "Problem on B-…" alone. */
export const PROBLEM_KINDS = ['MATERIAL', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER'] as const
export const problemKindOf = (typeCode: string): (typeof PROBLEM_KINDS)[number] | null => ((PROBLEM_KINDS as readonly string[]).includes(typeCode) ? (typeCode as (typeof PROBLEM_KINDS)[number]) : null)

/** Every basket of the board with an open problem, in the board's order (department by department, then the column's order). */
export function basketProblemsOf(
  columns: readonly { readonly baskets: readonly { readonly bundleId: string; readonly code: string; readonly salesOrderId?: string | null; readonly customer?: { readonly name?: string | null } | null; readonly flags?: { readonly problem?: { readonly typeCode: string } | null } | null }[] }[],
): readonly BasketProblem[] {
  return columns.flatMap((column) =>
    column.baskets.flatMap((basket) => {
      const problem = basket.flags?.problem ?? null
      return problem ? [{ bundleId: basket.bundleId, code: basket.code, typeCode: problem.typeCode, salesOrderId: basket.salesOrderId ?? null, customer: basket.customer?.name ?? null }] : []
    }),
  )
}

/**
 * What waits for the office, order by order: a Sent order → Confirm the order · a confirmed order before the print → Print and start
 * the work · until the work is ready, the order's design: the customer wants it changed, or has not answered yet · a problem · ready → Choose how to ship · at our warehouse → the label is here / waits for the customer's label. Sorted as
 * the prototype lists them (all to confirm, then all to print, …), the read's order inside.
 *
 * owr-s2-5 step 1 (O5 a): with the board read (`baskets` not null) a problem is ONE basket's ("Problem on B-0405: Material missing",
 * the prototype's officeToday), its order's row when the sheet's first rows hold it; without the board (a reader who has none) today's
 * "n problems on the floor" per order stays — the only fact that reader has.
 */
/**
 * What a sent order asks of the office. "Waits for somebody else" is said only where the server knows for whom, and that they still can: an order
 * that changed after the yes was asked waits for who manages it (the credit is checked again, or the yes is asked again), and what was not looked
 * up is to be looked at. null: only the measures wait, and the reader is who looks at them (`measures`).
 */
function sentNeedOf(row: SheetRowRead): NeedKind | null {
  if (row.kind !== 'ORDER' || row.may.confirm) return 'confirm'
  const waits = row.waitsFor
  if (!waits || waits.asked === null) return 'yesUnknown'
  if (!waits.asked) return 'askYes'
  if (waits.changed) return waits.what === 'CREDIT' ? 'creditAgain' : 'yesAgain'
  return waits.what === 'MEASUREMENTS' && row.measuresToReview ? null : 'waitsYes'
}
/** The needs of an order that changed after the yes was asked. */
export const ASKED_AGAIN: ReadonlySet<NeedKind> = new Set<NeedKind>(['creditAgain', 'yesAgain'])
/** "Finance: Fiona, Marco": whose yes the order waits for, by the role's name in the reader's language and the people; null: nobody is known. */
export function whoseYesText(row: Pick<SheetRowRead, 'waitsFor'>, roleName: (role: { readonly key: string; readonly name: string }) => string): string | null {
  const waits = row.waitsFor
  if (!waits || waits.what === 'MEASUREMENTS' || waits.what === 'MORE_MEASURES') return null
  return [waits.role ? roleName(waits.role) : null, waits.people.join(', ') || null].filter((part): part is string => part !== null).join(': ') || null
}
const DESIGN_NEED = { WAITS: 'designWaits', CHANGE: 'designChange', BEFORE: 'designBefore', BACK: 'designBack', APPROVED: null } as const
const DESIGN_STILL: ReadonlySet<SheetRowRead['life']> = new Set(['SENT', 'CONFIRMED', 'IN_PRODUCTION'])
export function needsOf(rows: readonly SheetRowRead[], baskets: readonly BasketProblem[] | null = null): readonly Need[] {
  const out: Need[] = []
  for (const row of rows) {
    // An order somebody else must say yes to first (credit, a price) cannot be confirmed: the read says so (may.confirm).
    if (row.life === 'SENT') {
      const kind = sentNeedOf(row)
      if (kind) out.push({ kind, row })
      if (row.measuresToReview) out.push({ kind: 'measures', row })
    } else if (row.life === 'CONFIRMED') out.push({ kind: 'print', row })
    else if (row.life === 'READY_TO_SHIP') {
      // On a shipment already: how it goes was chosen, and the warehouse has it.
      if (!row.news.shipChosen) out.push({ kind: 'ship', row })
    }
    else if (row.life === 'AT_OUR_WAREHOUSE') out.push({ kind: row.news.label === 'RECEIVED' ? 'labelHere' : 'labelWaits', row })
    const design = row.news.design === null ? null : DESIGN_NEED[row.news.design]
    if (DESIGN_STILL.has(row.life) && design) out.push({ kind: design, row })
    if (baskets === null && row.news.problems > 0) out.push({ kind: 'problem', row, problems: row.news.problems })
  }
  if (baskets !== null) {
    const orderRow = new Map(rows.filter((row) => row.kind === 'ORDER').map((row) => [row.id, row] as const))
    for (const basket of baskets) out.push({ kind: 'problem', row: basket.salesOrderId ? (orderRow.get(basket.salesOrderId) ?? null) : null, basket })
  }
  return out.map((need, index) => ({ need, index })).sort((a, b) => NEED_RANK[a.need.kind] - NEED_RANK[b.need.kind] || a.index - b.index).map(({ need }) => need)
}

/** A need's own key (a list key): its kind and its basket, else its order. */
export const needKeyOf = (need: Need): string => `${need.kind}:${need.basket ? `basket:${need.basket.bundleId}` : `${need.row?.kind ?? ''}:${need.row?.id ?? ''}`}`

/** The page a need opens: its order's row page; a basket whose row is not here, its order's page; no order at all, the baskets with a problem on the board. */
export function needHrefOf(prefix: string, need: Need): string {
  // Its credit is checked again in a window: it is open on arrival (sales/orders/record/credit-again-door.ts).
  if (need.row) return `${rowHrefOf(prefix, need.row)}${need.kind === 'creditAgain' ? '?credit=again' : ''}`
  if (need.basket?.salesOrderId) return `${prefix}/sales/orders/${encodeURIComponent(need.basket.salesOrderId)}`
  return `${prefix}/production/baskets?f=${encodeURIComponent('mark:PROBLEM')}`
}

/**
 * The line under a need's title: "SEED-SO-0001 · Seed Racing" (the order's number when known · the customer).
 * owr-s2-38 step 4 (look round 6 C-name; prototype office.js:46 `custOf(o).name`): the customer by its SHORT name — the trade name, else
 * the legal name — through the ONE rule `customerNameOf` (the sheet read's additive `party.tradeName`, owr-s2-37b). A basket whose order
 * is not among the rows keeps the board read's own name (S5's board already sends the trade name, else the legal one).
 */
export function needSubOf(need: Need, noNumber: string): string {
  if (need.row) return `${need.row.number ?? noNumber} · ${customerNameOf(need.row.party)}`
  return need.basket?.customer ?? ''
}

/** "The factory now": every basket by department (the board's columns), in the departments' order; the order of each basket's picture. */
export function basketsByDepartmentOf(columns: readonly { readonly department: { readonly number: number }; readonly baskets: readonly { readonly bundleId: string; readonly salesOrderId?: string | null }[] }[]): ReadonlyMap<number, readonly { readonly bundleId: string; readonly salesOrderId: string | null }[]> {
  const out = new Map<number, { bundleId: string; salesOrderId: string | null }[]>()
  for (const column of columns) out.set(column.department.number, [...(out.get(column.department.number) ?? []), ...column.baskets.map((basket) => ({ bundleId: basket.bundleId, salesOrderId: basket.salesOrderId ?? null }))])
  return out
}

/** owr-s2-5 step 1 (O5 b; prototype office.js:51): "Last changes" = the 7 newest log lines across the orders the reader sees (ONE read). */
export const LAST_CHANGES = 7

/** The part a change is about, beside its noun: a basket's code as it is; a line of the order by its number, "Line 2", never a bare "2". */
export const lastChangePartOf = (subject: LatestChange['subject'], lineWord: string): string | null => (subject.kind === 'LINE' && subject.label !== null && /^\d+$/.test(subject.label) ? `${lineWord} ${subject.label}` : subject.label)

/**
 * Who a "Last changes" row names and its letters face, from the face ONLY (lib/change-log whoViewOf): a person by name (PERSON); a
 * department by its short name, its first letter on a slate face (the prototype's station face, "Stitching department"); "The factory",
 * "Office", "Nexus" by their words. A worker never: the server sends a floor row as its department.
 */
export type LastChangeFace = { readonly kind: 'name'; readonly name: string } | { readonly kind: 'word'; readonly key: string } | { readonly kind: 'department'; readonly name: string; readonly letter: string }
export function lastChangeFaceOf(row: Pick<LatestChange, 'who'>, departments: readonly Department[]): LastChangeFace {
  const who = whoViewOf(row.who)
  if (who.kind !== 'department') return who
  const name = departmentByNo(departments, who.no)?.shortName?.trim() || String(who.no)
  return { kind: 'department', name, letter: [...name][0] ?? '?' }
}

/** The order a row belongs to, as "who · order no · time" says it: its number; a Draft never sent has none ("Draft"). */
export const lastChangeOrderOf = (row: Pick<LatestChange, 'order'>, noNumber: string): string => row.order.number ?? noNumber

/** The prototype's short time of a change ("26/11 07:40"): owr-s2-3 moved it into the change log's part (both doors use it). */
export { shortWhenOf }

// ---- owb-of-lm11 (lead 88 YES: Today = the prototype's parts ONLY) ---------------------------------------------------------------------

/** Today's own list opens only by its deep links: an alert's review (`?open=`), a kind (`?kind=`), a tile (`?tile=`). */
export const TODAY_LIST_TERMS = ['open', 'kind', 'tile'] as const
export const showsTodayList = (search: { get(name: string): string | null }): boolean => TODAY_LIST_TERMS.some((term) => search.get(term) !== null)

/** A row that needs the person (approval, alert, task, mention) as a "Needs you" card: its tone by its severity (high red, else yellow / slate). */
export const rowToneOf = (severity: 'HIGH' | 'MEDIUM' | 'LOW'): 'red' | 'yellow' | 'slate' => (severity === 'HIGH' ? 'red' : severity === 'MEDIUM' ? 'yellow' : 'slate')

/**
 * The factory's own mailbox lets no mail out: where one press repairs it, for whoever may (`silent`: nobody answers there, the app tries
 * again by itself); null: no card. A mailbox somebody paused, or
 * none yet, is a choice and no alarm. Who does none of the orders' acts reads today's queue, which has its own row of it (`acts` false).
 */
export const mailCardOf = (mail: Pick<MailNow, 'because' | 'canConnect' | 'href'> | null, acts: boolean): { readonly href: string; readonly silent: boolean } | null =>
  !acts || !mail?.canConnect ? null : mail.because === 'STOPPED' ? { href: `${mail.href}?connect=1`, silent: false } : mail.because === 'NO_ANSWER' ? { href: mail.href, silent: true } : null
