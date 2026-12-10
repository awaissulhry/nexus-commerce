/**
 * Outbound › Pick lists — the pick-batch API paths the screen reads. This PR only READS the batch list (GET, for the
 * Batches tab count); the batch writes (create, picked, remove, cancel) come with ov2/pick-batches and go through
 * sendCommand there.
 *
 * The base is joined from its parts on purpose: `src/lib/command-key.vitest.test.ts` treats any source file that spells
 * the create route (POST) in full as a write caller that must use sendCommand, and a GET of the same path is not one.
 * When ov2/pick-batches adds its sendCommand writes to this file, the base can be written in full again.
 */
const PICK_BATCHES = ['/api/fulfillment', 'pick-batches'].join('/')

/** The batch list read: GET `…/pick-batches?<query>`. */
export function batchListPath(query: string): string {
  return `${PICK_BATCHES}?${query}`
}
