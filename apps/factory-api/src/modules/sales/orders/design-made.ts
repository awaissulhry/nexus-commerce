import type { FactoryClient } from '@nexus/factory-db'
import { PRINT_DRAWING_ACTION } from '@nexus/factory-domain/production/print-start/untold'
import type { CommandTx } from '../../../core/command'
import { goodsLinesOf, printsOf } from '../../production/print-start/store'
import { readCuts } from '../change-requests/store'

/**
 * What was made already with the design of an order, for whoever takes the customer's yes to it back: when its pages went to the printer the last time (also the
 * whole drawing), and the products whose cutting has started. `lineId`: only of the one product the question was about.
 */
export interface DesignMade {
  readonly printedAt: Date | null
  readonly cut: readonly { readonly line: number; readonly name: string; /** The day of the first cut. */ readonly on: string }[]
}

export async function designMade(db: FactoryClient | CommandTx, orderId: string, lineId: string | null): Promise<DesignMade> {
  const lines = (await goodsLinesOf(db, orderId)).filter((line) => lineId === null || line.id === lineId)
  const prints = (await printsOf(db, orderId)).filter((print) => lineId === null || print.pages.some((page) => page.salesOrderLineId === lineId))
  const whole = lineId === null ? await db.auditLog.findFirst({ where: { action: PRINT_DRAWING_ACTION, recordType: 'SalesOrder', recordId: orderId }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true } }) : null
  const times = [...prints.map((print) => print.createdAt.getTime()), ...(whole ? [whole.at.getTime()] : [])]
  const cuts = await readCuts(db, lines.map((line) => line.id))
  const started = lines.filter((line) => cuts.has(line.id))
  const names = new Map((started.length > 0 ? await db.style.findMany({ where: { id: { in: started.map((line) => line.styleId) } }, select: { id: true, name: true } }) : []).map((style) => [style.id, style.name]))
  return {
    printedAt: times.length > 0 ? new Date(Math.max(...times)) : null,
    cut: started.map((line) => ({ line: line.seq, name: names.get(line.styleId) ?? line.styleCode, on: cuts.get(line.id)!.day })),
  }
}
