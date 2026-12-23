import { newIdempotencyKey, type ApiClient } from './api/client'
import { isApiError } from './api/errors'

/** How long it waits before it asks once more for a file that did not come. */
const ONCE_MORE = [800, 2500]
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
/** No answer, or the server was busy: worth asking again. A "no" stays a no. */
const mayCome = (error: unknown): boolean => !isApiError(error) || error.status === 0 || error.status >= 500

/**
 * Garment labels where no label printer can be added: the press counted them and answers which prints they are (`pdf`); this fetches them as ONE
 * file, every label on a page of its own size, and opens the browser's print window. The fetch counts nothing, so it is asked again by itself when
 * the connection broke. It throws when the file does not come at all. `true`: there was something to print.
 */
export async function printGarmentLabels(api: ApiClient, entryIds: readonly string[] | undefined, pauses: readonly number[] = ONCE_MORE): Promise<boolean> {
  if (!entryIds || entryIds.length === 0) return false
  for (let turn = 0; ; turn++) {
    try {
      await api.get('/auth/csrf')
      // A tablet or phone sends every write with a key. It counts nothing, so each turn has its own: the one before may still be on its way.
      const file = await api.bytes('/production/serials/labels/pdf', { method: 'POST', body: { entryIds }, idempotencyKey: newIdempotencyKey() })
      // The browser's part (it draws a PDF) comes with the first label: every call of the floor reaches this file, and none of them needs it.
      const { printPdf } = await import('./print-pdf')
      await printPdf(file)
      return true
    } catch (error) {
      const pause = pauses[turn]
      if (pause === undefined || !mayCome(error)) throw error
      await wait(pause)
    }
  }
}

/** The same, for a card with a press of its own for a file that did not come: what is still to be fetched, nothing when it came. */
export async function labelsNotCome(api: ApiClient, entryIds: readonly string[] | undefined): Promise<readonly string[]> {
  try {
    await printGarmentLabels(api, entryIds)
    return []
  } catch {
    return entryIds ?? []
  }
}
