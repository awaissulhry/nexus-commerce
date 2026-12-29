/**
 * Buying — the supplier's invoice as a file. Kept in the private store of the server, the same one the files of the chats use
 * (services/messages/file-store.ts); a public link to it does not exist. Without a store no file can be added, and the page says why.
 *
 * (The older papers of an order, on the tab Files, stay where they are.)
 */
import { randomUUID } from 'node:crypto'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { fileStoreProblem, getFile, putFile, removeFiles } from '../messages/file-store.js'
import { fileKind, fileName } from '../messages/message-files.js'
import { publishPoEvent } from '../po-events.service.js'
import { BuyingError } from './buying-error.js'

export const INVOICE_MAX_BYTES = 20 * 1024 * 1024
const STORE = 'store:'
export const invoiceFileHeld = () => fileStoreProblem()
/** Where a page opens a paper: our own route for a file in the private store, else its old address. */
const fileHref = (file: { id: string; url: string }) => (file.url.startsWith(STORE) ? `/api/fulfillment/purchase-orders/files/${file.id}` : file.url)

/**
 * The kinds of paper that say what we pay, or can say it: the invoice, the proforma and the quote of the supplier, the contract (it agrees the
 * prices) and a mail with the supplier (our own order mail carries the order with every price). Read for the papers of an order and of a delivery.
 */
const PAPERS_WITH_PRICES = new Set(['INVOICE', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL'])
export const paperShowsWhatWePay = (kind: string) => PAPERS_WITH_PRICES.has(kind.trim().toUpperCase())

const isSupplierInvoice = (file: { id: string; kind: string }, invoiceFileId: string | null) => file.kind === 'INVOICE' || file.id === invoiceFileId
/** A paper of an order that says what we pay: only a person who may see that money gets the address of such a file and opens it. */
export const showsWhatWePay = (file: { id: string; kind: string }, invoiceFileId: string | null) => isSupplierInvoice(file, invoiceFileId) || paperShowsWhatWePay(file.kind)
/** The same address for a page, null for a person who may not open this file. */
export const hrefFor = (file: { id: string; url: string; kind: string }, order: { invoiceFileId: string | null }, mayMoney: boolean): string | null =>
  (mayMoney || !showsWhatWePay(file, order.invoiceFileId) ? fileHref(file) : null)

const forget = async (keys: string[]) => { try { await removeFiles(keys) } catch (error) { logger.error('buying: an invoice file stayed in the store', { files: keys.length, kind: error instanceof Error ? error.name : 'unknown' }) } }
const keyOf = (url: string | undefined) => (url?.startsWith(STORE) ? [url.slice(STORE.length)] : [])

export async function addInvoiceFile(orderId: string, file: { bytes: Buffer; name: string }, actor: string | null) {
  const held = fileStoreProblem()
  if (held) throw new BuyingError('STORAGE_OFF', held)
  if (file.bytes.length > INVOICE_MAX_BYTES) throw new BuyingError('TOO_BIG', 'A file may have at most 20 MB.', 413)
  const kind = fileKind(file.bytes, file.name)
  if (!kind || (!kind.picture && kind.ext !== 'pdf')) throw new BuyingError('FILE_KIND', 'An invoice is a PDF or a photo (JPG, PNG, WEBP).', 415)
  if (!(await prisma.purchaseOrder.findFirst({ where: { id: orderId, deletedAt: null }, select: { id: true } }))) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  const key = `buying/${workspaceIdForQuery()}/${randomUUID()}.${kind.ext}`
  await putFile(key, file.bytes, kind.mime)
  try {
    const { row, old } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${orderId} FOR UPDATE`
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { invoiceFileId: true } })
      const row = await tx.purchaseOrderAttachment.create({ data: { purchaseOrderId: orderId, kind: 'INVOICE', url: `${STORE}${key}`, filename: fileName(file.name, kind), contentType: kind.mime, sizeBytes: file.bytes.length, uploadedBy: actor } })
      const old = po.invoiceFileId ? await tx.purchaseOrderAttachment.findFirst({ where: { id: po.invoiceFileId } }) : null
      await tx.purchaseOrder.update({ where: { id: orderId }, data: { invoiceFileId: row.id, version: { increment: 1 } } })
      if (old) await tx.purchaseOrderAttachment.delete({ where: { id: old.id } })
      return { row, old }
    })
    await forget(keyOf(old?.url))
    publishPoEvent({ type: 'po.updated', poId: orderId, reason: 'invoice-file', ts: Date.now() })
    return { id: row.id, name: row.filename, bytes: row.sizeBytes, at: row.uploadedAt, href: fileHref(row) }
  } catch (error) {
    await forget([key])
    throw error
  }
}

export async function removeInvoiceFile(orderId: string): Promise<{ ok: true }> {
  const old = await prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id: orderId }, select: { invoiceFileId: true } })
    if (!po?.invoiceFileId) return null
    await tx.purchaseOrder.update({ where: { id: orderId }, data: { invoiceFileId: null, version: { increment: 1 } } })
    const file = await tx.purchaseOrderAttachment.findFirst({ where: { id: po.invoiceFileId, purchaseOrderId: orderId } })
    if (file) await tx.purchaseOrderAttachment.delete({ where: { id: file.id } })
    return file
  })
  await forget(keyOf(old?.url))
  publishPoEvent({ type: 'po.updated', poId: orderId, reason: 'invoice-file', ts: Date.now() })
  return { ok: true }
}

export async function openOrderFile(fileId: string, options: { mayMoney: boolean }): Promise<{ bytes: Buffer; name: string; mime: string }> {
  const file = await prisma.purchaseOrderAttachment.findFirst({ where: { id: fileId, url: { startsWith: STORE } }, select: { id: true, kind: true, url: true, filename: true, contentType: true, purchaseOrder: { select: { invoiceFileId: true } } } })
  if (!file) throw new BuyingError('NOT_FOUND', 'This file is not there any more.', 404)
  if (!options.mayMoney && showsWhatWePay(file, file.purchaseOrder.invoiceFileId)) throw new BuyingError('NO_RIGHT', isSupplierInvoice(file, file.purchaseOrder.invoiceFileId) ? 'This is the invoice of the supplier. You may not see what we pay.' : 'This file can show what we pay. You may not see that.', 403)
  const held = fileStoreProblem()
  if (held) throw new BuyingError('STORAGE_OFF', held)
  const bytes = await getFile(file.url.slice(STORE.length))
  if (!bytes) throw new BuyingError('NOT_FOUND', 'This file is not there any more.', 404)
  return { bytes, name: file.filename ?? 'invoice', mime: file.contentType ?? 'application/octet-stream' }
}

/** Another kind or name for a file. The kind decides who may open it: without the right to see what we pay, a file that shows it keeps its kind. */
export async function changeOrderFile(orderId: string, fileId: string, change: { kind?: string; filename?: string | null }, options: { mayMoney: boolean }): Promise<{ ok: true }> {
  const file = await prisma.purchaseOrderAttachment.findFirst({ where: { id: fileId, purchaseOrderId: orderId }, select: { id: true, kind: true, purchaseOrder: { select: { invoiceFileId: true } } } })
  if (!file) throw new BuyingError('NOT_FOUND', 'This file is not there any more.', 404)
  if (change.kind !== undefined && change.kind !== file.kind && !options.mayMoney && showsWhatWePay(file, file.purchaseOrder.invoiceFileId)) throw new BuyingError('NO_RIGHT', 'This file can show what we pay. You may not see that, so you cannot change its kind.', 403)
  await prisma.purchaseOrderAttachment.updateMany({ where: { id: fileId, purchaseOrderId: orderId }, data: change })
  publishPoEvent({ type: 'po.updated', poId: orderId, reason: 'attachment-edited', ts: Date.now() })
  return { ok: true }
}
