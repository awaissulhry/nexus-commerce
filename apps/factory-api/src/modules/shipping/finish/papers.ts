import PDFDocument from 'pdfkit'
import { ApiError } from '../../../core/errors'
import { said, asSaid, inWords, DomainError, NotFoundError, saidTogether, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import { DOES_NOT_OPEN_PATH } from '@nexus/factory-domain/files/opens'
import { PACKAGE_REFUSALS } from '@nexus/factory-domain/shipping-packages/words'
import { PACK_MAX_BYTES, PACK_MAX_PAGES } from '@nexus/factory-domain/shipping/shipment-pack/rules'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { pictureForPdf } from '../../../platform/branding/pictures'
import { FONT, printableText, useFonts } from '../../../platform/documents/fonts'
import { PDF_CREATOR } from '../../../platform/documents/pdf'
import { completeUpload, refuseUpload, requestUpload } from '../../../platform/files/files'
import type { FilesRuntime } from '../../../platform/files/service'
import { assertMay, officeContextOf } from '../access'
import { marksPdfOf, marksPrintable } from '../cartons/marks'
import { readBench } from '../cartons/store'
import type { PackCallers } from '../cells'
import { storedDdtPdf } from '../ddt/ddt'
import { noteOpened } from '../ddt/note-print'
import { liveDdtOf } from '../ddt/store'
import { mergePdfs, pdfPages, PdfMergeError } from '../shipment-pack/pdf-merge'
import { readShipment } from '../store'
import { givenLabelIds } from '../labels/theirs'
import { finishRefused } from './boxes'

/**
 * POST /shipping/packing/:shipmentId/papers: what goes on the box and with the driver, as ONE PDF for any printer: the courier's own label
 * (the file the customer sent with a package or for our warehouse, or the one the office added to the shipment), the box labels, the
 * delivery note. The box labels are painted as ever (../cartons/marks) and marked as printed; a note whose print is at a silent printer
 * is kept as opened (../ddt/note-print); nothing else is written. Office only.
 */

export const PAPER_FILE = { id: true, contentType: true, storeAccountId: true, storageKey: true } as const
const FILE = PAPER_FILE
const PICTURES = ['image/png', 'image/jpeg', 'image/webp']

/** The files somebody gave as the courier's label of this shipment: its package's, its warehouse leg's, the newest of its own. */
export async function courierLabelFilesOf(caller: CommandCaller, shipment: { readonly id: string; readonly packageId: string | null }) {
  return caller.withClient(async (client) => {
    const ids = await givenLabelIds(client, shipment)
    return ids.length === 0 ? [] : client.storedFile.findMany({ where: { id: { in: ids }, status: 'AVAILABLE' }, select: { ...FILE, originalName: true } })
  })
}

/** One page as large as what a courier's label is printed on; null: it could not be painted. */
async function labelPage(paint: (pdf: PDFKit.PDFDocument) => void): Promise<Buffer | null> {
  const pdf = new PDFDocument({ size: 'A6', margin: 8, info: { Creator: PDF_CREATOR, Producer: PDF_CREATOR, CreationDate: new Date(0) } })
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  try {
    paint(pdf)
  } catch {
    return null
  }
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}

/** A picture of a label as a page of its own, as large as it goes on A6; null: it does not open, or is of a kind the PDF maker does not know. */
async function pictureAsPdf(bytes: Buffer): Promise<Buffer | null> {
  const picture = await pictureForPdf(bytes)
  return picture && labelPage((pdf) => pdf.image(picture, 8, 8, { fit: [pdf.page.width - 16, pdf.page.height - 16], align: 'center', valign: 'center' }))
}

async function asPages(contentType: string, bytes: Uint8Array): Promise<Uint8Array[]> {
  if (contentType === 'application/pdf') return [bytes]
  const page = PICTURES.includes(contentType) ? await pictureAsPdf(Buffer.from(bytes)) : null
  return page ? [page] : []
}

/** A stored paper as pages of a PDF: a PDF as it is, a picture of a label as one page; nothing when it can not be read. */
export async function fileAsPdf(files: FilesRuntime, caller: CommandCaller, file: { readonly contentType: string; readonly storeAccountId: string; readonly storageKey: string }): Promise<Uint8Array[]> {
  const bytes = await files.storage.read(caller, file.storeAccountId, file.storageKey, PACK_MAX_BYTES)
  return bytes ? asPages(file.contentType, bytes) : []
}

/** The steps that reading a label may take: a paper of a hundred pages needs half of it at most, and whoever sent it waits. */
const LABEL_STEPS = 2_000_000

const opens = (pdf: Uint8Array): boolean => {
  try {
    pdfPages(pdf, LABEL_STEPS)
    return true
  } catch {
    return false
  }
}

/** Whether a label that came just now can be printed; one that did not come yet, or is confirmed already, is not asked. One that went away was refused here: asked again, after an answer that never arrived, it says the same. */
export async function labelOpens(files: FilesRuntime, caller: CommandCaller, fileId: string): Promise<boolean> {
  const file = await caller.withClient((client) => client.storedFile.findUnique({ where: { id: fileId }, select: { ...FILE, status: true, quarantineReason: true } }))
  if (file?.status === 'DELETED') return file.quarantineReason !== 'type_mismatch'
  if (!file || file.status !== 'PENDING_UPLOAD') return true
  const bytes = await files.storage.read(caller, file.storeAccountId, file.storageKey, PACK_MAX_BYTES)
  return !bytes || (await asPages(file.contentType, bytes)).some(opens)
}

/** A label came: confirmed, or refused by `say` when it cannot be read; then the file goes, and the next one is a new one. */
export async function takeLabelFile(files: FilesRuntime, caller: CommandCaller, fileId: string, idempotencyKey: string | undefined, say: () => never): Promise<void> {
  if (!(await labelOpens(files, caller, fileId))) {
    await refuseUpload(files, caller, fileId, PACKAGE_REFUSALS.LABEL_UNREADABLE.en)
    say()
  }
  await completeUpload(files, caller, fileId, idempotencyKey)
}

/**
 * A file that stands at the shipment already becomes its label (../warehouse-leg): refused in words when it cannot be read. Whether it may be the label is
 * asked there; `theirs`: only an upload of this customer is looked at, so nothing is said of a file of the office.
 */
export async function askLabelReads(files: FilesRuntime, caller: CommandCaller, shipmentId: string, fileId: string, theirs?: { readonly partyId: string }): Promise<void> {
  const file = isUuid(fileId) ? await caller.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: 'Shipment', recordId: shipmentId, status: 'AVAILABLE', ...(theirs ? { partyId: theirs.partyId, createdById: null } : {}) }, select: FILE })) : null
  const bytes = file && (await files.storage.read(caller, file.storeAccountId, file.storageKey, PACK_MAX_BYTES).catch(() => null))
  if (!file || !bytes || (await asPages(file.contentType, bytes)).some(opens)) return
  const words = PACKAGE_REFUSALS.LABEL_UNREADABLE
  throw new ValidationError(words.en, [{ path: DOES_NOT_OPEN_PATH, message: words.en, words }], words.it)
}

/** On the paper in both languages: whoever stands at the printer reads it. */
const NOT_READ = [
  ['This label cannot be read', 'Open its file and print it by itself, or ask for a new one. The box does not leave without its label.'],
  ['Questa etichetta non si può leggere', 'Aprire il file e stamparlo da solo, o chiederne una nuova. Il collo non parte senza la sua etichetta.'],
] as const

/** A label somebody gave us, as pages. One that cannot be read is a page that says so: nobody would miss a page that is not there. */
export async function givenLabelAsPdf(files: FilesRuntime, caller: CommandCaller, file: Parameters<typeof fileAsPdf>[2]): Promise<Uint8Array[]> {
  const pages = await fileAsPdf(files, caller, file)
  if (file.contentType !== 'application/pdf' && !PICTURES.includes(file.contentType)) return pages
  if (pages.length > 0 && pages.every(opens)) return pages
  const page = await labelPage((pdf) => {
    useFonts(pdf)
    pdf.y = 60
    for (const [title, words] of NOT_READ) {
      pdf.font(FONT.bold).fontSize(14).text(printableText(title), 20, pdf.y, { width: pdf.page.width - 40 })
      pdf.font(FONT.regular).fontSize(10).text(printableText(words), 20, pdf.y + 4, { width: pdf.page.width - 40 })
      pdf.y += 20
    }
  })
  return page ? [page] : []
}

/** The papers as one PDF. A courier's file that can not be joined never keeps ours from printing. */
export function joinPapers(title: string, theirs: readonly Uint8Array[], ours: readonly Uint8Array[]): { pdf: Buffer; fileName: string } {
  const merged = (parts: readonly Uint8Array[]) => ({ pdf: mergePdfs(parts, { title, maxPages: PACK_MAX_PAGES }).pdf, fileName: `${title.replace(/[\\/]/g, '-').slice(0, 120)}.pdf` })
  try {
    return merged([...theirs, ...ours])
  } catch (error) {
    if (!(error instanceof PdfMergeError)) throw error
    if (ours.length === 0 || theirs.length === 0) {
      const why = asSaid(error.message)
      const whole = saidTogether([inWords('The papers can not be joined:', 'Non è stato possibile unire i documenti:'), why])
      throw new DomainError('conflict', whole.message, [{ path: 'papers', ...why }], whole.words)
    }
    return merged(ours)
  }
}

/**
 * The delivery note's pages. A note whose PDF is not stored yet (the file store was down when it was made) is stored now; when that can not be,
 * the whole answer is refused in words: papers without the note would send the driver off without it.
 */
async function notePages(files: FilesRuntime, caller: CommandCaller, note: { readonly id: string; readonly number: string }): Promise<Uint8Array[]> {
  try {
    const { file } = await storedDdtPdf(files, caller, note.id)
    const stored = await caller.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: file.id }, select: FILE }))
    const pages = await fileAsPdf(files, caller, stored)
    if (pages.length > 0) return pages
  } catch (error) {
    if (!(error instanceof DomainError) && !(error instanceof ApiError && error.code !== 'internal_error')) throw error
  }
  finishRefused('NOTE_NOT_READY', said(`Delivery note ${note.number} is made, but its paper can not be printed now. Try again in a minute: it does not travel without it.`, `Il documento di trasporto ${note.number} è fatto, ma ora non si può stampare. Riprova tra un minuto: la merce non viaggia senza.`))
}

/** The papers of one shipment, in their order: the courier's own label, then the ones that are ours. */
async function partsOf(files: FilesRuntime, callers: PackCallers, shipmentId: string, withLabels: boolean | readonly string[], idempotencyKey?: string): Promise<{ readonly number: string; readonly labelled: boolean; readonly theirs: Uint8Array[]; readonly ours: Uint8Array[] }> {
  const { caller } = callers
  const context = officeContextOf(caller)
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, SHIPPING_PACK, SHIPPING_PACK, shipment)
  const read = (file: Parameters<typeof fileAsPdf>[2]) => givenLabelAsPdf(files, caller, file)
  // Where the goods arrived, or came back, no box needs a label: not ours, and never the courier's used one. The delivery note prints alone.
  const labelled = marksPrintable({ status: shipment!.status, office: true })
  const theirs: Uint8Array[] = []
  for (const label of labelled ? await courierLabelFilesOf(caller, shipment!) : []) theirs.push(...(await read(label)))
  const ours: Uint8Array[] = []
  const bench = await caller.withClient((client) => readBench(client, shipment!.id))
  const filled = bench.parcels.filter((parcel) => bench.lines.some((line) => line.parcelId === parcel.id) && (typeof withLabels === 'boolean' ? withLabels : withLabels.includes(parcel.id)))
  if (labelled && filled.length > 0) ours.push((await marksPdfOf(callers, shipment!.id, { parcelIds: filled.map((parcel) => parcel.id) }, idempotencyKey ? `${idempotencyKey}.labels` : undefined)).pdf)
  const live = await caller.withClient((client) => liveDdtOf(client, shipment!.id))
  if (live) {
    ours.push(...(await notePages(files, caller, live)))
    await noteOpened(caller, shipment!, serverClock.now(), idempotencyKey ? `${idempotencyKey}.note` : undefined)
  }
  return { number: shipment!.number, labelled, theirs, ours }
}

/** `labels: false`: the label printer took the box labels already; a list: only these boxes still need theirs. A box never gets a second one from this PDF. */
export async function papersPdf(files: FilesRuntime, callers: PackCallers, shipmentIds: readonly string[], { labels = true }: { readonly labels?: boolean | readonly string[] | undefined } = {}, idempotencyKey?: string): Promise<{ pdf: Buffer; fileName: string }> {
  const all: Awaited<ReturnType<typeof partsOf>>[] = []
  for (const [index, shipmentId] of [...new Set(shipmentIds)].entries()) all.push(await partsOf(files, callers, shipmentId, labels, idempotencyKey ? `${idempotencyKey}.${index}` : undefined))
  if (all.every((entry) => entry.theirs.length + entry.ours.length === 0)) {
    // Goods that arrived were packed: what is missing is the note (their invoice travelled in its place).
    const words = all.some((entry) => entry.labelled)
      ? { en: 'There is no paper of this shipment yet: pack it first.', it: 'Questa spedizione non ha ancora documenti: prima va imballata.' }
      : { en: 'This shipment has no delivery note.', it: 'Questa spedizione non ha un DDT.' }
    throw new DomainError('invalid_state', words.en, [{ path: 'papers', message: words.en, words }], { en: words.en, it: words.it })
  }
  const title = `${all.map((entry) => entry.number).join(', ')} label and note`
  const inOrder = all.flatMap((entry) => [...entry.theirs, ...entry.ours])
  // Several shipments: each one's label before its own papers; when a courier's file can not be joined, ours alone.
  try {
    return joinPapers(title, [], inOrder)
  } catch (error) {
    const ours = all.flatMap((entry) => entry.ours)
    if (ours.length === 0 || ours.length === inOrder.length) throw error
    return joinPapers(title, [], ours)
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
  if (!LABEL_TYPES.includes(body.contentType)) throw new ValidationError('A label is a PDF or a picture (PNG, JPEG).', [{ path: 'body/contentType', ...inWords('A label is a PDF or a picture (PNG, JPEG).', 'Un’etichetta è un PDF o un’immagine (PNG, JPEG).') }])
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
  await takeLabelFile(files, caller, file.id, idempotencyKey, () => {
    const words = PACKAGE_REFUSALS.LABEL_UNREADABLE
    throw new DomainError('conflict', words.en, [{ path: 'refusal/LABEL_UNREADABLE', message: words.en, words }], { en: words.en, it: words.it })
  })
  return { labelFiles: (await courierLabelFilesOf(caller, shipment)).map((label) => ({ id: label.id, name: label.originalName })) }
}
