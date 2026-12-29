import type { ApiClient } from '../../../lib/api/client'
import type { Presigned } from '../../../record-panels/api'
import { putToStore } from '../../../record-panels/store'

/** What goes by itself, whatever page is open: a report of an accident and its photos (incident/unsent.ts), the photos of a return (returns-in/waiting-photos.ts). */

/** A request that hangs is given up after this, and goes again under the same key. */
export const ANSWER_MS = 20_000
/** The bytes of a photo on weak Wi-Fi. */
const PHOTO_MS = 120_000
/** What did not go goes again after this. */
export const AGAIN_MS = 15_000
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

/** The bytes to the store, given up when they hang. */
export const putPhoto = (upload: Presigned, bytes: Blob | ArrayBuffer): Promise<void> => putToStore(upload, bytes, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(PHOTO_MS) }))
