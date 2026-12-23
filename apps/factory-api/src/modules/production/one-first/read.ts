import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { FIRST_REFUSALS, firstRefusal, sameThing, type FirstPieceState } from '@nexus/factory-domain/production/one-first/rules'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../../sales/orders/access'
import { basketNameOfCode } from '../baskets/name'
import { draftGroupsOf, goodsLinesOf, orderNow, printsOf } from '../print-start/store'
import { openOf } from './make'
import { firstStepsOf, livePieces, oldPieceCounts, piecesWithRest, workedOn, type PieceRow } from './store'

/**
 * GET /production/orders/:orderId/one-first — the pieces that are made first and where each stands (`piece`: the one that needs a person first), and
 * what another one can be picked from, or why not. A first piece speaks for its product in its colour (rules sameThing): its lines are left out.
 */
export async function readOneFirst(caller: CommandCaller, orderId: string) {
  const actor = actorOf(officeContextOf(caller))
  return caller.withClient(async (db) => {
    const order = isUuid(orderId) ? await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true } }) : null
    const scope = order ? { companyId: order.companyId, partyId: order.partyId } : null
    if (!scope || !can(actor, WORKORDERS_VIEW, scope)) throw new NotFoundError('Sales order not found.')
    const current = await orderNow(db, orderId)
    const lines = await goodsLinesOf(db, orderId, true)
    const lineOf = new Map(lines.map((line) => [line.id, line]))
    const groups = await draftGroupsOf(db, current, lines)
    const printed = (await printsOf(db, orderId)).some((row) => row.kind === 'FIRST')
    const live = await livePieces(db, [orderId])
    const stands = (await firstStepsOf(db, [orderId])).get(orderId) ?? []
    // What needs a person first; a piece whose rest is started comes last.
    const place = (piece: PieceRow): number => (stands.some((one) => one.id === piece.id) ? stands.findIndex((one) => one.id === piece.id) : stands.length)
    const baskets = await db.bundle.findMany({ where: { workOrderId: { in: live.map((piece) => piece.workOrderId) }, status: 'ACTIVE' }, select: { id: true, code: true, workOrderId: true } })
    // By name, as people say it: "Race suit · Red".
    const names = new Map((await db.salesOrderLine.findMany({ where: { id: { in: lines.map((line) => line.id) } }, select: { id: true, style: { select: { name: true } }, colourway: { select: { name: true } } } })).map((line) => [line.id, [line.style?.name, line.colourway?.name].filter(Boolean).join(' · ')]))
    const labelOf = (lineId: string): string => names.get(lineId) || (lineOf.get(lineId)?.label ?? '')
    const openLine = (line: (typeof lines)[number]): OpenLine | null => {
      const sizes = groups.flatMap((group) => group.lines).filter((one) => one.salesOrderLineId === line.id).flatMap((one) => one.sizes)
      return sizes.length === 0 ? null : { salesOrderLineId: line.id, label: labelOf(line.id), sizes: sizes.map((size) => ({ size: size.size, open: size.quantity })), speaksFor: openOf(groups, lines, line) }
    }
    const linesOf = (mine: (line: (typeof lines)[number]) => boolean): OpenLine[] => lines.filter(mine).flatMap((line) => openLine(line) ?? [])
    const pieces = []
    for (const piece of [...live].sort((a, b) => place(a) - place(b))) {
      const now = stands.find((one) => one.id === piece.id) ?? null
      const basket = baskets.find((one) => one.workOrderId === piece.workOrderId) ?? null
      pieces.push({
        id: piece.id,
        version: piece.version,
        state: piece.state as FirstPieceState,
        step: now?.step ?? null,
        salesOrderLineId: piece.salesOrderLineId,
        label: labelOf(piece.salesOrderLineId),
        size: piece.size,
        workOrder: { id: piece.workOrderId, number: piece.workOrder.number },
        basket: basket ? { bundleId: basket.id, name: basketNameOfCode(basket.code) } : null,
        note: piece.note,
        other: now?.other ?? null,
        ask: now?.ask ?? null,
        lost: now?.lost ?? false,
        another: { may: now !== null && can(actor, PRODUCTION_PRINT_START, scope), counts: await oldPieceCounts(db, piece), lines: withOwnSize(piece, labelOf(piece.salesOrderLineId), linesOf((line) => sameThing(line) === sameThing(piece.line))) },
        startedAt: toUtcIso(piece.createdAt),
        answeredAt: piece.answeredAt ? toUtcIso(piece.answeredAt) : null,
        mayTakeBack: piece.state === 'MAKING' && !printed && can(actor, PRODUCTION_PRINT_START, scope) && !(await workedOn(db, piece.workOrderId)),
      })
    }
    const spoken = new Set(live.map((piece) => sameThing(piece.line)))
    // Once the order was printed only what still waits behind a first piece can have one.
    const rests = new Set(printed ? (await piecesWithRest(db, [orderId])).map((piece) => sameThing(piece.line)) : [])
    const free = linesOf((line) => !spoken.has(sameThing(line)) && (!printed || rests.has(sameThing(line))))
    const refusal = firstRefusal({ status: current.status, startable: PRINT_START_ORDER_STATUSES, printed: printed && free.length === 0, live: live.length > 0 && free.length === 0, open: Math.max(0, ...free.map((line) => line.speaksFor)), openHere: free.length })
    return {
      order: { id: current.id, number: current.number, version: current.version },
      piece: pieces[0] ?? null,
      pieces,
      lines: free,
      refusal: refusal ? FIRST_REFUSALS[refusal] : null,
      may: { start: can(actor, PRODUCTION_PRINT_START, scope), answer: can(actor, ORDERS_MANAGE, scope) },
    }
  })
}

interface OpenLine {
  readonly salesOrderLineId: string
  readonly label: string
  readonly sizes: { size: string; open: number }[]
  /** The pieces still to make that a first piece of it speaks for: of its product in its colour, all lines. */
  readonly speaksFor: number
}
/** The line and size of the piece that is there can be picked again for another one, also when nothing else of it is left. */
function withOwnSize(piece: { readonly salesOrderLineId: string; readonly size: string }, label: string, lines: readonly OpenLine[]): OpenLine[] {
  const own = lines.find((line) => line.salesOrderLineId === piece.salesOrderLineId)
  if (!own) return [{ salesOrderLineId: piece.salesOrderLineId, label, sizes: [{ size: piece.size, open: 0 }], speaksFor: lines[0]?.speaksFor ?? 0 }, ...lines]
  if (!own.sizes.some((size) => size.size === piece.size)) own.sizes.unshift({ size: piece.size, open: 0 })
  return [...lines]
}
