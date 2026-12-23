import { newId } from '@nexus/factory-domain/core/ids'

/** A test's own call as one person at a tablet: it expects `status` itself and gives the answer's body. */
export type Send = (method: 'GET' | 'POST', url: string, payload: unknown, status: number) => Promise<unknown>

interface Quality {
  readonly operationId: string
  readonly steps: readonly { readonly code: string; readonly done: boolean; readonly points: readonly { readonly code: string }[] }[]
}

/**
 * Somebody at Quality has the garments of a basket in the hands and finds every point good: what "All good" on the basket's page sends. A Done at the
 * quality step waits for that (scans/hooks/checklist.ts). It reads the page as the person does: a basket with nothing to look at there fails the test.
 */
export async function lookedAndGood(send: Send, bundleId: string): Promise<void> {
  const { quality } = (await send('GET', `/production/baskets/${bundleId}`, undefined, 200)) as { quality: Quality | null }
  if (!quality) throw new Error(`The page of basket ${bundleId} shows no points to look at.`)
  for (const step of quality.steps.filter((one) => !one.done)) {
    await send('POST', '/production/checklists/tick', { clientEventId: `look-${newId()}`, bundleId, workOrderOperationId: quality.operationId, stepCode: step.code, points: step.points.map((point) => point.code) }, 201)
  }
}
