/** The one door of product facts for the pages of Products and Listings. When nothing could be saved the door throws; here its reasons come back like those of a part. */
import { ProductBulkError } from '../../lib/product-bulk-error.js'
import { applyProductBulkEdits } from '../products/bulk-edit.service.js'

export interface EditProblem { id?: string; field?: string; error: string }
export async function saveEdits(...args: Parameters<typeof applyProductBulkEdits>): Promise<{ errors: EditProblem[] }> {
  try { const answer = await applyProductBulkEdits(...args); return { errors: (answer.errors ?? []) as EditProblem[] } } catch (error) {
    if (!(error instanceof ProductBulkError) || error.statusCode >= 500) throw error
    const details = error.details as { errors?: EditProblem[]; error?: string } | undefined
    return { errors: details?.errors?.length ? details.errors : [{ error: details?.error ?? error.message }] }
  }
}
