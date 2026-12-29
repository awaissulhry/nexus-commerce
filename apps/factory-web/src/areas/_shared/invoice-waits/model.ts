import { monthClosed as stoppedByMonth } from '@nexus/factory-domain/invoicing/deposit-waits'
import { checkOf, fixLink, type FinanceAbilities, type Phrase } from '../../finance/_shared/model'
import type { DepositWait } from './api'

/** A problem in this app's words, and whether a day of the law is over. */
export interface WaitSaid {
  /** What stops it (`finance` · check.*); null: nobody has tried yet. */
  readonly why: { readonly key: string; readonly params?: { readonly account: string } } | null
  /** More than one thing is missing: the rest shows when the first is right. */
  readonly more: number
  /** The one place that cures it (`finance-desk` · fix.*). */
  readonly cure: { readonly href: string; readonly key: string } | null
  /** Under it (`invoice-waits`): it goes by itself, a person makes it, or whom to ask. */
  readonly next: 'byItself' | 'press' | 'ask'
  readonly late: boolean
}

/** A closed month has a sentence of its own: nothing is missing, a person says on which day it goes. */
export const monthClosed = (wait: Pick<DepositWait, 'problems'>): boolean => stoppedByMonth(wait.problems)

export function waitSaid(wait: DepositWait, to: { readonly prefix: string; readonly can: Pick<FinanceAbilities, 'viewParties' | 'manageCompanies'> }): WaitSaid {
  const first = wait.problems[0]
  const check = first && !monthClosed(wait) ? checkOf(first.path === 'party/taxIdentity' ? { ...first, code: '' } : first) : null
  const cure = check ? fixLink(check.fix, { prefix: to.prefix, partyId: wait.party.id, companyId: wait.companyId, draft: null, can: to.can }) : null
  return {
    why: check ? { key: check.key, ...(check.params ? { params: check.params } : {}) } : null,
    // A closed month is said twice (that it is closed, and on which day): it is one thing.
    more: monthClosed(wait) ? wait.problems.filter((problem) => !stoppedByMonth([problem])).length : Math.max(0, wait.problems.length - 1),
    cure,
    next: wait.byItself ? (cure ? 'byItself' : 'ask') : wait.mayMake ? 'press' : 'ask',
    late: wait.daysLeft < 0,
  }
}

/** The words of "until when" (`invoice-waits`). */
export const untilWords = (wait: Pick<DepositWait, 'daysLeft'>, day: string): Phrase => (wait.daysLeft < 0 ? { key: 'late', params: { day } } : wait.daysLeft === 0 ? { key: 'today', params: { day } } : { key: 'until', params: { day, count: wait.daysLeft } })
