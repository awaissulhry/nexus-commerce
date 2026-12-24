import { DRAFT_FILE_CATEGORY } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import type { Reader } from '../scans/store'
import { isDrawing } from './design-facts'

/** So many are named in one sentence. */
const NAMED = 5

/**
 * What the customer put into "The design" of their new order: a reference, never the design that prints (nobody of the office chose it). The print window names it
 * where it would be missed: on a line that prints no design, and on the order itself when there is such a line.
 */
export async function customerFilesOf(db: Reader, orderId: string, without: readonly { readonly id: string; readonly seq: number }[], prices: boolean): Promise<{ readonly name: string; readonly line: number | null }[]> {
  if (without.length === 0) return []
  const files = await db.storedFile.findMany({
    where: {
      category: DRAFT_FILE_CATEGORY.REFERENCE,
      createdById: null,
      // What people send; a paper that the app made of the order is a document.
      kind: { in: ['PHOTO', 'ATTACHMENT'] },
      status: 'AVAILABLE',
      supersededAt: null,
      ...(prices ? {} : { priced: false }),
      OR: [{ recordType: 'SalesOrder', recordId: orderId }, { recordType: 'SalesOrderLine', recordId: { in: without.map((line) => line.id) } }],
    },
    select: { recordId: true, originalName: true, contentType: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const seqOf = new Map(without.map((line) => [line.id, line.seq]))
  return files.filter(isDrawing).slice(0, NAMED).map((file) => ({ name: file.originalName, line: seqOf.get(file.recordId) ?? null }))
}
