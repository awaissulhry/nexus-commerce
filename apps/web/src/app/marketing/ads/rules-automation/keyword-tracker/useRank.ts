'use client'

/**
 * What the page Rank & share reads: the week of one market and the twelve weeks beside it, both once, for the two lists of
 * searches; the rules and the numbers above them when their list is open. A list is a choice of rows, so another list, another
 * chip or the brand words cost no read. The numbers come once a week, so nothing is read again by itself; a bid that changed is.
 */
import { useCallback, useMemo } from 'react'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useOne, type One } from '../_searches/useOne'
import { useAdsSync } from '../_shared/adsBus'
import { rowsOf, type Row } from './rank'
import { readRuleNumbers, readShare, readWeeks, type Asked, type Scope } from './rankApi'
import type { RulesNumbers, ShareAnswer, WeeksAnswer } from './rankTypes'

export interface Rank { share: One<ShareAnswer>; weeks: One<WeeksAnswer>; numbers: One<RulesNumbers>; rows: Row[] | null; error: string | null; reading: boolean; at: number | null; load: () => Promise<void> }
export function useRank({ on, market, week, adDays, scope, rules, block, paused }: { on: boolean; market: string; week: string | null; adDays: string; scope: Scope; /** The list of rules is open. */ rules: boolean; block: string | null; paused: boolean }): Rank {
  const asked: Asked = { market, week, ...scope }, key = JSON.stringify(asked)
  const share = useOne(on, `${key}|${adDays}`, () => readShare(asked, adDays)), weeks = useOne(on, key, () => readWeeks(asked)), numbers = useOne(rules, 'rules', readRuleNumbers)
  const load = useCallback(async () => { await Promise.all([share.load(), weeks.load(), numbers.load()]) }, [share.load, weeks.load, numbers.load])
  useAdsSync(['ads.rule.changed', 'ads.bid.changed'], () => { void load() }, paused || !on)
  // A search without an ad cost has no line in the answer: that is 0 only for who may see it.
  const money = usePermission(FIELDS.financialsAdspendView), rows = useMemo(() => (share.a && weeks.a ? rowsOf(share.a, weeks.a, block, [], money) : null), [share.a, weeks.a, block, money])
  return { share, weeks, numbers, rows, error: share.error ?? weeks.error, reading: share.reading || weeks.reading, at: share.at, load }
}
