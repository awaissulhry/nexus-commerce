import type { FactoryClient } from '@nexus/factory-db' // S7 end check
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { CHANGE_WORDS, type ChangeCell, type ExtraOutcome, type ExtraPieces, type PlannedChange, type WorkOrderChangeKind, type WorkOrderChangeStatus } from '@nexus/factory-domain/order-apply/rules'
import { isProductionAccept } from '@nexus/factory-domain/production-brand/accept'
import { WORKORDERS_MANAGE, WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import {
  amendStepOf,
  APPLY_WORDS,
  designHeldWords, // B-SA-047
  ecoStepOf, // B-SA-047
  styleStepOf, // B-SA-047
  floorStageOf,
  inWorkWords,
  numbered,
  outcomeOptionsOf,
  repromiseStepOf,
  workshopStepOf,
  workStepOf,
  type ApplyStep,
  type WorkFacts,
} from '@nexus/factory-domain/sales/change-requests/apply-plan'
import type { AskedCell, OrderRequestKind, RequestStatus } from '@nexus/factory-domain/sales/change-requests/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { PRODUCT_CHANGES_MANAGE } from '@nexus/factory-domain/product/changes/permissions' // B-SA-047
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { readProposals } from '../../planning/promise-keep/store'
import { supervisorOfWorkOrder } from '../../production/supervisor/resolver'
import { cellsOf, CHANGE_COLUMNS, extraOf as storedExtraOf, LIVE_EVENTS as CHANGE_LIVE_EVENTS, planWorkOrdersOf, type ChangeRow } from '../../production/work-order-changes/read'
import { workCellsOf } from '../../production/work-order-changes/propose'
import { reachesWorkOrder } from '../../production/work-orders/scope'
import { officeContextOf } from '../orders/access'
import { dayOrNull, readLines, type LineRecord, type OrderRow } from '../orders/store'
import { officeProgressFor } from '../portal-orders/progress'
import { openSubcontractsOf, toldSubcontractsOf } from '../orders/still-to-do' // B-SA-050
import { acceptPreviewOf, designStylesOf, officeRequest, officeViews, type AcceptPreview } from './office'
// B-OP-013 (order page plan N2, D1): before Accept, what each work order will do in the same click, or why it waits.
import { workOrderPlanFor } from '../orders/work-order-plan'
import { scrapFactOf, type WorkOrderPlanRow } from '@nexus/factory-domain/order-apply/plan'
import { keptImpactOf, LIVE_EVENTS, readCells, type OfficeRequestRow, type Reader } from './store'

/**
 * B-SA-045 (sales page plan P5, P6', R1, R8; 13-backend B4a; 14-change-flow §3.2 items 4 and 6, §3.4): the review window's apply plan
 * of ONE customer request, the same answer before Accept (what accepting would do: the record's own preview, ./office
 * acceptPreviewOf, and the work-order changes it would propose — factory-domain order-apply planChanges, as Accept runs it) and after
 * it (what was done: the WorkOrderChange records the Accept proposed, the re-promises, the workshops told). Rules and words:
 * factory-domain sales/change-requests/apply-plan.
 *
 *   GET /sales/change-requests/:requestId/apply-plan   orders.view over the request's order (else 404 "Change request not found.",
 *                                                      the words of an unknown id)
 *
 *   floor   "On the floor now" per asked cell (ordered · asked · in work orders · cut · sewn · packed, the order's OWN cells:
 *           portal-orders/progress's counts, the minute kept for the portal too) and "In work now: N bundles at <stage>" —
 *           workorders.view over the order's customer, else null and named in `withheld`
 *   extra   the pieces already cut beyond the new figure, per size, with the three outcomes and what each needs (the price grain
 *           to charge, the scrap's own approval to scrap); the outcome chosen once accepted
 *   next    the numbered steps (factory-domain apply-plan): AMEND = this Accept, LOWER_TO_ORDER / MAKE_MORE held for who manages
 *           the work order (its supervisor named inside the office), REPROMISE, TELL_WORKSHOP
 *   workOrderPlan   B-OP-013, before Accept: each work order's cells from → to with what is cut, whether Accept carries the change
 *           along in its own command for this reader (B-OP-012: a DRAFT for whoever may change the order, a released one only with
 *           workorders.manage) or it waits and why, the reprint mark (factory-domain order-apply/plan, the command's own rule);
 *           [] once answered (`next` says what was done)
 *
 * THE WALL: a work order the reader does not reach (another customer's, or a mixed one made before the one-customer rule for a
 * person limited to some customers) is counted in `workOrdersLeftOut`, never named: its step reads "A work order" with this
 * order's own cells only, no door, no person. Nothing here names another customer, its order or its pieces. A read: no command.
 */

const IN_WORK = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
const GOODS = ['SIZE_GRID', 'MADE_TO_MEASURE'] as const
/** Some of the order left: it is no longer cancelled, only what is still to ship is closed. */
const SOME_LEFT: ReadonlySet<string> = new Set(['PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED'])

/** The events after which the window reads its plan again. */
export const APPLY_PLAN_LIVE_EVENTS = [...new Set([...LIVE_EVENTS, ...CHANGE_LIVE_EVENTS])] as const

const unique = <T>(values: Iterable<T>): T[] => [...new Set(values)]
const sumOrNull = (values: readonly (number | null)[]): number | null => (values.every((value) => value === null) ? null : values.reduce<number>((sum, value) => sum + (value ?? 0), 0))

/** The asked cells as "On the floor now" reads them: per line and size; a line as a whole (null size); none: every goods line. */
function askedRowsOf(cells: readonly AskedCell[], lines: readonly LineRecord[]): { lineId: string; size: string | null; asked: number | null }[] {
  if (cells.length === 0) return lines.filter((line) => (GOODS as readonly string[]).includes(line.kind)).map((line) => ({ lineId: line.id, size: null, asked: null }))
  const seen = new Set<string>()
  // s2-lines-tabs: a line asked by its sizes is read by them; a row of the line as a whole (its note, material, address) adds none.
  const sized = new Set(cells.filter((cell) => cell.size !== null).map((cell) => cell.orderLineId))
  const out: { lineId: string; size: string | null; asked: number | null }[] = []
  for (const cell of cells) {
    if (cell.size === null && sized.has(cell.orderLineId)) continue
    const key = `${cell.orderLineId}|${cell.size ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ lineId: cell.orderLineId, size: cell.size, asked: cell.size === null ? null : cell.quantity })
  }
  return out
}

/** One work-order change of the plan, as the window reads it (planned before Accept, stored after). */
interface WorkEntry {
  readonly changeId: string | null
  readonly kind: WorkOrderChangeKind
  readonly status: 'PLANNED' | WorkOrderChangeStatus
  readonly workOrderId: string | null
  readonly cells: readonly ChangeCell[]
  readonly extra: readonly ExtraPieces[]
  readonly extraOutcome: ExtraOutcome | null
  readonly decisionNote: string | null
  readonly lastError: string | null
}

const plannedEntries = (changes: readonly PlannedChange[]): WorkEntry[] =>
  changes.map((change) => ({ changeId: null, kind: change.kind, status: 'PLANNED', workOrderId: change.workOrderId, cells: change.cells, extra: change.extra, extraOutcome: null, decisionNote: null, lastError: null }))

const storedEntries = (rows: readonly ChangeRow[]): WorkEntry[] =>
  rows.map((row) => ({
    changeId: row.id,
    kind: row.kind as WorkOrderChangeKind,
    status: row.status as WorkOrderChangeStatus,
    workOrderId: row.workOrderId,
    cells: cellsOf(row),
    extra: storedExtraOf(row),
    extraOutcome: (row.extraOutcome as ExtraOutcome | null) ?? null,
    decisionNote: row.decisionNote,
    lastError: row.lastError,
  }))

/** A step as the answer carries it: the domain's step, its number, the named person, the record it is about, the cells. */
export interface PlanStep extends ApplyStep {
  readonly seq: number
  readonly person: { readonly id: string; readonly name: string } | null
  readonly ref: { readonly type: string; readonly id: string; readonly number: string | null } | null
  readonly workOrder: { readonly id: string; readonly number: string } | null
  readonly cells: { readonly seq: number; readonly size: string; readonly from: number; readonly to: number }[]
  readonly extra: number
  /** F-SA-241: the work order's ACTIVE bundles on the step's cells (null: a new work order, or one the reader does not reach). */
  readonly bundles: number | null
}

type Draft = ApplyStep & Omit<PlanStep, keyof ApplyStep | 'seq'>

/** The plan of one request the caller reached with orders.view (see the file's head). */
export async function planOf(db: Reader, context: OfficeContext, row: OfficeRequestRow, order: OrderRow, now: Date) {
  const actor = actorOf(context)
  const place = { companyId: order.companyId, partyId: order.partyId }
  const kind = row.kind as OrderRequestKind
  const status = row.status as RequestStatus
  const accepted = status === 'ACCEPTED'
  const waiting = status === 'OPEN' || status === 'COUNTERED'
  const lines = await readLines(db, order.id)
  const seqOf = new Map(lines.map((line) => [line.id, line.seq]))
  const cells = (await readCells(db, [row.id])).get(row.id) ?? []
  const [view] = await officeViews(db, context, [row])
  const party = await db.party.findUnique({ where: { id: order.partyId }, select: { code: true, legalName: true, tradeName: true } })
  const customer = party ? (party.tradeName ?? party.legalName) : ''

  // What happens to the work orders: planned before Accept (the same read as the record's preview), stored after.
  let entries: WorkEntry[] = []
  let held: AcceptPreview['held'] = []
  // B-OP-013: the plan of each work order before Accept (Accept carries them along where the accepter may: B-OP-012); none after.
  let workOrderPlan: WorkOrderPlanRow[] = []
  if (waiting && !isProductionAccept(kind)) {
    const preview = await acceptPreviewOf(db, context.tenantId, row, order, now)
    entries = plannedEntries(preview.changes)
    held = preview.held
    workOrderPlan = await workOrderPlanFor(db, context, place, preview.changes)
  } else if (accepted) {
    entries = storedEntries(await db.workOrderChange.findMany({ where: { requestId: row.id }, select: CHANGE_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }))
  }

  // The work orders the steps name, through the wall.
  const workOrderIds = unique(entries.flatMap((entry) => (entry.workOrderId ? [entry.workOrderId] : [])))
  const workOrders = new Map((workOrderIds.length > 0 ? await db.workOrder.findMany({ where: { id: { in: workOrderIds } }, select: { id: true, number: true, status: true, kind: true, companyId: true, siteId: true, partyId: true } }) : []).map((entry) => [entry.id, entry]))
  const reached = (workOrderId: string | null) => {
    const workOrder = workOrderId ? workOrders.get(workOrderId) : undefined
    return workOrder && reachesWorkOrder(actor, WORKORDERS_VIEW, workOrder) ? workOrder : null
  }
  const supervisors = new Map<string, string | null>()
  for (const id of workOrderIds) if (reached(id)) supervisors.set(id, (await supervisorOfWorkOrder(db, id))?.userId ?? null)
  const personIds = unique([...supervisors.values()].filter((id): id is string => id !== null))
  // F-SA-241: the bundles in work on each step's own cells of a work order the reader reaches ("Finish what is started" / "Stop now").
  const bundlesOf = async (entry: WorkEntry): Promise<number | null> => {
    const workOrder = reached(entry.workOrderId)
    if (!workOrder) return null
    const cellIds = unique(entry.cells.flatMap((cell) => (cell.workOrderSizeId ? [cell.workOrderSizeId] : [])))
    return cellIds.length > 0 ? db.bundle.count({ where: { status: 'ACTIVE', workOrderId: workOrder.id, workOrderSizeId: { in: cellIds } } }) : 0
  }
  const bundles = new Map<WorkEntry, number | null>()
  for (const entry of entries) bundles.set(entry, await bundlesOf(entry))
  const people = new Map((personIds.length > 0 ? await db.user.findMany({ where: { id: { in: personIds } }, select: { id: true, displayName: true } }) : []).map((user) => [user.id, user.displayName]))

  const workSteps: Draft[] = entries
    .slice()
    .sort((a, b) => Number(a.kind === 'MAKE_MORE') - Number(b.kind === 'MAKE_MORE'))
    .map((entry) => {
      const workOrder = reached(entry.workOrderId)
      const supervisorId = workOrder ? (supervisors.get(workOrder.id) ?? null) : null
      const person = supervisorId ? { id: supervisorId, name: people.get(supervisorId) ?? '' } : null
      const mayApply = entry.status === 'PROPOSED' && (entry.workOrderId ? workOrder !== null && reachesWorkOrder(actor, WORKORDERS_MANAGE, workOrder) : can(actor, WORKORDERS_MANAGE, place))
      const facts: WorkFacts = {
        kind: entry.kind,
        status: entry.status,
        number: workOrder?.number ?? null,
        cells: entry.cells.map((cell) => ({ size: cell.size, from: cell.from, to: cell.to })),
        extra: entry.extra.reduce((sum, piece) => sum + piece.count, 0),
        decisionNote: entry.decisionNote,
        lastError: entry.lastError,
        person: person?.name ?? null,
        mayApply,
      }
      return {
        ...workStepOf(facts),
        person,
        ref: entry.changeId ? { type: 'WorkOrderChange', id: entry.changeId, number: null } : null,
        workOrder: workOrder ? { id: workOrder.id, number: workOrder.number } : null,
        cells: entry.cells.map((cell) => ({ seq: seqOf.get(cell.salesOrderLineId) ?? 0, size: cell.size, from: cell.from, to: cell.to })),
        extra: facts.extra,
        bundles: bundles.get(entry) ?? null, // F-SA-241
      }
    })
  const workOrdersLeftOut = workOrderIds.filter((id) => !reached(id)).length

  // The whole order is asked to be cancelled, and none of it shipped: Accept cancels it. Once some of it left, Accept closes the rest.
  const cancelsOrder = kind === 'CANCEL' && cells.length === 0 && !SOME_LEFT.has(order.status)
  // AMEND: this Accept.
  const amendment = accepted && row.amendmentId ? await db.salesOrderAmendment.findUnique({ where: { id: row.amendmentId }, select: { revision: true } }) : null
  const amend: Draft = {
    ...amendStepOf({ kind, status, wholeCancel: cancelsOrder, revision: amendment?.revision ?? null, problems: held, mayAnswer: view?.mayAnswer ?? false }),
    person: null,
    ref: accepted && row.amendmentId ? { type: 'SalesOrderAmendment', id: row.amendmentId, number: amendment ? String(amendment.revision) : null } : null,
    workOrder: null,
    cells: [],
    extra: 0,
    bundles: null, // F-SA-241
  }

  // REPROMISE: the earliest date the change leaves (kept at Send) against the promise; after Accept, planning's re-promises since.
  const earliest = keptImpactOf(row.impact)?.earliest?.date ?? null
  const proposals = accepted && row.answeredAt ? (await readProposals(db, [order.id])).filter((proposal) => proposal.proposedAt.getTime() >= row.answeredAt!.getTime()) : []
  const decided = proposals.filter((proposal) => proposal.state === 'ACCEPTED' || proposal.state === 'DECLINED' || proposal.state === 'WITHDRAWN').length
  const repromise = repromiseStepOf({
    accepted,
    promise: dayOrNull(order.promiseDate),
    earliest,
    waitingProposals: proposals.filter((proposal) => proposal.state === 'WAITING').length,
    decidedProposals: decided,
    mayChange: can(actor, ORDERS_MANAGE, place),
  })

  // TELL_WORKSHOP (R8): the outside workshops making the asked lines; told once a notice is written on their subcontract order.
  const askedLineIds = unique(askedRowsOf(cells, lines).map((entry) => entry.lineId))
  const lineCells = (await workCellsOf(db, context.tenantId, askedLineIds)).filter((cell) => cell.status !== 'CANCELLED')
  // B-SA-050: the same reads as the order's Still to do (one rule of "told").
  const outside = await openSubcontractsOf(db, unique(lineCells.map((cell) => cell.workOrderId)))
  const told = accepted && row.answeredAt ? (await toldSubcontractsOf(db, outside.map((entry) => entry.id), row.answeredAt)).size : 0
  const workshop = waiting || accepted ? workshopStepOf({ workshops: outside.length, told }) : null

  const extraNone: Omit<PlanStep, keyof ApplyStep | 'seq'> = { person: null, ref: null, workOrder: null, cells: [], extra: 0, bundles: null }

  // B-SA-047 (R3): a design change — a style change per style of the customer's own label (before Accept: held for any other), then
  // product's change order, waiting until it is released (the style change DONE) or refused.
  const designSteps: Draft[] = []
  if (kind === 'DESIGN' && accepted) {
    const raised = await db.changeRequest.findMany({ where: { orderChangeRequestId: row.id }, select: { id: true, number: true, status: true, companyId: true, styleId: true, changeOrderId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const styles = new Map((raised.length > 0 ? await db.style.findMany({ where: { id: { in: unique(raised.map((entry) => entry.styleId)) } }, select: { id: true, code: true } }) : []).map((style) => [style.id, style.code]))
    const ecoIds = unique(raised.flatMap((entry) => (entry.changeOrderId ? [entry.changeOrderId] : [])))
    const ecos = new Map((ecoIds.length > 0 ? await db.changeOrder.findMany({ where: { id: { in: ecoIds } }, select: { id: true, number: true } }) : []).map((eco) => [eco.id, eco.number]))
    for (const entry of raised) {
      const code = styles.get(entry.styleId) ?? ''
      const ref = { type: 'ChangeRequest', id: entry.id, number: entry.number }
      designSteps.push({ ...styleStepOf({ accepted: true, style: code, number: entry.number, held: null, mayAnswer: false }), ...extraNone, ref })
      const eco = entry.changeOrderId ? { type: 'ChangeOrder', id: entry.changeOrderId, number: ecos.get(entry.changeOrderId) ?? null } : ref
      designSteps.push({ ...ecoStepOf({ style: code, status: entry.status, mayManage: can(actor, PRODUCT_CHANGES_MANAGE, { companyId: entry.companyId }) }), ...extraNone, ref: eco })
    }
  } else if (kind === 'DESIGN' && waiting) {
    for (const style of await designStylesOf(db, context.tenantId, order, cells)) {
      designSteps.push({ ...styleStepOf({ accepted: false, style: style.code, number: null, held: style.held ? designHeldWords(style.held, style.inWork) : null, mayAnswer: view?.mayAnswer ?? false }), ...extraNone })
    }
  }

  const closed = status === 'REFUSED' || status === 'WITHDRAWN'
  const production = isProductionAccept(kind)
  const next: PlanStep[] = closed || production ? [] : numbered<Draft>([amend, ...designSteps, ...workSteps, repromise ? { ...repromise, ...extraNone } : null, workshop ? { ...workshop, ...extraNone } : null])

  // The extra pieces (before Accept: planned; after: stored with their outcome).
  const pieces = entries.flatMap((entry) => entry.extra.map((piece) => ({ lineId: piece.salesOrderLineId, seq: seqOf.get(piece.salesOrderLineId) ?? 0, size: piece.size, count: piece.count, words: CHANGE_WORDS.extra(piece.count, piece.size) })))
  const total = pieces.reduce((sum, piece) => sum + piece.count, 0)
  const chosen = entries.find((entry) => entry.extraOutcome !== null)?.extraOutcome ?? null

  return {
    request: { id: row.id, kind, status, version: row.version, orderId: order.id, orderNumber: order.number, cancelsOrder },
    words: closed ? APPLY_WORDS.closed(status) : production ? APPLY_WORDS.production : null,
    extra: {
      pieces,
      total,
      // owr-s1-s7-2 (no-stops S7): a cancel (whole or of some lines) carries no charge (nothing of it ships); SCRAP by what it does.
      outcomes: total > 0 ? outcomeOptionsOf({ customer, seesPrices: heldGrains(actor).has('price'), pieces: total, charges: kind !== 'CANCEL', scrap: scrapFactOf(entries, await planWorkOrdersOf(db, entries)) }) : [],
      chosen,
      needsOutcome: waiting && total > 0,
      words: total > 0 && waiting ? CHANGE_WORDS.chooseExtra(total) : null,
    },
    next,
    workOrdersLeftOut,
    workOrderPlan,
  }
}

/** "On the floor now" (workorders.view over the order's customer): the asked cells' own figures, the bundles in work. */
// S7 end check: a read client (applyPlan's withClient), as the office progress read (portal-orders progress) takes.
async function floorOf(db: FactoryClient, context: OfficeContext, order: OrderRow, cells: readonly AskedCell[], now: Date) {
  const lines = await readLines(db, order.id)
  const asked = askedRowsOf(cells, lines)
  const progress = await officeProgressFor(db, context.tenantId, order.id, lines.filter((line) => !line.takenOut), now) // s2-lines-tabs (R6): the same kept counts
  const own = progress.cells.cells
  const workOrders = new Map((own.length > 0 ? await db.workOrder.findMany({ where: { id: { in: unique(own.map((cell) => cell.workOrderId)) } }, select: { id: true, status: true } }) : []).map((entry) => [entry.id, entry.status as string]))
  const ofRow = (entry: { lineId: string; size: string | null }) => own.filter((cell) => cell.lineId === entry.lineId && (entry.size === null || cell.size === entry.size))
  const lineOf = new Map(lines.map((line) => [line.id, line]))
  const rows = asked.map((entry) => {
    const line = lineOf.get(entry.lineId)
    const mine = ofRow(entry)
    const packed = progress.cells.packed.filter((row) => row.lineId === entry.lineId && (entry.size === null || row.size === entry.size)).reduce((sum, row) => sum + row.quantity, 0)
    return {
      lineId: entry.lineId,
      seq: line?.seq ?? 0,
      size: entry.size,
      ordered: entry.size === null ? (line?.quantity ?? 0) : (line?.sizes.find((size) => size.size === entry.size)?.quantity ?? 0),
      asked: entry.asked,
      inWorkOrders: mine.reduce((sum, cell) => sum + cell.quantity, 0),
      cut: sumOrNull(mine.map((cell) => cell.cut)),
      sewn: sumOrNull(mine.map((cell) => cell.sewn)),
      packed,
    }
  })
  const working = unique(asked.flatMap((entry) => ofRow(entry)).filter((cell) => (IN_WORK as readonly string[]).includes(workOrders.get(cell.workOrderId) ?? '')).map((cell) => cell.cellId))
  const bundles = working.length > 0 ? await db.bundle.count({ where: { status: 'ACTIVE', workOrderSizeId: { in: working } } }) : 0
  const all = unique(asked.flatMap((entry) => ofRow(entry)))
  const started = all.filter((cell) => (IN_WORK as readonly string[]).includes(workOrders.get(cell.workOrderId) ?? '') || workOrders.get(cell.workOrderId) === 'COMPLETED')
  const stage = floorStageOf({
    started: started.reduce((sum, cell) => sum + cell.quantity, 0),
    cut: sumOrNull(all.map((cell) => cell.cut)),
    sewn: sumOrNull(all.map((cell) => cell.sewn)),
    checked: sumOrNull(all.map((cell) => cell.inspected)),
    packed: rows.reduce((sum, row) => sum + row.packed, 0),
  })
  return { cells: rows, inWork: { bundles, stage, words: inWorkWords(bundles, stage) } }
}

/** GET /sales/change-requests/:requestId/apply-plan (see the file's head). */
export async function applyPlan(caller: CommandCaller, requestId: string, now: Date) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (db) => {
    const { row, order } = await officeRequest(db, context, requestId)
    const seesFloor = can(actor, WORKORDERS_VIEW, { companyId: order.companyId, partyId: order.partyId })
    const plan = await planOf(db, context, row, order, now)
    const cells = (await readCells(db, [row.id])).get(row.id) ?? []
    const floor = seesFloor ? await floorOf(db, context, order, cells, now) : null
    return {
      asOf: toUtcIso(now),
      ...plan,
      floor: floor ? { ...floor, workOrdersLeftOut: plan.workOrdersLeftOut } : null,
      withheld: seesFloor ? [] : (['floor'] as const).slice(),
      live: { events: [...APPLY_PLAN_LIVE_EVENTS] },
    }
  })
}
