import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { lineLayoutOf, lineLayoutProblems, type LineLayout } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { portalOf } from '../../../platform/auth/portal/service'
import { layoutView, type LineLayoutView } from '../portal-ordering/grid-schemas'
import { partnerOrder, portalReader } from '../portal-orders/access'
import { assertMay, officeContextOf } from './access'

/**
 * s2-grid (session 2 PR 1, the Owner's plan D4): the lines grid's layout of a CONFIRMED order — hidden columns, their order, the labels
 * of built-in and own columns (one label map). Carried from the draft at Confirm (portal-ordering/office.ts carryLineLayout); changed
 * afterwards by either door, for both (the order's, not a person's):
 *
 *   PUT /sales/orders/:orderId/line-layout          the office (orders.manage over the order's company and customer)
 *   PUT /portal/sales-orders/:orderId/line-layout   the customer's portal (portal.orderDrafts.edit; its party's own order — another's is
 *                                                   "not found"), written by the tenant's system as the portal person (the partner
 *                                                   role reads orders only)
 *
 * Last write wins (a layout moves no price, no promise and no version of the order); a CLOSED or CANCELLED order keeps its layout.
 * Renaming an own column across past orders is NOT here (never): a label is this order's only. The audit row is office-only
 * (`orders.lineLayout`: the order log's OTHER).
 */

export interface LineLayoutBody {
  readonly lineLayout: LineLayout | null
}

const LAYOUT_ACTION = 'orders.lineLayout'

function checked(body: LineLayoutBody): LineLayout | null {
  if (body.lineLayout !== null) {
    const problems = lineLayoutProblems(body.lineLayout)
    if (problems.length > 0) throw new ValidationError(problems[0]!, problems.map((message) => ({ path: 'body/lineLayout', message })))
  }
  return lineLayoutOf(body.lineLayout)
}

async function writeLayout(tools: Pick<CommandTools, 'tx' | 'audit' | 'now'>, orderId: string, layout: LineLayout | null): Promise<{ lineLayout: LineLayoutView | null }> {
  const before = await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { companyId: true, status: true, lineLayout: true } })
  if (before.status === 'CLOSED' || before.status === 'CANCELLED') throw new InvalidStateError('A closed or cancelled order keeps its columns as they are.', 'Un ordine chiuso o annullato tiene le sue colonne come sono.')
  // factory-db exports Prisma's types, not its runtime DbNull: a JSON column is cleared in SQL.
  // Its updatedAt moves (the next draft starts with the NEWEST layout: own-columns/carry.ts startWithLastLayout).
  if (layout === null) await tools.tx.$executeRaw`UPDATE "SalesOrder" SET "lineLayout" = NULL, "updatedAt" = ${tools.now} WHERE "id" = ${orderId}::uuid AND "lineLayout" IS NOT NULL`
  else await tools.tx.salesOrder.update({ where: { id: orderId }, data: { lineLayout: layout as unknown as Prisma.InputJsonValue, updatedAt: tools.now }, select: { id: true } })
  tools.audit({ action: LAYOUT_ACTION, recordType: 'SalesOrder', recordId: orderId, companyId: before.companyId, before: { lineLayout: before.lineLayout ?? null }, after: { lineLayout: layout } })
  return { lineLayout: layoutView(layout) }
}

/** PUT /sales/orders/:orderId/line-layout (the office). */
export async function setOrderLineLayout(caller: CommandCaller, orderId: string, body: LineLayoutBody, idempotencyKey?: string): Promise<{ lineLayout: LineLayoutView | null }> {
  const context = officeContextOf(caller)
  const order = isUuid(orderId) ? await caller.withClient((client) => client.salesOrder.findUnique({ where: { id: orderId }, select: { companyId: true, partyId: true, status: true } })) : null
  assertMay(context, ORDERS_MANAGE, order, 'Sales order')
  const layout = checked(body)
  const { result } = await command(caller, { name: LAYOUT_ACTION, idempotencyKey, input: { orderId, lineLayout: layout } }, (tools) => writeLayout(tools, orderId, layout))
  return result
}

/** PUT /portal/sales-orders/:orderId/line-layout (the customer's portal; the tenant's system writes it after the wall). */
export async function setPortalOrderLineLayout(app: FastifyInstance, request: FastifyRequest, orderId: string, body: LineLayoutBody, idempotencyKey?: string): Promise<{ lineLayout: LineLayoutView | null }> {
  const reader = portalReader(app, request)
  const { session } = reader
  const order = await partnerOrder(request, reader, orderId) // the party's own order in the portal's company, else 404
  const layout = checked(body)
  const p = portalOf(app)
  const { result } = await p.auth.command(p.auth.contextFor(request, session.tenantId, session.userId), { name: LAYOUT_ACTION, idempotencyKey, input: { orderId, lineLayout: layout, sessionId: session.id } }, async (tools) => {
    const again = await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { partyId: true } })
    if (again.partyId !== session.partyId) throw new NotFoundError('Order not found.')
    return writeLayout(tools, order.id, layout)
  })
  return result
}
