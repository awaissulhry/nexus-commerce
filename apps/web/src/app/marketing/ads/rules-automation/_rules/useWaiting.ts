/**
 * The questions that wait, read for the window that shows them (all rules, or one): the open suggestions once, who sets the
 * bids of their campaigns once, and how long each rule's questions live. eBay's come with its rules (`useEbayRules`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAdsSync } from '../_shared/adsBus'
import { amazonLine, ebayAsksBid, ebayLine, type AskLine } from './asks'
import type { BidRuleRow } from '../bid/rules/bidRulesModel'
import { EBAY_ID, isEbay, type EbayProposal } from './ebayRules'
import { fetchOwners, fetchStoredRule, fetchSuggestions, SUGGESTIONS_LIMIT } from './ruleApi'
import { askOf, expiryWindowMs, readsAll, ruleApproveHeld, waitingOf, type BidOwnerInfo, type WaitingSuggestion } from './waitingModel'

export interface Waiting { lines: AskLine[] | null; error: string | null; /** More questions than one read gives. */ cut: string | null; again: () => void }

export function useWaiting({ rules, known = true, ebayAsks, market, markets, on, heldOf }: { rules: readonly BidRuleRow[]; /** false: the rules themselves are not read yet, so nobody can say that nothing waits. */ known?: boolean; ebayAsks: readonly EbayProposal[]; market: string; /** Several markets at once: only their questions. */ markets: readonly string[] | null; on: boolean; /** Why the questions of a rule may not get a yes now, or null. */ heldOf: (r: BidRuleRow) => string | null }): Waiting {
  const amazon = useMemo(() => rules.filter((r) => !isEbay(r) && r.waiting > 0), [rules])
  const key = on && known ? amazon.map((r) => r.id).sort().join(',') : null
  const [read, setRead] = useState<{ of: readonly string[]; items: WaitingSuggestion[]; owners: Map<string, BidOwnerInfo>; lives: Map<string, number>; cut: boolean } | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0)
  useEffect(() => {
    if (key === null) return
    let live = true
    void (async () => {
      try {
        const ids = key ? key.split(',') : []
        const [list, stored] = await Promise.all([ids.length ? fetchSuggestions('pending', market) : { items: [], capped: false }, Promise.all(ids.map((id) => fetchStoredRule(id).then((s) => [id, expiryWindowMs(s.actions)] as const, () => [id, expiryWindowMs(null)] as const)))])
        const items = ids.flatMap((id) => waitingOf(list.items, id))
        const owners = await fetchOwners(market, items.flatMap((s) => (s.entityType === 'AD_TARGET' && s.source?.campaignId ? [s.source.campaignId] : [])))
        if (live) { setRead({ of: ids, items, owners, lives: new Map(stored), cut: list.capped }); setError(null) }
      } catch (e) { if (live) setError((e as Error).message) }
    })()
    return () => { live = false }
  }, [key, market, round])
  const again = useCallback(() => setRound((n) => n + 1), [])
  useAdsSync(['ads.suggestion.changed'], again, !on)

  // Opened from an address, the window is there before the rules: until each rule that asks was read once, the list is not known.
  const whole = useRef(false); if (key !== null && read && readsAll(read.of, amazon.map((r) => r.id))) whole.current = true
  const sure = known && whole.current
  const lines = useMemo(() => {
    if (!read || !sure) return null
    const now = Date.now(), byId = new Map(rules.map((r) => [r.id, r]))
    const mine = read.items.filter((s) => !markets || !s.marketplace || markets.includes(s.marketplace)).flatMap((s) => {
      const rule = byId.get(s.ruleId)
      return rule ? [amazonLine(askOf(s, { market: rule.market ?? (market !== 'all' ? market : null), owners: read.owners, ruleHeld: ruleApproveHeld(rule, heldOf(rule)), expiryMs: read.lives.get(s.ruleId) ?? expiryWindowMs(null), now }), s.ruleId, s.entityType === 'AD_TARGET' ? s.entityId : null)] : []
    })
    return [...mine, ...ebayAsks.filter((p) => ebayAsksBid(p) && p.ruleId && byId.has(`${EBAY_ID}${p.ruleId}`)).map((p) => ({ ...ebayLine(p, `${EBAY_ID}${p.ruleId}`, now), held: heldOf(byId.get(`${EBAY_ID}${p.ruleId}`)!) }))]
  }, [read, sure, rules, ebayAsks, market, markets, heldOf])
  return { lines: on ? lines : null, error, cut: read?.cut ? `Only the newest ${SUGGESTIONS_LIMIT.toLocaleString('en-GB')} questions of all pages were read: older ones of these rules may be missing.` : null, again }
}
