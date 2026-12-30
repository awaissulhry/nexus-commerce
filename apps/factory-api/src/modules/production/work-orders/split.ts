import { InvalidStateError, inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { WORKORDERS_MANAGE } from '@nexus/factory-domain/production/work-orders/permissions'
import { SPLIT_RELEASED, splitOpenWords, splitOpenWordsIt, splitParty, splitPlan, splitProblems, splitRefusal, type SplitAsk, type SplitCell, type SplitPlan } from '@nexus/factory-domain/production/work-orders/split'
// owr-ov-b4 (BLOCKS B35; the override kit): a RELEASED or IN_PROGRESS work order split with a reason, its cells lowered as "Lower to the order" does.
import type { Issue } from '@nexus/factory-domain/core/errors'
import { inBoth, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { passChecks } from '../../../platform/overrides/overrides'
import { lowerToOrderInCommand, type LowerDone } from './lower'
import { cutCellsOf } from './moves'
import type { PlannedMaterial } from '@nexus/factory-domain/production/work-orders/spec'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { officeContextOf } from './access'
import { planSpec, readBasics, readSpecParts, type SpecParts } from './facts'
import { asDay, cellLabel, clearDraftMaterials, dayOrNull, hasSeries, lockOrderLines, readCells, readWorkOrder, STYLE_COLUMNS, type CellRow, type Header } from './store'
import { workOrderView, type WorkOrderView } from './views'
import { actorIdOf, blankToNull, changedEvent, numberPreview, officeWorkOrder } from './work-orders'

/**
 * Split a work order (B-W2b-51; MES-010 "Split a work order"; design production.workorders pop wo-split "sizes or
 * quantity to move into a child work order with its own due date; genealogy kept"; rules factory-domain
 * production/work-orders/split):
 *
 *   POST /production/work-orders/:id/split/preview   workorders.manage: what each side keeps and gets — its cells and the
 *                                                    materials planned from them — and why not; nothing is written
 *   POST /production/work-orders/:id/split           workorders.manage: ONE command on the parent (its version bump locks
 *                                                    its row; the order lines' advisory locks then serialise it with
 *                                                    every other draft of those lines): the parent's cells lowered or
 *                                                    removed, its drafted materials removed (the release plans them from
 *                                                    the cells it keeps), the new DRAFT numbered from the company's
 *                                                    WORK_ORDER series with `splitFromId`, its cells, its own due date,
 *                                                    priority, rush flag and note; audited on both; workorder.created
 *                                                    (with splitFromId) and workorder.changed (cells, split).
 *
 * A DRAFT size grid is split; owr-ov-b4 (BLOCKS B35; the override kit) a RELEASED or IN_PROGRESS one too, with a reason
 * (SPLIT_RELEASED): its cells go down through "Lower to the order" (./lower lowerToOrderInCommand: its cut-order lines, planned
 * materials and reservations follow), never below what is already cut (400 in words, per cell), and the new one is a DRAFT. The
 * order lines' pieces stay the same, on two work orders. Stock reserved for the parent, its kit and its operations on the
 * planning board stay with the parent; the new one is on no line until the planner allocates it.
 *
 * B-PR-01 (one customer per work order): the new one is its parent's customer's; a mixed draft made before the rule (no
 * customer) gives its cells away one customer at a time (B-PR-02's splitParty), and once the cells it keeps are of one
 * customer it takes that customer (the database lets it, once).
 */

export interface SplitInput {
  readonly version?: number | undefined
  readonly cells: readonly SplitAsk[]
  readonly dueDate?: BusinessDate | null | undefined
  readonly priority?: number | undefined
  readonly rush?: boolean | undefined
  readonly note?: string | null | undefined
  /** owr-ov-b4 (B35): the reason for a RELEASED or IN_PROGRESS parent. */
  readonly override?: OverrideInput | undefined
}

/**
 * owr-ov-b4 (BLOCKS B35): a RELEASED or IN_PROGRESS parent keeps at least what is already cut of each cell it gives pieces from (the
 * database's floor, the same read as the cancel check); one problem per asked cell that would go below it (`body/cells/<i>/quantity`).
 */
async function belowCut(db: Parameters<typeof cutCellsOf>[0], tenantId: string, parent: Pick<Header, 'id' | 'status'>, cells: readonly CellRow[], asked: readonly SplitAsk[]): Promise<Issue[]> {
  if (!splitOpenWords({ number: '', status: parent.status })) return []
  const cut = new Map((await cutCellsOf(db, tenantId, parent.id)).map((cell) => [cell.cellId, cell.cut]))
  const byId = new Map(cells.map((cell) => [cell.id, cell]))
  return asked.flatMap((ask, index) => {
    const cell = byId.get(ask.cellId)
    const floor = cell ? (cut.get(cell.id) ?? 0) : 0
    if (!cell || floor === 0 || cell.quantity - ask.quantity >= floor) return []
    return [{ path: `body/cells/${index}/quantity`, ...inWords(
      `${cellLabel(cell)}: ${floor} piece(s) are already in the works and stay on this work order; move at most ${cell.quantity - floor}.`,
      cell.quantity - floor === 0 ? `${cellLabel(cell)}: tutti i pezzi rimasti sono già in lavorazione e restano in questo ordine di lavoro.` : `${cellLabel(cell)}: ${floor} pezzi sono già in lavorazione e restano in questo ordine di lavoro. Puoi spostarne al massimo ${cell.quantity - floor}.`,
    ) }]
  })
}

const splitCellOf = (cell: CellRow): SplitCell => ({ id: cell.id, label: cellLabel(cell), quantity: cell.quantity })

/** B-W2b-284: a split work order is never a SAMPLE one (splitRefusal), so each of its cells names its order line. */
function lineOfCell(cell: CellRow): string {
  if (cell.salesOrderLineId === null) throw new InvalidStateError(`Cell ${cellLabel(cell)} makes samples for no order line: a sample work order is not split.`, `La cella ${cellLabel(cell)} fa campioni senza una riga d’ordine: un ordine di lavoro di campioni non si divide.`)
  return cell.salesOrderLineId
}

/** Each side's cells after the plan: the parent's kept ones (lowered or whole), and the new one's from the parent's. */
function sidesOf(cells: readonly CellRow[], plan: SplitPlan) {
  const byId = new Map(cells.map((cell) => [cell.id, cell]))
  const kept = new Map(plan.keep.map((entry) => [entry.cellId, entry.quantity]))
  const removed = new Set(plan.remove)
  const parent = cells.filter((cell) => !removed.has(cell.id)).map((cell) => ({ ...cell, quantity: kept.get(cell.id) ?? cell.quantity }))
  // The new one's cells carry their parent cell's id until they are made (planned materials key by cell only).
  const child = plan.move.map((entry) => ({ ...byId.get(entry.fromCellId)!, quantity: entry.quantity }))
  return { parent, child }
}

/** The materials planned from these cells, per material and colour, in the base unit (no cost). */
function materialsOf(parts: SpecParts, cells: readonly CellRow[]) {
  const { materials } = planSpec(parts, cells)
  const groups = new Map<string, { first: PlannedMaterial; planned: Decimal }>()
  for (const row of materials) {
    const key = `${row.itemId}|${row.itemColourId ?? '-'}`
    const entry = groups.get(key) ?? { first: row, planned: ZERO }
    groups.set(key, { first: entry.first, planned: entry.planned.plus(row.baseQuantity) })
  }
  return [...groups.values()]
    .sort((a, b) => a.first.lineSeq - b.first.lineSeq)
    .map(({ first, planned }) => ({
      itemId: first.itemId,
      itemCode: parts.materials.get(first.itemId)?.code ?? '',
      itemName: parts.materials.get(first.itemId)?.name ?? '',
      itemColourId: first.itemColourId,
      colourCode: first.itemColourId ? (parts.itemColours.get(first.itemColourId)?.code ?? null) : null,
      baseUom: first.baseUom,
      planned: decimalText(planned),
    }))
}

function sideView(parts: SpecParts, cells: readonly CellRow[], own: boolean) {
  return {
    pieces: cells.reduce((sum, cell) => sum + cell.quantity, 0),
    cells: cells.map((cell) => ({
      cellId: own ? cell.id : null,
      fromCellId: cell.id,
      colourwayCode: cell.colourwayCode,
      colourwayName: cell.colourwayName,
      size: cell.size,
      salesOrderLineId: lineOfCell(cell),
      quantity: cell.quantity,
    })),
    materials: materialsOf(parts, cells),
  }
}

/** POST …/split/preview: what the split would do now, or why not (refusal, problems); nothing is written. */
export async function previewSplit(caller: CommandCaller, workOrderId: string, body: { readonly cells: readonly SplitAsk[] }) {
  const context = officeContextOf(caller)
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_MANAGE)
  return caller.withClient(async (client) => {
    const basics = await readBasics(client, workOrder)
    const refusal = splitRefusal(workOrder)
    const problems = refusal ? [] : [...splitProblems(basics.cells.map(splitCellOf), body.cells), ...splitParty(workOrder, basics.cells, body.cells).problems] // B-PR-01
    if (!refusal && problems.length === 0) problems.push(...(await belowCut(client, context.tenantId, workOrder, basics.cells, body.cells))) // owr-ov-b4 (B35)
    const answer = {
      workOrderId: workOrder.id,
      number: workOrder.number,
      status: workOrder.status,
      version: workOrder.version,
      refusal,
      problems,
      numberPreview: await numberPreview(client, workOrder.companyId),
    }
    if (refusal || problems.length > 0) return { ...answer, parent: null, child: null }
    const sides = sidesOf(basics.cells, splitPlan(basics.cells.map(splitCellOf), body.cells))
    const parts = await readSpecParts(client, basics.revision?.id ?? null, workOrder.siteId)
    return { ...answer, parent: sideView(parts, sides.parent, true), child: sideView(parts, sides.child, false) }
  })
}

/** POST …/split: the new DRAFT work order with the asked pieces, split from this one (201: both records). */
export async function splitWorkOrder(caller: CommandCaller, workOrderId: string, body: SplitInput, idempotencyKey?: string): Promise<{ workOrder: WorkOrderView; parent: WorkOrderView }> {
  const context = officeContextOf(caller)
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_MANAGE)
  const refused = splitRefusal(workOrder)
  if (refused) throw new InvalidStateError(refused)

  const { result } = await command(
    caller,
    { name: 'workorders.split', idempotencyKey, input: { workOrderId, ...body }, record: { type: 'WorkOrder', id: workOrder.id, expectedVersion: body.version } },
    (tools) => splitWorkOrderInCommand(tools, context, workOrder.id, body),
  )
  return result
}

/** The split inside a command that is open and holds the parent's row (the route's own; "Print and start" of one order: ../print-start/divide). The caller checked the right. */
export async function splitWorkOrderInCommand(tools: CommandTools, context: ReturnType<typeof officeContextOf>, workOrderId: string, body: SplitInput): Promise<{ workOrder: WorkOrderView; parent: WorkOrderView }> {
  const { tx } = tools
  const parent: Header = (await readWorkOrder(tx, workOrderId))!
  const again = splitRefusal(parent)
  if (again) throw new InvalidStateError(again)
  // owr-ov-b4 (BLOCKS B35; the override kit): a RELEASED or IN_PROGRESS one asks why (409 `override/SPLIT_RELEASED`).
  const openWords = splitOpenWords(parent)
  if (openWords) await passChecks(tools, [{ code: SPLIT_RELEASED, ...inBoth(openWords, splitOpenWordsIt(parent)), overridable: true }], body.override)
  const style = await tx.style.findUniqueOrThrow({ where: { id: parent.styleId }, select: STYLE_COLUMNS })
  const cells = await readCells(tx, parent.id, style.sizes)
  // B-PR-01: the new work order's customer (its parent's, or the one customer a mixed draft gives away).
  const party = splitParty(parent, cells, body.cells)
  const problems = [...splitProblems(cells.map(splitCellOf), body.cells), ...party.problems]
  if (problems.length === 0) problems.push(...(await belowCut(tx, context.tenantId, parent, cells, body.cells))) // owr-ov-b4 (B35)
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These sizes cannot be split off.', problems, problems.length === 1 ? problems[0]!.words?.it : 'Queste taglie non si possono spostare.')
  const plan = splitPlan(cells.map(splitCellOf), body.cells)
  const byId = new Map(cells.map((cell) => [cell.id, cell]))
  // The order lines' locks, as every draft of these lines takes them (their pieces only move between two work orders).
  await lockOrderLines(tx, context.tenantId, plan.move.map((entry) => lineOfCell(byId.get(entry.fromCellId)!)))
  if (!(await hasSeries(tx, parent.companyId, 'WORK_ORDER'))) {
    throw new InvalidStateError('The company has no active work order number series: an admin sets one up under Numbering (kind WORK_ORDER).', 'L’azienda non ha una serie attiva di numeri per gli ordini di lavoro: la crea un amministratore in Numerazione.')
  }

  // The parent: cells lowered or removed; a draft's materials go (planned per cell: the release writes them again). owr-ov-b4 (B35):
  // a RELEASED or IN_PROGRESS one goes down through "Lower to the order" (its cut-order lines, materials and reservations follow).
  let materials = 0
  let lowered: LowerDone | null = null
  if (openWords) {
    const asks = [...plan.keep.map((entry) => ({ workOrderSizeId: entry.cellId, quantity: entry.quantity })), ...plan.remove.map((cellId) => ({ workOrderSizeId: cellId, quantity: 0 }))]
    lowered = await lowerToOrderInCommand(tools, context, parent.id, asks, body.override!.reason.trim())
  } else {
    for (const entry of plan.keep) await tx.workOrderSize.update({ where: { id: entry.cellId }, data: { quantity: entry.quantity, version: { increment: 1 } }, select: { id: true } })
    if (plan.remove.length > 0) await tx.workOrderSize.deleteMany({ where: { id: { in: [...plan.remove] } } })
    materials = await clearDraftMaterials(tx, parent.id)
  }

  // The new work order: the parent's style, revision, site and kind, its own dates and urgency, split from it.
  const id = newId()
  const number = await allocateNumber(tools, { companyId: parent.companyId, kind: 'WORK_ORDER' }, { type: 'WorkOrder', id })
  const dueDate = body.dueDate === undefined ? dayOrNull(parent.dueDate) : body.dueDate
  const priority = body.priority ?? parent.priority
  const rush = body.rush ?? parent.rush
  await tx.workOrder.create({
    data: {
      id,
      companyId: parent.companyId,
      siteId: parent.siteId,
      number: number.formatted,
      kind: parent.kind,
      styleId: parent.styleId,
      styleRevisionId: parent.styleRevisionId,
      dueDate: dueDate ? asDay(dueDate) : null,
      priority,
      rush,
      note: blankToNull(body.note),
      splitFromId: parent.id,
      partyId: party.partyId, // B-PR-01
      createdById: actorIdOf(tools),
    },
    select: { id: true },
  })
  const childCells = plan.move.map((entry) => {
    const from = byId.get(entry.fromCellId)!
    return { id: newId(), siteId: parent.siteId, workOrderId: id, styleId: parent.styleId, colourwayId: from.colourwayId, size: from.size, quantity: entry.quantity, salesOrderLineId: from.salesOrderLineId, partyId: from.partyId, /* B-W2b-340 */ optionValueIds: [...(from.optionValueIds ?? [])], createdById: actorIdOf(tools) }
  })
  await tx.workOrderSize.createMany({ data: childCells })

  const moved = plan.move.map((entry) => {
    const from = byId.get(entry.fromCellId)!
    return { fromCellId: from.id, size: from.size, colourwayId: from.colourwayId, salesOrderLineId: from.salesOrderLineId, before: from.quantity, moved: entry.quantity }
  })
  const splitTo = { id, number: number.formatted }
  tools.audit({
    recordType: 'WorkOrder',
    recordId: parent.id,
    companyId: parent.companyId,
    siteId: parent.siteId,
    before: { cells: moved.map((entry) => ({ id: entry.fromCellId, quantity: entry.before })) },
    after: { splitTo, cells: moved.map((entry) => ({ id: entry.fromCellId, quantity: entry.before - entry.moved })), pieces: { moved: plan.moved, kept: plan.kept }, ...(lowered ? { lowered: { materials: lowered.materials, reservations: lowered.reservations, cutOrderLines: lowered.cutOrders.length } } : { draftSpecCleared: { materials } }) },
  })
  tools.audit({
    recordType: 'WorkOrder',
    recordId: id,
    companyId: parent.companyId,
    siteId: parent.siteId,
    after: {
      number: number.formatted,
      status: 'DRAFT',
      kind: parent.kind,
      styleId: parent.styleId,
      styleRevisionId: parent.styleRevisionId,
      splitFromId: parent.id,
      partyId: party.partyId, // B-PR-01
      dueDate,
      priority,
      rush,
      cells: childCells.map((cell) => ({ id: cell.id, salesOrderLineId: cell.salesOrderLineId, colourwayId: cell.colourwayId, size: cell.size, quantity: cell.quantity })),
    },
  })
  const salesOrderIds = [...new Set(moved.flatMap((entry) => byId.get(entry.fromCellId)!.salesOrderId ?? []))]
  tools.emit({
    type: 'workorder.created',
    subject: id,
    companyId: parent.companyId,
    siteId: parent.siteId,
    payload: { workOrderId: id, number: number.formatted, partyId: party.partyId /* B-PR-09 */, siteId: parent.siteId, styleId: parent.styleId, salesOrderIds, cells: childCells.length, pieces: plan.moved, splitFromId: parent.id },
  })
  const left = await tx.workOrderSize.findMany({ where: { workOrderId: parent.id }, select: { quantity: true, partyId: true } })
  // B-PR-01: a mixed draft whose cells left are now of one customer takes that customer (once; the guard checks it).
  const leftParties = new Set(left.map((cell) => cell.partyId))
  const settled = parent.partyId === null && left.length > 0 && leftParties.size === 1 && !leftParties.has(null) ? [...leftParties][0]! : null
  if (settled !== null) {
    await tx.workOrder.update({ where: { id: parent.id }, data: { partyId: settled }, select: { id: true } })
    tools.audit({ recordType: 'WorkOrder', recordId: parent.id, companyId: parent.companyId, siteId: parent.siteId, before: { partyId: null }, after: { partyId: settled } })
  }
  changedEvent(tools, { ...parent, partyId: settled ?? parent.partyId } /* B-PR-09: its customer after the split */, ['cells', 'split'], left)
  return {
    workOrder: await workOrderView(tx, (await readWorkOrder(tx, id))!, tools.now),
    parent: await workOrderView(tx, (await readWorkOrder(tx, parent.id))!, tools.now),
  }
}
