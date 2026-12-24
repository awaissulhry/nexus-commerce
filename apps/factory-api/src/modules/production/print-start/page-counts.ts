import { PDFDocument } from 'pdf-lib'
import type { CommandCaller } from '../../../core/command'
import { processFiles } from '../../../platform/files/service'
import { lineDesigns } from '../../sales/configurator/line-designs'
import type { Reader } from '../scans/store'
import { goodsLinesOf } from './store'

/**
 * How many pages the designs of an order have, for the one rule of the print (factory-domain production/print-start/fresh): of a design of several pages one prints,
 * and a person says which. It stands only in the file itself, so every door of the print looks BEFORE its command (the store is never read inside one). The same
 * bytes have the same pages: a file is looked at once in a process.
 */
const KNOWN = new Map<string, { readonly pages: number | null; readonly until: number }>()
const KEPT = 5_000
/** A file that the store does not give now is looked at again after this. It counts as one page: its print, which reads the same file, does not go either. */
const AGAIN_MS = 60_000

/** null: it is no PDF that anybody can open. A locked one still says how many pages it has. */
const countOf = async (bytes: Uint8Array): Promise<number | null> =>
  PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true }).then(
    (pdf) => pdf.getPageCount(),
    () => null,
  )

const known = (fileId: string) => {
  const one = KNOWN.get(fileId)
  return one && one.until > Date.now() ? one : undefined
}
/** Whether this design has several pages. One that nobody looked at yet, for it came while the door opened, is asked about: never one of its pages in silence. */
export const hasSeveral = (file: { readonly id: string; readonly contentType: string }): boolean => {
  if (file.contentType !== 'application/pdf') return false
  const one = known(file.id)
  return one === undefined || (one.pages ?? 1) > 1
}

/** Looks at the designs of these orders that nobody looked at yet. Outside a command. */
export async function lookAtDesigns(caller: CommandCaller, orderIds: readonly string[]): Promise<void> {
  const files = await caller.withClient(async (db: Reader) => {
    const ids = new Set<string>()
    for (const orderId of new Set(orderIds)) for (const design of (await lineDesigns(db, await goodsLinesOf(db, orderId))).values()) if (design.contentType === 'application/pdf' && !known(design.fileId)) ids.add(design.fileId)
    return ids.size === 0 ? [] : db.storedFile.findMany({ where: { id: { in: [...ids] } }, select: { id: true, storeAccountId: true, storageKey: true, sizeBytes: true } })
  })
  for (const file of files) {
    const bytes = await processFiles().storage.read(caller, file.storeAccountId, file.storageKey, file.sizeBytes).catch(() => null)
    if (KNOWN.size >= KEPT) KNOWN.delete(KNOWN.keys().next().value!)
    KNOWN.set(file.id, bytes ? { pages: await countOf(bytes), until: Number.POSITIVE_INFINITY } : { pages: null, until: Date.now() + AGAIN_MS })
  }
}

/** The same for the orders that these work orders make. */
export async function lookAtDesignsOf(caller: CommandCaller, workOrderIds: readonly string[]): Promise<void> {
  const rows = workOrderIds.length === 0 ? [] : await caller.withClient((db: Reader) => db.workOrderSize.findMany({ where: { workOrderId: { in: [...workOrderIds] }, salesOrderLineId: { not: null } }, select: { salesOrderLine: { select: { orderId: true } } } }))
  await lookAtDesigns(caller, rows.flatMap((row) => row.salesOrderLine?.orderId ?? []))
}
