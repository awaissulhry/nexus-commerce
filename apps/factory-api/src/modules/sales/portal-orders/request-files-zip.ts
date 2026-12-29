import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { defineContract, id, input } from '@nexus/factory-domain/core/contracts'
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { storeCall, systemCallerOf } from '../../../platform/files/files'
import { shownNamesFor } from '../../../platform/files/shown-names'
import { attachmentDisposition } from '../../../platform/files/rules'
import { processFiles } from '../../../platform/files/service'
import { commandOn } from '../../../platform/portal/tasks/clock'
// The order zip's limits and words and the repository's own zip writer (imported, never copied).
import { writeZip, type ZipEntry } from '../../accounting/guest/zip'
import { ORDER_ZIP_LIMITS, ZIP_EMPTY_WORDS, ZIP_TOO_BIG_WORDS } from '../orders/files-zip'
import { readDraftFiles, readLines } from '../portal-ordering/store'
import { portalReader } from './access'
import { safeName, zipPaths } from './order-files-write'

/**
 * owr-portal-fb (PORTAL.md H8; prototype files.js:39 "Download all", dl.js `fileDlAll`: ONE zip of the files the tab lists, on a Draft or
 * Sent order too) — POST /portal/order-requests/:requestId/files/zip: ONE zip of the request's files as its Files tab lists them (the draft
 * record's: on the draft or one of its live lines, in the store), each as a download may give it — shared with the party, priced only for a
 * price holder, past the content wall; a folder per place (order · lines); a file the store no longer gives is left out and counted
 * (`x-missing`); `x-files` how many are in it. The order zip's limits and words. One audit row `portalOrders.requestFiles.zip` on the
 * request, as the person. THE WALLS: the request is the party's own in the portal's company (the partner read first: another customer's
 * is "Order not found.", the words of an unknown id); the files are read in the party's scope; never an office series (the zip is named by
 * the customer's own number once sent, else its reference).
 */

export const portalRequestFilesZipContract = defineContract({ params: input({ requestId: id() }), response: {} })

export async function portalRequestFilesZip(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, requestId: string, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const locale = partnerLocaleOf(reader.session.person.locale)
  const row = isUuid(requestId) ? await request.withClient((client) => client.portalOrderRequest.findFirst({ where: { id: requestId, companyId: reader.session.company.id }, select: { id: true, companyId: true, status: true, customerSeq: true, customerRef: true } })) : null
  if (!row) throw new NotFoundError('Order not found.', 'L’ordine non si trova.')
  // The Files tab's list (the draft record's files: the draft's own and its live lines'), then the walls of a download, in the party's scope.
  const listed = await request.withClient(async (client) => readDraftFiles(client, [row.id], (await readLines(client, [row.id])).map((line) => line.id)))
  const shared = await request.withClient((client) =>
    client.storedFile.findMany({ where: { id: { in: listed.map((file) => file.id) }, status: 'AVAILABLE', visibility: { has: 'PARTNER' }, ...(reader.seesPrices ? {} : { priced: false }) }, select: { id: true } }),
  )
  const walled = shared.length > 0 ? await reader.inTenant((client) => contentWalledFor(client, reader.session.partyId, shared.map((file) => file.id))) : new Set<string>()
  const open = new Set(shared.map((file) => file.id).filter((fileId) => !walled.has(fileId)))
  const shown = await shownNamesFor(request, open)
  const files = listed.filter((file) => open.has(file.id)).map((file) => ({ id: file.id, group: file.recordType === 'PortalOrderRequestLine' ? 'LINES' : 'ORDER', name: shown.get(file.id)?.shown ?? file.originalName, sizeBytes: file.sizeBytes }))
  if (files.length === 0) throw new ConflictError(ZIP_EMPTY_WORDS[locale])
  if (files.length > ORDER_ZIP_LIMITS.files || files.reduce((sum, file) => sum + file.sizeBytes, 0) > ORDER_ZIP_LIMITS.zipBytes) throw new ConflictError(ZIP_TOO_BIG_WORDS[locale])
  // The bytes, read as the tenant's system for exactly the listed ids (the walls were the list's).
  const system = systemCallerOf(request)(reader.session.tenantId)
  const stored = await system.withClient((client) => client.storedFile.findMany({ where: { id: { in: files.map((file) => file.id) }, status: 'AVAILABLE' }, select: { id: true, storeAccountId: true, storageKey: true, sizeBytes: true } }))
  const storedOf = new Map(stored.map((one) => [one.id, one]))
  const runtime = processFiles()
  const paths = zipPaths(files)
  const entries: ZipEntry[] = []
  const missing: string[] = []
  for (const [at, file] of files.entries()) {
    const one = storedOf.get(file.id)
    const bytes = one ? await storeCall(() => runtime.storage.read(system, one.storeAccountId, one.storageKey, one.sizeBytes)).catch(() => null) : null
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
  await commandOn(app, request, { name: 'portalOrders.requestFiles.zip', idempotencyKey, input: { requestId: row.id, fileIds: put.map((file) => file.id) } }, async ({ audit }) => {
    audit({ action: 'portalOrders.requestFiles.zip', recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { files: put.length, missing: missing.length, sizeBytes: zip.length, fileIds: put.map((file) => file.id), byPartner: true } })
    return { files: put.length }
  })
  const own = row.status !== 'DRAFT' ? row.customerSeq : null
  return reply
    .type('application/zip')
    .header('content-disposition', attachmentDisposition(`order-${own ?? safeName(row.customerRef ?? 'files')}-files.zip`))
    .header('cache-control', 'no-store')
    .header('x-files', String(put.length))
    .header('x-missing', String(missing.length))
    .header('access-control-expose-headers', 'content-disposition, x-files, x-missing')
    .send(zip)
}
