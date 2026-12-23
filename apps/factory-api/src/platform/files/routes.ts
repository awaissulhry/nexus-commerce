import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { LocalFileError, type LocalFileStore } from '../../adapters/local-files/local'
import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import { DEFAULT_REQUEST_LIMITS } from '../../core/rate-limit'
import {
  completeUploadContract,
  deleteFileContract,
  downloadContract,
  getFileContract,
  listFilesContract,
  localDownloadContract,
  localUploadContract,
  requestUploadContract,
  setRetentionContract,
  setVisibilityContract,
} from './contract'
import { completeUpload, deleteFile, downloadFile, getFile, listFiles, requestUpload, setRetention, setVisibility, systemCallerOf } from './files'
import { manifest } from './manifest'
import { MAX_FILE_BYTES } from './rules'
import { processFiles } from './service'
// B-W2b-160: versions, the preview, large uploads in parts.
import { abortLargeUploadContract, completeLargeUploadContract, getLargeUploadContract, presignPartsContract, startLargeUploadContract, startLargeVersionContract, syncLargeUploadContract } from './multipart/contract'
import { abortLargeUpload, completeLargeUpload, getLargeUpload, presignParts, startLargeUpload, startLargeVersion, syncLargeUpload } from './multipart/large'
import { previewContract } from './preview/contract'
import { previewFile } from './preview/preview'
import { deleteDocumentContract, listVersionsContract, renameFileContract, requestVersionContract, restoreVersionContract } from './versions/contract'
import { listVersions, requestNewVersion, restoreVersion } from './versions/versions'
import { deleteDocument, renameFile } from './versions/document' // B-OF-010 / B-OF-011
// B-W2b-177: required documents, a document's type and expiry, markup, the Versions pop-up's history.
import { changeRule, createRule, listRules } from './required/admin'
import { changeRuleContract, createRuleContract, listRulesContract, recordDocumentsContract, setDocumentContract } from './required/contract'
import { recordDocuments, setDocument } from './required/record'
import { createMarkupContract, fileHistoryContract, listMarkupsContract } from './markup/contract'
import { fileHistory } from './markup/history'
import { createMarkup, listMarkups } from './markup/markup'
// B-TH-024: carry a file to another record. B-TH-231: the records it may go to.
import { useOnContract, useOnTargetsContract } from './contract'
import { useFileOn, useOnTargets } from './use-on'
// B-CP-014: mark a file as showing prices.
import { setPricedContract } from './contract'
import { setPriced } from './files'
// s3-files (owner round 2026-12-17, N11): an order's files are removed, not deleted; their acts speak in the order's chat.
import { isFamilyFile, officeRemoveFile, officeRenameQuiet, officeReplacedQuiet, refuseEndedRequestFile } from '../../modules/sales/file-acts/acts'

/**
 * Files on R2 (platform part; plan A1 §3.6, features COL-045, COL-050): announce an upload, confirm it, list a record's
 * files, read one, get its download, share it, set its retention and legal hold, delete it. The file bytes never pass
 * through these routes, except on the local store's own two (`/local-files?token=…`, FAKE accounts in local and test
 * runs), which stand in for R2's presigned URLs.
 */

/**
 * PR-13: the local store's download (`GET /local-files?token=…`) keeps a limit of its own, as high as the address ceiling, instead of
 * the budget of a request without a session (300 a minute per address, core/rate-limit.ts). Its requests are a page's own pictures,
 * each a signed address made for a person the access check passed, and every view asks again (a new address each time): one page of
 * 69 pictures, viewed a few times, spent the budget and its pictures answered 429. R2 serves its presigned addresses with no limit
 * of ours; this stand-in (local runs, and own-server, where the files live in the server's folder) now refuses only past the
 * address ceiling, which still counts every request.
 */
export const LOCAL_DOWNLOAD_RATE = Object.freeze({ max: DEFAULT_REQUEST_LIMITS.perAddressMax, timeWindow: DEFAULT_REQUEST_LIMITS.timeWindowMs })

/** The local store, or 404: outside local and test runs these routes do not exist for anyone. */
function localStore(): LocalFileStore {
  const local = processFiles().local
  if (!local) throw new NotFoundError()
  return local
}

/** A refusal of the local store as the API's error. */
async function local<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof LocalFileError)) throw error
    if (error.status === 400) throw new ValidationError(error.message)
    if (error.status === 403) throw new ForbiddenError(error.message)
    throw new NotFoundError(error.message)
  }
}

export default defineRoutes('files', manifest, async (app) => {
  app.post('/files', { schema: requestUploadContract }, async (request, reply) => {
    return reply.code(201).send(await requestUpload(processFiles(), request, request.body, idempotencyKeyFrom(request), { generic: true })) // B-TH-003
  })

  app.post('/files/:fileId/complete', { schema: completeUploadContract }, async (request) => {
    const file = await completeUpload(processFiles(), request, request.params.fileId, idempotencyKeyFrom(request))
    await officeReplacedQuiet(request, file) // s3-files (N11): an office's new version of an order's file the customer opens: its quiet line
    return { file }
  })

  app.get('/files', { schema: listFilesContract }, async (request) => {
    return { files: await listFiles(request, request.query) }
  })

  // B-TH-024: carry a file to another record (a copy that names its source).
  app.post('/files/:fileId/use-on', { schema: useOnContract }, async (request, reply) => {
    return reply.code(201).send(await useFileOn(processFiles(), request, request.params.fileId, request.body, idempotencyKeyFrom(request)))
  })
  // B-TH-231: the records the file may be carried to (same customer or none).
  app.get('/files/:fileId/use-on/targets', { schema: useOnTargetsContract }, async (request) => useOnTargets(request, request.params.fileId, request.query))
  // B-CP-014: "Mark as priced" (or the mark taken off, by someone who sees prices).
  app.post('/files/:fileId/priced', { schema: setPricedContract }, async (request) => ({ file: await setPriced(request, request.params.fileId, request.body, idempotencyKeyFrom(request)) }))

  app.get('/files/:fileId', { schema: getFileContract }, async (request) => {
    return { file: await getFile(request, request.params.fileId) }
  })

  app.get('/files/:fileId/download', { schema: downloadContract }, async (request) => {
    return { download: await downloadFile(processFiles(), { caller: request, system: systemCallerOf(request) }, request.params.fileId) }
  })

  app.put('/files/:fileId/visibility', { schema: setVisibilityContract }, async (request) => {
    return { file: await setVisibility(request, request.params.fileId, request.body, idempotencyKeyFrom(request)) }
  })

  app.put('/files/:fileId/retention', { schema: setRetentionContract }, async (request) => {
    return { file: await setRetention(processFiles(), request, request.params.fileId, request.body, idempotencyKeyFrom(request)) }
  })

  app.delete('/files/:fileId', { schema: deleteFileContract }, async (request) => {
    // s3-files (N11; contract § 1): the office's Delete of an order's file removes it (the bytes stay; Put back brings it back).
    if (await isFamilyFile(request, request.params.fileId)) return { file: (await officeRemoveFile(request, request.params.fileId, { reason: request.query.reason }, idempotencyKeyFrom(request))).file }
    return { file: await deleteFile(processFiles(), request, request.params.fileId, request.query, idempotencyKeyFrom(request)) }
  })

  // B-W2b-160 (COL-046, PLT-216): a new version of a file's series, its versions, an earlier one restored.
  // s3-files: refused on a file of a Draft / Sent order withdrawn or not accepted (its files no longer change; here, Restore and Rename).
  app.post('/files/:fileId/versions', { schema: requestVersionContract }, async (request, reply) => {
    await refuseEndedRequestFile(request, request.params.fileId)
    return reply.code(201).send(await requestNewVersion(processFiles(), request, request.params.fileId, request.body, idempotencyKeyFrom(request)))
  })
  app.get('/files/:fileId/versions', { schema: listVersionsContract }, async (request) => ({ versions: await listVersions(request, request.params.fileId) }))
  app.post('/files/:fileId/restore', { schema: restoreVersionContract }, async (request, reply) => {
    await refuseEndedRequestFile(request, request.params.fileId)
    return reply.code(201).send({ file: await restoreVersion(processFiles(), request, request.params.fileId, idempotencyKeyFrom(request), request.body?.override) })
  })
  // B-OF-010 / B-OF-011 (order files tab): delete a whole document with a reason; rename as a new version.
  // s3-files (N11; contract § 1): the office's Delete of an order's document removes it instead (every version and its copies on the order).
  app.post('/files/:fileId/delete-document', { schema: deleteDocumentContract }, async (request) =>
    (await isFamilyFile(request, request.params.fileId)) ? officeRemoveFile(request, request.params.fileId, { reason: request.body.reason }, idempotencyKeyFrom(request)) : deleteDocument(processFiles(), request, request.params.fileId, request.body, idempotencyKeyFrom(request)),
  )
  // s3-files: + the quiet chat line of an order's file the customer opens.
  app.post('/files/:fileId/rename', { schema: renameFileContract }, async (request, reply) => {
    await refuseEndedRequestFile(request, request.params.fileId)
    return reply.code(201).send({ file: await renameFile(processFiles(), request, request.params.fileId, request.body, idempotencyKeyFrom(request), { also: officeRenameQuiet }) })
  })

  // B-W2b-160 (COL-047): open in the browser (a picture or a PDF), else a download; 60 seconds.
  app.get('/files/:fileId/preview', { schema: previewContract }, async (request) => ({
    preview: await previewFile(processFiles(), { caller: request, system: systemCallerOf(request) }, request.params.fileId),
  }))

  // B-W2b-160 (COL-052): large uploads in parts that resume after a dropped line.
  app.post('/files/uploads', { schema: startLargeUploadContract }, async (request, reply) => {
    return reply.code(201).send(await startLargeUpload(processFiles(), request, request.body, idempotencyKeyFrom(request)))
  })
  app.post('/files/:fileId/versions/uploads', { schema: startLargeVersionContract }, async (request, reply) => {
    await refuseEndedRequestFile(request, request.params.fileId) // s3-files
    return reply.code(201).send(await startLargeVersion(processFiles(), request, request.params.fileId, request.body, idempotencyKeyFrom(request)))
  })
  app.get('/files/uploads/:sessionId', { schema: getLargeUploadContract }, async (request) => getLargeUpload(request, request.params.sessionId))
  app.post('/files/uploads/:sessionId/parts', { schema: presignPartsContract }, async (request) => presignParts(processFiles(), request, request.params.sessionId, request.body.parts))
  app.post('/files/uploads/:sessionId/sync', { schema: syncLargeUploadContract }, async (request) => syncLargeUpload(processFiles(), request, request.params.sessionId))
  app.post('/files/uploads/:sessionId/complete', { schema: completeLargeUploadContract }, async (request) => completeLargeUpload(processFiles(), request, request.params.sessionId, idempotencyKeyFrom(request)))
  app.delete('/files/uploads/:sessionId', { schema: abortLargeUploadContract }, async (request) => abortLargeUpload(processFiles(), request, request.params.sessionId, idempotencyKeyFrom(request)))

  // B-W2b-177 (COL-048): the company's required-document rules (admin.documents › Required documents).
  app.get('/files/required-rules', { schema: listRulesContract }, async (request) => listRules(request, request.query.companyId))
  app.post('/files/required-rules', { schema: createRuleContract }, async (request, reply) => reply.code(201).send({ rule: await createRule(request, request.body, idempotencyKeyFrom(request)) }))
  app.patch('/files/required-rules/:ruleId', { schema: changeRuleContract }, async (request) => ({ rule: await changeRule(request, request.params.ruleId, request.body, idempotencyKeyFrom(request)) }))
  // B-W2b-177 (COL-048, COL-049): a record's documents and what each status move needs; what a file is and until when.
  app.get('/files/documents', { schema: recordDocumentsContract }, async (request) => recordDocuments(request, request.query, processFiles().clock.now()))
  app.put('/files/:fileId/document', { schema: setDocumentContract }, async (request) => setDocument(request, request.params.fileId, request.body, processFiles().clock.now(), idempotencyKeyFrom(request)))
  // B-W2b-177 (COL-055, COL-046): marks on a picture (a new version) or a PDF page (an overlay); the Versions pop-up.
  app.post('/files/:fileId/markups', { schema: createMarkupContract }, async (request, reply) => reply.code(201).send(await createMarkup(processFiles(), request, request.params.fileId, request.body, idempotencyKeyFrom(request))))
  app.get('/files/:fileId/markups', { schema: listMarkupsContract }, async (request) => ({ markups: await listMarkups(request, request.params.fileId) }))
  app.get('/files/:fileId/history', { schema: fileHistoryContract }, async (request) => ({ versions: await fileHistory(request, request.params.fileId) }))

  // The local store's presigned requests: raw bytes of any type, up to the largest file, in this scope only.
  await app.register(async (instance) => {
    const routes = instance.withTypeProvider<ZodTypeProvider>()
    routes.removeAllContentTypeParsers()
    routes.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_FILE_BYTES }, (_request, body, done) => done(null, body))

    routes.put('/local-files', { schema: localUploadContract, bodyLimit: MAX_FILE_BYTES }, async (request) => {
      const store = localStore()
      const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
      const contentType = typeof request.headers['content-type'] === 'string' ? request.headers['content-type'] : undefined
      await local(() => store.acceptUpload(request.query.token, { body, contentType }, processFiles().clock.now()))
      return { status: 'stored' as const }
    })

    routes.get('/local-files', { schema: localDownloadContract, config: { rateLimit: LOCAL_DOWNLOAD_RATE } }, async (request, reply) => {
      const store = localStore()
      const object = await local(() => store.openDownload(request.query.token, processFiles().clock.now()))
      return reply.type(object.contentType).header('content-disposition', object.disposition).send(object.body)
    })
  })
})
