/** The eBay rules that set a rate or a bid, the switch of eBay, and their open questions; read while eBay is chosen in the bar "Where". */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAdsSync } from '../../_shared/adsBus'
import type { BidRuleRow } from './bidRulesModel'
import { ebayMarket, ebayRow, setsABid, type EbayProposal, type EbayRule, type EbayState } from '../../_rules/ebayRules'
import { fetchEbayRules } from '../../_rules/ruleApi'

export interface EbayRules { rows: BidRuleRow[]; asks: EbayProposal[]; error: string | null; reading: boolean; load: () => Promise<unknown> }
const NONE: EbayProposal[] = []

/** `markets`: the ones chosen in the bar, null for all. A question of another market is not counted and not listed. */
export function useEbayRules(on: boolean, markets: readonly string[] | null): EbayRules {
  const [read, setRead] = useState<{ rules: EbayRule[]; state: EbayState | null; asks: EbayProposal[] } | null>(null), [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => { try { setRead(await fetchEbayRules()); setError(null) } catch (e) { setError((e as Error).message) } }, [])
  useEffect(() => { if (on) void load() }, [on, load])
  useAdsSync(['ads.rule.changed', 'ads.suggestion.changed'], () => { void load() }, !on)
  const asks = useMemo(() => (!on || !read ? NONE : markets ? read.asks.filter((p) => { const m = ebayMarket(p.entityRef.marketplace); return !m || markets.includes(m) }) : read.asks), [on, read, markets])
  const rows = useMemo(() => {
    if (!on || !read) return []
    const n = new Map<string, number>()
    for (const p of asks) if (p.ruleId) n.set(p.ruleId, (n.get(p.ruleId) ?? 0) + 1)
    return read.rules.filter(setsABid).map((r) => ebayRow(r, n.get(r.id) ?? 0, read.state))
  }, [on, read, asks])
  return { rows, asks, error: on ? error : null, reading: on && !read && !error, load }
}
