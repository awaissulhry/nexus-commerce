'use client'

/** The saved sets of a market ("Copy what works" keeps them): which campaigns, not how they were. */
import { useCallback, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { useRead } from '../_makers/api'

export interface SavedSet { id: string; name: string; marketplace: string; productToken: string; sourceCampaignIds: string[]; roles: string[]; stats: { campaigns: number; adGroups: number; positives: number; negatives: number } | null }
export interface Sets { items: SavedSet[] | null; state: 'reading' | 'ready' | 'notRead'; again: () => void; drop: (id: string) => Promise<void> }
/** `market` '' = the sets of every market. */
export function useSets(market: string): Sets {
  const read = useRead<{ items: SavedSet[] }>('blueprints'), [gone, setGone] = useState<string[]>([])
  const drop = useCallback(async (id: string) => {
    const r = await fetch(`${getBackendUrl()}/api/advertising/blueprints/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!r.ok && r.status !== 404) throw new Error('The set could not be deleted. It is still there.')
    setGone((g) => [...g, id])
  }, [])
  return { items: read.data ? read.data.items.filter((s) => (!market || s.marketplace === market) && !gone.includes(s.id)) : null, state: read.state, again: read.again, drop }
}
export const setWords = (s: SavedSet): string => (s.stats ? `${s.stats.adGroups} ad groups, ${s.stats.positives} words, ${s.stats.negatives} blocked` : 'Not known')

export interface SourceCampaign { id: string; name: string; marketplace: string | null; targetingType: string | null; dailyBudget: number | null; adProduct: string | null; positives: number; negatives: number; productAds: number; adGroups: Array<{ id: string; name: string; positives: number; negatives: number; productAds: number }> }
export interface SourceTree { portfolios: Array<{ portfolioId: string | null; name: string; campaigns: SourceCampaign[]; dailyBudgetTotal: number }> }
export const useSources = (market: string) => useRead<SourceTree>(market ? `blueprints/sources?marketplace=${encodeURIComponent(market)}` : null)
