import { monthClosed as stoppedByMonth } from '@nexus/factory-domain/invoicing/deposit-waits'
import { checkOf, fixLink, type FinanceAbilities, type Phrase } from '../../finance/_shared/model'
import type { DepositWait } from './api'

/** A problem in this app's words, and whether a day of the law is over. */
export interface WaitSaid {
  /** Everything that stops it (`finance` · check.*), each once; empty: nobody has tried yet. */
  readonly whys: readonly { readonly key: string; readonly params?: { readonly account: string } }[]
  /** The places that cure it (`finance-desk` · fix.*), in the same order, each once. */
  readonly cures: readonly { readonly href: string; readonly key: string }[]
  /** Under it (`invoice-waits`): it goes by itself, a person makes it, or whom to ask. */
  readonly next: 'byItself' | 'press' | 'ask'
  readonly late: boolean
}

/** A closed month has a sentence of its own: nothing is missing, a person says on which day it goes. */
export const monthClosed = (wait: Pick<DepositWait, 'problems'>): boolean => stoppedByMonth(wait.problems)

export function waitSaid(wait: DepositWait, to: { readonly prefix: string; readonly can: Pick<FinanceAbilities, 'viewParties' | 'manageCompanies'> }): WaitSaid {
  const checks = monthClosed(wait) ? [] : wait.problems.map((problem) => checkOf(problem.path === 'party/taxIdentity' ? { ...problem, code: '' } : problem))
  // One missing thing may be said by two checks (the address: by the record and by the invoice).
  const whys = [...new Map(checks.map((check) => [check.key, { key: check.key, ...(check.params ? { params: check.params } : {}) }])).values()]
  const cures = [...new Map(checks.flatMap((check) => fixLink(check.fix, { prefix: to.prefix, partyId: wait.party.id, companyId: wait.companyId, draft: null, can: to.can }) ?? []).map((cure) => [cure.href, cure])).values()]
  return {
    whys,
    cures,
    next: wait.byItself ? (cures.length > 0 ? 'byItself' : 'ask') : wait.mayMake ? 'press' : 'ask',
    late: wait.daysLeft < 0,
  }
}

/** The words of "until when" (`invoice-waits`). */
export const untilWords = (wait: Pick<DepositWait, 'daysLeft'>, day: string): Phrase => (wait.daysLeft < 0 ? { key: 'late', params: { day } } : wait.daysLeft === 0 ? { key: 'today', params: { day } } : { key: 'until', params: { day, count: wait.daysLeft } })
