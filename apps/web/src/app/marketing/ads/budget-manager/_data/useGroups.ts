'use client'

/** The ad groups at the chosen places, for the map: read only while it shows them, the ones that cost most first. */
import { useCallback, useEffect, useState } from 'react'
import type { AdsManagerAnswer, AdsManagerGroupLine } from '@nexus/shared/ads-manager'
import { getJson, mustReadNow } from '../../campaigns/_manager/read'
import type { Where } from '../../_frame'
import { useAdsSync } from '../../rules-automation/_shared/adsBus'

const PER = 200, MOST = 10
export interface Groups { groups: AdsManagerGroupLine[] | null; cut: number; error: string | null; again: () => void }
export function useGroups(where: Where, on: boolean): Groups {
  const [got, setGot] = useState<{ of: string; lines: AdsManagerGroupLine[]; all: number } | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0), query = JSON.stringify(where.query)
  useEffect(() => {
    if (!on || !where.ready) return
    const stop = new AbortController(), read = (page: number) => getJson<AdsManagerAnswer<AdsManagerGroupLine>>(`/advertising/manager/lines?${new URLSearchParams({ ...(JSON.parse(query) as Record<string, string>), level: 'groups', size: String(PER), page: String(page), sort: 'spend', status: 'on,sleeping,paused', ...(mustReadNow() ? { fresh: '1' } : {}) })}`, stop.signal)
    read(1).then(async (first) => { const more = await Promise.all(Array.from({ length: Math.min(MOST, first.page.pages) - 1 }, (_, i) => read(i + 2))); setGot({ of: query, lines: [first, ...more].flatMap((a) => a.lines), all: first.page.lines }); setError(null) }).catch((e: unknown) => { if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    return () => stop.abort()
  }, [query, round, where.ready, on])
  const again = useCallback(() => setRound((n) => n + 1), [])
  useAdsSync(['ads.bid.changed', 'ads.keyword.changed'], again)
  return { groups: got && got.of === query ? got.lines : null, cut: got ? Math.max(0, got.all - got.lines.length) : 0, error, again }
}
