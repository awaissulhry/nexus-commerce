import { z } from 'zod'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { saidAlways, inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { portalFileKindOf, portalUploadWords } from '@nexus/factory-domain/threads/partner/uploads'
import { completeUpload, requestUpload, storeCall, systemCallerOf } from '../../../platform/files/files'
import { SCAN_REASONS } from '../../../platform/files/scan/rules'
import { assertOutsideUploadsOpen } from '../../../platform/files/multipart/outside'
import { attachmentDisposition, normaliseContentType } from '../../../platform/files/rules'
import { processFiles, type FilesRuntime } from '../../../platform/files/service'
import { commandOn } from '../../../platform/portal/tasks/clock'
import { partnerUploader } from '../../../platform/threads/partner/service'
import { writeQuietLineAfter } from '../../../platform/threads/quiet-lines'
import { quietText } from '@nexus/factory-domain/threads/quiet-lines' // owr-s2-c6: S1's args, cut to 100 characters
// S2's order zip: its limits and words (imported, never copied); the repository's own zip writer (accounting/guest/zip.ts).
import { writeZip, type ZipEntry } from '../../accounting/guest/zip'
import { ORDER_ZIP_LIMITS, ZIP_EMPTY_WORDS, ZIP_TOO_BIG_WORDS } from '../orders/files-zip'
import { printedOpenOrder } from '../file-acts/acts'
import { ORDER_FILE_ADDED_ACTION } from '../file-acts/after-print'
import { familyPlaceOf } from '../file-acts/family'
import { partnerOrder, portalReader } from './access'
import { portalOrderFiles } from './files'

/**
 * owb-po-lms1 (LOOK MATCH, the order page's Files tab in the portal; the prototype's "Download all" and "Add a file…"):
 *
 *   POST /portal/sales-orders/:orderId/files/zip                   ONE zip of exactly what GET …/files lists to this person (the
 *                                                                  content wall and the priced wall of that read: the same read),
 *                                                                  one folder per group; a file the store no longer gives is left
 *                                                                  out and counted (`x-missing`); `x-files` how many are in it. The
 *                                                                  limits and words of the office's zip (S2's orders/files-zip.ts).
 *                                                                  One audit row `portalOrders.files.zip` on the order, as the person.
 *   POST /portal/sales-orders/:orderId/files                       {originalName, contentType, sizeBytes, sha256, group, lineId?}:
 *                                                                  a file announced on the order (group ORDER) or on ONE of its lines
 *                                                                  (group LINES, lineId) and where to PUT its bytes — the same two
 *                                                                  steps as a draft's files (portal-ordering/draft-files.ts)
 *   POST /portal/sales-orders/:orderId/files/:fileId/complete      its bytes arrived; the order's audit row and its quiet line
 *                                                                  ("A file was shared": both sides open it)
 *
 * THE WALLS: the order is the party's own (the partner read first: another customer's order is "Order not found.", the words of an
 * unknown id); a line of another order, or another customer's, is "Line not found."; a file to confirm is one of THIS order's or its
 * lines', the party's own, else "File not found.". The upload: portal.upload (the route) and the handler's own check over the
 * order's company and the party; never an office preview; an order closed or cancelled takes no file. The files module writes the
 * row as the tenant's system with files.upload over the order's company and the party only (the partner role writes no file),
 * shared with the party (OFFICE, PARTNER). The outside-upload gate stays as it is (assertOutsideUploadsOpen). No office person, no
 * office series anywhere: the zip is named by the customer's own number.
 */

const CLOSED: ReadonlySet<string> = new Set(['CLOSED', 'CANCELLED'])
const CLOSED_WORDS = { en: 'This order takes no more files.', it: 'Questo ordine non accetta altri file.' } as const

export const safeName = (name: string): string => name.replace(/[^\p{L}\p{N}._ ()-]+/gu, '_').slice(0, 120) || 'file'

/** The zip's paths: a folder per group, each path once (a second gets " (2)" before its extension). owr-portal-fb: a request's zip too. */
export function zipPaths(files: readonly { readonly group: string; readonly name: string }[]): string[] {
  const taken = new Set<string>()
  return files.map((file) => {
    const folder = file.group.toLowerCase()
    const name = safeName(file.name)
    const dot = name.lastIndexOf('.')
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
    let path = `${folder}/${name}`
    for (let copy = 2; taken.has(path.toLowerCase()); copy++) path = `${folder}/${stem} (${copy})${ext}`
    taken.add(path.toLowerCase())
    return path
  })
}

/** POST /portal/sales-orders/:orderId/files/zip (see the file's head). */
export async function portalOrderFilesZip(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, orderId: string, now: Date, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const locale = partnerLocaleOf(reader.session.person.locale)
  // Exactly the Files tab's list for this person (its walls): the same read.
  const listed = await portalOrderFiles(app, request, orderId, now)
  const files = [...new Map(listed.groups.flatMap((group) => group.files.map((file) => [file.id, { id: file.id, group: group.key, name: file.name, sizeBytes: file.sizeBytes }] as const))).values()]
  if (files.length === 0) throw new ConflictError(ZIP_EMPTY_WORDS[locale])
  if (files.length > ORDER_ZIP_LIMITS.files || files.reduce((sum, file) => sum + file.sizeBytes, 0) > ORDER_ZIP_LIMITS.zipBytes) throw new ConflictError(ZIP_TOO_BIG_WORDS[locale])
  // The bytes, read as the tenant's system for exactly the listed ids (the walls were the list's).
  const system = systemCallerOf(request)(reader.session.tenantId)
  const stored = await system.withClient((client) => client.storedFile.findMany({ where: { id: { in: files.map((file) => file.id) }, status: 'AVAILABLE' }, select: { id: true, storeAccountId: true, storageKey: true, sizeBytes: true } }))
  const storedOf = new Map(stored.map((row) => [row.id, row]))
  const runtime = processFiles()
  const paths = zipPaths(files)
  const entries: ZipEntry[] = []
  const missing: string[] = []
  for (const [at, file] of files.entries()) {
    const row = storedOf.get(file.id)
    const bytes = row ? await storeCall(() => runtime.storage.read(system, row.storeAccountId, row.storageKey, row.sizeBytes)).catch(() => null) : null
    if (!bytes) {
      missing.push(file.id)
      continue
    }
    entries.push({ path: paths[at]!, bytes })
  }
  if (entries.length === 0) throw new ConflictError(ZIP_EMPTY_WORDS[locale])
  const zip = writeZip(entries, runtime.clock.now())
  if (zip.length > ORDER_ZIP_LIMITS.zipBytes) throw new ConflictError(ZIP_TOO_BIG_WORDS[locale])
  const put = files.filter((file) => !missing.includes(file.id))
  const order = listed.order
  const companyId = (await partnerOrder(request, reader, orderId)).companyId
  await commandOn(app, request, { name: 'portalOrders.files.zip', idempotencyKey, input: { orderId: order.id, fileIds: put.map((file) => file.id) } }, async ({ audit }) => {
    audit({ action: 'portalOrders.files.zip', recordType: 'SalesOrder', recordId: order.id, companyId, after: { files: put.length, missing: missing.length, sizeBytes: zip.length, fileIds: put.map((file) => file.id), byPartner: true } })
    return { files: put.length }
  })
  const own = order.yourNumber?.seq ?? null
  return reply
    .type('application/zip')
    .header('content-disposition', attachmentDisposition(`order-${own ?? safeName(order.customerRef ?? 'files')}-files.zip`))
    .header('cache-control', 'no-store')
    .header('x-files', String(put.length))
    .header('x-missing', String(missing.length))
    .header('access-control-expose-headers', 'content-disposition, x-files, x-missing')
    .send(zip)
}

export interface OrderFileBody {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly group: 'ORDER' | 'LINES'
  readonly lineId?: string | null | undefined
  /** owr-s1-p3 (FINISH PORTAL H6): "Attach a mockup" — the line's mockup (ARTWORK: the line then shows it as its design). */
  readonly mockup?: boolean | undefined
}

const FILE_COLUMNS = { id: true, recordType: true, recordId: true, originalName: true, kind: true, contentType: true, sizeBytes: true, status: true, version: true, createdAt: true } as const

type FileRow = { readonly id: string; readonly recordType: string; readonly recordId: string; readonly originalName: string; readonly kind: string; readonly contentType: string; readonly sizeBytes: number; readonly status: string; readonly version: number; readonly createdAt: Date }
const fileView = (row: FileRow) => ({
  id: row.id,
  lineId: row.recordType === 'SalesOrderLine' ? row.recordId : null,
  originalName: row.originalName,
  kind: row.kind,
  contentType: row.contentType,
  sizeBytes: row.sizeBytes,
  status: row.status,
  version: row.version,
  createdAt: toUtcIso(row.createdAt),
})

/** The order as the person may add files to it now (the party's own, not a preview, portal.upload over it, not closed). */
async function uploadPlace(app: FastifyInstance, request: FastifyRequest) {
  const reader = portalReader(app, request)
  const locale = partnerLocaleOf(reader.session.person.locale)
  if (reader.session.preview) throw new ForbiddenError('A preview of the portal sends no file.', 'Questa è solo un’anteprima del portale: non manda file.')
  return { reader, locale }
}

async function ownOrderToFile(app: FastifyInstance, request: FastifyRequest, orderId: string) {
  const { reader, locale } = await uploadPlace(app, request)
  const order = await partnerOrder(request, reader, orderId)
  if (!can(reader.actor, PORTAL_UPLOAD, { companyId: order.companyId, partyId: reader.session.partyId })) {
    const words = portalUploadWords('NO_UPLOAD', locale)
    throw new DomainError('forbidden', words, [{ path: 'refusal/NO_UPLOAD', message: words }])
  }
  if (CLOSED.has(order.status)) throw new InvalidStateError(CLOSED_WORDS[locale])
  const lines = await request.withClient((client) => client.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true } }))
  return { reader, order, lineIds: lines.map((line) => line.id), uploader: partnerUploader(request, reader.session.tenantId, order.companyId, reader.session.partyId) }
}

/** owr-s1-p3 (FINISH PORTAL H6): a mockup's own rules, in words. */
const MOCKUP_ON_A_LINE = saidAlways('A mockup is for one line of the order: choose the line.', 'Un mockup è per una riga dell’ordine: scegliete la riga.')
const MOCKUP_TYPE = saidAlways('A mockup is a PDF, a JPG or a PNG.', 'Un mockup è un PDF, un JPG o un PNG.')
const MOCKUP_TYPES: readonly string[] = ['application/pdf', 'image/jpeg', 'image/png']

/** POST /portal/sales-orders/:orderId/files */
export async function announceOrderFile(files: FilesRuntime, app: FastifyInstance, request: FastifyRequest, orderId: string, body: OrderFileBody, idempotencyKey?: string) {
  await assertOutsideUploadsOpen(request)
  const { reader, order, lineIds, uploader } = await ownOrderToFile(app, request, orderId)
  const lineId = body.group === 'LINES' ? (body.lineId ?? null) : null
  if (body.group === 'LINES' && lineId === null) throw new ValidationError('Choose the line the file is for.', [{ path: 'body/lineId', ...inWords('Choose the line the file is for.', 'Scegliete la riga a cui serve il file.') }])
  // A line of THIS order only (another order's, another customer's: not found, as a wrong id).
  if (lineId !== null && !lineIds.includes(lineId)) throw new NotFoundError('Line not found.')
  const contentType = normaliseContentType(body.contentType)
  // owr-s1-p3 (FINISH PORTAL H6; P/files.js:31 "Attach a mockup", P/rec.js "An A4 PDF, a JPG or a PNG"): a line's mockup is ARTWORK.
  const mockup = body.mockup === true && lineId !== null
  if (body.mockup === true && lineId === null) throw new ValidationError(MOCKUP_ON_A_LINE, [{ path: 'body/lineId', message: MOCKUP_ON_A_LINE }])
  if (mockup && !MOCKUP_TYPES.includes(contentType)) throw new ValidationError(MOCKUP_TYPE, [{ path: 'body/contentType', message: MOCKUP_TYPE }])
  const answer = await requestUpload(
    files,
    uploader,
    {
      companyId: order.companyId,
      recordType: lineId === null ? 'SalesOrder' : 'SalesOrderLine',
      recordId: lineId ?? order.id,
      kind: portalFileKindOf(contentType),
      originalName: body.originalName,
      contentType,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
      visibility: ['OFFICE', 'PARTNER'],
      partyId: reader.session.partyId,
      ...(mockup ? { category: 'ARTWORK' as const } : {}), // owr-s1-p3
    },
    idempotencyKey,
  )
  const file = await uploader.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: answer.file.id }, select: FILE_COLUMNS }))
  return { file: fileView(file), upload: answer.upload }
}

/** POST /portal/sales-orders/:orderId/files/:fileId/complete */
export async function completeOrderFile(files: FilesRuntime, app: FastifyInstance, request: FastifyRequest, orderId: string, fileId: string, idempotencyKey?: string) {
  const { reader, order, lineIds, uploader } = await ownOrderToFile(app, request, orderId)
  if (!isUuid(fileId)) throw new NotFoundError('File not found.', 'Il file non si trova.')
  const where = { id: fileId, partyId: reader.session.partyId, OR: [{ recordType: 'SalesOrder', recordId: order.id }, ...(lineIds.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: lineIds } }] : [])] }
  const before = await uploader.withClient((client) => client.storedFile.findFirst({ where, select: { ...FILE_COLUMNS, category: true } }))
  if (!before) throw new NotFoundError('File not found.', 'Il file non si trova.')
  const arrived = await completeUpload(files, uploader, fileId, idempotencyKey)
  const lineId = before.recordType === 'SalesOrderLine' ? before.recordId : null
  // A new design on a line of an order that is printed: its papers do not show it, so the office and the floor hear of it as of a replaced
  // one (../file-acts: "Check before you cut"). One that did not arrive whole changed nothing.
  const stands = arrived.status === 'AVAILABLE' || (arrived.status === 'QUARANTINED' && arrived.quarantineReason === SCAN_REASONS.pending)
  // A confirm that comes again (its first answer was lost, or it is an old file) says nothing twice: not to the office and the floor, not in the chat.
  const system = systemCallerOf(request)(reader.session.tenantId)
  const added = await system.withClient((client) => client.auditLog.count({ where: { recordType: 'SalesOrder', recordId: order.id, action: ORDER_FILE_ADDED_ACTION, after: { path: ['fileId'], equals: fileId } } }))
  const told = await system.withClient((client) => client.message.count({ where: { thread: { recordType: 'SalesOrder', recordId: order.id }, eventKey: 'quiet.fileShared', eventArgs: { path: ['fileId'], equals: fileId } } }))
  const printed =
    added === 0 && stands && lineId !== null && before.category === 'ARTWORK'
      ? await system.withClient(async (client) => {
          const place = await familyPlaceOf(client, before)
          return place ? printedOpenOrder(client, place) : null
        })
      : null
  if (added === 0) {
    await commandOn(app, request, { name: ORDER_FILE_ADDED_ACTION, idempotencyKey: idempotencyKey ? `${idempotencyKey}:order` : undefined, input: { orderId: order.id, fileId, lineId } }, async ({ audit, emit }) => {
      audit({ action: ORDER_FILE_ADDED_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { fileId, lineId, byPartner: true, ...(printed !== null ? { afterPrint: true, act: 'ADDED' } : {}) } })
      if (printed !== null) emit({ type: 'sales_order.customer_file_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, fileId, act: 'ADDED', lineId, partyId: reader.session.partyId } })
      return null
    })
  }
  // A file both sides open speaks in the order's chat (a quiet line, as the tenant's system right after).
  if (told === 0) await writeQuietLineAfter(request, reader.session.tenantId, { record: { type: 'SalesOrder', id: order.id }, by: 'CUSTOMER', eventKey: 'quiet.fileShared', eventArgs: { fileId, fileName: quietText(before.originalName) } })
  const done = await uploader.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: FILE_COLUMNS }))
  // Still looked at by the virus check (it shows when that is done), or it did not arrive whole, or it is not safe: only the first one waits.
  return { file: { ...fileView(done), held: arrived.status === 'QUARANTINED' && arrived.quarantineReason === SCAN_REASONS.pending } }
}

// ---- contracts ------------------------------------------------------------------------------------------------------------
const orderParams = input({ orderId: id() })
const orderFile = output({ id: id(), lineId: id().nullable(), originalName: z.string(), kind: z.string(), contentType: z.string(), sizeBytes: z.number().int(), status: z.string(), version: z.number().int(), createdAt: instant(), /** After its confirm: the virus check still looks at it. */ held: z.boolean().optional() })

export const portalOrderFilesZipContract = defineContract({ params: orderParams, response: {} })
export const announceOrderFileContract = defineContract({
  params: orderParams,
  body: input({
    originalName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().min(1).max(100),
    sizeBytes: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** ORDER: on the order itself; LINES: on one of its lines (lineId). */
    group: z.enum(['ORDER', 'LINES']),
    lineId: id().nullish(),
    /** owr-s1-p3 (FINISH PORTAL H6): the line's mockup (a PDF, a JPG or a PNG); left out: a file of the line. */
    mockup: z.boolean().optional(),
  }),
  response: { 201: output({ file: orderFile, upload: output({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant() }) }) },
})
export const completeOrderFileContract = defineContract({ params: input({ orderId: id(), fileId: id() }), response: { 200: output({ file: orderFile }) } })
