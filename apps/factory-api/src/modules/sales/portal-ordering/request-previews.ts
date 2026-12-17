import type { FastifyInstance, FastifyRequest } from 'fastify'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { defineContract, id, input } from '@nexus/factory-domain/core/contracts'
import { can } from '@nexus/factory-domain/core/permissions'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { systemCallerOf } from '../../../platform/files/files'
import { mayOnThread } from '../../../platform/threads/records'
import { BODY_DATA_CATEGORIES } from '../../production/order-files/read'
import { eachFileOnce, previewsAnswer, previewsBody, previewsOf, type PreviewedFile } from '../orders/order-files-previews'
import { ownRequest } from './requests'
import { hiddenFilesOf } from './shown-files'
import { readDraftFiles, readLines, type RequestRow } from './store'
import { officeDraftReader, portalWriter, type DraftWriter } from './writer'

/**
 * s2-request-files (owner round 2026-12-17, session 2 PR 4): the small pictures of a Draft / Sent order's files in ONE call, the order's
 * own batch (../orders/order-files-previews.ts previewsOf: the ~320 px preview, never the original; a small PDF's link; at most 8
 * addresses a call, 60 seconds) over the request's own files — its own and its live lines', each at its version in force:
 *
 *   POST /sales/order-requests/:requestId/files/previews    {fileIds: 1–24, each once}   who reads the draft (officeDraftReader)
 *   POST /portal/order-requests/:requestId/files/previews   the same, its customer's drafts (portal.orderDrafts.edit)
 *
 * The walls: a request out of reach is "Order request not found.", as a wrong id; an asked file the reader may not open — another
 * order's, one it is told nothing of (./shown-files.ts), a measurement sheet without its right, one not there yet, any without
 * files.read — is simply absent. Body data gets no address (LOCKED): its opening is the press's own, recorded. A read.
 */
export const requestFilePreviewsContract = defineContract({ params: input({ requestId: id() }), body: previewsBody, response: { 200: previewsAnswer } })

export async function officeRequestPreviews(app: FastifyInstance, request: FastifyRequest, requestId: string, body: { readonly fileIds: readonly string[] }) {
  eachFileOnce(body.fileIds)
  const { writer, row } = await officeDraftReader(app, request, requestId)
  return previewsOf(request, await openableOf(writer, row), body.fileIds)
}

export async function portalRequestPreviews(app: FastifyInstance, request: FastifyRequest, requestId: string, body: { readonly fileIds: readonly string[] }) {
  eachFileOnce(body.fileIds)
  const writer = portalWriter(app, request)
  const openable = await openableOf(writer, await ownRequest(writer, requestId))
  return previewsOf(request, openable, body.fileIds, systemCallerOf(request)(writer.tenantId))
}

/** The request's files this reader may open, by id. */
async function openableOf(writer: DraftWriter, row: RequestRow): Promise<ReadonlyMap<string, PreviewedFile>> {
  const scope = { companyId: row.companyId, partyId: row.partyId }
  const reads = writer.door === 'office' ? mayOnThread(writer.actor, FILES_READ, 'PortalOrderRequest', scope) : can(writer.actor, FILES_READ, scope)
  if (!reads) return new Map()
  const files = (await writer.scoped(async (client) => readDraftFiles(client, [row.id], (await readLines(client, [row.id])).map((line) => line.id)))).filter((file) => file.status === 'AVAILABLE')
  const hidden = await hiddenFilesOf(writer, row.partyId, files)
  const seesSheets = writer.door === 'portal' || can(writer.actor, SALES_MEASUREMENTS_VIEW, scope)
  return new Map(
    files.flatMap((file) => {
      const bodyData = file.category !== null && BODY_DATA_CATEGORIES.has(file.category)
      return hidden.has(file.id) || (bodyData && !seesSheets) ? [] : [[file.id, { id: file.id, versionNo: file.versionNo, contentType: file.contentType, sizeBytes: file.sizeBytes, bodyData }] as const]
    }),
  )
}
