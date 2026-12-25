'use client'

/** The reads the page Placements stands on: the board of all campaigns, and the names of portfolios and products. */
import { useCallback, useMemo } from 'react'
import { marketName } from '../../../_frame'
import { useAdsSync } from '../../_shared/adsBus'
import { useRead } from '../../dayparting/_data/api'
import type { AskCampaign } from '../../_money/asks'
import type { Options } from '../../budget/_data/board'
import { PLACES, type PlacesBoard } from './places'

export function usePlaces(days: number) {
  const board = useRead<PlacesBoard>(`money-pages/places?days=${days}`, { every: 120_000 }), options = useRead<Options>('scope-options')
  const b = useMemo((): PlacesBoard | null => (board.data ? { ...board.data, campaigns: board.data.campaigns.map((c) => (c.noWrite ? { ...c, noWrite: { kind: c.noWrite.kind, why: c.noWrite.kind === 'read' ? `Nexus may only read ${c.marketplace ? marketName(c.marketplace) : 'this market'}` : 'Nexus is not let into this campaign' } } : c)) } : null), [board.data])
  useAdsSync(['ads.placement.changed', 'ads.schedule.changed', 'ads.suggestion.changed'], useCallback(() => void board.again(), [board.again]))
  const byId = useMemo(() => new Map((b?.campaigns ?? []).map((c) => [c.id, c])), [b])
  const asked = useMemo((): Map<string, AskCampaign> | null => (b ? new Map(b.campaigns.map((c) => [c.id, { name: c.name, market: c.marketplace, currency: c.currency, noWrite: c.noWrite, locked: c.lock?.places ? 'Its places are locked' : null, brain: !!c.brain, planned: PLACES.filter((x) => c.plan?.range[x.key]).map((x) => x.name) }])) : null), [b])
  const productOf = useMemo(() => { const m = new Map<string, string[]>(); for (const p of options.data?.productLines ?? []) for (const id of p.campaigns) m.set(id, [...(m.get(id) ?? []), p.id]); return m }, [options.data])
  return { board: { ...board, data: b }, options, byId, asked, productOf }
}
