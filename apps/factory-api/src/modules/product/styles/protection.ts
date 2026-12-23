import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { protectionCheck, protectionGoes } from '@nexus/factory-domain/product/styles/protection'
import { actorOf, type RequestContext } from '../../../core/context'
import type { CommandTx } from '../../../core/command'
import { mayWrite } from '../materials/store'

/** A piece of the product was made or sold, or is on its way to be: a confirmed order, work that was released, a move of its garments in stock. */
async function madeOrSold(tx: Pick<CommandTx, 'salesOrderLine' | 'workOrder' | 'stockMove'>, styleId: string): Promise<boolean> {
  if (await tx.salesOrderLine.findFirst({ where: { styleId, order: { is: { status: { notIn: ['PENDING_APPROVAL', 'CANCELLED'] } } } }, select: { id: true } })) return true
  if (await tx.workOrder.findFirst({ where: { styleId, status: { notIn: ['DRAFT', 'CANCELLED'] } }, select: { id: true } })) return true
  return (await tx.stockMove.findFirst({ where: { item: { is: { variant: { is: { styleId } } } } }, select: { id: true } })) !== null
}

/** The stop of a change that takes a product's protection away (factory-domain product/styles/protection); null: nothing to ask. */
export async function protectionStop(tx: CommandTx, context: RequestContext, style: { readonly id: string; readonly companyId: string | null }, from: string, to: string): Promise<CheckResult | null> {
  if (!protectionGoes(from, to) || !(await madeOrSold(tx, style.id))) return null
  return protectionCheck(mayWrite(actorOf(context), DECLARATIONS_MANAGE, style.companyId))
}
