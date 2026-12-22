/**
 * The scan code of an order line's printed pages (its design page and its measurement page): each page carries the code of ITS basket, so
 * two suits of one work order never share a code. Pure: apps/factory-api prints it (modules/production/prints/sheet.ts) and reads it back
 * (modules/production/baskets/of-page.ts).
 *
 *   one basket       the basket's own code, as on its card: the phone opens it at once
 *   several baskets  the work order's number; where that work order makes other lines too, with the line's number after it
 *                    (`WO-2026-03942-20`): the phone lists that line's baskets only
 *   no basket yet    the work order's number (a site that makes its baskets at cutting)
 *
 * The baskets that count are the ones made at the print, whatever became of them: printed again, a page keeps its code.
 */
export interface PageCodeLine {
  readonly id: string
  readonly seq: number
}

export interface PageCodeWorkOrder {
  readonly id: string
  readonly number: string
  readonly cells: readonly { readonly id: string; readonly salesOrderLineId: string | null }[]
}

export interface PageCode {
  /** What the scanner reads. */
  readonly code: string
  /** The number under it: a basket's name ("B-0001J2"), else the code itself. */
  readonly words: string
}

/** Each line's page code, by the line's id; a line on no work order has none. `workOrders` by number: a line's first one names its pages. */
export function pageCodesOf(input: { readonly lines: readonly PageCodeLine[]; readonly workOrders: readonly PageCodeWorkOrder[]; readonly baskets: readonly { readonly code: string; readonly workOrderSizeId: string }[]; readonly nameOf: (basketCode: string) => string }): Map<string, PageCode> {
  const out = new Map<string, PageCode>()
  for (const line of input.lines) {
    const workOrder = input.workOrders.find((one) => one.cells.some((cell) => cell.salesOrderLineId === line.id))
    if (!workOrder) continue
    const cells = new Set(input.workOrders.flatMap((one) => one.cells.filter((cell) => cell.salesOrderLineId === line.id).map((cell) => cell.id)))
    const own = input.baskets.filter((basket) => cells.has(basket.workOrderSizeId))
    if (own.length === 1) {
      out.set(line.id, { code: own[0]!.code, words: input.nameOf(own[0]!.code) })
      continue
    }
    const others = workOrder.cells.some((cell) => cell.salesOrderLineId !== line.id)
    const code = own.length > 1 && others ? `${workOrder.number}-${line.seq}` : workOrder.number
    out.set(line.id, { code, words: code })
  }
  return out
}

/** The work order and the line a page code of several baskets may name (`WO-2026-03942-20`); null: it has no line behind it. */
export function pageLineOf(code: string): { readonly workOrderNumber: string; readonly seq: number } | null {
  const match = /^(.+)-(\d{1,6})$/.exec(code.trim())
  return match ? { workOrderNumber: match[1]!, seq: Number.parseInt(match[2]!, 10) } : null
}
