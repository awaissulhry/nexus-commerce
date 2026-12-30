import { cutOrderIs, layIs, cutTicketIs } from '@nexus/factory-domain/core/italian-states'
import { said, inWords, type Issue } from '@nexus/factory-domain/core/errors'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { isLengthUom } from '@nexus/factory-domain/inventory/rolls/rolls'
import { PRODUCTION_CUT_OVERRIDE, PRODUCTION_CUTTING_VIEW } from '@nexus/factory-domain/production/cutting/permissions'
import { PRODUCTION_CUTORDERS_MANAGE } from '@nexus/factory-domain/production/cutorders/permissions'
import {
  cellFullRefusal, type CutOrderRefusal,
  cellLeft,
  fabricGarments,
  planProblems,
  releaseRefusal,
  notPlanned,
  workOrderRefusal,
  type CutOrderKind,
  type CutOrderStatus,
  type LayStatus,
  type LineDraft,
  type MarkerDraft,
} from '@nexus/factory-domain/production/cutorders/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
// owr-ov-c6b (BLOCKS C58; the override kit)
import { can } from '@nexus/factory-domain/core/permissions'
import { inBoth, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { passChecks } from '../../../platform/overrides/overrides'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { invalid, may, notFound, officeOf, partiesOf, refuse } from './access'
import { recordOf } from './read'
import { garmentsElsewhere, lockCells, readCells, readCutOrder, readLays, readLines, readTickets, type CutOrderRow } from './store'
import { emitOrder, emitTicket } from './emit'
import { fabricOrderCut } from '@nexus/factory-domain/production/cutorders/tickets'
import { unitShort } from '@nexus/factory-domain/product/units/words'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * Planning cut orders (B-W2b-112; MES-034; design production.cutting pop "New cut order", the Cut record's head): the office
 * (production.cutorders.manage over the site's company and site) plans a cut order of work orders' cells of ONE material and
 * colour, re-plans it while it is PLANNED, releases it (its tickets are made: one per lay of a fabric cut order, one for a leather
 * one), sends it back to planning while no ticket was scanned (its OPEN tickets voided, the rolls allocated to its lays taken
 * off), or cancels it while nothing was started at a table. Each is ONE command at the cut order's version, audited, with
 * cut_order.changed (and cut_ticket.changed per ticket made or voided). The database's …_cutting_room_w2b_guards hold the same rules.
 *
 * The cells: a cell of a released or running work order of the cut order's site (not on hold) that takes the material (and the
 * colour) in its planned materials, at most once per cut order, and never more garments than live cut orders of the material
 * leave of it (the cells' advisory locks, in id order, make two plans of one cell take turns).
 */

export interface PlanBody {
  readonly stationId?: string | null | undefined
  readonly dueDate?: string | null | undefined
  readonly note?: string | null | undefined
  readonly marker?: MarkerDraft | null | undefined
  readonly plies?: number | undefined
  readonly lays?: readonly number[] | undefined
  readonly lines: readonly LineDraft[]
  /** owr-ov-c6b (BLOCKS C58; the override kit): "Cut extra" — a line beyond what its cell has left, with a reason (CELL_FULL). */
  readonly override?: OverrideInput | undefined
}

export interface CreateBody extends PlanBody {
  readonly siteId: string
  readonly kind: CutOrderKind
  readonly itemId: string
  readonly itemColourId?: string | null | undefined
}

export interface ReplanBody extends PlanBody {
  readonly version: number
}

const text = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim()
  return trimmed === '' ? null : trimmed
}
const dayOf = (value: string | null | undefined): Date | null => (value ? new Date(`${value}T00:00:00.000Z`) : null)

interface Material {
  readonly companyId: string
  readonly siteId: string
  readonly kind: CutOrderKind
  readonly itemId: string
  readonly itemColourId: string | null
}

/** The plan's problems that need the database: the station, the marker's file (paths relative to the body). */
async function placeProblems(tx: CommandTx, material: Material, body: PlanBody): Promise<Issue[]> {
  const problems: Issue[] = []
  if (body.stationId) {
    const station = await tx.station.findUnique({ where: { id: body.stationId }, select: { siteId: true, status: true } })
    if (!station || station.siteId !== material.siteId) problems.push({ path: 'stationId', ...inWords("The cutting table is a station of the cut order's site.", 'Il tavolo da taglio è una postazione dello stabilimento dell’ordine di taglio.') })
  }
  const fileId = body.marker?.fileId
  if (fileId && !(await tx.storedFile.findUnique({ where: { id: fileId }, select: { id: true } }))) problems.push({ path: 'marker/fileId', ...inWords('The marker file is not found.', 'Il file del piazzamento non è stato trovato.') })
  return problems
}

/** The lines as rows to insert, every cell checked against the work orders and what live cut orders leave of it. */
async function checkedLines(tools: CommandTools, context: OfficeContext, material: Material, cutOrderId: string | null, body: PlanBody) {
  const { tx } = tools
  // owr-ov-c6b (BLOCKS C58): the cells asked beyond what they have left — "Cut extra" (spares, samples) with production.cut.override and a
  // reason; the cut-order line guard reads the same code (CELL_FULL). Anyone else: `check/CELL_FULL`.
  const full: CutOrderRefusal[] = []
  const cellIds = body.lines.map((line) => line.workOrderSizeId)
  await lockCells(tx, context.tenantId, cellIds)
  const cells = new Map((await readCells(tx, cellIds, material)).map((cell) => [cell.id, cell]))
  const elsewhere = await garmentsElsewhere(tx, material, cellIds, cutOrderId)
  const problems: Issue[] = []
  const rows = body.lines.map((line, index) => {
    const cell = cells.get(line.workOrderSizeId)
    if (!cell || !may(context, PRODUCTION_CUTTING_VIEW, cell.workOrder, [cell.workOrder.partyId])) {
      problems.push({ path: `lines/${index}/workOrderSizeId`, ...inWords('The work order cell is not found.', 'La cella dell’ordine di lavoro non è stata trovata.') })
      return null
    }
    if (cell.workOrder.siteId !== material.siteId) refuse({ code: 'WORK_ORDER_OTHER_SITE', ...inWords(`Work order ${cell.workOrder.number} is made at another site: a cut order cuts the work orders of its own site.`, `L’ordine di lavoro ${cell.workOrder.number} si fa in un altro stabilimento: un ordine di taglio taglia solo gli ordini di lavoro del suo.`) })
    const refusal = workOrderRefusal(cell.workOrder)
    if (refusal) refuse(refusal)
    if (cell.materials.length === 0) {
      refuse({ code: 'NOT_THE_MATERIAL', ...inWords(`${cell.workOrder.number} ${cell.colourway.code} ${sizeShown(cell.size)} does not take this material${material.itemColourId ? ' in this colour' : ''}: a cut order groups work orders of one material and colour.`, `${cell.workOrder.number} ${cell.colourway.code} ${sizeShown(cell.size)} non usa questo materiale${material.itemColourId ? ' in questo colore' : ''}: un ordine di taglio riunisce ordini di lavoro di un solo materiale e colore.`) })
    }
    const quantity = body.plies !== undefined && line.ratio !== undefined ? fabricGarments(line.ratio, body.plies) : (line.quantity ?? 0)
    const others = elsewhere.get(cell.id) ?? 0
    if (quantity > cellLeft(cell.quantity, others)) full.push(cellFullRefusal({ workOrderNumber: cell.workOrder.number, size: cell.size, colourway: cell.colourway.code, quantity: cell.quantity, elsewhere: others }, quantity))
    return {
      seq: (index + 1) * 10,
      workOrderId: cell.workOrderId,
      workOrderSizeId: cell.id,
      quantity,
      ratio: material.kind === 'FABRIC' ? (line.ratio ?? null) : null,
      plies: material.kind === 'FABRIC' ? (body.plies ?? null) : null,
    }
  })
  if (problems.length > 0) invalid(problems, said('Some cells are not found.', 'Alcune celle non sono state trovate.'))
  if (full.length > 0) {
    const mayPass = can(actorOf(context), PRODUCTION_CUT_OVERRIDE, { companyId: material.companyId, siteId: material.siteId })
    await passChecks(tools, [{ code: 'CELL_FULL', ...inBoth(full.map((one) => one.message).join(' '), full.map((one) => one.it ?? one.message).join(' ')), overridable: mayPass }], body.override)
  }
  return rows.filter((row): row is NonNullable<typeof row> => row !== null)
}

/** The marker's columns from the body (none for leather). */
function markerColumns(kind: CutOrderKind, marker: MarkerDraft | null | undefined) {
  if (kind === 'LEATHER' || !marker) return { markerName: null, markerLength: null, markerUom: null, markerWidthCm: null, markerFileId: null }
  return {
    markerName: marker.name.trim(),
    markerLength: marker.length.trim(),
    markerUom: marker.uom,
    markerWidthCm: text(marker.widthCm),
    markerFileId: marker.fileId ?? null,
  }
}

/** POST /production/cut-orders: a new cut order, PLANNED, numbered from the company's CUT_ORDER series. */
export async function createCutOrder(caller: CommandCaller, body: CreateBody, idempotencyKey?: string) {
  const context = officeOf(caller)
  const problems = planProblems(body)
  if (problems.length > 0) invalid(problems, said('The cut order is not valid.', 'L’ordine di taglio non è valido.'))
  const facts = await caller.withClient(async (db) => {
    const site = isUuid(body.siteId) ? await db.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true } }) : null
    const item = isUuid(body.itemId) ? await db.item.findUnique({ where: { id: body.itemId }, select: { id: true, code: true, tracking: true, baseUom: true } }) : null
    const colour = body.itemColourId && isUuid(body.itemColourId) ? await db.itemColour.findUnique({ where: { id: body.itemColourId }, select: { id: true, itemId: true } }) : null
    return { site, item, colour }
  })
  if (!facts.site || !may(context, PRODUCTION_CUTTING_VIEW, { companyId: facts.site.companyId, siteId: facts.site.id }, [])) return notFound('Site')
  if (!may(context, PRODUCTION_CUTORDERS_MANAGE, { companyId: facts.site!.companyId, siteId: facts.site!.id }, [])) throw new ForbiddenError('Planning cut orders needs the right to plan them at the site.', 'Per pianificare gli ordini di taglio serve il permesso di farlo nello stabilimento.')
  if (!facts.item) invalid([{ path: 'itemId', ...inWords('The material is not found.', 'Il materiale non è stato trovato.') }], said('The material is not found.', 'Il materiale non è stato trovato.'))
  if (body.itemColourId && (!facts.colour || facts.colour.itemId !== body.itemId)) invalid([{ path: 'itemColourId', ...inWords("Not a colour of the material.", 'Non è un colore di questo materiale.') }], said("Not a colour of the material.", 'Non è un colore di questo materiale.'))
  const item = facts.item!
  const fits = body.kind === 'LEATHER' ? item.tracking === 'HIDE' : item.tracking === 'LOT' && isLengthUom(item.baseUom)
  if (!fits) {
    refuse({
      code: 'NOT_A_CUT_MATERIAL',
      ...inWords(`${item.code} is ${item.tracking === 'HIDE' ? 'leather tracked by hide' : item.tracking === 'LOT' ? `tracked by lot in ${unitShort(item.baseUom, 'en')}` : `tracked by ${item.tracking}`}: a ${body.kind === 'LEATHER' ? 'leather cut order cuts hides' : 'fabric cut order cuts a fabric counted by length'}.`, `${item.code} ${item.tracking === 'HIDE' ? 'è pelle, tenuta pelle per pelle' : item.tracking === 'LOT' ? `si tiene per lotto, in ${unitShort(item.baseUom, 'it')}` : 'si tiene in un altro modo'}: un ordine di taglio ${body.kind === 'LEATHER' ? 'di pelle taglia pelli intere' : 'di tessuto taglia un tessuto misurato a lunghezza'}.`),
    })
  }
  const material: Material = { companyId: facts.site!.companyId, siteId: facts.site!.id, kind: body.kind, itemId: item.id, itemColourId: body.itemColourId ?? null }
  const cutOrderId = newId()

  const { result } = await command(caller, { name: 'production.planCutOrder', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const placeIssues = await placeProblems(tx, material, body)
    if (placeIssues.length > 0) invalid(placeIssues, said('The cut order is not valid.', 'L’ordine di taglio non è valido.'))
    const lines = await checkedLines(tools, context, material, null, body)
    const issued = await allocateNumber(tools, { companyId: material.companyId, kind: 'CUT_ORDER' }, { type: 'CutOrder', id: cutOrderId })
    await tx.cutOrder.create({
      data: {
        id: cutOrderId,
        companyId: material.companyId,
        siteId: material.siteId,
        number: issued.formatted,
        kind: material.kind,
        itemId: material.itemId,
        itemColourId: material.itemColourId,
        stationId: body.stationId ?? null,
        ...markerColumns(material.kind, body.marker),
        dueDate: dayOf(body.dueDate),
        note: text(body.note),
        createdAt: now,
        updatedAt: now,
        createdById: context.actorId,
      },
      select: { id: true },
    })
    await tx.cutOrderLine.createMany({ data: lines.map((line) => ({ id: newId(), siteId: material.siteId, cutOrderId, ...line, createdAt: now, updatedAt: now, createdById: context.actorId })) })
    const lays = material.kind === 'FABRIC' ? (body.lays ?? [body.plies!]) : []
    if (lays.length > 0) {
      await tx.lay.createMany({ data: lays.map((plies, index) => ({ id: newId(), siteId: material.siteId, cutOrderId, seq: index + 1, plies, createdAt: now, updatedAt: now, createdById: context.actorId })) })
    }
    const order = (await readCutOrder(tx, cutOrderId))!
    tools.audit({
      action: 'production.planCutOrder',
      recordType: 'CutOrder',
      recordId: cutOrderId,
      companyId: material.companyId,
      siteId: material.siteId,
      after: { number: order.number, kind: order.kind, itemId: order.itemId, itemColourId: order.itemColourId, marker: order.markerName, plies: body.plies ?? null, lays, lines: lines.map((line) => ({ workOrderSizeId: line.workOrderSizeId, quantity: line.quantity, ratio: line.ratio })) },
    })
    await emitOrder(tools, order, 'PLANNED', lines.map((line) => line.workOrderId))
    return recordOf(tx, context, order)
  })
  return result
}

/** The cut order the office manages, read as the caller; 404 when it does not see it, 403 without manage. */
async function managedOrder(caller: CommandCaller, cutOrderId: string): Promise<{ context: OfficeContext; order: CutOrderRow }> {
  const context = officeOf(caller)
  const order = await caller.withClient((db) => readCutOrder(db, cutOrderId))
  if (!order || !may(context, PRODUCTION_CUTTING_VIEW, order, partiesOf(order))) return notFound('Cut order')
  if (!may(context, PRODUCTION_CUTORDERS_MANAGE, order!, partiesOf(order!))) throw new ForbiddenError('Planning cut orders needs the right to plan them at the site.', 'Per pianificare gli ordini di taglio serve il permesso di farlo nello stabilimento.')
  return { context, order: order! }
}

/** The order inside the command, after its version bump: its status as it is now. */
async function currentOrder(tx: CommandTx, cutOrderId: string): Promise<CutOrderRow> {
  return (await readCutOrder(tx, cutOrderId))!
}

/** PUT /production/cut-orders/:cutOrderId: the whole plan again while PLANNED (lines, marker, plies and lays, table, due, note). */
export async function replanCutOrder(caller: CommandCaller, cutOrderId: string, body: ReplanBody, idempotencyKey?: string) {
  const { context, order } = await managedOrder(caller, cutOrderId)
  const kind = order.kind as CutOrderKind
  const problems = planProblems({ ...body, kind })
  if (problems.length > 0) invalid(problems, said('The cut order is not valid.', 'L’ordine di taglio non è valido.'))
  if (order.status !== 'PLANNED') refuse(notPlanned(order.number, order.status as CutOrderStatus))
  const material: Material = { companyId: order.companyId, siteId: order.siteId, kind, itemId: order.itemId, itemColourId: order.itemColourId }

  const { result } = await command(caller, { name: 'production.replanCutOrder', idempotencyKey, input: { cutOrderId, ...body }, record: { type: 'CutOrder', id: cutOrderId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const before = await currentOrder(tx, cutOrderId)
    if (before.status !== 'PLANNED') refuse(notPlanned(before.number, before.status as CutOrderStatus))
    const placeIssues = await placeProblems(tx, material, body)
    if (placeIssues.length > 0) invalid(placeIssues, said('The cut order is not valid.', 'L’ordine di taglio non è valido.'))
    const oldLines = await readLines(tx, [cutOrderId])
    const lines = await checkedLines(tools, context, material, cutOrderId, body)
    await tx.cutOrderLine.deleteMany({ where: { cutOrderId } })
    await tx.cutOrderLine.createMany({ data: lines.map((line) => ({ id: newId(), siteId: material.siteId, cutOrderId, ...line, createdAt: now, updatedAt: now, createdById: context.actorId })) })
    // The lays follow the new split: the planned ones take the new plies in order, more are added, the rest are cancelled.
    if (kind === 'FABRIC') {
      const wanted = body.lays ?? [body.plies!]
      const lays = (await readLays(tx, [cutOrderId])).filter((lay) => lay.status !== 'CANCELLED')
      const next = Math.max(0, ...(await readLays(tx, [cutOrderId])).map((lay) => lay.seq)) + 1
      for (const [index, plies] of wanted.entries()) {
        const lay = lays[index]
        if (lay && lay.plies !== plies) await tx.lay.update({ where: { id: lay.id }, data: { plies, updatedAt: now }, select: { id: true } })
        if (!lay) await tx.lay.create({ data: { id: newId(), siteId: material.siteId, cutOrderId, seq: next + index - lays.length, plies, createdAt: now, updatedAt: now, createdById: context.actorId }, select: { id: true } })
      }
      for (const lay of lays.slice(wanted.length)) {
        await tx.lay.update({ where: { id: lay.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: `Re-planned in ${wanted.length} ${wanted.length === 1 ? 'lay' : 'lays'}`, updatedAt: now }, select: { id: true } })
      }
    }
    await tx.cutOrder.update({
      where: { id: cutOrderId },
      data: { stationId: body.stationId ?? null, dueDate: dayOf(body.dueDate), note: text(body.note), ...markerColumns(kind, body.marker), updatedAt: now },
      select: { id: true },
    })
    const after = await currentOrder(tx, cutOrderId)
    tools.audit({
      action: 'production.replanCutOrder',
      recordType: 'CutOrder',
      recordId: cutOrderId,
      companyId: order.companyId,
      siteId: order.siteId,
      before: { marker: before.markerName, lines: oldLines.map((line) => ({ workOrderSizeId: line.workOrderSizeId, quantity: line.quantity, ratio: line.ratio, plies: line.plies })) },
      after: { marker: after.markerName, plies: body.plies ?? null, lays: kind === 'FABRIC' ? (body.lays ?? [body.plies!]) : [], lines: lines.map((line) => ({ workOrderSizeId: line.workOrderSizeId, quantity: line.quantity, ratio: line.ratio, plies: line.plies })) },
    })
    await emitOrder(tools, after, 'PLAN_CHANGED', lines.map((line) => line.workOrderId))
    return recordOf(tx, context, after)
  })
  return result
}

/** One OPEN ticket of the cut order (and lay), numbered from the company's CUT_TICKET series; its scan code is its number. */
async function makeTicket(tools: CommandTools, order: CutOrderRow, layId: string | null) {
  const ticketId = newId()
  const issued = await allocateNumber(tools, { companyId: order.companyId, kind: 'CUT_TICKET' }, { type: 'CutTicket', id: ticketId })
  await tools.tx.cutTicket.create({
    data: { id: ticketId, companyId: order.companyId, siteId: order.siteId, number: issued.formatted, scanCode: issued.formatted.toUpperCase(), kind: 'CUT', cutOrderId: order.id, layId, createdAt: tools.now, updatedAt: tools.now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null },
    select: { id: true },
  })
  return (await tools.tx.cutTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { id: true, number: true, scanCode: true, layId: true, status: true } }))
}
export { makeTicket }

/** POST /production/cut-orders/:cutOrderId/release: RELEASED, with its tickets (one per lay of a fabric cut order, one for leather). */
export async function releaseCutOrder(caller: CommandCaller, cutOrderId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const { context, order } = await managedOrder(caller, cutOrderId)
  const { result } = await command(caller, { name: 'production.releaseCutOrder', idempotencyKey, input: { cutOrderId, ...body }, record: { type: 'CutOrder', id: cutOrderId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const current = await currentOrder(tx, cutOrderId)
    const lines = await readLines(tx, [cutOrderId])
    const lays = (await readLays(tx, [cutOrderId])).filter((lay) => lay.status !== 'CANCELLED')
    const refusal = releaseRefusal({
      number: current.number,
      kind: current.kind as CutOrderKind,
      status: current.status as CutOrderStatus,
      lines: lines.length,
      marker: current.markerName !== null && current.markerLength !== null,
      plies: current.kind === 'FABRIC' ? Math.max(0, ...lines.map((line) => line.plies ?? 0)) : null,
      layPlies: lays.map((lay) => lay.plies),
    })
    if (refusal) refuse(refusal)
    await lockCells(tx, context.tenantId, lines.map((line) => line.workOrderSizeId))
    for (const line of lines) {
      const workOrder = await tx.workOrder.findUniqueOrThrow({ where: { id: line.workOrderId }, select: { number: true, status: true, holdReason: true } })
      const stop = workOrderRefusal(workOrder)
      if (stop) refuse(stop)
    }
    await tx.cutOrder.update({ where: { id: cutOrderId }, data: { status: 'RELEASED', releasedAt: now, releasedById: context.actorId, updatedAt: now }, select: { id: true } })
    const released = await currentOrder(tx, cutOrderId)
    const tickets = []
    for (const layId of current.kind === 'FABRIC' ? lays.map((lay) => lay.id) : [null]) tickets.push(await makeTicket(tools, released, layId))
    tools.audit({
      action: 'production.releaseCutOrder',
      recordType: 'CutOrder',
      recordId: cutOrderId,
      companyId: order.companyId,
      siteId: order.siteId,
      before: { status: current.status },
      after: { status: 'RELEASED', tickets: tickets.map((ticket) => ticket.number) },
    })
    const workOrderIds = [...new Set(lines.map((line) => line.workOrderId))]
    await emitOrder(tools, released, 'RELEASED', workOrderIds)
    for (const ticket of tickets) await emitTicket(tools, released, ticket, 'MADE', null)
    return recordOf(tx, context, released)
  })
  return result
}

const cleanReason = (reason: string): string => reason.trim()

/** Voids every OPEN ticket of the cut order with the reason (a ticket printed for a plan that changed). */
async function voidOpenTickets(tools: CommandTools, order: CutOrderRow, reason: string) {
  const open = (await readTickets(tools.tx, [order.id])).filter((ticket) => ticket.status === 'OPEN')
  for (const ticket of open) {
    await tools.tx.cutTicket.update({ where: { id: ticket.id }, data: { status: 'VOID', voidedAt: tools.now, voidReason: reason, updatedAt: tools.now }, select: { id: true } })
    await emitTicket(tools, order, { ...ticket, status: 'VOID' }, 'VOIDED', null)
  }
  return open.map((ticket) => ticket.number)
}

// ── owr-s5-gh-lay (glitch hunt S5-04): a lay that will not be cut, and a lay (or a leather cut order) left without a ticket ──────────
/**
 * Before, a started cut order could stay open for good: Cancel refuses a started one, no door cancelled ONE lay, and a lay whose
 * ticket was voided without a new one (or a leather cut order whose only ticket was voided) could never be started, spread or cut.
 * So the cut order never reached CUT and was never reconciled, and a half-spread lay kept its rolls' metres from every other lay.
 * The database already lets the office cancel a lay (PLANNED, SPREADING or CHECKED → CANCELLED) and a cut order go CUT once every
 * lay is CUT or CANCELLED with one CUT (the guards of 202610318501).
 */

/**
 * POST /production/cut-orders/:cutOrderId/lays/:layId/cancel: a lay that will not be cut (the fabric ran out, the plan changed), with
 * the reason, while the cut order is released or started. Its allocated rolls come off (a planned lay); a spread roll stays on its
 * report (no fabric was issued for it, and a cancelled lay holds no metres of any roll any more); its live ticket is voided; once
 * every other lay is cut the cut order is CUT (then it is reconciled). The last lay still to cut, with no lay cut, cancels the cut
 * order with it, released or started (owr-s5-gh-lastlay: its open tickets voided; the database allows it, 202612071530).
 */
export async function cancelLay(caller: CommandCaller, cutOrderId: string, layId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string) {
  const { context, order } = await managedOrder(caller, cutOrderId)
  const { result } = await command(caller, { name: 'production.cancelLay', idempotencyKey, input: { cutOrderId, layId, ...body }, record: { type: 'CutOrder', id: cutOrderId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const current = await currentOrder(tx, cutOrderId)
    if (current.kind !== 'FABRIC') refuse({ code: 'NOT_FABRIC', ...inWords(`Cut order ${current.number} cuts leather hide by hide: it has no lays.`, `L’ordine di taglio ${current.number} taglia la pelle pelle per pelle: non ha materassi.`) })
    if (current.status !== 'RELEASED' && current.status !== 'IN_PROGRESS') {
      refuse(current.status === 'PLANNED' ? { code: 'LAY_IN_PLANNING', ...inWords(`Cut order ${current.number} is in planning: change its plan instead.`, `L’ordine di taglio ${current.number} è in pianificazione: cambia invece il suo piano.`) } : { code: 'NOT_OPEN', ...inWords(`Cut order ${current.number} is ${current.status.toLowerCase()}: its lays do not change.`, `L’ordine di taglio ${current.number} è ${cutOrderIs(current.status)}: i suoi materassi non cambiano più.`) })
    }
    const lays = await readLays(tx, [cutOrderId])
    const lay = lays.find((row) => row.id === layId)
    if (!lay) return notFound('Lay')
    if (lay!.status === 'CUT' || lay!.status === 'CANCELLED') refuse({ code: 'LAY_NOT_OPEN', ...inWords(`Lay ${lay!.seq} is ${lay!.status.toLowerCase()}: it is not cancelled.`, `Il materasso ${lay!.seq} è ${layIs(lay!.status)}: non si può annullare.`) })
    const statuses = lays.map((row) => (row.id === layId ? 'CANCELLED' : row.status) as LayStatus)
    // owr-s5-gh-lastlay (S5-04 rest): the last lay still to cut, with no lay cut, cancels the cut order with it (released or started;
    // the database lets a started fabric cut order be cancelled once every lay of it is CANCELLED, 202612071530).
    const last = statuses.every((status) => status === 'CANCELLED')
    const reason = cleanReason(body.reason)
    const removed = lay!.status === 'PLANNED' ? (await tx.layRoll.deleteMany({ where: { layId } })).count : 0
    await tx.lay.update({ where: { id: layId }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    const live = (await readTickets(tx, [cutOrderId])).filter((ticket) => ticket.layId === layId && (ticket.status === 'OPEN' || ticket.status === 'STARTED'))
    for (const ticket of live) {
      await tx.cutTicket.update({ where: { id: ticket.id }, data: { status: 'VOID', voidedAt: now, voidReason: `Lay ${lay!.seq} cancelled: ${reason}`, updatedAt: now }, select: { id: true } })
      await emitTicket(tools, current, { ...ticket, status: 'VOID' }, 'VOIDED', null)
    }
    const cut = current.status === 'IN_PROGRESS' && fabricOrderCut(statuses)
    if (cut) await tx.cutOrder.update({ where: { id: cutOrderId }, data: { status: 'CUT', cutAt: now, updatedAt: now }, select: { id: true } })
    const voided = live.map((ticket) => ticket.number)
    if (last) {
      voided.push(...(await voidOpenTickets(tools, current, `Cut order cancelled with its last lay: ${reason}`)))
      await tx.cutOrder.update({ where: { id: cutOrderId }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: `Last lay (${lay!.seq}) cancelled: ${reason}`, updatedAt: now }, select: { id: true } })
    }
    const after = await currentOrder(tx, cutOrderId)
    tools.audit({ action: 'production.cancelLay', recordType: 'CutOrder', recordId: cutOrderId, companyId: order.companyId, siteId: order.siteId, before: { status: current.status, lay: lay!.seq, layStatus: lay!.status }, after: { status: after.status, layStatus: 'CANCELLED', voided, rollsRemoved: removed, ...(last ? { cutOrderCancelled: true } : {}) }, reason })
    const workOrderIds = [...new Set((await readLines(tx, [cutOrderId])).map((line) => line.workOrderId))]
    await emitOrder(tools, after, cut ? 'CUT' : last ? 'CANCELLED' : 'PLAN_CHANGED', workOrderIds)
    return recordOf(tx, context, after)
  })
  return result
}

/**
 * POST /production/cut-orders/:cutOrderId/tickets: a new ticket for a lay that has no live one (its ticket was voided without a new
 * one), or for a leather cut order whose only ticket was voided; while the cut order is released or started. `layId` for a fabric
 * cut order, none for leather. The table starts it as any OPEN ticket.
 */
export async function newTicket(caller: CommandCaller, cutOrderId: string, body: { readonly version: number; readonly layId?: string | undefined }, idempotencyKey?: string) {
  const { context, order } = await managedOrder(caller, cutOrderId)
  const { result } = await command(caller, { name: 'production.newCutTicket', idempotencyKey, input: { cutOrderId, ...body }, record: { type: 'CutOrder', id: cutOrderId, expectedVersion: body.version } }, async (tools) => {
    const { tx } = tools
    const current = await currentOrder(tx, cutOrderId)
    if (current.status !== 'RELEASED' && current.status !== 'IN_PROGRESS') refuse({ code: 'CUT_ORDER_NOT_RELEASED', ...inWords(`Cut order ${current.number} is ${current.status.toLowerCase()}: it takes no new ticket.`, `L’ordine di taglio ${current.number} è ${cutOrderIs(current.status)}: non prende un nuovo buono.`) })
    let layId: string | null = null
    let label = `Cut order ${current.number}`
    if (current.kind === 'FABRIC') {
      if (!body.layId) invalid([{ path: 'body/layId', ...inWords('The lay that takes the new ticket.', 'Il materasso che prende il nuovo buono.') }], said('Name the lay that takes the new ticket.', 'Indica il materasso che prende il nuovo buono.'))
      const lay = (await readLays(tx, [cutOrderId])).find((row) => row.id === body.layId)
      if (!lay) return notFound('Lay')
      if (lay!.status === 'CUT' || lay!.status === 'CANCELLED') refuse({ code: 'TICKET_DONE', ...inWords(`Lay ${lay!.seq} is ${lay!.status.toLowerCase()}: it takes no new ticket.`, `Il materasso ${lay!.seq} è ${layIs(lay!.status)}: non prende un nuovo buono.`) })
      layId = lay!.id
      label = `Lay ${lay!.seq}`
    } else if (body.layId) {
      invalid([{ path: 'body/layId', ...inWords('A leather cut order has no lays: name none.', 'Un ordine di taglio di pelle non ha materassi: non indicarne nessuno.') }], said('A leather cut order has no lays.', 'Un ordine di taglio di pelle non ha materassi.'))
    }
    const live = (await readTickets(tx, [cutOrderId])).filter((ticket) => ticket.kind === 'CUT' && ticket.layId === layId && (ticket.status === 'OPEN' || ticket.status === 'STARTED'))
    if (live.length > 0) refuse({ code: 'TICKET_LIVE', ...inWords(`${label} has its ticket ${live[0]!.number} (${live[0]!.status.toLowerCase()}): void it first if it is lost.`, `${label} ha già il suo buono ${live[0]!.number} (${cutTicketIs(live[0]!.status)}): se è perso, annullalo prima.`) })
    if (current.kind === 'LEATHER' && (await readTickets(tx, [cutOrderId])).some((ticket) => ticket.kind === 'CUT' && ticket.status === 'DONE')) {
      refuse({ code: 'TICKET_DONE', ...inWords(`Cut order ${current.number} was cut already: it takes no new ticket.`, `L’ordine di taglio ${current.number} è già stato tagliato: non prende un nuovo buono.`) })
    }
    const ticket = await makeTicket(tools, current, layId)
    const after = await currentOrder(tx, cutOrderId)
    tools.audit({ action: 'production.newCutTicket', recordType: 'CutOrder', recordId: cutOrderId, companyId: order.companyId, siteId: order.siteId, before: { status: current.status }, after: { ticket: ticket.number, layId } })
    await emitTicket(tools, after, ticket, 'MADE', null)
    return recordOf(tx, context, after)
  })
  return result
}
// ── end owr-s5-gh-lay ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Takes the rolls allocated to the cut order's PLANNED lays off them (an allocation is a plan; a spread roll stays). */
async function dropAllocations(tx: CommandTx, cutOrderId: string): Promise<number> {
  const planned = (await readLays(tx, [cutOrderId])).filter((lay) => lay.status === 'PLANNED').map((lay) => lay.id)
  if (planned.length === 0) return 0
  return (await tx.layRoll.deleteMany({ where: { layId: { in: planned } } })).count
}

/**
 * POST /production/cut-orders/:cutOrderId/unrelease: back to PLANNED while no ticket was scanned and no lay was spread; its OPEN
 * tickets are voided (their paper is no longer good), the rolls allocated to its lays taken off.
 */
export async function unreleaseCutOrder(caller: CommandCaller, cutOrderId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string) {
  const { context, order } = await managedOrder(caller, cutOrderId)
  const { result } = await command(caller, { name: 'production.unreleaseCutOrder', idempotencyKey, input: { cutOrderId, ...body }, record: { type: 'CutOrder', id: cutOrderId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const current = await currentOrder(tx, cutOrderId)
    if (current.status !== 'RELEASED') {
      refuse({ code: 'NOT_AT_TABLE', ...inWords(`Cut order ${current.number} is ${current.status.toLowerCase().replace('_', ' ')}: only a released cut order goes back to planning.`, `L’ordine di taglio ${current.number} è ${cutOrderIs(current.status)}: solo un ordine di taglio rilasciato torna in pianificazione.`) })
    }
    const tickets = await readTickets(tx, [cutOrderId])
    const lays = await readLays(tx, [cutOrderId])
    if (tickets.some((ticket) => ticket.status === 'STARTED' || ticket.status === 'DONE') || lays.some((lay) => lay.status !== 'PLANNED' && lay.status !== 'CANCELLED')) {
      refuse({ code: 'TICKET_SCANNED', ...inWords(`Cut order ${current.number} was started at a table: it does not go back to planning.`, `L’ordine di taglio ${current.number} è già iniziato a un tavolo: non torna in pianificazione.`) })
    }
    const removed = await dropAllocations(tx, cutOrderId)
    const reason = cleanReason(body.reason)
    const voided = await voidOpenTickets(tools, current, `Back to planning: ${reason}`)
    await tx.cutOrder.update({ where: { id: cutOrderId }, data: { status: 'PLANNED', releasedAt: null, releasedById: null, updatedAt: now }, select: { id: true } })
    const after = await currentOrder(tx, cutOrderId)
    tools.audit({ action: 'production.unreleaseCutOrder', recordType: 'CutOrder', recordId: cutOrderId, companyId: order.companyId, siteId: order.siteId, before: { status: 'RELEASED' }, after: { status: 'PLANNED', voided, rollsRemoved: removed }, reason })
    await emitOrder(tools, after, 'BACK_TO_PLANNING', [...new Set((await readLines(tx, [cutOrderId])).map((line) => line.workOrderId))])
    return recordOf(tx, context, after)
  })
  return result
}

/** POST /production/cut-orders/:cutOrderId/cancel: PLANNED or RELEASED → CANCELLED with the reason (its lays cancelled, tickets voided). */
export async function cancelCutOrder(caller: CommandCaller, cutOrderId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string) {
  const { context, order } = await managedOrder(caller, cutOrderId)
  const { result } = await command(caller, { name: 'production.cancelCutOrder', idempotencyKey, input: { cutOrderId, ...body }, record: { type: 'CutOrder', id: cutOrderId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const current = await currentOrder(tx, cutOrderId)
    if (current.status !== 'PLANNED' && current.status !== 'RELEASED') {
      const why = current.status === 'IN_PROGRESS' ? 'was started at a table: it is cut to the end' : `is ${current.status.toLowerCase()}`
      refuse({ code: 'NOT_OPEN', ...inWords(`Cut order ${current.number} ${why}; it is not cancelled.`, `L’ordine di taglio ${current.number} ${current.status === 'IN_PROGRESS' ? 'è già iniziato a un tavolo: si taglia fino alla fine' : `è ${cutOrderIs(current.status)}`}. Non si può annullare.`) })
    }
    const reason = cleanReason(body.reason)
    const removed = current.status === 'RELEASED' ? await dropAllocations(tx, cutOrderId) : 0
    const lays = (await readLays(tx, [cutOrderId])).filter((lay) => lay.status !== 'CUT' && lay.status !== 'CANCELLED')
    for (const lay of lays) await tx.lay.update({ where: { id: lay.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: `Cut order cancelled: ${reason}`, updatedAt: now }, select: { id: true } })
    const voided = await voidOpenTickets(tools, current, `Cut order cancelled: ${reason}`)
    await tx.cutOrder.update({ where: { id: cutOrderId }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason, updatedAt: now }, select: { id: true } })
    const after = await currentOrder(tx, cutOrderId)
    tools.audit({ action: 'production.cancelCutOrder', recordType: 'CutOrder', recordId: cutOrderId, companyId: order.companyId, siteId: order.siteId, before: { status: current.status }, after: { status: 'CANCELLED', voided, laysCancelled: lays.length, rollsRemoved: removed }, reason })
    await emitOrder(tools, after, 'CANCELLED', [...new Set((await readLines(tx, [cutOrderId])).map((line) => line.workOrderId))])
    return recordOf(tx, context, after)
  })
  return result
}
