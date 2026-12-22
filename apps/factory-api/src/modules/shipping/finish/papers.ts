import PDFDocument from 'pdfkit'
import { DomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import { PACK_MAX_BYTES, PACK_MAX_PAGES } from '@nexus/factory-domain/shipping/shipment-pack/rules'
import type { CommandCaller } from '../../../core/command'
import { PDF_CREATOR } from '../../../platform/documents/pdf'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import type { FilesRuntime } from '../../../platform/files/service'
import { assertMay, officeContextOf } from '../access'
import { marksPdfOf } from '../cartons/marks'
import { readBench } from '../cartons/store'
import type { PackCallers } from '../cells'
import { liveDdtOf, pdfFileIdOf } from '../ddt/store'
import { mergePdfs, PdfMergeError } from '../shipment-pack/pdf-merge'
import { readShipment } from '../store'

/**
 * POST /shipping/packing/:shipmentId/papers: what goes on the box and with the driver, as ONE PDF for any printer: the courier's own label
 * (the file the customer sent with a package or for our warehouse, or the one the office added to the shipment), the box labels, the
 * delivery note. The box labels are painted as ever (../cartons/marks) and marked as printed; nothing else is written. Office only.
 */

const FILE = { id: true, contentType: true, storeAccountId: true, storageKey: true } as const
const PICTURES = ['image/png', 'image/jpeg']

/** The files somebody gave as the courier's label of this shipment: its package's, its warehouse leg's, the newest of its own. */
export async function courierLabelFilesOf(caller: CommandCaller, shipment: { readonly id: string; readonly packageId: string | null }) {
  return caller.withClient(async (client) => {
    const pack = shipment.packageId ? await client.package.findUnique({ where: { id: shipment.packageId }, select: { labelFileId: true } }) : null
    const leg = await client.shipmentWarehouseLeg.findFirst({ where: { shipmentId: shipment.id }, select: { customerLabelFileId: true } })
    const own = await client.storedFile.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, status: 'AVAILABLE', category: 'CUSTOMER_LABEL' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } })
    const ids = [...new Set([own?.id, leg?.customerLabelFileId, pack?.labelFileId].filter((id): id is string => typeof id === 'string'))]
    return ids.length === 0 ? [] : client.storedFile.findMany({ where: { id: { in: ids }, status: 'AVAILABLE' }, select: { ...FILE, originalName: true } })
  })
}

/** A picture of a label as a page of its own, as large as it goes on A6 (what a courier's label is printed on). */
async function pictureAsPdf(bytes: Buffer): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A6', margin: 8, info: { Creator: PDF_CREATOR, Producer: PDF_CREATOR, CreationDate: new Date(0) } })
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  pdf.image(bytes, 8, 8, { fit: [pdf.page.width - 16, pdf.page.height - 16], align: 'center', valign: 'center' })
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}

export async function papersPdf(files: FilesRuntime, callers: PackCallers, shipmentId: string, idempotencyKey?: string): Promise<{ pdf: Buffer; fileName: string }> {
  const { caller } = callers
  const context = officeContextOf(caller)
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, SHIPPING_PACK, SHIPPING_PACK, shipment)
  const parts: Uint8Array[] = []
  const read = async (file: { readonly contentType: string; readonly storeAccountId: string; readonly storageKey: string }) => {
    const bytes = await files.storage.read(caller, file.storeAccountId, file.storageKey, PACK_MAX_BYTES)
    if (!bytes) return
    if (file.contentType === 'application/pdf') parts.push(bytes)
    else if (PICTURES.includes(file.contentType)) parts.push(await pictureAsPdf(Buffer.from(bytes)))
  }
  for (const label of await courierLabelFilesOf(caller, shipment!)) await read(label)
  const bench = await caller.withClient((client) => readBench(client, shipment!.id))
  const filled = bench.parcels.filter((parcel) => bench.lines.some((line) => line.parcelId === parcel.id))
  if (filled.length > 0) parts.push((await marksPdfOf(callers, shipment!.id, { parcelIds: filled.map((parcel) => parcel.id) }, idempotencyKey ? `${idempotencyKey}.labels` : undefined)).pdf)
  const note = await caller.withClient(async (client) => {
    const live = await liveDdtOf(client, shipment!.id)
    const fileId = live ? await pdfFileIdOf(client, live.id) : null
    return fileId ? client.storedFile.findUnique({ where: { id: fileId }, select: FILE }) : null
  })
  if (note) await read(note)
  if (parts.length === 0) throw new DomainError('invalid_state', 'There is no paper of this shipment yet: pack it first.', [{ path: 'papers', message: 'There is no paper of this shipment yet: pack it first.' }])
  try {
    return { pdf: mergePdfs(parts, { title: `${shipment!.number} label and note`, maxPages: PACK_MAX_PAGES }).pdf, fileName: `${shipment!.number.replace(/[\\/]/g, '-')} label and note.pdf` }
  } catch (error) {
    // A courier's file that can not be joined never keeps the box label and the note from printing.
    if (!(error instanceof PdfMergeError)) throw error
    const ours = parts.slice(-(Number(filled.length > 0) + Number(note !== null)))
    if (ours.length === 0 || ours.length === parts.length) throw new DomainError('conflict', `The papers can not be joined: ${error.message}`, [{ path: 'papers', message: error.message }])
    return { pdf: mergePdfs(ours, { title: `${shipment!.number} label and note`, maxPages: PACK_MAX_PAGES }).pdf, fileName: `${shipment!.number.replace(/[\\/]/g, '-')} label and note.pdf` }
  }
}

const LABEL_TYPES = ['application/pdf', ...PICTURES]

/** The shipment the office packs (shipping.pack), else not found. */
async function packedByOffice(caller: CommandCaller, shipmentId: string) {
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(officeContextOf(caller), SHIPPING_PACK, SHIPPING_PACK, shipment)
  return shipment!
}

/** POST …/label-file: the courier's own label (from its page or its mail) is announced; the browser then sends it to the address of the answer. */
export async function addLabelFile(files: FilesRuntime, caller: CommandCaller, shipmentId: string, body: { readonly originalName: string; readonly contentType: string; readonly sizeBytes: number; readonly sha256: string }, idempotencyKey?: string) {
  const shipment = await packedByOffice(caller, shipmentId)
  if (!LABEL_TYPES.includes(body.contentType)) throw new ValidationError('A label is a PDF or a picture (PNG, JPEG).', [{ path: 'body/contentType', message: 'A label is a PDF or a picture (PNG, JPEG).' }])
  const answer = await requestUpload(
    files,
    caller,
    { companyId: shipment.companyId, recordType: 'Shipment', recordId: shipment.id, kind: body.contentType === 'application/pdf' ? 'DOCUMENT' : 'ATTACHMENT', originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256, category: 'CUSTOMER_LABEL' },
    idempotencyKey,
  )
  return { fileId: answer.file.id, upload: answer.upload }
}

/** POST …/label-file/:fileId/complete: the file came; the newest one is the label that prints with the papers. */
export async function labelFileCame(files: FilesRuntime, caller: CommandCaller, shipmentId: string, fileId: string, idempotencyKey?: string) {
  const shipment = await packedByOffice(caller, shipmentId)
  const file = isUuid(fileId) ? await caller.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: 'Shipment', recordId: shipment.id, category: 'CUSTOMER_LABEL' }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.')
  await completeUpload(files, caller, file.id, idempotencyKey)
  return { labelFiles: (await courierLabelFilesOf(caller, shipment)).map((label) => ({ id: label.id, name: label.originalName })) }
}
