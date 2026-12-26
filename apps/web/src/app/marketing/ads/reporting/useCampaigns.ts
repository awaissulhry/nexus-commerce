'use client'

/** Every campaign of the chosen places in these days, also the paused and archived ones: their cost is part of what was spent. */
import { useEffect, useMemo, useState } from 'react'
import { ADS_MANAGER_STATUSES, type AdsManagerAnswer, type AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { getJson } from '../campaigns/_manager/read'
import type { Days } from './address'

const SIZE = 200, PAGES = 15
export type CampaignsAnswer = AdsManagerAnswer<AdsManagerCampaignLine>
export interface Campaigns { lines: AdsManagerCampaignLine[]; totals: CampaignsAnswer['totals']; places: CampaignsAnswer['places']; /** Lines that were not read: there are more than 3,000. */ more: number }
const kept = new Map<string, Campaigns>()

export function useCampaigns(query: Record<string, string>, days: Days, ready: boolean) {
  const [round, setRound] = useState(0), [got, setGot] = useState<{ key: string; data: Campaigns } | null>(null), [failed, setFailed] = useState<{ key: string; error: string } | null>(null)
  const key = ready ? new URLSearchParams({ ...query, from: days.from, to: days.to, level: 'campaigns', status: ADS_MANAGER_STATUSES.join(','), sort: 'spend', dir: 'desc', size: String(SIZE) }).toString() : null
  useEffect(() => {
    if (!key) return
    const had = kept.get(key), stop = new AbortController()
    if (had) setGot({ key, data: had })
    const page = (n: number) => getJson<CampaignsAnswer>(`/advertising/manager/lines?${key}&page=${n}${round ? '&fresh=1' : ''}`, stop.signal)
    void (async () => {
      const first = await page(1), rest = await Promise.all(Array.from({ length: Math.min(PAGES, first.page.pages) - 1 }, (_, i) => page(i + 2)))
      const lines = [...new Map([first, ...rest].flatMap((a) => a.lines).map((l) => [l.key, l])).values()], data = { lines, totals: first.totals, places: first.places, more: Math.max(0, first.page.lines - lines.length) }
      kept.set(key, data); while (kept.size > 6) kept.delete(kept.keys().next().value!)
      setGot({ key, data }); setFailed(null)
    })().catch((e: unknown) => { if (!stop.signal.aborted) setFailed({ key, error: e instanceof Error ? e.message : String(e) }) })
    return () => stop.abort()
  }, [key, round])
  return useMemo(() => ({ data: key && got ? got.data : null, waiting: !!key && got?.key !== key && failed?.key !== key, error: failed && failed.key === key ? failed.error : null, again: () => setRound((n) => n + 1) }), [key, got, failed])
}
