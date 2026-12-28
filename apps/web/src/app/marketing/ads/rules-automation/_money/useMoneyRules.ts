'use client'

/** The rules of a money page and what waits for a yes: two reads for the whole list, again every minute, and at once when something changed in another tab. */
import { useCallback, useMemo } from 'react'
import { useAdsSync } from '../_shared/adsBus'
import type { AskLine } from '../_rules/asks'
import type { Waiting } from '../_rules/useWaiting'
import { call, useRead } from '../dayparting/_data/api'
import { askLines, type AskCampaign, type Suggestion } from './asks'
import { rowsOf, type MoneyKind, type MoneyRow, type MoneyRulesAnswer } from './rules'

const MOST = 1000, NOBODY: ReadonlyMap<string, AskCampaign> = new Map()
export function useMoneyRules(kind: MoneyKind, campaigns: ReadonlyMap<string, AskCampaign> | null) {
  const path = `money-pages/rules/${kind}`, rules = useRead<MoneyRulesAnswer>(path, { every: 60_000 }), waits = (rules.data?.rules ?? []).some((r) => r.waiting > 0)
  const asks = useRead<{ items: Suggestion[]; total: number }>(waits ? `suggestions?status=pending&family=${kind}&limit=${MOST}` : null)
  const rows = useMemo(() => (rules.data ? rowsOf(kind, rules.data.rules, campaigns ?? NOBODY) : null), [kind, rules.data, campaigns])
  const waiting = useMemo(() => (!rows || !campaigns ? null : !waits ? [] : asks.data ? askLines(kind, asks.data.items, rows, campaigns) : null), [kind, rows, campaigns, waits, asks.data])
  const again = useCallback(async () => { await Promise.all([rules.again(), asks.again()]) }, [rules.again, asks.again])
  useAdsSync(['ads.rule.changed', 'ads.suggestion.changed'], again)
  /** Read once more before a new mode is saved: somebody else may have changed a rule. */
  const fresh = useCallback(async (): Promise<{ rules: MoneyRow[] } | null> => { const r = await call<MoneyRulesAnswer>('GET', path); return r.ok && r.body ? { rules: rowsOf(kind, r.body.rules, NOBODY) } : null }, [kind, path])
  const more = Math.max(0, (asks.data?.total ?? 0) - MOST)
  /** What waits, for a window that shows these lines of it. */
  const window = useCallback((lines: AskLine[] | null): Waiting => ({ lines, error: lines ? null : asks.error, cut: more ? `Only the newest ${MOST.toLocaleString('en-GB')} questions of all rules are read. Answer some, then the older ones come.` : null, again: () => void again() }), [asks.error, more, again])
  return { rows, waiting, now: rules.data?.now ?? null, at: rules.at, error: rules.error, again, fresh, window }
}
export type MoneyRules = ReturnType<typeof useMoneyRules>
