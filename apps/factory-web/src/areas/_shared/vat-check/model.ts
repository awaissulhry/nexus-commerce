import { isApiError, issuePath } from '../../../lib/api/errors'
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
export function vatProblem(error: unknown, act: 'check' | 'invoice', locale: string): VatSaid {
  if (isApiError(error) && error.kind === 'forbidden') return { tone: 'danger', key: 'problem.right' }
  if (isApiError(error) && error.kind === 'conflict' && act === 'invoice') {
    const at = (code: string): boolean => error.issues.some((issue) => issuePath(issue).split(/[./]/).includes(code))
    if (at('SOFT_LOCKED')) return { tone: 'warning', key: 'problem.closed' }
    if (error.issues.some((issue) => issuePath(issue) === 'issueDate')) return { tone: 'danger', key: 'problem.closedForGood' }
    // What is missing is said as it is; only an answer without a reason says that something changed.
    const why = [...new Set(error.issues.flatMap((issue) => (locale === 'it' ? issue.words?.it : issue.words?.en) ?? issue.message ?? []))].join(' ')
    if (why !== '') return { tone: 'danger', key: 'problem.why', params: { why } }
  }
  if (isApiError(error) && error.kind === 'conflict') return { tone: 'danger', key: act === 'check' ? 'problem.setup' : 'problem.changed' }
  return { tone: 'danger', key: 'problem.failed' }
}

/** The month of today is closed: the press asks why it goes there all the same. */
export const asksReason = (said: VatSaid | null): boolean => said?.key === 'problem.closed'
export const reasonHeld = (reason: string | null): boolean => reason !== null && reason.trim().length < 3

/** Whether anything is to be said at all. */
export const vatAsks = (vat: Pick<OrderVat, 'words'> | null): boolean => vat?.words != null
