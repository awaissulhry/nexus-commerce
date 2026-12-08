/**
 * The bulk sheet's two requests for one operation (they know the API's address and the keyed-command door; the cutting
 * into parts is `catalogueBulkPost.ts`):
 *
 *   - the save: `POST /api/products/bulk-save` with `startDrafts: false` (SAFE-2), through `sendCommand` with the request's
 *     id as its Idempotency-Key — the studio's `postBulkSave`, plus the one flag;
 *   - the count: `POST /api/products/bulk-save/reach` (SAFE-3) with the same body, nothing kept, WITHOUT an
 *     Idempotency-Key (the count must not use up the save's key, and may be asked again at any time).
 */
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, sendCommand } from '@/lib/command-key'
import { bulkAnswer, type BulkSavePost } from '@/design-system/grid/sheet/sheetOperation'

export const saveWithoutDrafts: BulkSavePost = async (operationId, units) => {
  const { response, body } = await sendCommand(new CommandKey(() => operationId), `${getBackendUrl()}/api/products/bulk-save`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operationId, startDrafts: false, units, source: 'bulk-operations' }),
  })
  return bulkAnswer(response.status, body, response.headers.get('Retry-After'))
}

export const countReach: BulkSavePost = async (operationId, units) => {
  const response = await fetch(`${getBackendUrl()}/api/products/bulk-save/reach`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operationId, startDrafts: false, units }),
  })
  const body: unknown = await response.json().catch(() => null)
  return bulkAnswer(response.status, body, response.headers.get('Retry-After'))
}
