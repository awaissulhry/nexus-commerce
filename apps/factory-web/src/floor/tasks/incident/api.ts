import { z } from 'zod'
import { INCIDENT_KINDS } from '@nexus/factory-domain/safety/incidents/rules'
import type { ApiClient } from '../../../lib/api/client'
import { presignedSchema } from '../../../record-panels/api'
import { putToStore, sha256Hex, StoreError } from '../../../record-panels/store'
import { contentTypeOf } from '../machine/api'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../shared/task-api'
import type { ReportBody } from './model'

/**
 * Report an incident's calls (B-W2b-137 on the merged API of B-W2b-125, apps/factory-api modules/safety/incidents; floor.work at
 * the tablet's site, anyone at the station, as a help call):
 *
 *   GET  /safety/floor/incidents/start                 112, the site's first aiders in force (names, as the notice board), "here"
 *                                                      = this tablet's station with its machines, the site's areas, and the kinds
 *                                                      that may go without a name
 *   POST /safety/floor/incidents                       the report WITHOUT a name, online only (a named one is the tablet queue's
 *                                                      `safety.incident.report`: saved here first; see Incident.tsx)
 *   GET  /safety/floor/incidents/:id                   "Seen by safety at …" for this tablet's report (7 days), or one without a
 *                                                      name by its id
 *   POST /safety/floor/incidents/:id/photos (+ complete)  a photo: announced with its size and SHA-256, PUT to the store, then
 *                                                      confirmed (≤ 4, within 30 minutes; OFFICE only: the tablet cannot read it
 *                                                      back)
 *
 * Each answer is checked against the fields the screen reads. No money; no injury detail; first aiders by name as the site's
 * notice board names them.
 */

const ref = z.object({ id: z.string(), code: z.string(), name: z.string() })

const startSchema = z.object({
  emergency: z.object({ number: z.string(), firstAiders: z.array(z.object({ name: z.string(), shift: z.string().nullable() })) }),
  here: z.object({ station: ref, machines: z.array(z.object({ id: z.string(), assetNumber: z.string() })) }).nullable(),
  areas: z.array(ref),
  /** The people of the site (kept for this visit only); empty where the site keeps no names. */
  colleagues: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  anonymousKinds: z.array(z.enum(INCIDENT_KINDS)),
})
export type IncidentStart = z.infer<typeof startSchema>

export const readStart = (api: ApiClient): Promise<TaskOutcome<IncidentStart>> => floorRead(api, '/safety/floor/incidents/start', { schema: startSchema })

const reportAnswer = z.object({
  incident: z.object({ id: z.string(), number: z.string(), kind: z.enum(INCIDENT_KINDS), status: z.literal('OPEN'), anonymous: z.boolean(), version: z.number() }),
  replayed: z.boolean(),
})
export type ReportAnswer = z.infer<typeof reportAnswer>

/** A request that hangs is given up after this, and goes again under the same key. */
const ANSWER_MS = 20_000
/** The bytes of a photo on weak Wi-Fi. */
const PHOTO_MS = 120_000

/** The client while the person of the press is still signed in: asked right before each request that changes something, behind the small read that goes first. */
const whileHere = (api: ApiClient, still: () => boolean): ApiClient => ({
  ...api,
  request: (...call: Parameters<ApiClient['request']>) => (still() ? api.request(...call) : Promise.reject(new Error('Its person is not signed in any more.'))),
}) as ApiClient

/**
 * The report without a name, online only. `key`: kept while no answer came (unsent.ts; a resend with the same key and the
 * same body is answered from the first receipt: one report).
 */
export const sendWithoutName = (api: ApiClient, body: ReportBody, key: string, still: () => boolean): Promise<TaskOutcome<ReportAnswer>> =>
  floorWrite(whileHere(api, still), 'POST', '/safety/floor/incidents', { body, schema: reportAnswer, idempotencyKey: key, limitMs: ANSWER_MS })

const reportState = z.object({ incident: z.object({ id: z.string(), number: z.string(), kind: z.enum(INCIDENT_KINDS), seenAt: z.string().nullable(), closed: z.boolean() }) })
export type ReportState = z.infer<typeof reportState>['incident']

/** "Seen by safety": this tablet's report as the office has it (its number, when safety saw it). */
export async function readReport(api: ApiClient, incidentId: string): Promise<TaskOutcome<ReportState>> {
  const answer = await floorRead(api, `/safety/floor/incidents/${seg(incidentId)}`, { schema: reportState })
  return answer.ok ? { ok: true, value: answer.value.incident } : answer
}

const announced = z.object({ file: z.object({ id: z.string() }), upload: presignedSchema })
const completed = z.object({ file: z.object({ id: z.string() }) })

/** How far a photo got: tried again, it goes on from there. Announced twice under two keys it would count twice, and four are the most. */
export interface PhotoWay {
  readonly key: string
  announced?: z.infer<typeof announced>
  stored?: true
}

/**
 * A photo onto the report: announced, its bytes PUT straight to the store, then confirmed. Each step's failure stops it, and so
 * does the end of its person's session (`still`): the next one confirms nobody else's photo.
 */
export async function uploadPhoto(client: ApiClient, incidentId: string, file: Blob, name: string, way: PhotoWay, still: () => boolean): Promise<TaskOutcome<{ readonly fileId: string }>> {
  const api = whileHere(client, still)
  const later = { ok: false, problem: { kind: 'unavailable' } } as const
  const base = `/safety/floor/incidents/${seg(incidentId)}/photos`
  if (!way.announced) {
    const bytes = await file.arrayBuffer()
    const first = await floorWrite(api, 'POST', base, {
      body: { originalName: name, contentType: contentTypeOf(file, 'image/jpeg'), sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) },
      schema: announced,
      idempotencyKey: way.key,
      limitMs: ANSWER_MS,
    })
    if (!first.ok) return first
    way.announced = first.value
  }
  const { file: known, upload } = way.announced
  if (!still()) return later
  if (!way.stored) {
    try {
      await putToStore(upload, file, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(PHOTO_MS) }))
      way.stored = true
    } catch (error) {
      // The store said no: the address was too old. The next try asks for a new one, under the same key.
      if (error instanceof StoreError) delete way.announced
      return later
    }
  }
  const done = await floorWrite(api, 'POST', `${base}/${seg(known.id)}/complete`, { schema: completed, limitMs: ANSWER_MS })
  // The office did not find the bytes: they go again.
  if (!done.ok && done.problem.kind === 'conflict') delete way.stored
  return done.ok ? { ok: true, value: { fileId: done.value.file.id } } : done
}
