import { z } from 'zod'
import { SCAN_ID_KINDS } from '@nexus/factory-domain/numbering/kinds'
import type { ApiClient } from '../../lib/api/client'
import { newIdempotencyKey } from '../../lib/api/client'

/**
 * The queue's calls to the floor sync (apps/factory-api platform/floor-sync): send the queue, read the person's refused
 * actions, discard one. Each answer is checked against its shape. Every unsafe call first makes sure the CSRF
 * double-submit cookie exists, and carries a fresh Idempotency-Key.
 */

const refusal = z.object({ id: z.string().nullable(), code: z.string(), message: z.string(), fix: z.string(), final: z.boolean() })
const result = z.object({ type: z.string(), id: z.string() })
const block = z.object({ id: z.string(), kind: z.enum(SCAN_ID_KINDS), fromRef: z.number(), toRef: z.number(), highestUsedRef: z.number().nullable(), status: z.enum(['ACTIVE', 'CLOSED']) })

export const eventAnswer = z.object({
  clientEventId: z.string(),
  seq: z.number(),
  kind: z.string(),
  status: z.enum(['accepted', 'duplicate', 'refused', 'waiting']),
  serverTime: z.string().nullable(),
  result: result.nullable(),
  refusal: refusal.nullable(),
})

const syncAnswer = z.object({
  serverTime: z.string(),
  clock: z.object({ deviceSentAt: z.string(), skewSeconds: z.number(), off: z.boolean(), flagged: z.boolean() }).nullable(),
  events: z.array(eventAnswer),
  blocks: z.object({ scanTag: z.string(), blocks: z.array(block) }).nullable(),
})
export type SyncAnswer = z.infer<typeof syncAnswer>
const deviceReportAnswer = syncAnswer.pick({ serverTime: true, clock: true }).extend({ event: eventAnswer })

const summary = z.object({
  code: z.string().nullable().optional(),
  good: z.number().optional(),
  scrap: z.number().optional(),
  rework: z.number().optional(),
  quantity: z.number().optional(),
  sets: z.number().optional(),
  workOrderId: z.string().optional(),
  target: z.string().nullable().optional(),
})
export type Summary = z.infer<typeof summary>

const refusedRow = z.object({
  id: z.string(),
  clientEventId: z.string(),
  kind: z.string(),
  deviceSeq: z.number(),
  code: z.string(),
  message: z.string(),
  fix: z.string(),
  final: z.boolean(),
  summary,
  deviceTime: z.string().nullable(),
  serverTime: z.string(),
  status: z.enum(['OPEN', 'RESOLVED', 'DISCARDED']),
})
export type RefusedRow = z.infer<typeof refusedRow>

export const mineAnswer = z.object({
  serverTime: z.string(),
  lastRecordedAt: z.string().nullable(),
  subject: z.enum(['WORKER', 'STATION']),
  refused: z.array(refusedRow),
  othersRefused: z.number(),
})
export type MineAnswer = z.infer<typeof mineAnswer>

const csrf = (api: ApiClient) => api.get('/auth/csrf')

export interface SentEvent {
  readonly clientEventId: string
  readonly seq: number
  readonly kind: string
  readonly occurredAt: string
  readonly workerId: string
  readonly payload: Readonly<Record<string, unknown>>
}

/** Sends events of the queue; given up after `limitMs` (the answer of the office, or none: the same events are sent again under their ids). */
export async function sendQueue(api: ApiClient, body: { sentAt: string; events: readonly SentEvent[]; blocks?: readonly { kind: string; remaining: number }[] }, limitMs: number): Promise<SyncAnswer> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(new DOMException('The office did not answer in time.', 'TimeoutError')), limitMs)
  try {
    await api.get('/auth/csrf', { signal: limit.signal })
    return await api.post('/floor/sync', { body, idempotencyKey: newIdempotencyKey(), schema: syncAnswer, signal: limit.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** A call for a person hurt by the device alone (nobody is signed in, or the session ended): its own route takes only this. With the device's clock at the send, so the office puts a wrong clock right. */
export async function sendDeviceHurt(api: ApiClient, body: { readonly clientEventId: string; readonly occurredAt: string; readonly another?: boolean; readonly again?: boolean }, limitMs: number): Promise<{ readonly call: { readonly id: string } }> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(new DOMException('The office did not answer in time.', 'TimeoutError')), limitMs)
  try {
    await api.get('/auth/csrf', { signal: limit.signal })
    return await api.post('/production/calls/device/hurt', { body: { ...body, sentAt: new Date().toISOString() }, idempotencyKey: newIdempotencyKey(), schema: z.object({ call: z.object({ id: z.string() }) }), signal: limit.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** The report of an accident by the device alone (nobody is signed in): its own route takes only this. */
export async function sendDeviceReport(api: ApiClient, event: SentEvent, limitMs: number): Promise<Pick<SyncAnswer, 'serverTime' | 'clock'> & { readonly event: SyncAnswer['events'][number] }> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(new DOMException('The office did not answer in time.', 'TimeoutError')), limitMs)
  try {
    await api.get('/auth/csrf', { signal: limit.signal })
    return await api.post('/floor/sync/device', { body: { sentAt: new Date().toISOString(), event }, idempotencyKey: newIdempotencyKey(), schema: deviceReportAnswer, signal: limit.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** On the device's own open call: where the person is; or it was pressed by mistake. False: it did not go. */
export async function answerDeviceHurt(api: ApiClient, what: 'place' | 'mistake', body: { readonly callId: string; readonly departmentId?: string }): Promise<boolean> {
  try {
    await csrf(api)
    await api.post(`/production/calls/device/hurt/${what}`, { body, idempotencyKey: newIdempotencyKey(), schema: z.unknown() })
    return true
  } catch {
    return false
  }
}

export function fetchMine(api: ApiClient): Promise<MineAnswer> {
  return api.get('/floor/sync', { schema: mineAnswer })
}

export async function discardRefused(api: ApiClient, refusedId: string): Promise<RefusedRow> {
  await csrf(api)
  const answer = await api.post(`/floor/sync/refused/${encodeURIComponent(refusedId)}/discard`, { body: {}, idempotencyKey: newIdempotencyKey(), schema: z.object({ refused: refusedRow }) })
  return answer.refused
}
