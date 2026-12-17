import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { fileView, presignedView } from '../../../platform/files/contract'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1; contract § 3): the shapes of the file acts (./acts.ts). Every answer is the file
 * asked as the caller reads it (the office's file view; the portal: the partner's columns of the same view).
 */

const fileParams = input({ fileId: id() })
const removeBody = input({ reason: z.string().trim().max(500).optional() })

export const removeFileContract = defineContract({ params: fileParams, body: removeBody, response: { 200: output({ file: fileView, removed: z.number().int() }) } })
export const putBackFileContract = defineContract({ params: fileParams, response: { 200: output({ file: fileView }) } })

export const portalRemoveFileContract = defineContract({ params: fileParams, body: removeBody, response: { 200: output({ file: fileView }) } })
export const portalPutBackFileContract = defineContract({ params: fileParams, response: { 200: output({ file: fileView }) } })
/** The office's POST /files/:fileId/rename, for the customer's own file (`version`: optional — the file's lock, else the current one's). */
export const portalRenameFileContract = defineContract({
  params: fileParams,
  body: input({ version: z.number().int().min(1).optional(), name: z.string().trim().min(1).max(500) }),
  response: { 201: output({ file: fileView }) },
})
/** The office's POST /files/:fileId/versions, for the customer's own file (its sharing stays the current version's). */
export const portalNewVersionContract = defineContract({
  params: fileParams,
  body: input({ originalName: z.string().min(1).max(500), contentType: z.string().min(1).max(200), sizeBytes: z.number().int().min(1), sha256: z.string() }),
  response: { 201: output({ file: fileView, upload: presignedView }) },
})
/** The new version's bytes arrived (its id, from the answer above). */
export const portalCompleteVersionContract = defineContract({ params: fileParams, response: { 200: output({ file: fileView }) } })

/** POST /sales/orders/:orderId/file-change-seen (./after-print.ts). */
export const fileChangeSeenContract = defineContract({ params: input({ orderId: id() }), response: { 200: output({ ok: z.literal(true) }) } })
