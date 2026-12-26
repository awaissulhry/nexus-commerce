'use client'

/** The plan of the server for a copy, asked again a moment after each change; and the run, which goes on without this page. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdsStartProgress } from '@nexus/shared/ads-makers'
import { useCommandKey } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import { madeFrom } from '../_makers/after'
import { readBackAgain, readStart } from '../_makers/api'
import { readable, sendLaunch, type Made, type ReadBack } from '../_makers/launch'
import type { LaunchRun } from '../_makers/useLaunch'
import type { PlanAnswer } from './edits'

const at = (path: string) => `${getBackendUrl()}/api/advertising/${path}`
const POST = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export interface PlanRead { answer: PlanAnswer | null; /** It is not the plan of what stands on the page now. */ asking: boolean; bad: string | null; again: () => void }
/** `body` null: something is missing that no plan can be made without. The last plan stays while the next one is asked for. */
export function usePlan(body: unknown | null): PlanRead {
  const text = body == null ? null : JSON.stringify(body), [state, setState] = useState<{ of: string; answer: PlanAnswer | null; bad: string | null } | null>(null), [round, setRound] = useState(0), latest = useRef(0)
  useEffect(() => {
    if (text == null) return
    const mine = ++latest.current, t = setTimeout(() => {
      fetch(at('blueprints/plan-preview'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text })
        .then(async (r) => { const j = (await r.json().catch(() => null)) as (PlanAnswer & { error?: string }) | null; if (!r.ok || !j || j.error) throw new Error(j?.error || `HTTP ${r.status}`); return j })
        .then((answer) => { if (mine === latest.current) setState({ of: text, answer, bad: null }) })
        .catch((e: Error) => { if (mine === latest.current) setState((s) => ({ of: text, answer: s?.answer ?? null, bad: e.message })) })
    }, 400)
    return () => clearTimeout(t)
  }, [text, round])
  return { answer: text == null ? null : state?.answer ?? null, asking: text != null && state?.of !== text, bad: state?.of === text ? state?.bad ?? null : null, again: useCallback(() => { setState((s) => s && { ...s, of: '' }); setRound((n) => n + 1) }, []) }
}

export interface CopyDone { made: Made; /** A copy of this product was running already: this is that one. */ other: boolean; /** Why the set was not kept. */ set: 'kept' | string | null }
interface Started { applicationId: string; alreadyRunning?: boolean }
export interface CopySet { name: string; campaignIds: string[]; adGroupIds: string[]; marketplace: string; productToken: string }

/** One press. The answer of the start comes at once; how far it is, and what came out, is read from its record. */
export function useCopyRun(): LaunchRun<CopyDone> & { start: (body: unknown, set: CopySet | null) => void; keepSet: (set: CopySet) => Promise<string | null> } {
  const key = useCommandKey(), sent = useRef<{ body: unknown; set: CopySet | null } | null>(null), busy = useRef(false), alive = useRef(true)
  const [phase, setPhase] = useState<LaunchRun<CopyDone>['phase']>('idle'), [progress, setProgress] = useState<AdsStartProgress | null>(null), [answer, setAnswer] = useState<CopyDone | null>(null), [words, setWords] = useState<string | null>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const keepSet = useCallback(async (set: CopySet): Promise<string | null> => {
    try { const r = await fetch(at('blueprints'), POST(set)), j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null; return r.ok && j?.ok ? null : r.status === 409 ? 'A set with this name is there already' : j?.error || 'Nexus could not keep it' } catch { return 'Nexus could not be reached' }
  }, [])
  const run = useCallback(async () => {
    const now = sent.current
    if (busy.current || !now) return
    busy.current = true; setPhase('building'); setWords(null)
    const out = await sendLaunch<Started>(key, at('blueprints/replicate'), now.body)
    if (out.state === 'lost') { busy.current = false; setPhase('lost'); return }
    sent.current = null
    if (out.state === 'refused') { busy.current = false; setPhase('idle'); setWords(out.words); return }
    const id = out.body.applicationId
    // It runs at the server now. A look that fails is not a run that failed: look again.
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500))
      if (!alive.current) return
      const j = await fetch(at(`blueprint-applications/${id}`), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { done?: boolean; step?: { done: number; total: number; campaign: string | null } } | null
      if (j?.step && alive.current) setProgress({ startId: id, ...j.step })
      if (j?.done) break
    }
    let made: Made | null = null
    for (let i = 0; !made && i < 5 && alive.current; i++) made = await readStart(id).then(madeFrom).catch(async () => { await new Promise((r) => setTimeout(r, 1500)); return null })
    if (!alive.current) return
    const back = made?.ids.length ? await readBackAgain<ReadBack>(made.ids).then(readable).catch(() => null) : null, set = now.set && made?.ids.length ? (await keepSet(now.set)) ?? 'kept' : null
    busy.current = false; setProgress(null)
    if (!made) { setPhase('idle'); setWords('The copy ran, but Nexus could not read what came out. Look at “Started before”'); return }
    setAnswer({ made: { ...made, readBack: back }, other: !!out.body.alreadyRunning, set }); setPhase('done')
  }, [key, keepSet])
  return {
    phase, progress, answer, words, sure: true, press: () => undefined, again: useCallback(() => void run(), [run]), keepSet,
    start: useCallback((body: unknown, set: CopySet | null) => { if (!sent.current) { sent.current = { body, set }; setProgress(null) } void run() }, [run]),
    close: useCallback(() => setPhase((p) => (p === 'building' ? p : 'idle')), []),
  }
}
