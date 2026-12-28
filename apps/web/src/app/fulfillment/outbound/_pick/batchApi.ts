'use client'

/**
 * Outbound › Pick lists — the ONE place the web names `/api/fulfillment/pick-batches`. Reads (the list, the Batches tab's
 * count, one batch) are plain paths; the keyed writes (create, Mark picked, take out, cancel) go through sendCommand with
 * the caller's key slot (the API honours an Idempotency-Key on these POSTs). `src/lib/command-key.vitest.test.ts` walks
 * the web for those routes and holds every file that spells them to sendCommand: this file does, so each route is
 * written in full here, and no other file spells it.
 *
 * A keyed write whose outcome is unknown (no answer, 502/503/504, a bare 500) keeps its key (sendCommand) AND the body it
 * sent: the API refuses a key with a different body (422), and the body holds the batch's version, which a re-read moves
 * on. So pressing again resends the very same request, and the API answers it once.
 *
 * The picker read (`GET …/pickers`) answers the active members of the business by name; `usePickerRead` holds it for
 * New batch and the batch's own view (reading · ready · failed, with Try again and the short list).
 *
 * PATCH (picker, mode, notes, Start picking) is not keyed by the API: it carries the version it read, and a second press after
 * a lost answer is refused as stale (409), never applied twice.
 */
import { useCallback, useEffect, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { sendCommand, type CommandKey, type CommandResponse } from '@/lib/command-key'
import type { PickBatchMode } from '@nexus/shared/pick-batch'
import type { CreateAnswerBody, CreateBatchBody } from './batchModel'
import { pickerReadOutcome, type PickerRead } from './batchDetailModel'

const BATCHES = '/api/fulfillment/pick-batches'

/** The list read path (`GET …?status=&limit=&cursor=`), without the backend's origin. */
export function batchListPath(query: string): string {
  return query ? `${BATCHES}?${query}` : BATCHES
}

/** One batch, its pile and its shipments order by order (`GET …/:id`), without the backend's origin. */
export function batchPath(id: string): string {
  return `${BATCHES}/${encodeURIComponent(id)}`
}

/** The people a batch can be given to (`GET …/pickers`), without the backend's origin. */
export const PICKERS_PATH = `${BATCHES}/pickers`

/** Read the pickers once: the answer as `pickerReadOutcome` reads it (no answer = failed). */
export async function readPickers(signal?: AbortSignal): Promise<PickerRead> {
  try {
    const res = await fetch(`${getBackendUrl()}${PICKERS_PATH}`, { cache: 'no-store', signal })
    return pickerReadOutcome({ ok: res.ok, status: res.status, body: await res.json().catch(() => null) })
  } catch {
    return pickerReadOutcome(null)
  }
}

/**
 * The picker read while `active` (New batch open, the batch's view shown): read when it turns on and on Try again. A
 * read that was ready stays shown while Try again runs; the short list stays chosen across a failed Try again.
 */
export function usePickerRead(active: boolean): { read: PickerRead; retry: () => void; chooseShortList: () => void } {
  const [read, setRead] = useState<PickerRead>({ kind: 'reading' })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    setRead((r) => (r.kind === 'ready' ? r : { kind: 'reading' }))
    void readPickers(controller.signal).then((next) => {
      if (controller.signal.aborted) return
      setRead((r) => (next.kind === 'failed' && r.kind === 'failed' && r.shortList ? { ...next, shortList: true } : next))
    })
    return () => controller.abort()
  }, [active, tick])
  const retry = useCallback(() => setTick((n) => n + 1), [])
  const chooseShortList = useCallback(() => setRead((r) => (r.kind === 'failed' ? { ...r, shortList: true } : r)), [])
  return { read, retry, chooseShortList }
}

/** New batch: `POST /api/fulfillment/pick-batches`, keyed. */
export function createPickBatch(slot: CommandKey, body: CreateBatchBody): Promise<CommandResponse<CreateAnswerBody>> {
  return sendCommand<CreateAnswerBody>(slot, `${getBackendUrl()}${BATCHES}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// The body each slot sent while its outcome is unknown (see the file comment). The callers name a slot with the batch
// version (batchDetailModel.batchIntent), so a kept body never meets a newer version: that is a new slot and a new key.
const unsettled = new WeakMap<CommandKey, string>()

/** A keyed POST that resends its first body for as long as its key is kept. */
async function keyedPost<T>(slot: CommandKey, url: string, body: unknown): Promise<CommandResponse<T>> {
  const sent = (slot.pending !== null ? unsettled.get(slot) : undefined) ?? JSON.stringify(body)
  unsettled.set(slot, sent)
  try {
    return await sendCommand<T>(slot, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sent })
  } finally {
    // Settled (any answer that lets the key go): the next press is a new request with what is on screen then.
    if (slot.pending === null) unsettled.delete(slot)
  }
}

const id = (batchId: string) => encodeURIComponent(batchId)

/** Mark batch picked: `POST …/:id/picked { version, along }`, keyed. `along`: shipments whose order waits for a person first, and that the person takes along. */
export function markBatchPicked<T>(slot: CommandKey, batchId: string, version: number, along: readonly string[] = []): Promise<CommandResponse<T>> {
  return keyedPost<T>(slot, `${getBackendUrl()}/api/fulfillment/pick-batches/${id(batchId)}/picked`, { version, ...(along.length ? { along } : {}) })
}

/** Take shipments out (they go back to To pick): `POST …/:id/remove { shipmentIds, version }`, keyed. */
export function removeFromBatch<T>(slot: CommandKey, batchId: string, shipmentIds: readonly string[], version: number): Promise<CommandResponse<T>> {
  return keyedPost<T>(slot, `${getBackendUrl()}/api/fulfillment/pick-batches/${id(batchId)}/remove`, { shipmentIds, version })
}

/** Cancel the batch (its unpicked shipments go back to To pick): `POST …/:id/cancel { version }`, keyed. */
export function cancelBatch<T>(slot: CommandKey, batchId: string, version: number): Promise<CommandResponse<T>> {
  return keyedPost<T>(slot, `${getBackendUrl()}/api/fulfillment/pick-batches/${id(batchId)}/cancel`, { version })
}

export interface BatchPatch { version: number; assignedToUserId?: string | null; mode?: PickBatchMode; notes?: string; status?: 'PICKING' }

/** Picker, mode, notes ('' clears them) or Start picking: `PATCH …/:id { version, … }` (409 when someone else saved the batch first). */
export async function patchBatch<T>(batchId: string, body: BatchPatch): Promise<{ response: Response; body: T | null }> {
  const response = await fetch(`${getBackendUrl()}${batchPath(batchId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { response, body: (await response.json().catch(() => null)) as T | null }
}
