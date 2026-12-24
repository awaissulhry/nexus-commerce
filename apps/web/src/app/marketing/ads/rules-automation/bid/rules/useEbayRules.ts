/** The eBay rules that set a rate or a bid, the switch of eBay, and their open questions; read while eBay is chosen in the bar "Where". */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAdsSync } from '../../_shared/adsBus'
import type { BidRuleRow } from './bidRulesModel'
import { ebayRow, setsABid, type EbayProposal, type EbayRule, type EbayState } from './ebayRules'
import { fetchEbayRules } from './ruleApi'

export interface EbayRules { rows: BidRuleRow[]; asks: EbayProposal[]; error: string | null; reading: boolean; load: () => Promise<unknown> }
const NONE: EbayProposal[] = []

export function useEbayRules(on: boolean): EbayRules {
  const [read, setRead] = useState<{ rules: EbayRule[]; state: EbayState | null; asks: EbayProposal[] } | null>(null), [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => { try { setRead(await fetchEbayRules()); setError(null) } catch (e) { setError((e as Error).message) } }, [])
  useEffect(() => { if (on) void load() }, [on, load])
  useAdsSync(['ads.rule.changed', 'ads.suggestion.changed'], () => { void load() }, !on)
  const rows = useMemo(() => {
    if (!on || !read) return []
    const n = new Map<string, number>()
    for (const p of read.asks) if (p.ruleId) n.set(p.ruleId, (n.get(p.ruleId) ?? 0) + 1)
    return read.rules.filter(setsABid).map((r) => ebayRow(r, n.get(r.id) ?? 0, read.state))
  }, [on, read])
  return { rows, asks: on && read ? read.asks : NONE, error: on ? error : null, reading: on && !read && !error, load }
}
