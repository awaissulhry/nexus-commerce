import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/** FR-1j: the one customer every cell of the work order names (factory_work_order_only_for_party), or null (none, several, no cell). */
export async function cellCustomerOf(db: FactoryClient | CommandTx, workOrder: { readonly id: string }): Promise<string | null> {
  const cells = await db.workOrderSize.findMany({ where: { workOrderId: workOrder.id }, select: { partyId: true }, distinct: ['partyId'] })
  return cells.length === 1 ? (cells[0]!.partyId ?? null) : null
}
