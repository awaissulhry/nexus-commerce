'use client'

/** What the makers of eBay read: the listings of a market with what they earn, whether the account may advertise, ideas. */
import { useEffect, useMemo, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import type { Idea } from '../_makers/words'
import { GIVES_IDEAS, ruleBody, ruleSays, siteOf, type EbayForm, type Kind, type Listing, type RuleLine } from './ebay'

export type State = 'reading' | 'ready' | 'notRead'
/** One question to eBay's part of the server, asked again when it changes. `body` undefined: a GET; `key` null: nothing to ask. */
function useAsk<T>(key: string | null, path: string, body?: unknown, wait = 0): { data: T | null; state: State; again: () => void } {
  const [s, setS] = useState<{ of: string; data: T | null } | null>(null), [round, setRound] = useState(0), text = body === undefined ? undefined : JSON.stringify(body)
  useEffect(() => {
    if (key == null) return
    let alive = true
    const t = setTimeout(() => {
      fetch(`${getBackendUrl()}/api/ebay-ads/${path}`, text === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text })
        .then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return (await r.json()) as T }).then((data) => { if (alive) setS({ of: key, data }) }).catch(() => { if (alive) setS({ of: key, data: null }) })
    }, wait)
    return () => { alive = false; clearTimeout(t) }
  }, [key, path, text, wait, round])
  const here = key != null && s?.of === key
  return { data: here ? s.data : null, state: !here ? 'reading' : s.data ? 'ready' : 'notRead', again: () => { setS(null); setRound((n) => n + 1) } }
}

interface WireListings { listings: Listing[]; activeCampaigns: number; suggestedName: string }
export function useListings(kind: Kind, market: string) {
  const strategy = kind === 'general' ? 'CPS' : 'CPC', can = !!market && !(market === 'ES' && kind !== 'general')
  const r = useAsk<WireListings>(can ? `${market}|${strategy}` : null, 'builder/listings', { marketplace: siteOf(market), strategy })
  return { list: r.data?.listings ?? null, running: r.data?.activeCampaigns ?? 0, name: r.data?.suggestedName ?? null, state: r.state, again: r.again }
}
export interface Health { blocked: boolean; reason: string | null; message: string | null }
export const useAccount = (market: string) => useAsk<Health>(market || null, `account-health?marketplace=${siteOf(market)}`)
export const accountWords = (h: Health | null): string => (!h?.blocked ? '' : h.reason === 'NOT_IN_GOOD_STANDING' ? 'Your seller level at eBay is below “Above Standard”: eBay refuses every campaign, ad and rate' : h.reason === 'NO_CONNECTION' ? 'Nexus is not connected with eBay now. Connect it again in Settings › Channels' : `eBay says that this account may not advertise${h.reason ? ` (${h.reason})` : ''}`)

export interface Choices { brands: Array<{ name: string; listings: number }>; kinds: Array<{ id: string; name: string; listings: number }>; listings: number }
export const useChoices = (market: string, wanted: boolean) => useAsk<Choices>(market && wanted ? market : null, `builder/choices?marketplace=${siteOf(market)}`)
export interface Fits { count: number; totalLive: number; sample: Array<{ itemId: string; title: string | null; priceCents: number | null }> }
export function useFits(market: string, rules: readonly RuleLine[], wanted: boolean) {
  const said = rules.filter(ruleSays).map(ruleBody)
  return useAsk<Fits>(market && wanted && said.length ? `${market}|${JSON.stringify(said)}` : null, 'criterion-preview', { marketplace: siteOf(market), rules: said }, 350)
}
export interface DayIdea { suggestedCents: number; ebaySuggestedCents: number | null }
export const useDayIdea = (market: string, got: readonly string[], wanted: boolean) => useAsk<DayIdea>(market && wanted ? `${market}|${[...got].sort().join()}` : null, 'builder/budget-suggest', { marketplace: siteOf(market), listingIds: got }, 400)

/** Words out of the titles of the picked listings: eBay gives none before a campaign is there. */
export function useSeeds(market: string, got: readonly string[], wanted: boolean): { ideas: Idea[]; reading: boolean; none: string } {
  const r = useAsk<{ seeds: Array<{ text: string; source: string; bidCents: number }> }>(market && wanted && got.length ? `${market}|${[...got].sort().join()}` : null, 'builder/seeds', { marketplace: siteOf(market), listingIds: got }, 400)
  return { ideas: useMemo(() => (r.data?.seeds ?? []).map((s): Idea => ({ text: s.text, bidCents: s.bidCents, from: s.source === 'TITLE' ? 'From your title' : 'In many of your listings' })), [r.data]), reading: wanted && got.length > 0 && r.state === 'reading', none: !got.length ? 'Add listings first: the ideas come from their titles.' : r.state === 'notRead' ? 'The ideas could not be read now. Write your words in “Type or paste”.' : 'Nexus found no words in these titles. Write yours in “Type or paste”.' }
}
/** eBay's idea for the highest price of a click. Its answer has had three shapes. */
export async function clickIdea(market: string): Promise<string | null> {
  const r = await fetch(`${getBackendUrl()}/api/ebay-ads/suggest/max-cpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ marketplaceId: siteOf(market), fundingStrategy: 'COST_PER_CLICK' }) })
  if (!r.ok) return null
  type V = { value?: string } | undefined
  const j = (await r.json().catch(() => null)) as { maxCpc?: V; suggestedMaxCpc?: V; suggestions?: { suggestedMaxCpc?: V } } | null, v = Number(j?.maxCpc?.value ?? j?.suggestedMaxCpc?.value ?? j?.suggestions?.suggestedMaxCpc?.value)
  return Number.isFinite(v) && v > 0 ? v.toFixed(2) : null
}
export const ideaWords = (market: string, name: string): string => (GIVES_IDEAS.has(market) ? `eBay gives ideas for bids in ${name}, but only when the campaign is there: you find them on its page.` : `eBay gives no ideas for bids in ${name}. The words here come from your own titles.`)
export type SetEbay = (p: Partial<EbayForm> | ((f: EbayForm) => Partial<EbayForm>)) => void

interface WireCampaigns { campaigns?: Array<{ id: string; name: string; status: string; channels?: string[] }>; freshness?: { entitySyncAt?: string | null } }
/** Offsite campaigns that Nexus read at eBay, and when. */
export function useOffsite(): { data: { items: Array<{ id: string; name: string }>; at: string | null } | null; state: State; again: () => void } {
  const r = useAsk<WireCampaigns>('campaigns', 'campaigns')
  return { ...r, data: useMemo(() => r.data && { items: (r.data.campaigns ?? []).filter((c) => c.channels?.includes('OFF_SITE') && c.status !== 'ENDED' && c.status !== 'DELETED').map((c) => ({ id: c.id, name: c.name })), at: r.data.freshness?.entitySyncAt ?? null }, [r.data]) }
}
