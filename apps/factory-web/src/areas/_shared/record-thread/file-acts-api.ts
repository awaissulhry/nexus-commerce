import { withAnyway } from '../../../lib/window-shell/ask-anyway'
import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { completeUpload, presignedSchema } from '../../../record-panels/api'
import { FILE_AUDIENCES, type FileAudience } from '../../../record-panels/model'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { contentTypeOf } from '../../../lib/record-thread/attachments/model'
import type { FileRoutes } from '../../../lib/lines-grid/draft/use-draft-files'

/**
 * F-OF-303 (order FILES tab W3; 13-backend B-OF-010, B-OF-011, S3) — the acts on one file the new windows send, through the ONE client, at
 * the file's version with the caller's Idempotency-Key: delete a WHOLE document (every version, with a reason: D4), rename (the current
 * version copied as the next one with the new name), who can see it (the existing visibility command: share with THIS record's customer,
 * or take it back — the floor or a link it has stays), and a new version (announce, PUT to the store, confirm: the audience and the price
 * mark carry over). The API checks the record, the right and the state again; a refusal comes back in its words.
 */

const enc = encodeURIComponent
const key = () => globalThis.crypto.randomUUID()
const anyAnswer = z.object({}).passthrough()

/** POST /files/:fileId/delete-document { version, reason } (files.delete): every version of the document, or none (a hold refuses all). */
export const deleteDocument = (api: ApiClient, fileId: string, body: { readonly version: number; readonly reason: string }) => api.post(`/files/${enc(fileId)}/delete-document`, { body, schema: anyAnswer, idempotencyKey: key() })

/** POST /files/:fileId/rename { version, name } (files.upload): a new version with the new name; the old name stays in the old one. */
export const renameFile = (api: ApiClient, fileId: string, body: { readonly version: number; readonly name: string }) => api.post(`/files/${enc(fileId)}/rename`, { body, schema: anyAnswer, idempotencyKey: key() })

/** PUT /files/:fileId/visibility (files.manage): who sees it now; a partner or a link names THIS record's customer. */
/** owr-s2-37a step 6: `floorSiteId` — the site whose floor sees a file shared with the floor (the server asks it whenever FLOOR is in). */
export const setVisibility = (api: ApiClient, file: { readonly id: string; readonly version: number }, visibility: readonly FileAudience[], partyId: string | null, floorSiteId: string | null = null) =>
  withAnyway((override) => api.request('PUT', `/files/${enc(file.id)}/visibility`, { body: { visibility: [...visibility], partyId: visibility.includes('PARTNER') || visibility.includes('LINK') ? partyId : null, ...(visibility.includes('FLOOR') && floorSiteId ? { floorSiteId } : {}), version: file.version, ...(override ? { override } : {}) }, schema: anyAnswer, idempotencyKey: key() }))

/** Session 5 N23: GET /files/:fileId — a waiting paper's version, who sees it and its floor site, read just before it is shown. */
const fileShare = z.object({ file: z.object({ id: z.string(), version: z.number().int(), visibility: z.array(z.enum(FILE_AUDIENCES)), floorSiteId: z.string().nullable().optional() }) })
export const readFileShare = async (api: ApiClient, fileId: string): Promise<z.infer<typeof fileShare>['file']> => (await api.get(`/files/${enc(fileId)}`, { schema: fileShare })).file

const announced = z.object({ file: z.object({ id: z.string() }), upload: presignedSchema })

/** POST /files/:fileId/versions (files.upload), the bytes to the store, then confirmed: the next version of the document. */
export async function addVersion(api: ApiClient, fileId: string, file: File, name: string): Promise<{ readonly id: string; readonly status: string }> {
  const bytes = await file.arrayBuffer()
  const contentType = contentTypeOf(file)
  const sha256 = await sha256Hex(bytes)
  const made = await withAnyway((override) => api.post(`/files/${enc(fileId)}/versions`, { body: { originalName: name, contentType, sizeBytes: bytes.byteLength, sha256, ...(override ? { override } : {}) }, schema: announced, idempotencyKey: key() }))
  await putToStore(made.upload, new Blob([bytes], { type: contentType }))
  const done = await completeUpload(api, made.file.id)
  return { id: done.file.id, status: done.file.status }
}

// ── s3-files (N11; contract § 3, § 5): Remove (it can come back), Put back, and "Seen" on the after-print notice ──
/** POST /files/:fileId/remove { reason? } (the order's files right): the file AND its copies leave every list; the bytes stay. */
export const removeFile = (api: ApiClient, fileId: string, body: { readonly reason?: string } = {}) => api.post(`/files/${enc(fileId)}/remove`, { body: { ...body }, schema: anyAnswer, idempotencyKey: key() })

/** POST /files/:fileId/put-back: a removed file (and its copies) back in every list. */
export const putBackFile = (api: ApiClient, fileId: string) => api.post(`/files/${enc(fileId)}/put-back`, { body: {}, schema: anyAnswer, idempotencyKey: key() })

/** Session 2 PR 4: the four acts for the files of a lines grid (lib/lines-grid/draft/use-draft-files.ts). */
export const officeFileRoutes = (api: ApiClient): FileRoutes => ({
  rename: (file, name) => renameFile(api, file.id, { version: file.version, name }),
  replace: (file, next) => addVersion(api, file.id, next, next.name),
  remove: (file) => removeFile(api, file.id),
  putBack: (fileId) => putBackFile(api, fileId),
})

/** POST /sales/orders/:orderId/file-change-seen: the office saw that the customer changed a file after the print (the notice goes). */
export const seeFileChange = (api: ApiClient, orderId: string) => api.post(`/sales/orders/${enc(orderId)}/file-change-seen`, { body: {}, schema: anyAnswer, idempotencyKey: key() })
