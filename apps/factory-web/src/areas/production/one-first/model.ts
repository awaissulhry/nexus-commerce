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

/**
 * Why the server did not do it, in its own words: what the law, the money, the set-up or a hold stops, a rule of the order, a number that does
 * not fit. `NEWER`: somebody changed the order in between and it says nothing more. null: another error (the page's own words).
 */
export const NEWER = 'NEWER'
export function stopsSaid(error: unknown, locale: string): readonly string[] | null {
  return said(error, locale, () => true)
}
/** Only what this part of the server says by its code (`problem/…`, `refusal/…`); null: another refusal, for the page's own words. */
export function refusalSaid(error: unknown, locale: string): readonly string[] | null {
  const words = said(error, locale, (path) => /^(problem|refusal)\//.test(path))
  return words?.includes(NEWER) ? null : words
}
function said(error: unknown, locale: string, mine: (path: string) => boolean): readonly string[] | null {
  if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 400)) return null
  const words = [...new Set(error.issues.filter((issue) => mine(issuePath(issue))).map((issue) => (locale === 'it' ? issue.words?.it : issue.words?.en) ?? issue.message ?? ''))].filter(Boolean)
  return words.length > 0 ? words : error.status === 409 ? [NEWER] : null
}
