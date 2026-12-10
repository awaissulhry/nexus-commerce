/**
 * Outbound › Pick lists — the ONE place the web names `/api/fulfillment/pick-batches`. Reads (the list, the Batches tab's
 * count) are plain paths; every write goes through sendCommand with the caller's key slot (the API honours an
 * Idempotency-Key on these routes). `src/lib/command-key.vitest.test.ts` walks the web for the route and holds every
 * file that spells it to sendCommand: this file does, so the base is written in full, and no other file spells it.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { sendCommand, type CommandKey, type CommandResponse } from '@/lib/command-key'
import type { CreateAnswerBody, CreateBatchBody } from './batchModel'

const BATCHES = '/api/fulfillment/pick-batches'

/** The list read path (`GET …?status=&limit=&cursor=`), without the backend's origin. */
export function batchListPath(query: string): string {
  return query ? `${BATCHES}?${query}` : BATCHES
}

/** New batch: `POST /api/fulfillment/pick-batches`, keyed. */
export function createPickBatch(slot: CommandKey, body: CreateBatchBody): Promise<CommandResponse<CreateAnswerBody>> {
  return sendCommand<CreateAnswerBody>(slot, `${getBackendUrl()}${BATCHES}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
