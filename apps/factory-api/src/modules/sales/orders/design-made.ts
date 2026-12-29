import type { FactoryClient } from '@nexus/factory-db'
import { businessDate } from '@nexus/factory-domain/core/time'
import { madeWith } from '@nexus/factory-domain/production/print-start/about'
import type { CommandTx } from '../../../core/command'
import { readDesigns, type DesignRead } from '../../production/print-start/design-facts'
import { printsOf } from '../../production/print-start/store'
import { everyCut } from '../change-requests/store'

/**
 * What was made already with the drawing of one question to the customer, for whoever takes their yes to it back (the rule: factory-domain
 * production/print-start/about): its last print after the question, by the name of the paper (the work orders of the products, or the drawing itself), and the
 * products whose cutting has started since.
 */
export interface DesignMade {
  readonly printedAt: Date | null
  readonly papers: readonly string[]
  readonly cut: readonly { readonly line: number; readonly name: string; /** The day of the first cut. */ readonly on: string }[]
}
type Reader = FactoryClient | CommandTx

export async function designMade(db: Reader, orderId: string, requestId: string): Promise<DesignMade> {
  const read = await readDesigns(db, orderId)
  const prints = (await printsOf(db, orderId)).map((print) => ({ at: print.createdAt.getTime(), lines: print.pages.filter((page) => page.kind !== 'MEASUREMENTS').map((page) => page.salesOrderLineId) }))
  const cuts = (await everyCut(db, read.lines.map((line) => line.id))).map(({ lineId, at }) => ({ line: lineId, at: at.getTime() }))
  const { print, cut } = madeWith(read.facts, requestId, { prints, cuts })
  const products = await productsOf(db, read, cut.map(({ line }) => line))
  const { timezone } = (await db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { company: { select: { timezone: true } } } })).company
  return {
    printedAt: print ? new Date(print.at) : null,
    papers: print ? await papersOf(db, read, orderId, requestId, print.lines) : [],
    cut: products.map(({ id, line, name }) => ({ line, name, on: businessDate(new Date(cut.find((one) => one.line === id)!.since), timezone) })),
  }
}

/** Never none: a paper that has no name of its own goes by the order's. */
async function papersOf(db: Reader, { facts, files }: DesignRead, orderId: string, requestId: string, lineIds: readonly string[]): Promise<string[]> {
  const order = async () => [(await db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { number: true } })).number]
  if (lineIds.length === 0) {
    const names = (facts.questions.find((question) => question.id === requestId)?.files ?? []).flatMap((file) => files.get(file.id)?.originalName ?? [])
    return names.length > 0 ? names : order()
  }
  const cells = await db.workOrderSize.findMany({ where: { salesOrderLineId: { in: [...lineIds] }, workOrder: { status: { not: 'CANCELLED' } } }, select: { workOrder: { select: { number: true } } } })
  return cells.length > 0 ? [...new Set(cells.map((cell) => cell.workOrder.number))].sort() : order()
}

/** These lines of the order as a person names them: the line and the product, in the order's own order. */
export async function productsOf(db: Reader, { lines }: DesignRead, ids: readonly string[]): Promise<{ readonly id: string; readonly line: number; readonly name: string }[]> {
  const asked = lines.filter((line) => ids.includes(line.id))
  const names = new Map(asked.length === 0 ? [] : (await db.style.findMany({ where: { id: { in: [...new Set(asked.map((line) => line.styleId))] } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]))
  return asked.map((line) => ({ id: line.id, line: line.seq, name: names.get(line.styleId) ?? line.styleCode }))
}
