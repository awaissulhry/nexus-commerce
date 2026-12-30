import { said, DomainError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller, CommandTx } from '../../../core/command'
import type { FilesRuntime } from '../../../platform/files/service'
import { pdfFileIdOf } from '../ddt/store'
import { fileAsPdf, givenLabelAsPdf, joinPapers, PAPER_FILE } from '../finish/papers'
import { officeContextOf } from '../access'
import { customsDocumentsOf, makeCommercialInvoice, makePostalForm, seesValuesOf } from '../customs/papers'
import { hasOtherLabel, keepPartLabel, partLabelPdf } from './label'
import { readPart } from './read'
import { partNumber } from './store'

/** POST /shipping/warehouse-parts/:partId/customs-invoice | postal-form: the paper a customs border asks of these pieces, with their own address (../customs/papers). */
export async function partCustomsPaper(files: FilesRuntime, caller: CommandCaller, partId: string, which: 'INVOICE' | 'POSTAL', idempotencyKey?: string) {
  const part = await readPart(caller, partId)
  return which === 'INVOICE' ? makeCommercialInvoice(files, caller, part.shipmentId, {}, idempotencyKey, part.id) : makePostalForm(files, caller, part.shipmentId, {}, idempotencyKey, part.id)
}

/**
 * POST /shipping/warehouse-parts/:partId/papers: the label (the courier's or the customer's own; else our box label with their address,
 * ./label.ts), the delivery note and the customs papers of these pieces, as ONE PDF for any printer. The customs papers say what goods cost: only for who sees that.
 */
export async function partPapers(files: FilesRuntime, caller: CommandCaller, partId: string): Promise<{ pdf: Buffer; fileName: string }> {
  const part = await readPart(caller, partId)
  const sees = seesValuesOf(officeContextOf(caller))
  const [label, asked, note, customs] = await caller.withClient(async (client) => {
    const noteId = part.ddtId && part.takenBackAt === null ? await pdfFileIdOf(client, part.ddtId) : null
    return [part.labelFileId ? await client.storedFile.findFirst({ where: { id: part.labelFileId, status: 'AVAILABLE' }, select: PAPER_FILE }) : null, await packageLabelOf(client, part.id), noteId ? await client.storedFile.findUnique({ where: { id: noteId }, select: PAPER_FILE }) : null, sees && part.takenBackAt === null ? await customsFilesOf(client, part) : []] as const
  })
  const theirs = label ? await givenLabelAsPdf(files, caller, label) : []
  if (asked && asked.id !== label?.id) theirs.push(...(await givenLabelAsPdf(files, caller, asked)))
  // Nobody else's label says where they go: our box label does.
  const box = part.takenBackAt === null && !(await caller.withClient((client) => hasOtherLabel(client, part)))
  const ours: Uint8Array[] = box ? [await partLabelPdf(caller, part)] : []
  if (note) ours.push(...(await fileAsPdf(files, caller, note)))
  for (const file of customs) ours.push(...(await fileAsPdf(files, caller, file)))
  const words = said('There is no paper of these pieces.', 'Non c’è un documento di questi capi.')
  if (theirs.length + ours.length === 0) throw new DomainError('invalid_state', words, [{ path: 'papers', message: words }])
  const papers = joinPapers(`${partNumber(part)} label and note`, theirs, ours)
  if (box) await keepPartLabel(caller, part)
  return papers
}

/** The customer's own label, when these pieces are of a package that goes with one (../packages: courier OWN_LABEL). */
async function packageLabelOf(db: CommandTx, partId: string) {
  const line = await db.packageLine.findFirst({ where: { warehousePartId: partId }, select: { package: { select: { courier: true, labelFileId: true } } } })
  const fileId = line?.package.courier === 'OWN_LABEL' ? line.package.labelFileId : null
  return fileId ? db.storedFile.findFirst({ where: { id: fileId, status: 'AVAILABLE' }, select: PAPER_FILE }) : null
}

/** The newest customs invoice and postal form of these pieces, their files. */
async function customsFilesOf(db: CommandTx, part: Awaited<ReturnType<typeof readPart>>) {
  const made = await customsDocumentsOf(db, { id: part.shipmentId, number: part.shipment.number }, partNumber(part))
  const newest = [made.find((document) => document.kind === 'COMMERCIAL_INVOICE'), [...made].filter((document) => document.kind !== 'COMMERCIAL_INVOICE').sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]]
  const files = await Promise.all(newest.map((document) => (document ? db.storedFile.findFirst({ where: { id: document.fileId, status: 'AVAILABLE' }, select: PAPER_FILE }) : null)))
  return files.filter((file) => file !== null)
}
