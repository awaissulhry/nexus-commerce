/** The campaigns of the chosen places with their limits, their locks and who works there. The own limits and the budget rules are read beside them and fail alone. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AdsRoomCampaigns } from '@nexus/shared/ads-room'
import type { Where } from '../../../_frame'
import { everyLine } from '../../../budget-manager/_data/useCamps'
import type { Line } from '../../../campaigns/_manager/changes'
import { useBudgetRules, type BudgetRules } from '../../../campaigns/_manager/windows/RulesPart'
import { useAdsSync } from '../../_shared/adsBus'
import { useRead } from '../../dayparting/_data/api'
import { campsOf, type Camp } from './camps'

export interface RoomCamps { camps: Camp[] | null; error: string | null; /** More than two thousand: so many are not in this list. */ cut: number; own: { error: string | null }; rules: BudgetRules; again: () => void; /** Reads what stands now, for the look before saving. */ fresh: () => Promise<Camp[]> }
export function useRoomCamps(where: Where): RoomCamps {
  const [got, setGot] = useState<{ of: string; lines: Line[]; all: number } | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0), query = JSON.stringify(where.query)
  const room = useRead<AdsRoomCampaigns>('room/campaigns'), rules = useBudgetRules(true), readRoom = room.again, readRules = rules.again, rulesOf = rules.rules ? rules.of : null
  useEffect(() => {
    if (!where.ready) return
    const stop = new AbortController()
    everyLine(JSON.parse(query) as Record<string, string>, stop.signal).then((r) => { setGot({ of: query, ...r }); setError(null) }).catch((e: unknown) => { if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    return () => stop.abort()
  }, [query, round, where.ready])
  const again = useCallback(() => { setRound((n) => n + 1); void readRoom(); readRules() }, [readRoom, readRules])
  useAdsSync(['ads.budget.changed', 'ads.rule.changed', 'ads.schedule.changed', 'ads.guardrail.changed'], again)
  const camps = useMemo(() => (got && got.of === query ? campsOf(got.lines, room.data, rulesOf) : null), [got, query, room.data, rules.rules]) // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = useCallback(async () => campsOf((await everyLine(JSON.parse(query) as Record<string, string>, new AbortController().signal)).lines, room.data, rulesOf), [query, room.data, rules.rules]) // eslint-disable-line react-hooks/exhaustive-deps
  return { camps, error, cut: got ? Math.max(0, got.all - got.lines.length) : 0, own: { error: room.error }, rules, again, fresh }
}
