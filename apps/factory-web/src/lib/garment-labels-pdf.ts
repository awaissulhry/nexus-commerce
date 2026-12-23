import type { ApiClient } from './api/client'
import { printPdf } from './print-pdf'

/**
 * Garment labels where no label printer can be added: the press counted them and answers which prints they are (`pdf`); this fetches them as ONE
 * file, every label on a page of its own size, and opens the browser's print window. It throws when the file does not come: the same press again
 * (the same key) counts nothing twice and brings the file. `true`: there was something to print.
 */
export async function printGarmentLabels(api: ApiClient, entryIds: readonly string[] | undefined): Promise<boolean> {
  if (!entryIds || entryIds.length === 0) return false
  await api.get('/auth/csrf')
  await printPdf(await api.bytes('/production/serials/labels/pdf', { method: 'POST', body: { entryIds } }))
  return true
}
