'use client'

/** The ad groups that give searches, for every market of the choice at once, and which harvest rules there are. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAdsSync } from '../../_shared/adsBus'
import { placeInReach } from '../../_shared/scopeFilter/scopeFilterModel'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import { readHarvestSources } from '../_shared/harvestApi'
import type { HarvestSourceRow } from '../_shared/types'
import { readPickRules } from './sourcesApi'
import type { PickRule } from './sourcesModel'

export interface Source { id: string; s: HarvestSourceRow; market: string; block: string | null }
export interface Sources { rows: Source[] | null; error: string | null; /** Markets that were not read. */ missing: string[]; days: number; pictures: Readonly<Record<string, string>>; rules: PickRule[]; load: () => Promise<void>; setPaused: (p: boolean) => void }

const NONE: Readonly<Record<string, string>> = {}

export function useSources({ on, markets, lost, blockOf, filter }: { /** The markets of the accounts could not be read: then nothing can be asked, and the list says so. */ lost: string | null; on: boolean; markets: readonly string[]; blockOf: (market: string) => string | null; filter: ScopeFilter }): Sources {
  const [read, setRead] = useState<{ key: string; rows: Array<{ s: HarvestSourceRow; market: string }>; missing: string[]; days: number; pictures: Record<string, string> } | null>(null), [error, setError] = useState<string | null>(null), [rules, setRules] = useState<PickRule[]>([]), [paused, setPaused] = useState(false), ticket = useRef(0), key = markets.join()
  const load = useCallback(async () => {
    if (!on) return
    if (!key) { if (lost) window.location.reload(); return }
    const mine = ++ticket.current, list = key.split(',')
    const [answers, picks] = await Promise.all([Promise.all(list.map((m) => readHarvestSources(m).then((a) => ({ m, a, e: null as string | null }), (e: Error) => ({ m, a: null, e: e.message })))), readPickRules('all').catch(() => null)])
    if (mine !== ticket.current) return
    const good = answers.filter((x) => x.a)
    if (picks) setRules(picks)
    if (!good.length) { setError(answers[0]?.e ?? 'No answer'); return }
    setError(null); setRead({ key, rows: good.flatMap((x) => x.a!.rows.map((s) => ({ s, market: x.m }))), missing: answers.filter((x) => !x.a).map((x) => x.m), days: good[0]!.a!.windowDays, pictures: Object.assign({}, ...good.map((x) => x.a!.pictures ?? {})) as Record<string, string> })
  }, [on, key, lost])
  useEffect(() => { if (key) void load() }, [load, key])
  useAdsSync(['ads.rule.changed'], () => { void load() }, paused || !on)
  const rows = useMemo(() => (read && read.key === key && !filter.pending ? read.rows.filter((r) => placeInReach(r.s, filter.reach)).map((r): Source => ({ id: r.s.id, s: r.s, market: r.market, block: blockOf(r.market) })) : null), [read, key, filter.pending, filter.reach, blockOf])
  return { rows, error: error ?? (on && !key ? lost : null), missing: read?.missing ?? [], days: read?.days ?? 60, pictures: read?.pictures ?? NONE, rules, load, setPaused }
}
