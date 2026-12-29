import { isApiError, issuePath, namesAnotherAccount } from '../../../lib/api/errors'
// F-CP-160: a price the person cannot see (the API's B-CP-026 refusal) in the money wall's words.
import { BLIND_PRICE_KEY, isBlindPriceRefusal } from '../_shared/blind-price'

/**
 * The quotes screens' problems in their own words (apps/factory-web CLAUDE.md: never the API's message): a message key
 * of the `sales` catalogue per error kind, and whether the screen reads the record again (a 409: someone else moved it,
 * or its state no longer allows the change — COL-078: never overwritten).
 */

export function readProblem(error: unknown): string {
  if (!isApiError(error)) return 'problem.read.internal'
  switch (error.kind) {
    case 'signed_out':
    case 'forbidden':
    case 'not_found':
    case 'unavailable':
    case 'rate_limited':
    case 'contract':
      return `problem.read.${error.kind}`
    default:
      return 'problem.read.internal'
  }
}

export interface WriteProblem {
  key: string
  /** Read the record again (it changed meanwhile). */
  reload: boolean
}

export function writeProblem(error: unknown): WriteProblem {
  if (!isApiError(error)) return { key: 'problem.write.internal', reload: false }
  // F-CP-160: "It changes a price you cannot see: someone who sees prices does it." (nothing was changed; no read again).
  if (isBlindPriceRefusal(error)) return { key: BLIND_PRICE_KEY, reload: false }
  // gh-s1-quote (glitch hunt 12-07, D7): no order number series (`numbering/SALES_ORDER`) — the real reason and where to fix it.
  if (error.kind === 'conflict' && error.issues.some((issue) => issuePath(issue).startsWith('numbering'))) return { key: 'problem.write.noSeries', reload: false }
  // Their login shows no prices: nothing went, another contact gets it.
  if (error.issues.some((issue) => issuePath(issue) === 'refusal/NO_PRICES')) return { key: 'check.READS_NO_PRICES', reload: false }
  if (error.kind === 'conflict') {
    const moved = error.code === 'version_conflict' || error.issues.some((issue) => issuePath(issue).split(/[./]/).includes('version'))
    return { key: moved ? 'problem.write.moved' : 'problem.write.state', reload: true }
  }
  if (error.kind === 'step_up') return { key: 'problem.write.stepUp', reload: false }
  if (namesAnotherAccount(error)) return { key: 'problem.write.account', reload: false }
  // gh-s1-mail-links (glitch hunt D3): no sending address (mail off) is not "check what you typed" — say it, and what to do.
  if (error.kind === 'invalid' && error.issues.some((issue) => issuePath(issue).includes('identity'))) return { key: 'problem.write.noMail', reload: false }
  if (['signed_out', 'forbidden', 'not_found', 'invalid', 'rate_limited', 'unavailable'].includes(error.kind)) return { key: `problem.write.${error.kind}`, reload: error.kind === 'not_found' }
  return { key: 'problem.write.internal', reload: false }
}
