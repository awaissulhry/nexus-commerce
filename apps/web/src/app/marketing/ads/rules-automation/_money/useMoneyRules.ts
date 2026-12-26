'use client'

/** The rules of a money page and what waits for a yes: two reads for the whole list, again every minute, and at once when something changed in another tab. */
import { useCallback, useMemo } from 'react'
import { useAdsSync } from '../_shared/adsBus'
import { oneWord } from '../bid/rules/bidRulesModel'
import { useRead } from '../dayparting/_data/api'
import { askLines, type AskCampaign, type Suggestion } from './asks'
import { linesOf, type ModeDraft, type MoneyKind, type MoneyRulesAnswer } from './rules'

const MOST = 1000
const NO_MODES: ModeDraft = {}
export function useMoneyRules(kind: MoneyKind, campaigns: ReadonlyMap<string, AskCampaign> | null) {
  const rules = useRead<MoneyRulesAnswer>(`money-pages/rules/${kind}`, { every: 60_000 }), waits = (rules.data?.rules ?? []).some((r) => r.waiting > 0)
  const asks = useRead<{ items: Suggestion[]; total: number }>(waits ? `suggestions?status=pending&family=${kind}&limit=${MOST}` : null)
  const lines = useMemo(() => (rules.data ? linesOf(kind, rules.data.rules.map(oneWord), NO_MODES) : null), [kind, rules.data])
  const waiting = useMemo(() => (!lines || !campaigns ? null : !waits ? [] : asks.data ? askLines(kind, asks.data.items, lines, campaigns) : null), [kind, lines, campaigns, waits, asks.data])
  const again = useCallback(async () => { await Promise.all([rules.again(), asks.again()]) }, [rules.again, asks.again])
  useAdsSync(['ads.rule.changed', 'ads.suggestion.changed'], again)
  return { lines, waiting, now: rules.data?.now ?? null, at: rules.at, error: rules.error, asksError: asks.error, cut: Math.max(0, (asks.data?.total ?? 0) - MOST), again }
}
export type MoneyRules = ReturnType<typeof useMoneyRules>
