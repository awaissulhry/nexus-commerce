import { ApiError, issuePath } from '../../../lib/api/errors'
import type { OneFirst } from './api'

/** "Make one first" without React or the network. */
export const ONE_FIRST_NS = 'production-one-first'

export interface Pick {
  readonly salesOrderLineId: string
  readonly size: string
}
/** What stands picked when the window opens: the first line, in its middle size (the one a sample is usually made in). */
export function firstPick(offer: Pick2): Pick | null {
  const line = offer.lines.find((one) => one.sizes.length > 0)
  const size = line?.sizes[Math.floor((line.sizes.length - 1) / 2)]
  return line && size ? { salesOrderLineId: line.salesOrderLineId, size: size.size } : null
}
type Pick2 = { readonly lines: OneFirst['lines'] }

/** The pieces that stay to be made after this one. */
export const restOf = (offer: { readonly open: number }): number => Math.max(0, offer.open - 1)

/** Why the server did not start it, in its own words: what the law, the money, the set-up or a hold stops (`problem/<CODE>`, `refusal/<CODE>`); null: another error. */
export function stopsSaid(error: unknown, locale: string): readonly string[] | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const issues = error.issues.filter((issue) => /^(problem|refusal)\//.test(issuePath(issue)))
  if (issues.length === 0) return null
  return [...new Set(issues.map((issue) => (locale === 'it' ? issue.words?.it : issue.words?.en) ?? issue.message ?? ''))].filter(Boolean)
}
