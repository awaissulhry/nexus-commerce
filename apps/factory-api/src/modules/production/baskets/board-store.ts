import type { Prisma } from '@nexus/factory-db'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { FLOOR_PROBLEM_CODES, minutesOpen, type LateReason, type LateState } from '@nexus/factory-domain/production/baskets/signals'
import { basketPlace, effectiveMoves, farthestPlace, lastMove, type MoveFact, sentBackOf } from '@nexus/factory-domain/production/baskets/place'
import { garmentsAt } from '@nexus/factory-domain/production/baskets/garments'
import { basketRoute, type RouteEditFact, type RouteMarks } from '@nexus/factory-domain/production/baskets/route'
import { departmentOfStep, stepStates, type DepartmentLook, type StepState } from '@nexus/factory-domain/production/baskets/steps'
import { placeForCustomer } from '@nexus/factory-domain/production-brand/board'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { lateOf, promisedDayOf, type Late } from '@nexus/factory-domain/production/late'
import { SCAN_KINDS, scannedOperations, standingKey, standingScans, type ScanFact, type ScanKind } from '@nexus/factory-domain/production/scans/rules'
import { openStretchOf, stretchesOf, type TimingRow } from '@nexus/factory-domain/production/terminal/rules'
import { checkedBasketOf } from '@nexus/factory-domain/quality/final/tiles'
import { reachedCheck, type OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { standingChecksOf } from '../../quality/final/basket-check'
import { bundleFlowsOf, standingWithBasket, withParts } from '../bundles/flow'
import { customerCodesOf } from '../dispatch/world'
import { readOperationsOf, type OperationRow, type Reader } from '../scans/store'
import { finalChecksOf } from './final-inspection'
import { basketMaterialsFor, basketTeamsOf, basketWordsFor, designChangedOf, orderTeamsOf, type SmallPartsReads } from './store'
import { toMeasureOf, type ToMeasure } from './to-measure'
import { NOT_A_REPAIR } from '../work-orders/repair-basket'

/**
 * The facts of many baskets at once (owb- order workflow, S5 fl4), for the Baskets board (./board.ts), the leader's team home
 * (./team.ts) and S2's order Production tab (the board with `salesOrderId`). The caller has checked who reads and passes the
 * scope as a Bundle `where` (the brand wall included for the office); this reads in the tenant's system view (the floor role
 * reads no Party, SalesOrderLine or OrderTeam) and answers facts only — the routes choose what each audience sees (a
 * customer's CODE on the floor, its name in the office; a worker per the site's rules).
 *
 * Each basket's place is server A's ONE pure pair (factory-domain production/baskets/route.ts basketRoute + place.ts
 * basketPlace: its work order's steps plus its route edits, its standing reports plus its hand moves), its department the
 * step's (steps.ts departmentOfStep), its progress the route's steps done of all (steps.ts stepStates), its state the
 * terminal's open stretch at its step (WORKING running, PAUSED paused, else WAITING). Only ACTIVE baskets of released work
 * (RELEASED, IN_PROGRESS, ON_HOLD), at most BASKETS_MAX (oldest first; `more` says the list was cut).
 *
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6): each fact also says what the basket is (`label`, `pieces`: store basketWordsFor)
 * and whether its design changed lately (`newDesign`: store designChangedOf).
 *
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 26, 28): and what it is made of (`material`: store basketMaterialsFor — its cell's
 * colourway's name, as the order page says a line's Material; null: it names nothing).
 *
 * owr-a-f8s (F8 row 30, F18 W6 + W16; S5's OK of 12-05): and four facts of the same pair, no new read but the move's who — `hand` (its
 * step was set by hand in the office: the office user's id, never a name here), `next` (the next department of ITS route), `since`
 * (when it came to the step it is at) and `qualityDone` (its route's quality step passed). See BasketFact.
 */

export const BASKETS_MAX = 600
export const LIVE_WORK = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
/**
 * owr-s5-f3 (FLOOR finish plan row 19; S2's walk of 0106 / 0111; P core.js:218, :227 + rec.js productionTab): work that is done. An
 * ORDER's own read (`finished`) still shows its baskets — every one at Ready to ship, all its steps done — so a ready or delivered order
 * never says "No basket yet. Print and start the work"; the boards and the floor read live work only, as before.
 */
const FINISHED_WORK = ['COMPLETED', 'CLOSED'] as const

/** A team as a board card draws it (its name and picture). */
export interface BasketTeamLook {
  readonly id: string
  readonly name: string
  readonly pictureKind: string
  readonly pictureIcon: string | null
  readonly pictureColour: string | null
}

/** A department as the board draws it (the base's look) and orders it. */
export interface BoardDepartment extends DepartmentLook {
  readonly seq: number
  readonly floorReady: boolean
  readonly status: string
}

export interface BasketFact {
  readonly bundleId: string
  readonly code: string
  /** The number printed on its card: what it was made with. */
  readonly quantity: number
  /** How many garments of it are where it is now (factory-domain baskets/garments): what every page and the customer read. */
  readonly garments: number
  readonly siteId: string
  readonly companyId: string
  readonly workOrderId: string
  readonly workOrderNumber: string
  /** The cell (colour and size of the work order) it belongs to. */
  readonly workOrderSizeId: string
  readonly partyId: string | null
  readonly salesOrderId: string | null
  /** owr-ord-fin1 (P/rec.js:71 whereTable): the order line its cell belongs to (the order page's "Progress by line"); null: none. */
  readonly salesOrderLineId: string | null
  /** The customer's code (the floor's label; null: no customer). */
  readonly customerCode: string | null
  /** The step it is at (null: Ready to ship) and how that is known. */
  readonly operationId: string | null
  readonly how: 'SCANS' | 'MOVE'
  readonly department: BoardDepartment | null
  readonly ready: boolean
  /** The departments of every scanned step of its route (the board's columns in use). */
  readonly routeDepartmentIds: string[]
  /** Its own route in order, each step with its department and where the basket stands in it (a step left out for it too). */
  readonly route: readonly { readonly operationId: string; readonly departmentId: string | null; readonly state: StepState; readonly added: boolean }[]
  readonly state: 'WAITING' | 'WORKING' | 'PAUSED'
  /** The worker of the open stretch at its step (null: nobody, or nobody named). The route decides who may read it. */
  readonly workerId: string | null
  readonly progress: { readonly done: number; readonly total: number }
  /** When its route's last scanned step was reported (the team's "done today"); null: not yet. */
  readonly finishedAt: Date | null
  readonly first: boolean
  /** The floor's own "will be late" that the office has not answered yet: why, and its days. */
  readonly late: { readonly id: string; readonly days: number; readonly reason: LateReason; readonly state: LateState } | null
  /** Late by the factory's one rule (factory-domain production/late): its promised day is over, or the floor says it will be. */
  readonly lateBy: Late | null
  /** The day that rule asks: its order's promise, else its work order's due day; null: none. */
  readonly promised: BusinessDate | null
  readonly problem: { readonly callId: string; readonly typeCode: string; readonly minutes: number; readonly escalated: boolean } | null
  readonly team: BasketTeamLook | null
  /**
   * owr-s5-f4 (look18 N11; P ui.js:105 basketCard `basketTeamBadges`, P teams.js:41 teamsOfBasket): EVERY team the basket is with — the open
   * rows that name it (a split: its own team only), else the team in charge and every row of the whole order (two teams together: both) —
   * by ./store basketTeamsOf, the rule "My team" keeps its own baskets by (owr-s5-43). In charge first. None: [].
   */
  readonly teams: readonly BasketTeamLook[]
  /** The size of its garments (its cell's). */
  readonly size: string
  /** Made to one person's measures: its `size` is only the size the pattern starts from. */
  readonly toMeasure: ToMeasure | null
  /** owb-fl-lm8: what the basket is (the product's name and the part it carries) and its pieces when not one garment. */
  readonly label: string | null
  readonly pieces: number | null
  /** owb-fl-lm8: a "The design changed: …" note for the floor of its work order stands. */
  readonly newDesign: boolean
  /** It was sent back to be worked again, and that is what counts (place.ts sentBackOf). */
  readonly sentBack: boolean
  /** owb-fl-lm11: what it is made of (its cell's colourway's name, the order page's Material); null: it names nothing. */
  readonly material: string | null
  /** owr-s5-6 (F5): its order is restricted on the floor (need to know: the rows' "Restricted" chip). */
  readonly restricted: boolean
  /** A garment that came back and is mended (its row says "Repair"). */
  readonly repair: boolean
  /** owr-s5-6 (F5): its work order is on hold (the rows' ONE "On hold" chip in the place of the state). */
  readonly onHold: boolean
  /**
   * owr-a-f8s (F8 row 30 "its step was set by hand · who · time"; P core.js:582 `b.hand` set only by an office move, fsteps.js:105 a floor
   * move clears it): its place is a hand move's (`how` MOVE) and its newest move that counts (place.ts lastMove: an UNDO and the move it
   * undoes count for nothing) was made in the office — no floor device, no worker, an office user — AND the basket still stands where
   * that move put it (its place is the move's own step: basketPlace with no report). The user's ID and the move's time only: who may
   * read the name is the route's (board.ts: the office reader alone). Null: no move counts, the newest was made on the floor, a report
   * newer than the move walked it on, or its work is finished (it stands at Ready to ship by the finished work, not by a move).
   * DIFFERS FROM P (the lead 12-05, honest UI: a fact is said only while it holds): P keeps `b.hand` after a floor Done (core.js done()
   * does not clear it); here a floor Done that walks the basket on clears it — its step is then the scan's, not the hand's.
   */
  readonly hand: { readonly userId: string; readonly at: Date } | null
  /**
   * owr-a-f8s (W6 "‹here› → ‹next› next"; P core.js:40 nextStage): the department of the first step of ITS OWN route after the step it is
   * at that stands in another department (a step skipped for it is not on its route; a step of no department — outside — is passed
   * over). Null: no department follows (Ready to ship next), or it stands at Ready to ship.
   */
  readonly next: BoardDepartment | null
  /**
   * owr-a-f8s (W6 "since dd/mm"): when it came to the step it is at — the newest of its newest hand move that counts (`how` MOVE) and the
   * standing reports that walked it there (of the steps before its place, from the move's step on: those newer than the move). Null:
   * nothing has moved it yet (it stands at its first step since it was printed; P: no "since" before a basket moves).
   */
  readonly since: Date | null
  /**
   * owr-a-f8s (W16 "Quality check: n of m passed."): its route has a quality step (a scanned INSPECTION step, production/baskets/moves
   * noQualityStep's rule), it is past every one, AND each was really reported (a standing report at the step): true; not yet, or taken
   * past one by hand: false. Null: its own route has no quality step.
   */
  readonly qualityDone: boolean | null
  /**
   * It is past a quality step nobody reported: a hand move took it on. `userId`: the office person of that move (an id here; the name is
   * the route's to give), null for a move on the floor. Null: nothing was passed over.
   */
  readonly qualitySkipped: { readonly userId: string | null } | null
  /** Its check at the quality step is signed and its release waits (a paper, a second person: production/baskets/check-once.ts). */
  readonly waitsRelease: boolean
  /**
   * It went back once: the farthest place it ever was at, and whether quality had let its garments go. For who reads its way without the steps
   * back (the customer: production-brand/board placeForCustomer); the office and the floor read where it is. Null: it never went back.
   */
  readonly farthest: { readonly ready: boolean; readonly departmentId: string | null; readonly released: boolean } | null
  /** Its garments are checked with a check of the whole order (a sampling plan), it is at its quality step or past it, and they are not released: ./final-inspection.ts. */
  readonly orderCheck: OrderCheck | null
}

const asWords = (value: Prisma.JsonValue | null): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, word]) => (typeof word === 'string' ? [[key, word]] : []))) : {}

/** The departments of these companies (and the whole factory's), every status (an old step may name a closed one). */
export async function departmentsOf(db: Reader, companyIds: readonly string[]): Promise<BoardDepartment[]> {
  const rows = await db.department.findMany({
    where: { OR: [{ companyId: null }, ...(companyIds.length > 0 ? [{ companyId: { in: [...new Set(companyIds)] } }] : [])] },
    orderBy: [{ seq: 'asc' }, { number: 'asc' }],
    select: { id: true, number: true, name: true, shortName: true, tone: true, icon: true, nameI18n: true, workCentreKind: true, seq: true, floorReady: true, status: true },
  })
  return rows.map((row) => ({ ...row, nameI18n: asWords(row.nameI18n), status: row.status as string }))
}

/** Each step's department of these work orders (route step's, else the library operation's, else its kind's default). */
async function stepDepartments(db: Reader, operationsOf: ReadonlyMap<string, OperationRow[]>, departments: readonly BoardDepartment[]): Promise<Map<string, BoardDepartment | null>> {
  const ids = [...operationsOf.values()].flat().map((operation) => operation.id)
  const rows = ids.length === 0 ? [] : await db.workOrderOperation.findMany({ where: { id: { in: ids } }, select: { id: true, routingOperation: { select: { departmentId: true } }, libraryOperation: { select: { departmentId: true } } } })
  const factsOf = new Map(rows.map((row) => [row.id, row]))
  const out = new Map<string, BoardDepartment | null>()
  for (const operation of [...operationsOf.values()].flat()) {
    const facts = factsOf.get(operation.id)
    const look = departmentOfStep({ routingDepartmentId: facts?.routingOperation?.departmentId ?? null, operationDepartmentId: facts?.libraryOperation?.departmentId ?? null, workCentreKind: operation.workCentreKind }, departments)
    out.set(operation.id, look ? (departments.find((department) => department.id === look.id) ?? null) : null)
  }
  return out
}

const BUNDLE = {
  id: true,
  code: true,
  quantity: true,
  part: true,
  parentBundleId: true,
  siteId: true,
  workOrderId: true,
  workOrderSizeId: true,
  createdAt: true,
  workOrder: { select: { number: true, kind: true, companyId: true, partyId: true, status: true, dueDate: true } },
  workOrderSize: { select: { size: true, salesOrderLine: { select: { id: true, orderId: true, order: { select: { floorRestricted: true, promiseDate: true } } } } } },
} as const satisfies Prisma.BundleSelect

const SCAN = {
  id: true,
  kind: true,
  bundleId: true,
  workOrderOperationId: true,
  correctsId: true,
  goodQuantity: true,
  scrapQuantity: true,
  reworkQuantity: true,
  pauseReasonCode: true,
  workerId: true,
  stationId: true,
  deviceId: true,
  clientScanId: true,
  deviceTime: true,
  serverTime: true,
} as const satisfies Prisma.OperationScanSelect

const groupBy = <Row, Key>(rows: readonly Row[], key: (row: Row) => Key): Map<Key, Row[]> => {
  const out = new Map<Key, Row[]>()
  for (const row of rows) out.set(key(row), [...(out.get(key(row)) ?? []), row])
  return out
}

/** The ACTIVE baskets of released work matching `where`, oldest first: the ones the board reads. */
export const liveBaskets = (where: Prisma.BundleWhereInput, finished = false): Prisma.BundleWhereInput => ({
  AND: [where, { status: 'ACTIVE' }, { workOrder: { status: { in: finished ? [...LIVE_WORK, ...FINISHED_WORK] : [...LIVE_WORK] } } }],
})
const OLDEST_FIRST: Prisma.BundleOrderByWithRelationInput[] = [{ createdAt: 'asc' }, { id: 'asc' }]

/** owb-fl-lm9: the ids of the baskets basketFacts reads (the same baskets, order and limit), for a count without the facts. */
export async function liveBasketIds(db: Reader, where: Prisma.BundleWhereInput): Promise<string[]> {
  return (await db.bundle.findMany({ where: liveBaskets(where), orderBy: OLDEST_FIRST, take: BASKETS_MAX, select: { id: true } })).map((row) => row.id)
}

/** owr-a-f8s: a hand move as the board reads it — the pair's fact and who made it (`hand`: an office user, no device, no worker). */
type BoardMove = MoveFact & { readonly note: string | null } & { readonly userId: string | null; readonly deviceId: string | null; readonly workerId: string | null }

/**
 * owr-a-f8s (W6): when the basket came to its place (BasketFact `since`). `order`: its route's scanned steps in route order; `at`: its
 * place's index there (order.length: Ready to ship). With a hand move deciding the place: from the step that move put it at (basketPlace
 * with no report — the anchor's first scanned step), the reports NEWER than the move walked it on (place.ts: one at the move's moment is
 * older); with none: every report before the place did.
 */
function sinceOf(route: readonly (OperationRow & RouteMarks)[], order: readonly OperationRow[], at: number, standing: ReadonlyMap<string, { readonly serverTime: Date }>, bundleId: string, moves: readonly BoardMove[], how: 'SCANS' | 'MOVE'): Date | null {
  const move = how === 'MOVE' ? lastMove(moves) : null
  const entry = move ? basketPlace(route, new Map(), bundleId, moves).operationId : null
  const from = move === null ? 0 : entry === null ? order.length : Math.max(0, order.findIndex((operation) => operation.id === entry))
  const times = order.slice(from, at).flatMap((operation) => {
    const report = standing.get(standingKey(bundleId, operation.id))
    return report && (move === null || report.serverTime.getTime() > move.serverTime.getTime()) ? [report.serverTime.getTime()] : []
  })
  if (move) times.push(move.serverTime.getTime())
  return times.length === 0 ? null : new Date(Math.max(...times))
}

/** A date column as its day. */
const dayOf = (date: Date | null | undefined): string | null => (date ? date.toISOString().slice(0, 10) : null)

/** A team row's look as the cards draw it. */
const teamLookOf = (team: { readonly id: string; readonly name: string; readonly pictureKind: unknown; readonly pictureIcon: string | null; readonly pictureColour: string | null }): BasketTeamLook => ({ id: team.id, name: team.name, pictureKind: team.pictureKind as string, pictureIcon: team.pictureIcon, pictureColour: team.pictureColour })

/**
 * Of these baskets, the ones whose check quality signed or still owes and whose garments it never let go: a signed check of the basket with no
 * release, or a check of the whole order with no release of its cell. A release taken back later was one; one its own inspector undid at once never was.
 */
async function neverReleasedOf(db: Reader, baskets: readonly { readonly id: string; readonly workOrderId: string; readonly workOrderSizeId: string }[]): Promise<Set<string>> {
  if (baskets.length === 0) return new Set()
  const ids = baskets.map((basket) => basket.id)
  const signed = await db.inspection.findMany({ where: { status: 'PASSED', OR: [{ bundleId: { in: ids } }, { bundleId: null, workOrderId: { in: [...new Set(baskets.map((basket) => basket.workOrderId))] } }] }, select: { id: true, bundleId: true, workOrderId: true } })
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: [...new Set(baskets.map((basket) => basket.workOrderSizeId))] } }, select: { inspectionId: true, workOrderSizeId: true, quantity: true, reversals: { where: { quiet: true }, select: { quantity: true } } } })
  return new Set(
    baskets.flatMap((basket) => {
      const checks = signed.filter((check) => check.bundleId === basket.id || (check.bundleId === null && check.workOrderId === basket.workOrderId))
      const released = releases.some((release) => release.quantity > release.reversals.reduce((sum, undone) => sum + undone.quantity, 0) && release.workOrderSizeId === basket.workOrderSizeId && checks.some((check) => check.id === release.inspectionId))
      return checks.length > 0 && !released ? [basket.id] : []
    }),
  )
}

/**
 * A basket as its customer sees it: at the one place of placeForCustomer (production-brand/board), which never walks back. EVERY reader of the
 * customer's side asks with this, so its board, its order's page, its list and its links say one thing.
 */
export function asCustomerSees(basket: BasketFact, departments: readonly BoardDepartment[]): BasketFact {
  const place = placeForCustomer({ ...basket, waitsRelease: basket.waitsRelease || basket.orderCheck !== null, departmentId: basket.department?.id ?? null, route: basket.routeDepartmentIds })
  if (place.ready === basket.ready && place.departmentId === (basket.department?.id ?? null)) return basket
  return { ...basket, ready: place.ready, department: place.departmentId === null ? null : (departments.find((row) => row.id === place.departmentId) ?? (basket.department?.id === place.departmentId ? basket.department : null)) }
}

/** How far a basket has come, 0 to 1: by its reported pieces; for its customer by its place on its route (`asCustomerSees`), which never walks back. */
export const basketFar = (basket: BasketFact, reads: 'office' | 'customer'): number =>
  reads === 'office' ? basket.progress.done / (basket.progress.total || 1) : basket.routeDepartmentIds.indexOf(basket.department?.id ?? '') / (basket.routeDepartmentIds.length || 1)

/** The facts of the ACTIVE baskets of released work matching `where` (see the file's head). */
export async function basketFacts(db: Reader, where: Prisma.BundleWhereInput, now: Date, reads: SmallPartsReads = {}, finished = false): Promise<{ readonly facts: BasketFact[]; readonly departments: BoardDepartment[]; readonly more: boolean }> {
  const found = await db.bundle.findMany({
    where: liveBaskets(where, finished),
    orderBy: OLDEST_FIRST,
    take: BASKETS_MAX + 1,
    select: BUNDLE,
  })
  const more = found.length > BASKETS_MAX
  const bundles = found.slice(0, BASKETS_MAX)
  const departments = await departmentsOf(db, bundles.map((bundle) => bundle.workOrder.companyId))
  if (bundles.length === 0) return { facts: [], departments, more }
  // "Late" is asked on the clock of the plant each basket is made at: after midnight there, yesterday's promise is late.
  const sites = await db.site.findMany({ where: { id: { in: [...new Set(bundles.map((bundle) => bundle.siteId))] } }, select: { id: true, timezone: true } })
  const todayAt = new Map(sites.map((site) => [site.id, businessDate(now, site.timezone)]))
  const bundleIds = bundles.map((bundle) => bundle.id)
  const workOrderIds = [...new Set(bundles.map((bundle) => bundle.workOrderId))]

  // gh-s4 (speed sweep S5): every work order's operations in one read of each kind, not two reads per work order.
  const operationsOf = await readOperationsOf(db, workOrderIds)
  const departmentOf = await stepDepartments(db, operationsOf, departments)

  const edits = groupBy(await db.basketRouteEdit.findMany({ where: { bundleId: { in: bundleIds } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: { bundleId: true, kind: true, operationId: true } }), (row) => row.bundleId)
  // owr-a-f8s: + who made each move (userId, deviceId, workerId) for `hand` — an id here; the name is the route's to give.
  const moves = groupBy(await db.basketMove.findMany({ where: { bundleId: { in: bundleIds } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: { id: true, bundleId: true, kind: true, fromOperationId: true, toOperationId: true, undoesId: true, reason: true, note: true, serverTime: true, userId: true, deviceId: true, workerId: true } }), (row) => row.bundleId)
  const scans = await db.operationScan.findMany({ where: { bundleId: { in: bundleIds } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: SCAN })
  const counts = scans.filter((scan) => (SCAN_KINDS as readonly string[]).includes(scan.kind)) as unknown as (ScanFact & { kind: ScanKind })[]
  const own = standingScans(counts)
  const timingOf = groupBy(scans, (scan) => `${scan.bundleId}|${scan.workOrderOperationId}`)
  const flowOf = await bundleFlowsOf(db, bundles, operationsOf, own)
  // A part that was split off stands where its basket's reports brought it.
  const standing = withParts(own, bundles, flowOf)

  const flagged = new Set((await db.basketFlag.findMany({ where: { bundleId: { in: bundleIds }, kind: 'FIRST', clearedAt: null }, select: { bundleId: true } })).map((row) => row.bundleId))
  const lates = await db.floorLateWarning.findMany({ where: { workOrderId: { in: workOrderIds }, state: 'OPEN' }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, workOrderId: true, bundleId: true, days: true, reason: true, state: true } })
  const problems = await db.helpCall.findMany({
    where: { bundleId: { in: bundleIds }, status: { in: [...OPEN_CALL_STATUSES] }, type: { code: { in: [...FLOOR_PROBLEM_CODES] } } },
    orderBy: [{ sentAt: 'desc' }, { id: 'asc' }],
    select: { id: true, bundleId: true, sentAt: true, escalatedAt: true, type: { select: { code: true } } },
  })
  const salesOrderIds = [...new Set(bundles.flatMap((bundle) => (bundle.workOrderSize.salesOrderLine?.orderId ? [bundle.workOrderSize.salesOrderLine.orderId] : [])))]
  const orderTeams = salesOrderIds.length === 0
    ? []
    : await db.orderTeam.findMany({
        where: { salesOrderId: { in: salesOrderIds }, endedAt: null },
        orderBy: [{ inCharge: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { salesOrderId: true, bundleIds: true, inCharge: true, team: { select: { id: true, name: true, pictureKind: true, pictureIcon: true, pictureColour: true } } },
      })
  const codes = await customerCodesOf(db, workOrderIds)
  const garmentsHere = (bundle: (typeof bundles)[number]): number => {
    const route = basketRoute(operationsOf.get(bundle.workOrderId) ?? [], (edits.get(bundle.id) ?? []) as RouteEditFact[])
    const done = (FINISHED_WORK as readonly string[]).includes(bundle.workOrder.status)
    const place = basketPlace(route, standing, bundle.id, (moves.get(bundle.id) ?? []) as BoardMove[])
    return garmentsAt(bundle, route, done ? null : place.operationId, flowOf.get(bundle.id)!)
  }
  // owr-s5-2 step 5b: a molded part's profile mark, where the caller's reader may read the profile (the system view, the office).
  const garmentsOf = new Map(bundles.map((bundle) => [bundle.id, garmentsHere(bundle)]))
  const words = await basketWordsFor(db, bundles.map((bundle) => ({ ...bundle, quantity: garmentsOf.get(bundle.id)! })), reads)
  const materials = await basketMaterialsFor(db, bundles)
  const changed = await designChangedOf(db, workOrderIds, now)
  const toMeasure = await toMeasureOf(db, bundles.map((bundle) => bundle.workOrderSizeId))
  const checks = await standingChecksOf(db, bundles.map((bundle) => checkedBasketOf(bundle.id, basketRoute(operationsOf.get(bundle.workOrderId) ?? [], (edits.get(bundle.id) ?? []) as RouteEditFact[]), (moves.get(bundle.id) ?? []) as BoardMove[])))

  const orderChecks = await finalChecksOf(db, workOrderIds)
  const routeOf = (bundle: { readonly id: string; readonly workOrderId: string }) => basketRoute(operationsOf.get(bundle.workOrderId) ?? [], (edits.get(bundle.id) ?? []) as RouteEditFact[])
  const farthest = new Map(bundles.flatMap((bundle) => {
    const far = farthestPlace(routeOf(bundle), standing, bundle.id, (moves.get(bundle.id) ?? []) as BoardMove[])
    return far ? [[bundle.id, far] as const] : []
  }))
  const neverReleased = await neverReleasedOf(db, bundles.filter((bundle) => farthest.has(bundle.id)))

  const facts = bundles.map((bundle): BasketFact => {
    const operations = operationsOf.get(bundle.workOrderId) ?? []
    const route = basketRoute(operations, (edits.get(bundle.id) ?? []) as RouteEditFact[])
    const basketMoves = (moves.get(bundle.id) ?? []) as BoardMove[]
    const place = basketPlace(route, standing, bundle.id, basketMoves)
    const steps = stepStates(route, place)
    const promised = promisedDayOf([dayOf(bundle.workOrderSize.salesOrderLine?.order.promiseDate)], dayOf(bundle.workOrder.dueDate))
    const scanned = steps.filter((step) => step.state !== 'SKIPPED')
    // owr-s5-f3 (row 19): a basket of finished work stands at Ready to ship, every step done, nobody on it (FINISHED_WORK above).
    const done = (FINISHED_WORK as readonly string[]).includes(bundle.workOrder.status)
    const operationId = done ? null : place.operationId
    const department = operationId ? (departmentOf.get(operationId) ?? null) : null
    const rows = operationId ? ((timingOf.get(`${bundle.id}|${operationId}`) ?? []) as TimingRow[]) : []
    const open = openStretchOf(stretchesOf(rows))
    const salesOrderId = bundle.workOrderSize.salesOrderLine?.orderId ?? null
    const teamRows = salesOrderId ? orderTeams.filter((row) => row.salesOrderId === salesOrderId) : []
    const team = (teamRows.find((row) => row.bundleIds.includes(bundle.id)) ?? teamRows.find((row) => row.bundleIds.length === 0))?.team ?? null
    // owr-s5-f4 (look18 N11): every team it is with (two teams together: both), in charge first (the rows' order).
    const teamIds = basketTeamsOf(teamRows.map((row) => ({ teamId: row.team.id, inCharge: row.inCharge, bundleIds: row.bundleIds })), bundle.id)
    const teams = teamIds.flatMap((id) => {
      const row = teamRows.find((one) => one.team.id === id)
      return row ? [teamLookOf(row.team)] : []
    })
    const late = lates.find((row) => row.workOrderId === bundle.workOrderId && (row.bundleId === null || row.bundleId === bundle.id)) ?? null
    const problem = problems.find((row) => row.bundleId === bundle.id) ?? null
    const last = scannedOperations(route).at(-1) ?? null
    // owr-a-f8s: its route's scanned steps and where its place stands among them (Ready to ship: past the last).
    const order = scannedOperations(route)
    const at = operationId === null ? order.length : order.findIndex((operation) => operation.id === operationId)
    const newest = lastMove(basketMoves)
    // The step the newest move put it at (no report counted): `hand` holds only while it still stands there (a newer report walks it on).
    const stillThere = newest !== null && basketPlace(route, new Map(), bundle.id, basketMoves).operationId === place.operationId
    const hand = !done && place.how === 'MOVE' && stillThere && newest !== null && newest.deviceId === null && newest.workerId === null && newest.userId !== null ? { userId: newest.userId, at: newest.serverTime } : null
    const qualityIds = new Set(order.filter((operation) => operation.workCentreKind === 'INSPECTION').map((operation) => operation.id))
    const pastQuality = steps.filter((step) => qualityIds.has(step.operationId) && (done || step.state === 'DONE'))
    const skipped = pastQuality.filter((step) => !standing.has(standingKey(bundle.id, step.operationId)))
    // Who took it past: the newest move that counts from the quality step or before it to a step after it (or to Ready to ship).
    const seqOf = (id: string | null) => (id === null ? Number.POSITIVE_INFINITY : (route.find((operation) => operation.id === id)?.seq ?? Number.POSITIVE_INFINITY))
    const skippedSeq = Math.min(...skipped.map((step) => seqOf(step.operationId)))
    const far = farthest.get(bundle.id)
    const qualityReported = [...qualityIds].every((id) => standing.has(standingKey(bundle.id, id)))
    const skippedBy = skipped.length === 0 ? null : (effectiveMoves(basketMoves).filter((move) => seqOf(move.toOperationId) > skippedSeq).at(-1) ?? null)
    return {
      bundleId: bundle.id,
      code: bundle.code,
      quantity: bundle.quantity,
      garments: garmentsOf.get(bundle.id)!,
      siteId: bundle.siteId,
      companyId: bundle.workOrder.companyId,
      workOrderId: bundle.workOrderId,
      workOrderNumber: bundle.workOrder.number,
      workOrderSizeId: bundle.workOrderSizeId,
      partyId: bundle.workOrder.partyId,
      salesOrderId,
      salesOrderLineId: bundle.workOrderSize.salesOrderLine?.id ?? null,
      customerCode: codes.get(bundle.workOrderId) ?? null,
      operationId,
      how: place.how,
      department,
      ready: operationId === null,
      routeDepartmentIds: [...new Set(scannedOperations(route).flatMap((operation) => (departmentOf.get(operation.id) ? [departmentOf.get(operation.id)!.id] : [])))],
      route: steps.map((step) => ({ operationId: step.operationId, departmentId: departmentOf.get(step.operationId)?.id ?? null, state: done && step.state !== 'SKIPPED' ? 'DONE' : step.state, added: step.added })),
      state: open?.open === 'RUNNING' ? 'WORKING' : open?.open === 'PAUSED' ? 'PAUSED' : 'WAITING',
      workerId: open?.workerId ?? null,
      progress: { done: done ? scanned.length : scanned.filter((step) => step.state === 'DONE').length, total: scanned.length },
      finishedAt: last ? (standing.get(standingKey(bundle.id, last.id))?.serverTime ?? null) : null,
      first: flagged.has(bundle.id),
      late: late ? { id: late.id, days: late.days, reason: late.reason as LateReason, state: late.state as LateState } : null,
      lateBy: lateOf({ finished: operationId === null, promised, today: todayAt.get(bundle.siteId) ?? businessDate(now), floorDays: late?.days ?? null }),
      promised,
      problem: problem ? { callId: problem.id, typeCode: problem.type.code, minutes: minutesOpen(problem.sentAt, now), escalated: problem.escalatedAt !== null } : null,
      team: team ? teamLookOf(team) : null,
      teams,
      size: bundle.workOrderSize.size,
      toMeasure: toMeasure.get(bundle.workOrderSizeId) ?? null,
      label: words.get(bundle.id)?.label ?? null,
      pieces: words.get(bundle.id)?.pieces ?? null,
      newDesign: changed.has(bundle.workOrderId),
      sentBack: !done && sentBackOf(basketMoves, operationId !== null && route.find((operation) => operation.id === operationId)?.workCentreKind === 'INSPECTION') !== null,
      material: materials.get(bundle.id) ?? null,
      restricted: bundle.workOrderSize.salesOrderLine?.order.floorRestricted ?? false,
      repair: bundle.workOrder.kind === 'REPAIR',
      onHold: bundle.workOrder.status === 'ON_HOLD',
      hand,
      next: operationId === null || at < 0 ? null : (order.slice(at + 1).map((operation) => departmentOf.get(operation.id) ?? null).find((look): look is BoardDepartment => look !== null && look.id !== department?.id) ?? null),
      since: sinceOf(route, order, at < 0 ? 0 : at, standing, bundle.id, basketMoves, place.how),
      qualityDone: qualityIds.size === 0 ? null : pastQuality.length === qualityIds.size && skipped.length === 0,
      qualitySkipped: skippedBy ? { userId: skippedBy.deviceId === null && skippedBy.workerId === null ? skippedBy.userId : null } : null,
      waitsRelease: checks.get(bundle.id)?.release === null,
      orderCheck: orderChecks.get(bundle.id) ?? null,
      farthest: far ? { ready: far.operationId === null, departmentId: far.operationId ? (departmentOf.get(far.operationId)?.id ?? null) : null, released: far.operationId === null && qualityReported && !neverReleased.has(bundle.id) } : null,
    }
  })
  return { facts, departments, more }
}

/** Of these orders, the ones with a basket still at a step (quality released them: it is being packed). By the same pair of route and place. */
export async function ordersStillPacking(db: Reader, salesOrderIds: readonly string[]): Promise<Set<string>> {
  if (salesOrderIds.length === 0) return new Set()
  const bundles = await db.bundle.findMany({
    where: { ...liveBaskets({ AND: [NOT_A_REPAIR, { workOrderSize: { salesOrderLine: { is: { orderId: { in: [...salesOrderIds] } } } } }] }) },
    select: { id: true, workOrderSize: { select: { salesOrderLine: { select: { orderId: true } } } } },
  })
  const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
  return new Set(bundles.flatMap((bundle) => (places.get(bundle.id)?.operationId && bundle.workOrderSize.salesOrderLine ? [bundle.workOrderSize.salesOrderLine.orderId] : [])))
}

/** The Bundle `where` of a sales order's baskets (its lines' cells). */
export const ofSalesOrder = (salesOrderId: string): Prisma.BundleWhereInput => ({ workOrderSize: { salesOrderLine: { is: { orderId: salesOrderId } } } })

/**
 * The Bundle `where` of a team's baskets: the bundles of the orders it has an open OrderTeam row of (a row naming baskets: those
 * only). `rows`: the team's open rows.
 */
export function ofTeamOrders(rows: readonly { readonly salesOrderId: string; readonly bundleIds: readonly string[] }[]): Prisma.BundleWhereInput {
  if (rows.length === 0) return { id: { in: [] } }
  return {
    OR: rows.map((row) => (row.bundleIds.length > 0 ? { id: { in: [...row.bundleIds] } } : ofSalesOrder(row.salesOrderId))),
  }
}

/**
 * owr-s5-43 step 2 (look F2 (1); NEED TO KNOW; P/floor.js:30 myScope, P/teams.js:40 teamsOfBasket): of the facts `ofTeamOrders` reached,
 * the team's OWN baskets only — those whose teams (store basketTeamsOf over every open team row of their order) include it. A row of the
 * whole order (no baskets named: the team in charge, a team added after the print, two teams together) reached every basket of the order,
 * also one another team's row names (a split): that basket is the other team's and leaves this team's lists. Only removes. Read in the
 * system view (the floor role reads no OrderTeam). `rows`: the team's own open rows (a named basket's order when the fact names none).
 */
export async function onlyTeamBaskets<Fact extends Pick<BasketFact, 'bundleId' | 'salesOrderId'>>(db: Reader, teamId: string, rows: readonly { readonly salesOrderId: string; readonly bundleIds: readonly string[] }[], facts: readonly Fact[]): Promise<Fact[]> {
  const orderOf = (fact: Fact): string | null => fact.salesOrderId ?? rows.find((row) => row.bundleIds.includes(fact.bundleId))?.salesOrderId ?? null
  const teamsOf = await orderTeamsOf(
    db,
    facts.flatMap((fact) => {
      const orderId = orderOf(fact)
      return orderId ? [orderId] : []
    }),
  )
  return facts.filter((fact) => {
    const orderId = orderOf(fact)
    return orderId !== null && basketTeamsOf(teamsOf.get(orderId) ?? [], fact.bundleId).includes(teamId)
  })
}

/**
 * Where each of these baskets is (Give to…'s seam: a bundle named without its step), by the same pair: its work order's steps
 * plus its route edits, its standing reports plus its hand moves. Read in the caller's own scope (the floor reads its site's
 * bundles, scans, moves and edits).
 */
export async function basketPlacesOf(db: Reader, bundleIds: readonly string[]): Promise<Map<string, { readonly workOrderId: string; readonly operationId: string | null; readonly reached: boolean; readonly past: boolean }>> {
  const ids = [...new Set(bundleIds)]
  const bundles = ids.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: ids } }, select: { id: true, workOrderId: true } })
  const out = new Map<string, { workOrderId: string; operationId: string | null; /** It is at its quality step or past it. */ reached: boolean; /** Past it. */ past: boolean }>()
  if (bundles.length === 0) return out
  const edits = groupBy(await db.basketRouteEdit.findMany({ where: { bundleId: { in: ids } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: { bundleId: true, kind: true, operationId: true } }), (row) => row.bundleId)
  const moves = groupBy(await db.basketMove.findMany({ where: { bundleId: { in: ids } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: { id: true, bundleId: true, kind: true, fromOperationId: true, toOperationId: true, undoesId: true, serverTime: true } }), (row) => row.bundleId)
  const counts = (await db.operationScan.findMany({ where: { bundleId: { in: ids }, kind: { in: [...SCAN_KINDS] } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: SCAN })) as unknown as (ScanFact & { kind: ScanKind })[]
  const operationsOf = await readOperationsOf(db, [...new Set(bundles.map((bundle) => bundle.workOrderId))]) // gh-s4 (speed sweep S5)
  const standing = await standingWithBasket(db, bundles, operationsOf, standingScans(counts))
  for (const bundle of bundles) {
    const route = basketRoute(operationsOf.get(bundle.workOrderId) ?? [], (edits.get(bundle.id) ?? []) as RouteEditFact[])
    const { operationId } = basketPlace(route, standing, bundle.id, (moves.get(bundle.id) ?? []) as MoveFact[])
    out.set(bundle.id, { workOrderId: bundle.workOrderId, operationId, ...reachedCheck(route, operationId) })
  }
  return out
}
