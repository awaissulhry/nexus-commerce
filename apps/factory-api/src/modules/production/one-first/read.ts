import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { FIRST_REFUSALS, firstRefusal, type FirstPieceState } from '@nexus/factory-domain/production/one-first/rules'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../../sales/orders/access'
import { basketNameOfCode } from '../baskets/name'
import { draftGroupsOf, goodsLinesOf, orderNow, printsOf } from '../print-start/store'
import { firstStepsOf, livePiece, oldPieceCounts, workedOn } from './store'

/** GET /production/orders/:orderId/one-first — the piece that is made first and where it stands, or what one can be picked from and why not. */
export async function readOneFirst(caller: CommandCaller, orderId: string) {
  const actor = actorOf(officeContextOf(caller))
  return caller.withClient(async (db) => {
    const order = isUuid(orderId) ? await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true } }) : null
    const scope = order ? { companyId: order.companyId, partyId: order.partyId } : null
    if (!scope || !can(actor, WORKORDERS_VIEW, scope)) throw new NotFoundError('Sales order not found.')
    const current = await orderNow(db, orderId)
    const lines = await goodsLinesOf(db, orderId)
    const groups = await draftGroupsOf(db, current, lines)
    const piece = await livePiece(db, orderId)
    const stands = piece ? ((await firstStepsOf(db, [orderId])).get(orderId) ?? null) : null
    const step = stands?.step ?? null
    const basket = piece ? await db.bundle.findFirst({ where: { workOrderId: piece.workOrderId, status: 'ACTIVE' }, select: { id: true, code: true } }) : null
    const open = groups.reduce((sum, group) => sum + group.pieces, 0)
    const refusal = firstRefusal({ status: current.status, startable: PRINT_START_ORDER_STATUSES, printed: (await printsOf(db, orderId)).some((row) => row.kind === 'FIRST'), live: piece !== null, open, openHere: 1 })
    const labelOf = (lineId: string): string => lines.find((line) => line.id === lineId)?.label ?? ''
    return {
      order: { id: current.id, number: current.number, version: current.version },
      piece: piece
        ? {
            id: piece.id,
            version: piece.version,
            state: piece.state as FirstPieceState,
            step,
            salesOrderLineId: piece.salesOrderLineId,
            label: labelOf(piece.salesOrderLineId),
            size: piece.size,
            workOrder: { id: piece.workOrderId, number: piece.workOrder.number },
            basket: basket ? { bundleId: basket.id, name: basketNameOfCode(basket.code) } : null,
            note: piece.note,
            other: stands?.other ?? null,
            ask: stands?.ask ?? null,
            lost: stands?.lost ?? false,
            another: { may: stands !== null && can(actor, PRODUCTION_PRINT_START, scope), counts: await oldPieceCounts(db, piece) },
            startedAt: toUtcIso(piece.createdAt),
            answeredAt: piece.answeredAt ? toUtcIso(piece.answeredAt) : null,
            mayTakeBack: piece.state === 'MAKING' && can(actor, PRODUCTION_PRINT_START, scope) && !(await workedOn(db, piece.workOrderId)),
          }
        : null,
      lines: withOwnSize(piece, labelOf, groups.flatMap((group) => group.lines.map((line) => ({ salesOrderLineId: line.salesOrderLineId, label: labelOf(line.salesOrderLineId), sizes: line.sizes.map((size) => ({ size: size.size, open: size.quantity })) })))),
      open,
      refusal: refusal ? FIRST_REFUSALS[refusal] : null,
      may: { start: can(actor, PRODUCTION_PRINT_START, scope), answer: can(actor, ORDERS_MANAGE, scope) },
    }
  })
}

interface OpenLine {
  readonly salesOrderLineId: string
  readonly label: string
  readonly sizes: readonly { readonly size: string; readonly open: number }[]
}
/** The line and size of the piece that is there can be picked again for another one, also when nothing else of it is left. */
function withOwnSize(piece: { readonly salesOrderLineId: string; readonly size: string } | null, labelOf: (lineId: string) => string, lines: readonly OpenLine[]) {
  const out = lines.map((line) => ({ salesOrderLineId: line.salesOrderLineId, label: line.label, sizes: line.sizes.map((size) => ({ ...size })) }))
  if (!piece) return out
  const own = out.find((line) => line.salesOrderLineId === piece.salesOrderLineId)
  if (!own) return [{ salesOrderLineId: piece.salesOrderLineId, label: labelOf(piece.salesOrderLineId), sizes: [{ size: piece.size, open: 0 }] }, ...out]
  if (!own.sizes.some((size) => size.size === piece.size)) own.sizes.unshift({ size: piece.size, open: 0 })
  return out
}
