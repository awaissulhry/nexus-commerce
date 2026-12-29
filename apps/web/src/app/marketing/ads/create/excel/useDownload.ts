'use client'

/** The file of Amazon: what there is to choose, how many lines a choice gives (asked 0.3 s after the last change), and the file itself. */
import { useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { ymd } from '../../campaigns/_manager/format'
import { useRead } from '../_makers/api'
import { choiceQuery, choiceStop, fileName, type Choice, type FromManager } from './scope'

export interface Options { totalCampaigns: number; portfolios: Array<{ id: string; name: string; campaigns: number }>; marketplaces: Array<{ value: string; campaigns: number }> }
export interface Estimate { campaigns: number; rows: number; byEntity: Record<string, number>; withheld: Array<{ product: string; campaigns: number }>; blocked: string | null; message: string | null }

/** Saves an answer as a file, with the name the page gives it. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url)
}
/** Asks for a file; throws with the server's own words when there is none. */
export async function getFile(path: string): Promise<Blob> {
  const r = await fetch(`${getBackendUrl()}/api/${path}`, { cache: 'no-store' })
  if (r.ok) return r.blob()
  const j = (await r.json().catch(() => null)) as { hint?: string; message?: string; error?: string } | null
  throw new Error(j?.hint || j?.message || `The server answered ${r.status}`)
}

type Asked = { of: string; est: Estimate | null; refused: string | null }
export function useDownload(choice: Choice, from: FromManager | null) {
  const options = useRead<Options>('bulk/export/scope-options'), stop = choiceStop(choice, from), query = stop ? null : choiceQuery(choice, from, false)
  const [asked, setAsked] = useState<Asked | null>(null), [round, setRound] = useState(0), latest = useRef(0), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  useEffect(() => {
    setBad(null)
    if (query === null) return
    // A slow answer to an old choice never stands beside a new one.
    const mine = ++latest.current, t = setTimeout(() => {
      fetch(`${getBackendUrl()}/api/advertising/bulk/export/estimate?${query}`, { cache: 'no-store' }).then(async (r) => {
        const j = (await r.json().catch(() => null)) as (Estimate & { hint?: string; field?: string }) | null
        if (mine !== latest.current) return
        setAsked({ of: query, est: r.ok ? j : null, refused: r.ok || !j ? null : j.hint ?? (j.field === 'marketplace' ? 'No campaign is in this market' : 'Nexus does not know this choice') })
      }).catch(() => { if (mine === latest.current) setAsked({ of: query, est: null, refused: null }) })
    }, 300)
    return () => clearTimeout(t)
  }, [query, round])
  const here = query !== null && asked?.of === query ? asked : null, est = here?.est ?? null
  const save = async () => {
    if (busy || !est) return
    setBusy(true); setBad(null)
    try { saveBlob(await getFile(`advertising/bulk/export?${choiceQuery(choice, from, true)}`), fileName(choice, { from, day: ymd(new Date()), portfolio: options.data?.portfolios.find((p) => p.id === choice.portfolio)?.name })) } catch (e) { setBad((e as Error).message) } finally { setBusy(false) }
  }
  const none = est?.blocked === 'scope_matched_nothing' || (est && !est.rows && est.blocked !== 'no_sheet_for_scope') ? 'Nothing fits this choice: no file' : est?.blocked ? 'Brands and Display have no agreed sheet yet: no file' : null
  return {
    options, est, counting: query !== null && !here, notCounted: !!here && !est && !here.refused, busy, bad, save, again: () => { setAsked(null); setRound((n) => n + 1) },
    /** Why there is no file now. */
    held: stop ?? here?.refused ?? none ?? (busy ? 'The file is being made' : query !== null && !here ? 'Counting the lines…' : here && !est ? 'The lines could not be counted' : null),
    /** Said under the choices: what was asked for, and is not there. */
    empty: here?.refused ?? none,
  }
}
