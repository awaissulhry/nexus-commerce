import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { PRODUCT_BOM_RELEASE } from '@nexus/factory-domain/product/bom/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { assertMayWrite, contextOf, lockStyleRow, readRevisionFor } from '../bom/store'
import { takeNewVersion } from './orders'
import { maySeeOrder } from './who'

/**
 * POST /product/styles/:styleId/take-version — orders that kept their version take another one of the product after all: the one in use (the
 * customer said yes to it now), or the one they had before (its Undo). Named one by one: the press is the person's tick, so a yes of the
 * customer to another version does not hold them; a fact still does (part shipped, printed with a way of its own …), and each is named. What is
 * in work never changes. Who puts a version into use may do it.
 */
export async function takeVersion(caller: CommandCaller, styleId: string, body: { readonly versionId: string; readonly orders: readonly string[] }, idempotencyKey?: string) {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const { style, revision } = await readRevisionFor(caller, styleId, body.versionId)
  assertMayWrite(context, PRODUCT_BOM_RELEASE, style.companyId)
  // A draft, also one that was thrown away, was never in use.
  if (revision.status === 'DRAFT' || revision.releasedAt === null) throw new NotFoundError('Version not found.', 'La versione non si trova.')
  // An order out of the person's reach is not there for them.
  const orders = await caller.withClient((db) => db.salesOrder.findMany({ where: { id: { in: [...body.orders] } }, select: { id: true, companyId: true, partyId: true } }))
  const mine = orders.filter((order) => maySeeOrder(actor, order)).map((order) => order.id)
  if (mine.length !== new Set(body.orders).size) throw new NotFoundError('Sales order not found.', 'L’ordine di vendita non si trova.')
  const { result } = await command(caller, { name: 'product.takeVersion', idempotencyKey, input: { styleId, ...body } }, async (tools) => {
    await lockStyleRow(tools.tx, styleId)
    const plan = await takeNewVersion(tools, styleId, { id: revision.id, revision: revision.revision }, { only: mine, take: mine })
    // Every one of them stays: the press is kept all the same, and the answer says why.
    if (plan.every((order) => order.why !== null)) tools.audit({ recordType: 'Style', recordId: styleId, companyId: style.companyId, after: { takeVersion: revision.revision, stayed: plan.map((order) => ({ orderId: order.id, why: order.why })) } })
    return {
      moved: plan.flatMap((order) => (order.why === null ? [{ id: order.id, number: order.number, from: order.versionId }] : [])),
      stayed: plan.flatMap((order) => (order.why === null ? [] : [{ id: order.id, number: order.number, version: order.version, yesTo: order.yesTo, why: order.why }])),
    }
  })
  return result
}
