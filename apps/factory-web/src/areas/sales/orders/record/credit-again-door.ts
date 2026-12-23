import { creditDoorsOf, type CreditState } from './overview/where'

/**
 * `?credit=again` on an order's page: the window that checks its credit again is open on arrival, once, and the word leaves the address (a reload
 * or Back never opens it again). Today's "Ask again…" comes this way: who asked for a yes on the credit asks it again there.
 *
 *   open   the page's own "Check credit again" is live for this person
 *   drop   anything else (the credit holds nothing any more, no right, not read): the page only, no window and no error
 *   null   not asked, or still reading
 */
export const CREDIT_TERM = 'credit'

export function creditAgainDoorOf(asked: string | null, read: { /** The order and what it waits for are read. */ readonly settled: boolean; readonly credit: CreditState | null }): 'open' | 'drop' | null {
  if (asked === null) return null
  if (asked !== 'again') return 'drop'
  const { credit, settled } = read
  if (!credit) return settled ? 'drop' : null
  if (!credit.view) return 'drop'
  if (!credit.record || (!credit.record.value && !credit.record.problem)) return null
  return creditDoorsOf(credit, null).some((door) => door.kind === 'creditCheck' && door.held === null) ? 'open' : 'drop'
}

/** The address without the word; every other term and the hash kept as they are. */
export function withoutCreditTerm(href: string): string {
  const url = new URL(href, 'http://local')
  url.searchParams.delete(CREDIT_TERM)
  return `${url.pathname}${url.search}${url.hash}`
}
