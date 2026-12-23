import { newId } from '@nexus/factory-domain/core/ids'

/** A test's own call as one person at a tablet: it expects `status` itself and gives the answer's body. It sends no Idempotency-Key (a tick's own id is its key). */
export type Send = (method: 'GET' | 'POST', url: string, payload: unknown, status: number) => Promise<unknown>

interface Shown {
  readonly operation: { readonly id: string }
  readonly look: readonly { readonly code: string; readonly done: boolean; readonly points: readonly string[] }[] | null
}

/**
 * Somebody at Quality has the garments of a basket in the hands and finds every point good: what "All good" on the ticket's page sends. A Done at the
 * quality step waits for that (scans/hooks/checklist.ts). It reads the ticket as the person does, wherever the basket stands: one that shows nothing to
 * look at fails the test. `operationId`: the step, on a tablet that has no station to say it.
 */
export async function lookedAndGood(send: Send, bundleId: string, operationId?: string): Promise<void> {
  const { operation, look } = (await send('GET', `/production/checklists/state?bundleId=${bundleId}${operationId ? `&workOrderOperationId=${operationId}` : ''}`, undefined, 200)) as Shown
  if (!look) throw new Error(`The ticket of basket ${bundleId} shows no points to look at.`)
  for (const tile of look.filter((one) => !one.done)) {
    await send('POST', '/production/checklists/tick', { clientEventId: `look-${newId()}`, bundleId, workOrderOperationId: operation.id, stepCode: tile.code, points: tile.points }, 201)
  }
}
