import { isApiError } from '../../../lib/api/errors'
import type { OrderVat } from './api'

export interface VatSaid {
  readonly tone: 'success' | 'warning' | 'danger'
  readonly key: string
  readonly params?: Record<string, string>
}

/** What VIES said, in words: a valid number keeps VAT 0 (and a deposit then needs no invoice of its own). */
export const checkSaid = (result: 'VALID' | 'INVALID' | 'ERROR', waited: boolean): VatSaid =>
  result === 'VALID' ? { tone: 'success', key: waited ? 'said.validWaits' : 'said.valid' } : result === 'INVALID' ? { tone: 'danger', key: 'said.invalid' } : { tone: 'warning', key: 'said.noAnswer' }

/** Why a press did not go. A set-up that is missing (no VIES connection, no VAT number of ours) is said as that. */
export function vatProblem(error: unknown, act: 'check' | 'invoice'): VatSaid {
  if (isApiError(error) && error.kind === 'forbidden') return { tone: 'danger', key: 'problem.right' }
  if (isApiError(error) && error.kind === 'conflict') return { tone: 'danger', key: act === 'check' ? 'problem.setup' : 'problem.changed' }
  return { tone: 'danger', key: 'problem.failed' }
}

/** Whether anything is to be said at all. */
export const vatAsks = (vat: Pick<OrderVat, 'words'> | null): boolean => vat?.words != null
