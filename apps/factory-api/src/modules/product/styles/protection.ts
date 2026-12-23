import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { protectionCheck, protectionLost } from '@nexus/factory-domain/product/styles/protection'
import { actorOf, type RequestContext } from '../../../core/context'
import type { PpeCategory } from '@nexus/factory-domain/product/styles/rules'
import type { CommandTx } from '../../../core/command'
import { mayWrite } from '../materials/store'

/**
 * A piece of the product was made or sold, or is on its way to be: a confirmed order, work that was released, a move of its garments in stock.
 * One that was sold before this app shows itself by its papers: a declaration of conformity that was issued, an entry in the register of
 * protective clothing, a safety report, a line of the accident log, a complaint, a service case, a repair, a recall.
 */
export async function madeOrSold(tx: Pick<CommandTx, 'salesOrderLine' | 'workOrder' | 'stockMove' | 'complianceDocument' | 'ppeRegisterEntry' | 'productSafetyReport' | 'complaint' | 'repairOrder' | 'recallAction' | 'serviceCase' | 'accidentLogEntry'>, styleId: string): Promise<boolean> {
  if (await tx.salesOrderLine.findFirst({ where: { styleId, order: { is: { status: { notIn: ['PENDING_APPROVAL', 'CANCELLED'] } } } }, select: { id: true } })) return true
  if (await tx.workOrder.findFirst({ where: { styleId, status: { notIn: ['DRAFT', 'CANCELLED'] } }, select: { id: true } })) return true
  if (await tx.stockMove.findFirst({ where: { item: { is: { variant: { is: { styleId } } } } }, select: { id: true } })) return true
  const of = { where: { styleId }, select: { id: true } } as const
  if (await tx.complianceDocument.findFirst({ where: { styleId, kind: 'DECLARATION_OF_CONFORMITY', status: { not: 'DRAFT' } }, select: { id: true } })) return true
  if (await tx.ppeRegisterEntry.findFirst(of)) return true
  if (await tx.productSafetyReport.findFirst(of)) return true
  if (await tx.complaint.findFirst(of)) return true
  if (await tx.repairOrder.findFirst(of)) return true
  if (await tx.serviceCase.findFirst(of)) return true
  if (await tx.accidentLogEntry.findFirst(of)) return true
  return (await tx.recallAction.findFirst(of)) !== null
}

/** The stop of a change that takes a product's protection away (factory-domain product/styles/protection); null: nothing to ask. */
export async function protectionStop(tx: CommandTx, context: RequestContext, style: { readonly id: string; readonly companyId: string | null }, from: PpeCategory, to: PpeCategory): Promise<CheckResult | null> {
  const lost = protectionLost(from, to)
  if (!lost || !(await madeOrSold(tx, style.id))) return null
  return protectionCheck(lost, mayWrite(actorOf(context), DECLARATIONS_MANAGE, style.companyId))
}
