'use client'

/** Every campaign with a day budget at the chosen places: the list of the Ad Manager, joined with the read of the page Budgets. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AdsManagerAnswer, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { getJson, mustReadNow } from '../../campaigns/_manager/read'
import type { Where } from '../../_frame'
import { useAdsSync } from '../../rules-automation/_shared/adsBus'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { campsOf, type BoardCampaign, type Camp } from '../_model/camps'

type Answer = AdsManagerAnswer<AdsManagerCampaignLine>
export interface Board { campaigns: BoardCampaign[]; dayLimit: { dropPct: number; risePct: number; riseAbsCents: number }; test: boolean }
/** Two hundred at a time, and never more than two thousand: more than that is looked for in the Ad Manager. `other`: another question than the one of this page. */
const PER = 200, MOST = 10
export async function everyLine(query: Record<string, string>, signal: AbortSignal, other: Record<string, string> = {}): Promise<{ lines: AdsManagerCampaignLine[]; all: number }> {
  const path = (page: number) => `/advertising/manager/lines?${new URLSearchParams({ ...query, level: 'campaigns', size: String(PER), page: String(page), sort: 'spend', sets: 'settings,delivery,auto', status: 'on,sleeping,paused', ...(mustReadNow() ? { fresh: '1' } : {}), ...other })}`
  const first = await getJson<Answer>(path(1), signal), more = await Promise.all(Array.from({ length: Math.min(MOST, first.page.pages) - 1 }, (_, i) => getJson<Answer>(path(i + 2), signal)))
  return { lines: [first, ...more].flatMap((a) => a.lines), all: first.page.lines }
}

export interface Camps { camps: Camp[] | null; error: string | null; cut: number; board: Board | null; boardError: string | null; again: () => void; at: number | null }
export function useCamps(where: Where): Camps {
  const [got, setGot] = useState<{ of: string; lines: AdsManagerCampaignLine[]; all: number; at: number } | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0)
  const board = useRead<Board>('money-pages/budgets'), query = JSON.stringify(where.query), boardAgain = useRef(board.again); boardAgain.current = board.again
  useEffect(() => {
    if (!where.ready) return
    const stop = new AbortController()
    everyLine(JSON.parse(query) as Record<string, string>, stop.signal).then((r) => { setGot({ of: query, ...r, at: Date.now() }); setError(null) }).catch((e: unknown) => { if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    return () => stop.abort()
  }, [query, round, where.ready])
  const again = useCallback(() => { setRound((n) => n + 1); void boardAgain.current() }, [])
  useAdsSync(['ads.budget.changed', 'ads.rule.changed', 'ads.schedule.changed', 'ads.guardrail.changed', 'ads.bid.changed'], again)
  const camps = useMemo(() => (got && got.of === query ? campsOf({ lines: got.lines }, board.data ? new Map(board.data.campaigns.map((c) => [c.id, c])) : null) : null), [got, query, board.data])
  return { camps, error, cut: got ? Math.max(0, got.all - got.lines.length) : 0, board: board.data, boardError: board.error, again, at: got?.at ?? null }
}
