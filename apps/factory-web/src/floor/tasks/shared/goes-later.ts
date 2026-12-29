import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { presignedSchema } from '../../../record-panels/api'
import { putToStore, sha256Hex, StoreError } from '../../../record-panels/store'
import { floorWrite, seg, type TaskOutcome } from './task-api'

/** What goes by itself, whatever page is open: a report of an accident and its photos (incident/unsent.ts), the photos of a return (returns-in/waiting-photos.ts). */

/** A request that hangs is given up after this, and goes again under the same key. */
export const ANSWER_MS = 20_000
/** The bytes of a photo on weak Wi-Fi. */
const PHOTO_MS = 120_000
/** What did not go goes again after this. */
export const AGAIN_MS = 15_000
/** A photo that failed so many times in a row waits longer each time. The network that is back, a sign-in and the person's own press begin anew. */
export const photoPauseMs = (fails: number): number => Math.min(AGAIN_MS * 2 ** Math.max(0, fails - 1), 5 * 60_000)
/** So long without an answer it is said to wait. */
export const HANGS_MS = 5_000
/** A new version of the app would lose what is written nowhere: it waits, a day at most. */
export const KEEPS_VERSION_MS = 24 * 60 * 60_000

/** The client while the person of the press is still signed in: asked right before each request that changes something, behind the small read that goes first. */
export const whileHere = (api: ApiClient, still: () => boolean): ApiClient =>
  ({
    ...api,
    request: (...call: Parameters<ApiClient['request']>) => (still() ? api.request(...call) : Promise.reject(new Error('Its person is not signed in any more.'))),
  }) as ApiClient

const announced = z.object({ file: z.object({ id: z.string() }), upload: presignedSchema })
const completed = z.object({ file: z.object({ id: z.string() }) })

/** How far a photo got: tried again, it goes on from there. Its bytes are the heavy part, and on an own phone they are the person's money. */
export interface PhotoWay {
  readonly key: string
  announced?: z.infer<typeof announced>
  stored?: true
}

/**
 * A photo onto its record: announced (its size and SHA-256), its bytes PUT straight to the store, then confirmed. Each step's failure stops it, and so does
 * the end of its person's session (`still`): the next one confirms nobody else's photo. Announced again under its key it is the same file, never a second one.
 */
export async function bringPhoto(client: ApiClient, base: string, photo: { readonly file: Blob; readonly name: string; readonly contentType: string }, way: PhotoWay, still: () => boolean): Promise<TaskOutcome<{ readonly fileId: string }>> {
  const api = whileHere(client, still)
  const later = { ok: false, problem: { kind: 'unavailable' } } as const
  if (!way.announced) {
    const bytes = await photo.file.arrayBuffer()
    const first = await floorWrite(api, 'POST', base, {
      body: { originalName: photo.name, contentType: photo.contentType, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) },
      schema: announced,
      idempotencyKey: way.key,
      limitMs: ANSWER_MS,
    })
    if (!first.ok) return first
    way.announced = first.value
  }
  const { file: known, upload } = way.announced
  if (!still()) return later
  const remembered = way.stored === true
  if (!remembered) {
    try {
      await putToStore(upload, photo.file, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(PHOTO_MS) }))
      way.stored = true
    } catch (error) {
      // The store said no: the address was too old. The next try asks for a new one, under the same key.
      if (error instanceof StoreError) delete way.announced
      return later
    }
  }
  const done = await floorWrite(api, 'POST', `${base}/${seg(known.id)}/complete`, { schema: completed, limitMs: ANSWER_MS })
  // The bytes were sent on an earlier try, and the office does not find them: they go again. Sent a moment ago, its no is a no.
  if (!done.ok && done.problem.kind === 'conflict' && remembered) {
    delete way.stored
    return later
  }
  return done.ok ? { ok: true, value: { fileId: done.value.file.id } } : done
}
