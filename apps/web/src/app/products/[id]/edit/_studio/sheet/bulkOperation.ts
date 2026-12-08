/**
 * The product sheet's two senders: one row's `PATCH /api/products/bulk`, and one operation's
 * `POST /api/products/bulk-save`. The batching around them (`runBulkOperation`: one request per round, chunking, the
 * known-rollback retry) is the design system's `grid/sheet/sheetOperation.ts` since Bulk operations DS-2 (2026-12-08);
 * these stay here because they know the API's address and the keyed-command door.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, sendCommand } from '@/lib/command-key'
import { bulkAnswer, type BulkSavePost, type BulkSend } from '@/design-system/grid/sheet/sheetOperation'

/** The single-row path, unchanged: its own request with its own 30 s bound. */
export const directBulkSend: BulkSend = (body) => fetch(`${getBackendUrl()}/api/products/bulk`, {
  method: 'PATCH',
  signal: AbortSignal.timeout(30_000),
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/**
 * POST one operation. No client timeout on purpose: a 500-row save can take longer than one row's 30 s, and a slow
 * answer is still THE answer — the writer paints "still waiting" meanwhile instead of inventing a failure.
 * Through `sendCommand`, the one door for keyed commands: the operation's id is its Idempotency-Key, so a resend after
 * a lost connection replays the stored answer and never applies twice.
 * `source: 'studio'` (HIST-2b): the save says which page made it, for History › Edits' From column.
 */
export const postBulkSave: BulkSavePost = async (operationId, units) => {
  const { response, body } = await sendCommand(new CommandKey(() => operationId), `${getBackendUrl()}/api/products/bulk-save`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operationId, units, source: 'studio' }),
  })
  return bulkAnswer(response.status, body, response.headers.get('Retry-After'))
}
