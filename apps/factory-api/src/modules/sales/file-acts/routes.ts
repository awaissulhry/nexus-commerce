import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { processFiles } from '../../../platform/files/service'
import { officePutBackFile, officeRemoveFile, portalCompleteVersion, portalNewVersion, portalPutBackFile, portalRemoveFile, portalRenameFile } from './acts'
import { fileChangeSeenContract, portalCompleteVersionContract, portalNewVersionContract, portalPutBackFileContract, portalRemoveFileContract, portalRenameFileContract, putBackFileContract, removeFileContract } from './contract'
import { seeFileChange } from './after-print'
import { manifest } from './manifest'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, N11 / N31): Remove and Put back for the office; Remove, Put back, Rename and a new
 * version for the customer's own files in its portal (./acts.ts). Loaded by its folder (core/autoload.ts: a module part one level under
 * modules/sales). The small preview of a file is the files module's GET /files/:fileId/preview (it serves the partner already).
 */
export default defineRoutes('sales.file-acts', manifest, async (app) => {
  app.post('/files/:fileId/remove', { schema: removeFileContract }, async (request) => officeRemoveFile(request, request.params.fileId, request.body, idempotencyKeyFrom(request)))
  app.post('/files/:fileId/put-back', { schema: putBackFileContract }, async (request) => officePutBackFile(request, request.params.fileId, idempotencyKeyFrom(request)))
  app.post('/portal/files/:fileId/remove', { schema: portalRemoveFileContract }, async (request) => portalRemoveFile(app, request, request.params.fileId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/files/:fileId/put-back', { schema: portalPutBackFileContract }, async (request) => portalPutBackFile(app, request, request.params.fileId, idempotencyKeyFrom(request)))
  app.post('/portal/files/:fileId/rename', { schema: portalRenameFileContract }, async (request, reply) => reply.code(201).send(await portalRenameFile(processFiles(), app, request, request.params.fileId, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/files/:fileId/versions', { schema: portalNewVersionContract }, async (request, reply) => reply.code(201).send(await portalNewVersion(processFiles(), app, request, request.params.fileId, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/files/:fileId/complete', { schema: portalCompleteVersionContract }, async (request) => portalCompleteVersion(processFiles(), app, request, request.params.fileId, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/file-change-seen', { schema: fileChangeSeenContract }, async (request) => seeFileChange(request, request.params.orderId, idempotencyKeyFrom(request)))
})
