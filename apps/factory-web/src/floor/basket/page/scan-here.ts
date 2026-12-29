import type { BasketOpen } from '../../scan/basket-open'
import { basketPath } from '../model'

/** What a scan does while a basket's page is open: this basket is read again, another one opens, and what is no basket is looked up. */
export type ScanHere = { readonly kind: 'again' } | { readonly kind: 'open'; readonly page: string; readonly code: string } | { readonly kind: 'lookUp' }
export const scanHere = (found: BasketOpen | null, code: string): ScanHere => (found === null ? { kind: 'lookUp' } : found.page === basketPath(code) ? { kind: 'again' } : { kind: 'open', page: found.page, code: found.code })
