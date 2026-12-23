import type { LineRow, Reader } from './store'

/**
 * How many pieces of the same sold line were credited before each of these lines, so that rows of one invoice line never credit a cent more
 * than it billed: two pieces of 90.05 are 45.03 and 45.02 (./store.ts lineValue: a line is worth what is left up to it). A decided line stands
 * where it was decided; an undecided one after every credited one, and, with `together`, after the undecided ones above it on its return.
 * Rows of returns that were rejected or cancelled, and rows taken out, count nowhere.
 */
type Counted = Pick<LineRow, 'id' | 'seq' | 'invoiceLineId' | 'salesOrderLineId' | 'receivedQuantity' | 'quantity' | 'disposition' | 'decidedAt'>

export const sourceOf = (line: Pick<Counted, 'invoiceLineId' | 'salesOrderLineId'>): string | null => line.invoiceLineId ?? line.salesOrderLineId

export async function creditedBefore(db: Reader, lines: readonly Counted[], together = false): Promise<Map<string, number>> {
  const invoiced = [...new Set(lines.flatMap((line) => (line.invoiceLineId ? [line.invoiceLineId] : [])))]
  const ordered = [...new Set(lines.flatMap((line) => (!line.invoiceLineId && line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  if (invoiced.length + ordered.length === 0) return new Map()
  const credited = await db.returnLine.findMany({
    where: { OR: [{ invoiceLineId: { in: invoiced } }, { invoiceLineId: null, salesOrderLineId: { in: ordered } }], removedAt: null, creditAmount: { gt: 0 }, rma: { is: { status: { notIn: ['REJECTED', 'CANCELLED'] } } } },
    select: { id: true, seq: true, invoiceLineId: true, salesOrderLineId: true, receivedQuantity: true, quantity: true, decidedAt: true, creditWithoutReturn: true },
  })
  const order = (one: { readonly decidedAt: Date | null; readonly seq: number; readonly id: string }, other: typeof one): number => (one.decidedAt?.getTime() ?? 0) - (other.decidedAt?.getTime() ?? 0) || one.seq - other.seq || one.id.localeCompare(other.id)
  return new Map(
    lines.map((line) => {
      const same = credited.filter((row) => row.id !== line.id && sourceOf(row) === sourceOf(line) && (line.disposition === null || order(row, line) < 0))
      const above = together && line.disposition === null ? lines.filter((row) => row.disposition === null && row.seq < line.seq && sourceOf(row) === sourceOf(line)) : []
      return [line.id, same.reduce((sum, row) => sum + (row.creditWithoutReturn ? row.quantity : row.receivedQuantity), 0) + above.reduce((sum, row) => sum + row.receivedQuantity, 0)]
    }),
  )
}
