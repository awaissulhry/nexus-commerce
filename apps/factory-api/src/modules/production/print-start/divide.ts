import type { CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { splitWorkOrderInCommand } from '../work-orders/split'
import type { PrintLine } from './store'

/**
 * One prepared work order may make the pieces of several orders (the plan puts two orders of one customer together), or of a line that starts now
 * and of one that is in work already and gets more pieces. "Print and start" starts its own lines: nobody asked the questions of the others,
 * they have no papers and no cards. So the pieces of the lines that start go into a work order of their own first, and the prepared one keeps the
 * rest, as it was planned. Both histories say it (../work-orders/split). In the print's own command:
 * a print that is refused divides nothing.
 */
export interface Divided {
  readonly from: string
  readonly to: string
}
export async function divideShared(tools: CommandTools, context: OfficeContext, lines: readonly Pick<PrintLine, 'id'>[]): Promise<Divided[]> {
  const { tx } = tools
  const starts = new Set(lines.map((line) => line.id))
  if (starts.size === 0) return []
  // One that is held stays whole: its release says why it waits.
  const drafts = await tx.workOrder.findMany({
    where: { status: 'DRAFT', kind: 'SIZE_GRID', AND: [{ sizes: { some: { salesOrderLineId: { in: [...starts] } } } }, { sizes: { some: { salesOrderLineId: { notIn: [...starts] } } } }] },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  const out: Divided[] = []
  for (const draft of drafts) {
    // The row is locked, and who has it open sees that it changed. Read again behind the lock: another print may have divided it meanwhile, or somebody released it.
    const { number, status, sizes } = await tx.workOrder.update({ where: { id: draft.id }, data: { version: { increment: 1 } }, select: { number: true, status: true, sizes: { select: { id: true, quantity: true, salesOrderLineId: true } } } })
    const own = sizes.filter((cell) => cell.salesOrderLineId !== null && starts.has(cell.salesOrderLineId))
    if (status !== 'DRAFT' || own.length === 0 || !sizes.some((cell) => cell.salesOrderLineId !== null && !starts.has(cell.salesOrderLineId))) continue
    const made = await splitWorkOrderInCommand(tools, context, draft.id, { cells: own.map((cell) => ({ cellId: cell.id, quantity: cell.quantity })) })
    out.push({ from: number, to: made.workOrder.number })
  }
  return out
}
