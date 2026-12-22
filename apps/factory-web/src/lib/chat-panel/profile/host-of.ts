import { z } from 'zod'
import { askAgainWhileBusy } from '../../api/ask-again'
import { newIdempotencyKey, type ApiClient } from '../../api/client'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { mayMakeGroups, mayPickPeople } from '../groups/model'
import type { ChatPeopleHost } from './host'
import { peopleByCustomerHref } from './model'

/**
 * owr-s1-6 — the host's extras for one door (./host.tsx), built by the office and portal containers from what they hold: the reader's
 * rights, the company's code (office) and the door's API client. The group photo goes through the files routes (contract § 3: "a photo =
 * a PHOTO file of this group's record, AVAILABLE"): office `POST /files` (recordType `ChatGroup`, kind PHOTO) → PUT to the store →
 * `POST /files/:id/complete`; portal `POST /portal/threads/ChatGroup/:id/files` → PUT → `…/files/:fileId/complete` (the portal composer's
 * route). Each step has its own Idempotency-Key.
 */

const presigned = z.object({ method: z.enum(['GET', 'PUT']), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() })
const announced = z.object({ file: z.object({ id: z.string() }), upload: presigned })
const completed = z.object({ file: z.object({ id: z.string() }) })

export function groupPhotoUploaderOf(client: ApiClient, door: 'office' | 'portal'): (groupId: string, file: File) => Promise<string> {
  return async (groupId, file) => {
    const bytes = await file.arrayBuffer()
    const facts = { originalName: file.name, contentType: file.type || 'image/jpeg', sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) }
    const portalFiles = `/portal/threads/ChatGroup/${encodeURIComponent(groupId)}/files`
    const first =
      door === 'portal'
        ? await client.post(portalFiles, { body: facts, schema: announced, idempotencyKey: newIdempotencyKey() })
        : await client.post('/files', { body: { companyId: null, recordType: 'ChatGroup', recordId: groupId, kind: 'PHOTO', ...facts }, schema: announced, idempotencyKey: newIdempotencyKey() })
    await putToStore(first.upload, bytes)
    const complete = door === 'portal' ? `${portalFiles}/${encodeURIComponent(first.file.id)}/complete` : `/files/${encodeURIComponent(first.file.id)}/complete`
    await askAgainWhileBusy(() => client.post(complete, { body: {}, schema: completed, idempotencyKey: newIdempotencyKey() }))
    return first.file.id
  }
}

/** The extras of one door (the office: its session's permissions and company code; the portal: `me.permissions`). */
export function chatPeopleHostOf(input: {
  readonly door: 'office' | 'portal'
  readonly permissions: readonly string[]
  readonly client: ApiClient
  readonly companyCode?: string | null
}): ChatPeopleHost {
  return {
    mayMakeGroups: mayMakeGroups(input.door, input.permissions),
    mayPickPeople: mayPickPeople(input.door, input.permissions),
    peopleByCustomerHref: input.door === 'office' ? peopleByCustomerHref(input.companyCode ?? null, input.permissions) : null,
    uploadGroupPhoto: groupPhotoUploaderOf(input.client, input.door),
  }
}
