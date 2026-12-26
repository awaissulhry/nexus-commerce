'use client'

/** The start of a maker, from the press to the answer: how far it is, an answer that got lost, what was made. The rules are in `launch.ts`. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useCommandKey } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import type { AdsStartProgress } from '@nexus/shared/ads-makers'
import { readProgress } from './api'
import { readChecks, sendLaunch, startNumber, type Checks, type LaunchAnswer, type StartNumber } from './launch'

export interface LaunchRun<T> {
  phase: 'idle' | 'building' | 'lost' | 'done'
  progress: AdsStartProgress | null
  answer: T | null
  /** Why nothing was built; it goes away with the next press. */
  words: string | null
  /** False with `words`: it is not known yet, or a part of it stands. */
  sure: boolean
  press: (url: string, body: unknown) => void
  /** The same press once more: the same key, the same body. */
  again: () => void
  close: () => void
}
const POLL_MS = 1500

export function useLaunch<T = LaunchAnswer>(onMade: (a: T) => void): LaunchRun<T> {
  const key = useCommandKey(), sent = useRef<{ url: string; body: unknown } | null>(null), made = useRef(onMade); made.current = onMade
  const [phase, setPhase] = useState<LaunchRun<T>['phase']>('idle'), [progress, setProgress] = useState<AdsStartProgress | null>(null)
  const [answer, setAnswer] = useState<T | null>(null), [words, setWords] = useState<string | null>(null), [sure, setSure] = useState(true), busy = useRef(false)

  const run = useCallback(async () => {
    if (busy.current || !sent.current) return
    busy.current = true; setPhase('building'); setWords(null)
    const out = await sendLaunch<T>(key, sent.current.url, sent.current.body)
    busy.current = false
    if (out.state === 'lost') { setPhase('lost'); return }
    sent.current = null; setProgress(null)
    if (out.state === 'refused') { setPhase('idle'); setWords(out.words); setSure(out.sure !== false); return }
    setAnswer(out.body); setPhase('done'); made.current(out.body)
  }, [key])
  /** While the answer of a press is not known, another body cannot go: the next press asks for that answer. */
  const press = useCallback((url: string, body: unknown) => { if (!sent.current) { sent.current = { url, body }; setProgress(null) } void run() }, [run])

  useEffect(() => {
    if (phase !== 'building') return
    let alive = true
    const look = async () => { const k = key.pending; if (!k) return; const p = await readProgress(k).catch(() => null); if (alive && p) setProgress(p) }
    const t = setInterval(() => void look(), POLL_MS)
    return () => { alive = false; clearInterval(t) }
  }, [phase, key])
  return { phase, progress, answer, words, sure, press, again: useCallback(() => void run(), [run]), close: useCallback(() => { setPhase((p) => (p === 'building' ? p : 'idle')) }, []) }
}

/** What the shop would refuse and what goes past a limit of one's own, asked half a second after the last change. `body` null: nothing to ask yet. */
export function useChecks(url: string | null, body: unknown, after = 500): { checks: Checks | null; checking: boolean } {
  const [state, setState] = useState<{ of: string; checks: Checks | null } | null>(null)
  const text = url && body != null ? JSON.stringify(body) : null, latest = useRef(0)
  useEffect(() => {
    if (!url || text == null) return
    const mine = ++latest.current
    const t = setTimeout(() => {
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(JSON.parse(text) as object), dryRun: true }) })
        .then((r) => r.json()).then((j) => { if (mine === latest.current) setState({ of: text, checks: readChecks(j) }) })
        .catch(() => { if (mine === latest.current) setState({ of: text, checks: null }) })
    }, after)
    return () => clearTimeout(t)
  }, [url, text, after])
  const here = text != null && state?.of === text
  return { checks: here ? state.checks : null, checking: text != null && !here }
}

/** The start bid of a market. null: it is being read. */
export function useStartNumber(market: string): StartNumber | null {
  const [state, setState] = useState<{ of: string; n: StartNumber } | null>(null)
  useEffect(() => {
    if (!market) return
    let alive = true
    fetch(`${getBackendUrl()}/api/advertising/campaign-builder/auto-bid-suggestions?market=${encodeURIComponent(market)}`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((j) => { if (alive) setState({ of: market, n: startNumber(j) }) })
    return () => { alive = false }
  }, [market])
  return state?.of === market ? state.n : null
}
export const SP_LAUNCH = () => `${getBackendUrl()}/api/advertising/campaign-builder/sp-super-wizard/launch`
export const SINGLE_LAUNCH = () => `${getBackendUrl()}/api/advertising/campaign-builder/single/launch`
export const EBAY_LAUNCH = () => `${getBackendUrl()}/api/ebay-ads/builder/launch`
/** "Finish it": a start that broke off goes on where it stopped. */
export const finishOf = (channel: 'amazon' | 'ebay', startId: string): { url: string; body: object } => (channel === 'ebay'
  ? { url: `${getBackendUrl()}/api/ebay-ads/builder/finish`, body: { startId } }
  : { url: `${getBackendUrl()}/api/advertising/makers/starts/${encodeURIComponent(startId)}/finish`, body: {} })
