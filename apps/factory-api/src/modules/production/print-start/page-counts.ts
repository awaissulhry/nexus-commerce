import type { CommandCaller } from '../../../core/command'
import { processFiles } from '../../../platform/files/service'
import { lineDesigns } from '../../sales/configurator/line-designs'
import type { Reader } from '../scans/store'
import { openPdf, PdfTooBig } from './open-pdf'
import { goodsLinesOf } from './store'

/**
 * How many pages the designs of an order have, for the one rule of the print (factory-domain production/print-start/fresh): of a design of several pages one prints,
 * and a person says which. It stands only in the file itself, so every door of the print looks BEFORE its command (the store is never read inside one). The same
 * file has the same pages: it is looked at once in a process.
 */
const KNOWN = new Map<string, number | null>()
const KEPT = 5_000

/**
 * null: it opens for somebody, and nobody can count its pages here: a lock over the list of its pages, a list that is not whole, or a file that unpacks to too much. A locked one with an open list
 * says how many it has. A file that does not open at all is one page: there is no other to choose, and it is not drawn on the paper either. Never an error: one such
 * file would shut every door of the print.
 */
export async function countOf(bytes: Uint8Array): Promise<number | null> {
  let opened = Buffer.from(bytes).includes('/Encrypt')
  try {
    const pdf = await openPdf(bytes, { ignoreEncryption: true })
    // Without one thing in it, it is a PDF by its first word only.
    opened ||= pdf.context.enumerateIndirectObjects().length > 0
    return pdf.getPageCount()
  } catch (error) {
    return opened || error instanceof PdfTooBig ? null : 1
  }
}

/** Whether a person must say which page of this design prints: it has several, or nobody could count them (yet). Never one of its pages in silence. */
export const hasSeveral = (file: { readonly id: string; readonly contentType: string }): boolean => file.contentType === 'application/pdf' && KNOWN.get(file.id) !== 1

/** Looks at the designs of these orders that nobody looked at yet. Outside a command. */
export async function lookAtDesigns(caller: CommandCaller, orderIds: readonly string[]): Promise<void> {
  const files = await caller.withClient(async (db: Reader) => {
    const ids = new Set<string>()
    for (const orderId of new Set(orderIds)) for (const design of (await lineDesigns(db, await goodsLinesOf(db, orderId))).values()) if (design.contentType === 'application/pdf' && !KNOWN.has(design.fileId)) ids.add(design.fileId)
    return ids.size === 0 ? [] : db.storedFile.findMany({ where: { id: { in: [...ids] } }, select: { id: true, storeAccountId: true, storageKey: true, sizeBytes: true } })
  })
  for (const file of files) {
    // The store does not answer now: nothing is kept, so this door asks and the next one looks again.
    const bytes = await processFiles().storage.read(caller, file.storeAccountId, file.storageKey, file.sizeBytes).catch(() => undefined)
    if (bytes === undefined) continue
    if (KNOWN.size >= KEPT) KNOWN.delete(KNOWN.keys().next().value!)
    // The file is gone from the store: nothing of it prints, so there is nothing to choose.
    KNOWN.set(file.id, bytes === null ? 1 : await countOf(bytes))
  }
}

/** The same for the orders that these work orders make. */
export async function lookAtDesignsOf(caller: CommandCaller, workOrderIds: readonly string[]): Promise<void> {
  const rows = workOrderIds.length === 0 ? [] : await caller.withClient((db: Reader) => db.workOrderSize.findMany({ where: { workOrderId: { in: [...workOrderIds] }, salesOrderLineId: { not: null } }, select: { salesOrderLine: { select: { orderId: true } } } }))
  await lookAtDesigns(caller, rows.flatMap((row) => row.salesOrderLine?.orderId ?? []))
}
