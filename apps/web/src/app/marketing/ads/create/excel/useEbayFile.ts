'use client'

/**
 * A changed file of eBay. Nexus keeps no eBay files, so the file lives in this page until it is sent. One press has one key
 * (lib/command-key.ts): an answer that was lost is asked for with the same key and the same lines, never sent twice.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useCommandKey } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import { sendLaunch } from '../_makers/launch'
import { goesNow, pasted, readLook, resultsOf, toSend, type EbayApplied, type EbayLook, type EbayRead, type EbayResult } from './ebayFile'

export type EbayPhase =
  | { at: 'start'; words?: string }
  | { at: 'reading'; name: string }
  | { at: 'look'; name: string; csv: string; read: EbayRead; words?: string }
  | { at: 'sending' | 'lost'; name: string; csv: string; read: EbayRead; count: number }
  | { at: 'done'; name: string; read: EbayRead; results: ReadonlyMap<number, EbayResult> }

const IMPORT = '/api/ebay-ads/import'
export function useEbayFile(onChanged: () => void) {
  const key = useCommandKey(), [phase, setPhase] = useState<EbayPhase>({ at: 'start' }), now = useRef(phase), sent = useRef<{ body: object; rows: number[] } | null>(null), turn = useRef(0)
  now.current = phase
  const read = useCallback(async (name: string, text: string) => {
    const mine = ++turn.current, csv = pasted(text)
    setPhase({ at: 'reading', name })
    try {
      const r = await fetch(`${getBackendUrl()}${IMPORT}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv, dryRun: true }) }), j = (await r.json().catch(() => null)) as (EbayLook & { error?: string }) | null
      if (mine !== turn.current) return
      if (!r.ok || !j?.diff) { setPhase({ at: 'start', words: r.status === 413 ? 'The file is too big for one go. Send it in two parts' : j?.error || `Nexus could not read it (the server answered ${r.status})` }); return }
      if (!j.diff.length && j.parseErrors.some((e) => e.row === 0)) { setPhase({ at: 'start', words: 'There is no line under the head' }); return }
      setPhase({ at: 'look', name, csv, read: readLook(j) })
    } catch { if (mine === turn.current) setPhase({ at: 'start', words: 'The file did not arrive. Nothing was changed: try again' }) }
  }, [])
  const file = useCallback(async (f: File) => { const text = await f.text().catch(() => null); if (text === null) setPhase({ at: 'start', words: 'This browser could not open the file' }); else void read(f.name, text) }, [read])

  const run = useCallback(async () => {
    const p = now.current, s = sent.current
    if (!s || p.at === 'start' || p.at === 'reading' || p.at === 'done') return
    setPhase({ at: 'sending', name: p.name, csv: p.csv, read: p.read, count: s.rows.length })
    const out = await sendLaunch<{ applied?: EbayApplied[] | null }>(key, `${getBackendUrl()}${IMPORT}`, s.body)
    if (out.state === 'lost') { setPhase({ at: 'lost', name: p.name, csv: p.csv, read: p.read, count: s.rows.length }); return }
    sent.current = null
    if (out.state === 'refused') { setPhase({ at: 'look', name: p.name, csv: p.csv, read: p.read, words: out.words }); return }
    setPhase({ at: 'done', name: p.name, read: p.read, results: resultsOf(s.rows, out.body.applied ?? []) }); onChanged()
  }, [key, onChanged])
  const send = useCallback((anyway: ReadonlySet<number>) => {
    const p = now.current
    if (p.at !== 'look' || sent.current || !p.read.lines.some((l) => goesNow(l, anyway))) return
    const out = toSend(p.csv, p.read.lines, anyway)
    sent.current = { body: { csv: out.csv, dryRun: false, anyway: out.anyway }, rows: out.rows }
    void run()
  }, [run])
  // Until the answer is there, closing the page loses what became of each line: the browser asks first.
  const open = phase.at === 'sending' || phase.at === 'lost'
  useEffect(() => { if (!open) return; const ask = (e: BeforeUnloadEvent) => { e.preventDefault() }; window.addEventListener('beforeunload', ask); return () => window.removeEventListener('beforeunload', ask) }, [open])
  return { phase, read, file, send, again: useCallback(() => void run(), [run]), other: useCallback(() => { turn.current++; setPhase({ at: 'start' }) }, []) }
}
export type EbayRun = ReturnType<typeof useEbayFile>
