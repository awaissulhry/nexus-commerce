'use client'

/** The reads both Hourly bids pages stand on, once: the board, the levels, names of portfolios and products, what runs now. */
import { useMemo } from 'react'
import { useAdsSync } from '../../_shared/adsBus'
import type { LevelRow } from '../_model/levels'
import { useRead } from './api'
import { plansOf, type Board, type Runtime, type ScopeOptions } from './board'

const WRITES = ['ads.schedule.changed', 'ads.bid.changed', 'ads.placement.changed'] as const

export function useHourly({ runtime = true }: { runtime?: boolean } = {}) {
  const board = useRead<Board>('hourly-plans/board', { every: 120_000 })
  const levels = useRead<{ items: LevelRow[] }>('rank-targets?all=1')
  const options = useRead<ScopeOptions>('scope-options')
  const run = useRead<Runtime>(runtime ? 'rank-runtime' : null, { every: 120_000 })
  const again = useMemo(() => async () => { await Promise.all([board.again(), levels.again(), ...(runtime ? [run.again()] : [])]) }, [board.again, levels.again, run.again, runtime])
  useAdsSync([...WRITES], () => void again())
  const rows = useMemo(() => levels.data?.items ?? [], [levels.data])
  const read = useMemo(() => (board.data && levels.data ? plansOf(board.data, rows, run.data, options.data, new Date(board.data.now)) : null), [board.data, levels.data, rows, run.data, options.data])
  return { board, levels, options, run, rows, read, again }
}
