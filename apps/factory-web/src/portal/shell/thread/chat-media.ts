import { z } from 'zod'
import { askAgainWhileBusy } from '../../../lib/api/ask-again'
import { browserAddress } from '../../../lib/api/browser-address'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { ThreadMediaPort } from '../../../lib/record-thread/card/use-thumbnails'
import { putToStore, sha256Hex } from '../../../record-panels/store'

/**
 * owr-s1-5 (5.2, 5.3; S1-contract § 4) — the portal thread's media: a photo, a file or a voice note goes up through the thread's own files
 * route (`POST /portal/threads/:type/:id/files`; a voice note announces `durationSeconds` ≤ 120 — the server's check, never stored), is
 * stored, completed, then ONE message of the customer carries them (`POST …/messages` with `attachments`). The media port: the chat's
 * small photo previews (`POST /portal/chat/thumbnails`) and a file's link (`/api/files/:id/download`, as the face opens files).
 */
const presigned = z.object({ method: z.enum(['PUT', 'GET']), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() })
const portalFile = z.object({ id: z.string(), status: z.string() }).passthrough()
const enc = encodeURIComponent
const filesPath = (type: string, id: string) => `/portal/threads/${enc(type)}/${enc(id)}/files`

/** One thing to send: its bytes, its name and type; a voice note's length (seconds) for the server's check. */
export interface PortalUpload {
  readonly blob: Blob
  readonly name: string
  readonly contentType: string
  readonly durationSeconds?: number
  /** PR-20: "This is a measurement sheet" (the API files it MEASUREMENTS: body data). */
  readonly measurementSheet?: boolean
}

/** Uploads one file onto the record: its id, once it may go with a message (held for its virus check: it may not, yet). Throws the API's refusal. */
export async function uploadPortalFile(api: ApiClient, type: string, id: string, upload: PortalUpload): Promise<string | null> {
  const bytes = await upload.blob.arrayBuffer()
  const announced = await api.post(filesPath(type, id), {
    body: { originalName: upload.name, contentType: upload.contentType, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes), ...(upload.durationSeconds !== undefined ? { durationSeconds: upload.durationSeconds } : {}), ...(upload.measurementSheet ? { measurementSheet: true } : {}) },
    schema: z.object({ file: portalFile, upload: presigned }),
    idempotencyKey: newIdempotencyKey(),
  })
  await putToStore(announced.upload, new Blob([bytes], { type: upload.contentType }))
  const done = await askAgainWhileBusy(() => api.post(`${filesPath(type, id)}/${enc(announced.file.id)}/complete`, { body: {}, schema: z.object({ file: portalFile }), idempotencyKey: newIdempotencyKey() }))
  return done.file.status === 'AVAILABLE' ? done.file.id : null
}

/** Uploads each file, then posts ONE message carrying them (the box's words with them, or none). Throws the API's refusal. */
export async function sendPortalFiles(api: ApiClient, type: string, id: string, uploads: readonly PortalUpload[], body: string = ''): Promise<void> {
  const ids: string[] = []
  for (const upload of uploads) {
    const fileId = await uploadPortalFile(api, type, id, upload)
    if (fileId) ids.push(fileId)
  }
  if (ids.length === 0) throw new Error('no file available')
  await api.post(`/portal/threads/${enc(type)}/${enc(id)}/messages`, { body: { body, attachments: ids }, idempotencyKey: newIdempotencyKey() })
}

/** The portal thread's media port. */
export function portalMediaPort(api: ApiClient): ThreadMediaPort {
  return {
    // owr-s1-w1 (finish walk 12-03): a local store's preview is a path on the API (`/local-files?token=…`): through the app's /api.
    thumbnails: async (fileIds) =>
      (await api.post('/portal/chat/thumbnails', { reread: true /* PR-14: a read */, body: { fileIds: [...fileIds] }, schema: z.object({ items: z.array(z.object({ fileId: z.string(), url: z.string().nullable(), expiresAt: z.string().nullable() })) }) })).items.map(
        (item) => ({ ...item, url: item.url === null ? null : browserAddress(item.url) }),
      ),
    link: async (fileId) => `/api/files/${enc(fileId)}/download`,
  }
}
