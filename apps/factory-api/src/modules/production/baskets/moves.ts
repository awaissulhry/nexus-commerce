import type { z } from 'zod'
import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { badEventRefusal, type SyncRefusal } from '@nexus/factory-domain/floor-sync/rules'
import { newId } from '@nexus/factory-domain/core/ids'
import { overrideOutcome, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { holds } from '@nexus/factory-domain/core/permissions'
import { parseInstant } from '@nexus/factory-domain/core/time'
import { countWaitsCheck, goesBehindItsRelease, isQualitySendBack, isReworkReturn, moveDecision, packFirstCheck, QUALITY_SEND_BACK_REASON, stayWords, undoDecision, type MoveDecision, type MoveKind, type MoveReason } from '@nexus/factory-domain/production/baskets/moves'
import { PRODUCTION_BASKETS_MOVE, PRODUCTION_BASKETS_ROUTE } from '@nexus/factory-domain/production/baskets/permissions'
import { QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { basketPlace } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute, scannedSteps, type RouteMarks } from '@nexus/factory-domain/production/baskets/route'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { DONE_UNDONE_REASON } from '@nexus/factory-domain/production/onbehalf/rules'
import { countWaitsRefusal, officeUndoRefusal, standingScans, undoDelay } from '@nexus/factory-domain/production/scans/rules'
import { passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { releasedBasketRefusal } from '@nexus/factory-domain/quality/release/basket'
import { standingWithBasket } from '../bundles/flow'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { basketHoldsOnScan } from '../../quality/holds/checks'
import { releasedBaskets } from '../../quality/final/basket-check'
import { isPastQuality, uncheckedOf } from '../../quality/final/waits-inspection'
// owr-s5-c15-fold (BLOCKS.md C12, C13): a passed basket moves, the act declaring its passes.
import { basketNameOfCode } from './name'
import { declarePasses } from './pass-declare'
import { lockBundleForScan } from '../bundles/store'
import { floorOrOffice, refuse, scanWorkOrder, systemView } from '../scans/access'
import { workStationOf, lockBundleScans, readBundleScans, readOperations, scanWorkOrderLock, type OperationRow, type Reader, type ScanHeader } from '../scans/store'
import { floorRecordSubjectFor } from '../settings/subject'
import { employeesOf } from '../terminal/store'
import { newCountWaits } from './new-count-waits'
import { asUnknownBasket, departmentLooks, NOT_A_BASKET_WORDS, operationsOf as operationsOfOrders, readEdits, readMoves, stepDepartmentsOf } from './store'
import type { Applied, QueuedEvent } from '../../../platform/floor-sync/kinds'
import { moveBody, undoQueuedBody } from './contract'
import { onlineTryOf } from './online-try'
// S5 N26: who had which basket (the office's history), written in the move's own command.
import { prefetchTrack, trackActs, type TrackAct } from '../history/track'

/**
 * Moving baskets by hand (owb- order workflow, S5 fl2; build/briefs/owb-fl2.md step 2; LF _owb-fl-common.md § 1 D, § 2 settles 7,
 * 8; § 3 "fl2"):
 *
 *   POST /production/baskets/move                   1 to 50 baskets, one act (one `groupId`): FORWARD and TAKEN_HERE with
 *                                                   production.baskets.move, BACK with production.baskets.route and a reason.
 *                                                   Each basket moves by factory-domain baskets/moves moveDecision on its own
 *                                                   route and place, or stays (counted, with its words): a step not on its
 *                                                   route (another work order's step id), at it already, Ready to ship
 *                                                   before its last step is reported, on hold
 *   POST /production/baskets/moves/:groupId/undo    every move of the act that still counts, undone (a new UNDO row each, back
 *                                                   to where it came from): the mover's own while nobody moved the basket
 *                                                   since needs production.baskets.move; another person's production.baskets.route
 *
 * owr-s5-ov-c4 (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C41, C42; the Owner's override rule of 12-03/04):
 *   C41  the quality inspector's "Not good: send back to ‹step›" (P floor.js:69, fplus.js:126, core.js:586): a move BACK with REDO by who
 *        moves baskets and records the inspections (the floor inspector; no new right), of baskets that stand at a quality step
 *        (INSPECTION), else 403 as before. Its audit says `by: 'QUALITY'`; the team leader is told: production.basket_sent_back (ids
 *        only, one per work order). No For-you line: P draws none.
 *   C42  "Ready to ship anyway": Ready to ship before the last step is reported (PACK_FIRST) is the override kit's warning for who holds
 *        production.baskets.route — the WHOLE act answers 409 `override/PACK_FIRST` (nothing moves) until a reason names it; then those
 *        baskets go to Ready to ship too and every audit row carries `overridden`. Anyone else: the stay, as before.
 *
 * A move may name a DEPARTMENT in the place of a step (`toDepartmentId`; the office's Production page): each basket goes to that department's
 * step on its own route, forward or back as it stands, all in the act's one group (its one Undo).
 *
 * ONE command each, in the scans' lock order (the work order, then each basket), keyed `<device>.<clientEventId>` on the floor
 * (the queue's kinds production.baskets.move / moveUndo replay it unchanged). A move writes a BasketMove row and NEVER a scan,
 * a pay line (EarningsEntry) or a cost entry; the database's G5 trigger keeps the steps of the basket's own work order. The
 * worker is named only where the site's floor rules name workers (floorRecordSubjectFor); the office reads the act on the
 * order as "Changed on the floor" (an audit row on its SalesOrder: the order log reads those; the customer never does — not in
 * the log's customer ALLOW-list).
 */

export interface MoveInput {
  readonly bundleIds: readonly string[]
  readonly toOperationId: string | null
  /**
   * The office's Production page: each basket goes to this department's step on ITS OWN route, so one press moves baskets of several work
   * orders (`toOperationId` is null then). With `kind` BACK, a basket that has not reached the department yet goes forward to it instead.
   */
  readonly toDepartmentId?: string | undefined
  readonly kind: MoveKind
  readonly reason?: MoveReason | undefined
  readonly note?: string | undefined
  readonly clientEventId: string
  readonly occurredAt?: string | undefined
  /** owr-s5-ov-c4 (C42): PACK_FIRST passed with a reason ("Ready to ship anyway"). */
  readonly override?: OverrideInput | undefined
}

export interface MoveAnswer {
  readonly groupId: string
  readonly moved: number
  readonly stay: number
  readonly stayWords: readonly string[]
  /** The baskets that moved, each with where it went (null: Ready to ship). */
  readonly baskets: readonly { readonly bundleId: string; readonly to: string | null }[]
}

const keyOf = (context: FloorContext | OfficeContext, clientEventId: string) => (context.audience === 'floor' ? `${context.deviceId}.${clientEventId}` : `office.${clientEventId}`)

/**
 * An act that changed nothing (every basket stayed: at its step already, not on its route, held, marked already …) still records
 * that it ran, on each basket it named: core/command refuses a command without an audit row, and the act's receipt answers a
 * resend (platform/reasons records a no-change run the same way, on the tenant). No SalesOrder row: the order log shows nothing.
 * Also used by flags.ts and route-edits.ts.
 */
export function auditUnchanged(tools: CommandTools, action: string, baskets: readonly { readonly id: string; readonly companyId: string; readonly siteId: string }[], after: Record<string, unknown>): void {
  for (const basket of baskets) tools.audit({ action, recordType: 'Bundle', recordId: basket.id, companyId: basket.companyId, siteId: basket.siteId, after: { ...after, changed: false } })
}

/** The baskets named, read as the caller (a floor device: its own site), and their work orders reached with the right. */
async function basketsOf(caller: CommandCaller, bundleIds: readonly string[], right: typeof PRODUCTION_BASKETS_MOVE | typeof PRODUCTION_BASKETS_ROUTE | typeof PRODUCTION_SCAN_BEHALF | typeof QUALITY_INSPECTIONS_RECORD, words: string = NOT_A_BASKET_WORDS) {
  const unique = [...new Set(bundleIds)]
  const rows = await caller.withClient((db: Reader) => db.bundle.findMany({ where: { id: { in: unique } }, select: { id: true, code: true, workOrderId: true, workOrderSizeId: true, siteId: true, status: true } }))
  if (rows.length !== unique.length) throw new NotFoundError(words)
  const workOrders = new Map<string, ScanHeader>()
  // Another customer's basket: the same words as an unknown one (the brand wall), never the work order's "not found".
  for (const workOrderId of new Set(rows.map((row) => row.workOrderId))) workOrders.set(workOrderId, await asUnknownBasket(words, () => scanWorkOrder(caller, workOrderId, right)))
  return { rows: unique.map((id) => rows.find((row) => row.id === id)!), workOrders }
}

/** The sales order of each work order cell (the order log's record), read through the tenant's system view. */
async function ordersOf(caller: CommandCaller, cellIds: readonly string[]): Promise<Map<string, string>> {
  return systemView(caller).withClient(async (db: Reader) => {
    const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(cellIds)] } }, select: { id: true, salesOrderLineId: true } })
    const lineIds = [...new Set(cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))]
    const lines = new Map(lineIds.length === 0 ? [] : (await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })).map((line) => [line.id, line.orderId]))
    return new Map(cells.flatMap((cell) => (cell.salesOrderLineId && lines.has(cell.salesOrderLineId) ? [[cell.id, lines.get(cell.salesOrderLineId)!] as const] : [])))
  })
}

/** Who a move names: the worker where the site names workers (and their employee), else the station; the office user. */
export async function moverOf(tools: CommandTools, context: FloorContext | OfficeContext, siteId: string) {
  if (context.audience === 'office') return { workerId: null, employeeId: null, userId: context.actorId, deviceId: null }
  const stationId = await workStationOf(tools.tx, context.deviceId)
  const subject = await floorRecordSubjectFor(tools.tx, { siteId, workerId: context.actorId, stationId })
  const employees = subject.workerId ? await employeesOf(tools.tx, [subject.workerId]) : new Map<string, string | null>()
  return { workerId: subject.workerId, employeeId: subject.workerId ? (employees.get(subject.workerId) ?? null) : null, userId: null, deviceId: context.deviceId }
}

/** A basket's route, place and standing reports inside the command (after its locks). */
async function basketNow(tools: CommandTools, bundleId: string, workOrderId: string, operations: readonly OperationRow[]) {
  const own = standingScans(await readBundleScans(tools.tx, bundleId))
  const standing = await standingWithBasket(tools.tx, [{ id: bundleId }], new Map([[workOrderId, operations]]), own)
  const moves = (await readMoves(tools.tx, [bundleId])).get(bundleId) ?? []
  const edits = (await readEdits(tools.tx, [bundleId])).get(bundleId) ?? []
  const route = basketRoute(operations, edits)
  return { own, standing, moves, route, place: basketPlace(route, standing, bundleId, moves) }
}

/** Whether the basket would go to its quality step or before it while its release stands; asked behind the basket's scan lock (a release takes it too). */
async function behindItsRelease(tools: CommandTools, bundleId: string, operations: readonly OperationRow[], route: readonly (OperationRow & RouteMarks)[], to: string | null): Promise<boolean> {
  const checkedStep = passStepOf(route) ?? passStepOf(operations)
  return goesBehindItsRelease(route, to, checkedStep?.id ?? null) && (await releasedBaskets(tools.tx, [bundleId])).has(bundleId)
}

/** Where a move to a department takes this basket: its first step there after the basket's place, else its last step there before it; null: it stands there, or its route has none. */
function departmentAim(now: Awaited<ReturnType<typeof basketNow>>, departmentOf: ReadonlyMap<string, string | null>, departmentId: string): { readonly to: string; readonly forward: boolean } | null {
  const scanned = scannedSteps(now.route)
  const at = now.place.operationId === null ? scanned.length : scanned.findIndex((step) => step.id === now.place.operationId)
  if (now.place.operationId !== null && departmentOf.get(now.place.operationId) === departmentId) return null
  const there = scanned.map((step, index) => ({ id: step.id, index })).filter((step) => departmentOf.get(step.id) === departmentId)
  const ahead = there.find((step) => step.index > at)
  const target = ahead ?? there.at(-1)
  return target ? { to: target.id, forward: ahead !== undefined } : null
}

/** POST /production/baskets/move (see the file's head). */
export async function moveBaskets(caller: CommandCaller, input: MoveInput, key?: string): Promise<MoveAnswer & { readonly replayed: boolean }> {
  const context = floorOrOffice(caller)
  const actor = actorOf(context)
  const leads = holds(actor, PRODUCTION_BASKETS_ROUTE)
  // owr-s5-ov-c4 (C41): the quality inspector's send back (REDO) — each basket at a quality step, checked in the command.
  const byQuality = input.kind === 'BACK' && !leads && input.reason === QUALITY_SEND_BACK_REASON && holds(actor, QUALITY_INSPECTIONS_RECORD)
  const backWords = 'Moving a basket back is the team leader’s.'
  // "Not good" is a result of the check, not a move of their own choice: the right to record the check is the right to send back.
  const right = byQuality ? QUALITY_INSPECTIONS_RECORD : input.kind === 'BACK' ? PRODUCTION_BASKETS_ROUTE : PRODUCTION_BASKETS_MOVE
  if (!holds(actor, right)) throw new ForbiddenError(input.kind === 'BACK' ? backWords : 'Moving a basket by hand needs the right to move baskets.', input.kind === 'BACK' ? undefined : 'Per spostare un cesto a mano serve il permesso.')
  if (input.kind === 'BACK' && !input.reason) throw new ValidationError('Say why the basket goes back.', [{ path: 'body/reason', ...inWords('A move back gives its reason: REDO, MISTAKE or OTHER.', 'Chi manda indietro dice il motivo: REDO, MISTAKE o OTHER.') }], 'Di’ perché il cesto torna indietro.')
  const note = input.note?.trim() || null
  if (input.reason === 'OTHER' && !note) throw new ValidationError('Say in a few words why.', [{ path: 'body/note', ...inWords('OTHER needs a few words.', 'Con OTHER servono poche parole.') }])
  const { rows, workOrders } = await basketsOf(caller, input.bundleIds, right)
  const orders = await ordersOf(caller, rows.map((row) => row.workOrderSizeId))
  if (input.toDepartmentId !== undefined && input.toOperationId !== null) throw new ValidationError('Name the step or the department, one of the two.', [{ path: 'body/toDepartmentId', ...inWords('Leave toOperationId null when a department is named.', 'Lascia vuoto toOperationId quando indichi un reparto.') }], 'Indica la fase o il reparto, uno dei due.')
  const departmentOf = input.toDepartmentId === undefined ? null : await caller.withClient(async (db: Reader) => {
    const operations = await operationsOfOrders(db, [...workOrders.keys()])
    const looks = await stepDepartmentsOf(db, [...workOrders.keys()], [...operations.values()].flat(), await departmentLooks(db))
    return new Map([...looks].map(([operationId, look]) => [operationId, look?.id ?? null]))
  })
  // S5 N26: the floor's history needs only the orders (read above); its steps, teams and people it reads in the command.
  const floorPrefetch = context.audience === 'floor' ? { orders: new Map(rows.map((row) => [row.id, orders.get(row.workOrderSizeId) ?? null])), open: [] } : undefined
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null
  const { result, replayed } = await command(caller, { name: 'production.baskets.move', idempotencyKey: key ?? keyOf(context, input.clientEventId), input: { ...input, bundleIds: rows.map((row) => row.id) }, ...(deviceTime ? { deviceTime } : {}) }, async (tools): Promise<MoveAnswer> => {
    const groupId = newId()
    const moved: { bundleId: string; to: string | null }[] = []
    const stays: string[] = []
    // owr-s5-ov-c4 (C42): the baskets Ready to ship before their last report, for who may pass it; passed when the override names it.
    const packFirst: string[] = []
    const packFirstPassed = leads && overrideOutcome([packFirstCheck([])], input.override).refused.length === 0
    // The baskets whose new count waits for the team leader (./new-count-waits.ts): they stay, or the leader moves them with a reason.
    const countWaits: string[] = []
    const countWaitsPassed = leads && overrideOutcome([countWaitsCheck([])], input.override).refused.length === 0
    // owr-s5-ov-c4 (C41): the baskets the quality inspector sent back, per work order (the team leader is told).
    const sentBack = new Map<string, string[]>()
    const operationsOf = new Map<string, OperationRow[]>()
    const uncheckedIn = new Map<string, ReadonlySet<string>>()
    // S5 N26: the acts of the history (one row per basket moved; the order read above through the system view).
    const tracked: TrackAct[] = []
    for (const workOrderId of [...workOrders.keys()].sort()) {
      await scanWorkOrderLock(tools.tx, context.tenantId, workOrderId)
      operationsOf.set(workOrderId, await readOperations(tools.tx, workOrderId))
    }
    for (const row of [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const locked = await lockBundleForScan(tools.tx, row.id)
      if (!locked || locked.bundle.status !== 'ACTIVE') {
        stays.push(stayWords('NOT_A_BASKET', row.code))
        continue
      }
      await lockBundleScans(tools.tx, context.tenantId, locked.bundle.siteId, row.id)
      // Pick B: a held basket stays where it is (the hold is lifted in the office); its words are the scans'.
      const held = await basketHoldsOnScan(tools.tx, context, { bundleId: row.id, workOrderId: row.workOrderId })
      if (held.refusal) {
        stays.push(stayWords('HELD', row.code))
        continue
      }
      const operations = operationsOf.get(row.workOrderId)!
      const now = await basketNow(tools, row.id, row.workOrderId, operations)
      // owr-s5-ov-c4 (C41): the inspector sends back only from a quality step; anywhere else the move back stays the team leader's.
      if (byQuality && !isQualitySendBack(input, now.route.find((step) => step.id === now.place.operationId) ?? null)) throw new ForbiddenError(backWords)
      const facts = { bundleId: row.id, route: now.route, place: now.place, standing: now.standing }
      const aim = departmentOf ? departmentAim(now, departmentOf, input.toDepartmentId!) : { to: input.toOperationId, forward: null }
      if (aim === null) {
        stays.push(stayWords(now.place.operationId !== null && departmentOf?.get(now.place.operationId) === input.toDepartmentId ? 'ALREADY_THERE' : 'NOT_ON_ROUTE', row.code))
        continue
      }
      // To a department: forward or back as each basket stands (back only when the act is one back, with its reason and right).
      const kind: MoveKind = aim.forward && input.kind === 'BACK' ? 'FORWARD' : input.kind
      if (kind !== input.kind && !holds(actor, PRODUCTION_BASKETS_MOVE)) throw new ForbiddenError('Moving a basket by hand needs the right to move baskets.', 'Per spostare un cesto a mano serve il permesso.')
      const reason = kind === 'BACK' || input.kind !== 'BACK' ? (input.reason ?? null) : null
      const waiting = await newCountWaits(tools.tx, now.own)
      if (waiting && waiting.workOrderOperationId === now.place.operationId) {
        if (!leads) {
          stays.push(stayWords('COUNT_WAITS', row.code))
          continue
        }
        countWaits.push(row.code)
        if (!countWaitsPassed) continue
      }
      let decision: MoveDecision = moveDecision(kind, facts, aim.to)
      // owr-s5-ov-c4 (C42): "Ready to ship anyway" — PACK_FIRST is the team leader's warning (the act waits for the reason, below).
      if (!decision.ok && decision.stay === 'PACK_FIRST' && leads) {
        packFirst.push(basketNameOfCode(row.code))
        if (!packFirstPassed) continue
        decision = { ok: true, from: now.place.operationId, to: null }
      }
      if (!decision.ok) {
        stays.push(stayWords(decision.stay, row.code))
        continue
      }
      if (await behindItsRelease(tools, row.id, operations, now.route, decision.to)) {
        stays.push(stayWords('RELEASED', row.code))
        continue
      }
      // Carried past a Quality step that nobody did it would wait at a step that does not take it, and be on nobody's list at Quality. The team leader may.
      if (!leads && kind !== 'BACK' && isPastQuality(now.route, decision.to) && !isPastQuality(now.route, decision.from)) {
        if (!uncheckedIn.has(row.workOrderId)) uncheckedIn.set(row.workOrderId, await uncheckedOf(tools.tx, row.workOrderId))
        if (uncheckedIn.get(row.workOrderId)!.has(row.id)) {
          stays.push(stayWords('NOT_CHECKED', row.code))
          continue
        }
      }
      // owr-s5-c15-fold (C12, C13): every hold of the basket is passed (factory-db HoldPass): it moves, and the act declares the passes.
      await declarePasses(tools, held.covering)
      const workOrder = workOrders.get(row.workOrderId)!
      const mover = await moverOf(tools, context, workOrder.siteId)
      const id = newId()
      await tools.tx.basketMove.create({
        data: {
          id,
          siteId: workOrder.siteId,
          workOrderId: workOrder.id,
          bundleId: row.id,
          fromOperationId: decision.from,
          toOperationId: decision.to,
          kind,
          reason,
          note,
          groupId,
          ...mover,
          clientEventId: context.audience === 'floor' ? input.clientEventId : null,
          deviceTime,
          serverTime: tools.now,
        },
        select: { id: true },
      })
      const after = { bundleId: row.id, code: row.code, kind, from: decision.from, to: decision.to, reason, groupId, workerId: mover.workerId, ...(byQuality ? { by: 'QUALITY' } : {}) }
      tools.audit({ action: 'production.baskets.move', recordType: 'BasketMove', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after, ...(note ? { reason: note } : {}) })
      // The office's "Changed on the floor" on the order (never the customer's: not in the log's customer ALLOW-list).
      const salesOrderId = orders.get(row.workOrderSizeId)
      if (salesOrderId) tools.audit({ action: 'production.baskets.move', recordType: 'SalesOrder', recordId: salesOrderId, companyId: workOrder.companyId, siteId: workOrder.siteId, after, ...(note ? { reason: note } : {}) })
      moved.push({ bundleId: row.id, to: decision.to })
      if (byQuality) sentBack.set(row.workOrderId, [...(sentBack.get(row.workOrderId) ?? []), row.id])
      tracked.push({ act: kind === 'BACK' ? 'SENT_BACK' : 'MOVED', siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: row.id, salesOrderId: salesOrderId ?? null, operationId: decision.from, toOperationId: decision.to, by: mover, source: { type: 'BasketMove', id }, reason: note, deviceTime })
    }
    await trackActs(tools, tracked, { groupId, prefetch: floorPrefetch })
    // owr-s5-ov-c4 (C42): without a reason naming it, the whole act is refused (409 override/PACK_FIRST): nothing of it is written.
    const stops = [...(packFirst.length > 0 ? [packFirstCheck(packFirst)] : []), ...(countWaits.length > 0 ? [countWaitsCheck(countWaits)] : [])]
    if (stops.length > 0) await passChecks(tools, stops, input.override)
    // owr-s5-ov-c4 (C41): the team leader is told — the phones of the site and the office's live lists hear it (ids only).
    for (const [workOrderId, bundleIds] of sentBack) {
      const workOrder = workOrders.get(workOrderId)!
      tools.emit({ type: 'production.basket_sent_back', subject: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, payload: { workOrderId: workOrder.id, partyId: workOrder.partyId, groupId, bundleIds } })
    }
    if (moved.length === 0) auditUnchanged(tools, 'production.baskets.move', rows.map((row) => ({ id: row.id, companyId: workOrders.get(row.workOrderId)!.companyId, siteId: workOrders.get(row.workOrderId)!.siteId })), { kind: input.kind, to: input.toOperationId, ...(input.toDepartmentId ? { toDepartmentId: input.toDepartmentId } : {}), groupId, stayWords: stays })
    return { groupId, moved: moved.length, stay: stays.length, stayWords: stays, baskets: moved }
  })
  return { ...result, replayed }
}

export interface UndoInput {
  readonly clientEventId: string
  readonly occurredAt?: string | undefined
}

/**
 * POST /production/baskets/moves/:groupId/undo (see the file's head). S5 N25: `doneFor` — the office takes back a second Done it entered
 * for a person, which the server kept as this move (modules/production/onbehalf undo-report.ts: production.scan.behalf, never the rights
 * of moving). Its limits are the Done for's (officeUndoRefusal), and what may not go back is refused, not left out.
 */
export async function undoMoves(caller: CommandCaller, groupId: string, input: UndoInput, key?: string, doneFor?: { readonly enteredById: string | null }): Promise<{ readonly groupId: string; readonly undone: number; readonly stay: number; readonly stayWords: readonly string[]; readonly replayed: boolean }> {
  const context = floorOrOffice(caller)
  const actor = actorOf(context)
  if (!doneFor && !holds(actor, PRODUCTION_BASKETS_MOVE) && !holds(actor, PRODUCTION_BASKETS_ROUTE)) throw new ForbiddenError('Undoing a move needs the right to move baskets.', 'Per annullare uno spostamento serve il permesso di spostare i cesti.')
  const group = await caller.withClient((db: Reader) => db.basketMove.findMany({ where: { groupId, kind: { not: 'UNDO' } }, select: { id: true, bundleId: true, clientEventId: true } }))
  const noMove = 'No move of this site to undo.'
  if (group.length === 0) throw new NotFoundError(noMove)
  // Another customer's act: the same words as an unknown one (the brand wall).
  const { rows, workOrders } = await basketsOf(caller, group.map((move) => move.bundleId), doneFor ? PRODUCTION_SCAN_BEHALF : holds(actor, PRODUCTION_BASKETS_MOVE) ? PRODUCTION_BASKETS_MOVE : PRODUCTION_BASKETS_ROUTE, noMove)
  const orders = await ordersOf(caller, rows.map((row) => row.workOrderSizeId))
  // S5 N26: the history rows of the moves undone (the floor reads none: read before, through the system view; the office in the command).
  const track = await prefetchTrack(caller, { workOrderIds: [], sourceIds: group.map((move) => move.id) })
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null
  const { result, replayed } = await command(caller, { name: 'production.baskets.moveUndo', idempotencyKey: key ?? keyOf(context, input.clientEventId), input: { groupId, ...input }, ...(deviceTime ? { deviceTime } : {}) }, async (tools) => {
    const undoGroup = newId()
    const tracked: TrackAct[] = []
    let undone = 0
    const stays: string[] = []
    for (const workOrderId of [...workOrders.keys()].sort()) await scanWorkOrderLock(tools.tx, context.tenantId, workOrderId)
    for (const target of [...group].sort((a, b) => (a.bundleId < b.bundleId ? -1 : 1))) {
      const row = rows.find((entry) => entry.id === target.bundleId)!
      await lockBundleForScan(tools.tx, row.id)
      await lockBundleScans(tools.tx, context.tenantId, row.siteId, row.id)
      const moves = (await readMoves(tools.tx, [row.id])).get(row.id) ?? []
      const move = moves.find((entry) => entry.id === target.id)!
      const decision = undoDecision({ move, moves, byWorkerId: context.audience === 'floor' ? context.actorId : null, byUserId: context.audience === 'office' ? context.actorId : null })
      if (doneFor) {
        if (!decision.ok) refuse({ code: 'VOIDED_ALREADY', ...inWords('This Done for was undone already.', 'Questo «Fatto per» è già stato annullato.'), fix: 'Open the basket.', final: true })
        const last = moves.at(-1)!.id === move.id && (await readBundleScans(tools.tx, row.id)).every((scan) => scan.serverTime.getTime() <= move.serverTime.getTime())
        const refusal = officeUndoRefusal({ enteredById: doneFor.enteredById, actorId: context.actorId, last }, undoDelay({ deviceTime: null, serverTime: move.serverTime }, null, tools.now))
        if (refusal) refuse(refusal)
      }
      if (!decision.ok) {
        stays.push(`${row.code}: this move was undone already, or is not one to undo.`)
        continue
      }
      if (isReworkReturn(target.clientEventId)) {
        stays.push(stayWords('NOT_CHECKED', row.code))
        continue
      }
      // The right to undo another person's move is the right to undo one's own too.
      if (!doneFor && !holds(actor, decision.needs) && !holds(actor, PRODUCTION_BASKETS_ROUTE)) {
        stays.push(`${row.code}: someone moved it since, or another person moved it: the team leader undoes that.`)
        continue
      }
      // Sent back, one found bad, the new count waits: taken back now, the basket would stand further on with its old count. The leader answers first.
      const waiting = await newCountWaits(tools.tx, await readBundleScans(tools.tx, row.id))
      if (waiting && waiting.workOrderOperationId === decision.from) {
        if (doneFor) refuse(countWaitsRefusal(row.code))
        stays.push(stayWords('COUNT_WAITS', row.code))
        continue
      }
      const operations = await readOperations(tools.tx, row.workOrderId)
      if (await behindItsRelease(tools, row.id, operations, basketRoute(operations, (await readEdits(tools.tx, [row.id])).get(row.id) ?? []), decision.to)) {
        if (doneFor) refuse(releasedBasketRefusal(row.code))
        stays.push(stayWords('RELEASED', row.code))
        continue
      }
      const workOrder = workOrders.get(row.workOrderId)!
      const mover = await moverOf(tools, context, workOrder.siteId)
      const id = newId()
      await tools.tx.basketMove.create({
        data: { id, siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: row.id, fromOperationId: decision.from, toOperationId: decision.to, kind: 'UNDO', undoesId: move.id, groupId: undoGroup, ...mover, clientEventId: context.audience === 'floor' ? input.clientEventId : null, deviceTime, serverTime: tools.now },
        select: { id: true },
      })
      const after = { bundleId: row.id, code: row.code, kind: 'UNDO', undoes: move.id, groupId: undoGroup, workerId: mover.workerId }
      tools.audit({ action: 'production.baskets.moveUndo', recordType: 'BasketMove', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after })
      const salesOrderId = orders.get(row.workOrderSizeId)
      if (salesOrderId) tools.audit({ action: 'production.baskets.moveUndo', recordType: 'SalesOrder', recordId: salesOrderId, companyId: workOrder.companyId, siteId: workOrder.siteId, after })
      tracked.push({ act: 'MOVE_UNDONE', siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: row.id, salesOrderId: salesOrderId ?? null, operationId: decision.from, toOperationId: decision.to, by: mover, endsSourceId: move.id, source: { type: 'BasketMove', id }, ...(doneFor ? { reason: DONE_UNDONE_REASON } : {}), deviceTime })
      undone++
    }
    await trackActs(tools, tracked, { groupId: undoGroup, prefetch: track })
    if (undone === 0) auditUnchanged(tools, 'production.baskets.moveUndo', rows.map((row) => ({ id: row.id, companyId: workOrders.get(row.workOrderId)!.companyId, siteId: workOrders.get(row.workOrderId)!.siteId })), { undoes: groupId, groupId: undoGroup, stayWords: stays })
    return { groupId: undoGroup, undone, stay: stays.length, stayWords: stays }
  })
  return { ...result, replayed }
}

// ---- the offline queue (factory-domain floor-sync/kinds: production.baskets.move, production.baskets.moveUndo) ------------------

/** The payload as its body, or the first problem in words. */
function parsedQueued<Schema extends z.ZodType>(schema: Schema, value: unknown): { ok: true; value: z.infer<Schema> } | { ok: false; refusal: SyncRefusal } {
  const result = schema.safeParse(value)
  if (result.success) return { ok: true, value: result.data }
  const issue = result.error.issues[0]
  return { ok: false, refusal: badEventRefusal(issue ? `${issue.message} (${issue.path.join('/') || 'payload'})` : 'the payload is not valid.') }
}

/**
 * Applies one queued move or undo through its own command with the queue's key (`<device>.<client event id>`): a resent event
 * changes nothing (the command's receipt answers it). Called by platform/floor-sync/kinds.ts `applyQueued` (S5's cases).
 */
export async function applyBasketMove(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const envelope = { clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) }
  const refused = (refusal: SyncRefusal): Applied => ({ status: 'refused', refusal, moduleRefusal: null })
  switch (event.kind) {
    case 'production.baskets.move': {
      const body = parsedQueued(moveBody, { ...event.payload, ...envelope })
      if (!body.ok) return refused(body.refusal)
      // owr-a-gh1 (A5): the online try the office wrote (its answer lost) answers the replay: the baskets never move twice.
      const tried = await onlineTryOf<{ readonly groupId: string }>(caller, 'production.baskets.move', event.clientEventId)
      if (tried) return { status: 'duplicate', result: { type: 'BasketMove', id: tried.groupId } }
      const result = await moveBaskets(caller, body.value, key)
      return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'BasketMove', id: result.groupId } }
    }
    case 'production.baskets.moveUndo': {
      const body = parsedQueued(undoQueuedBody, { ...event.payload, ...envelope })
      if (!body.ok) return refused(body.refusal)
      const { groupId, ...undo } = body.value
      const tried = await onlineTryOf<{ readonly groupId: string }>(caller, 'production.baskets.moveUndo', event.clientEventId)
      if (tried) return { status: 'duplicate', result: { type: 'BasketMove', id: tried.groupId } }
      const result = await undoMoves(caller, groupId, undo, key)
      return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'BasketMove', id: result.groupId } }
    }
    default:
      return refused(badEventRefusal(`${event.kind} is not a basket move.`))
  }
}
