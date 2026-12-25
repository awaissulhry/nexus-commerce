'use client'

/** The reads both budget pages stand on: the board, the names of portfolios and products, and the schedules worked out. */
import { useCallback, useMemo } from 'react'
import { marketName } from '../../../_frame'
import { useAdsSync } from '../../_shared/adsBus'
import { useRead } from '../../dayparting/_data/api'
import type { AskCampaign } from '../../_money/asks'
import { plansOf, type Board, type Options } from './board'

/** Why Nexus may not write there, in the short words of the page; the settings say the rest. */
const plainWhy = (b: Board): Board => ({ ...b, campaigns: b.campaigns.map((c) => (c.noWrite ? { ...c, noWrite: { kind: c.noWrite.kind, why: c.noWrite.kind === 'read' ? `Nexus may only read ${c.marketplace ? marketName(c.marketplace) : 'this market'}` : 'Nexus is not let into this campaign' } } : c)) })

export function useBudgets() {
  const board = useRead<Board>('money-pages/budgets', { every: 60_000 }), options = useRead<Options>('scope-options'), b = useMemo(() => (board.data ? plainWhy(board.data) : null), [board.data])
  useAdsSync(['ads.schedule.changed', 'ads.rule.changed', 'ads.suggestion.changed'], useCallback(() => void board.again(), [board.again]))
  const plans = useMemo(() => (b ? plansOf(b) : null), [b])
  const byId = useMemo(() => new Map((b?.campaigns ?? []).map((c) => [c.id, c])), [b])
  const asked = useMemo((): Map<string, AskCampaign> | null => (b ? new Map(b.campaigns.map((c) => [c.id, { name: c.name, market: c.marketplace, currency: c.currency, startCents: c.startCents, noWrite: c.noWrite, locked: c.locked ? 'You locked its budget' : null }])) : null), [b])
  const productOf = useMemo(() => { const m = new Map<string, string[]>(); for (const p of options.data?.productLines ?? []) for (const id of p.campaigns) m.set(id, [...(m.get(id) ?? []), p.id]); return m }, [options.data])
  return { board: { ...board, data: b }, options, plans, byId, asked, productOf }
}
