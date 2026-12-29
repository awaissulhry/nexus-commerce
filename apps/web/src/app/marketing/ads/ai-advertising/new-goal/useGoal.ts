'use client'

/** What the page of a goal asks: the plan the server would build, and the start in two steps, each with a key of its own. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useCommandKey } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import { readChecks, sendLaunch, type Checks, type LaunchAnswer } from '../../create/_makers/launch'
import type { LaunchRun } from '../../create/_makers/useLaunch'
import type { AdsStartAt } from '@nexus/shared/ads-makers'
import type { Scaffold } from './goal'

const at = (path: string) => `${getBackendUrl()}/api/advertising/${path}`, JSON_ = { 'Content-Type': 'application/json' }
const AGAIN_MS = 10_000
/**
 * The same plan a start builds, half a second after the last change. `body` null: nothing to plan yet. When the server could not make it (it could not
 * read the limits, or did not answer), it is asked again by itself: nothing on the page is wrong, so there is nothing to change first.
 */
export function useScaffold(body: object | null): { plan: Scaffold | null; checks: Checks | null; asking: boolean } {
  const text = body && JSON.stringify(body), [s, setS] = useState<{ of: string; plan: Scaffold | null; checks: Checks | null } | null>(null), latest = useRef(0), [round, setRound] = useState(0)
  useEffect(() => {
    if (!text) return
    const mine = ++latest.current, later = () => { if (mine === latest.current) again = setTimeout(() => setRound((n) => n + 1), AGAIN_MS) }
    let again: ReturnType<typeof setTimeout> | undefined
    const t = setTimeout(() => {
      fetch(at('ai-goals/preview'), { method: 'POST', headers: JSON_, body: text }).then(async (r) => { const j = (await r.json()) as { ok?: boolean; scaffold?: Scaffold; error?: string }; if (r.status >= 500) later(); return j })
        .then((j) => { if (mine === latest.current) setS({ of: text, plan: j.ok ? j.scaffold ?? null : null, checks: j.ok ? readChecks(j) : { refusals: j.error ? [j.error] : [], warnings: [] } }) })
        .catch(() => { later(); if (mine === latest.current) setS({ of: text, plan: null, checks: null }) })
    }, 500)
    return () => { clearTimeout(t); clearTimeout(again) }
  }, [text, round])
  return { plan: text ? s?.plan ?? null : null, checks: s && s.of === text ? s.checks : null, asking: !!text && s?.of !== text }
}

export interface GoalAnswer extends LaunchAnswer { goalId: string; errors?: string[] }
interface Sent { body: object; startAt: AdsStartAt; ask: boolean; goalId: string | null }
/**
 * First the goal is kept, then its campaigns are built. A goal that is kept is not made twice: when the second step fails, the
 * next press builds its campaigns only. `onKept`: the form remembers it, so also a draft can go on.
 */
export function useGoalRun(onKept: (id: string, of: string) => void): LaunchRun<GoalAnswer> & { start: (s: Sent) => void } {
  const make = useCommandKey(), build = useCommandKey(), sent = useRef<Sent | null>(null), busy = useRef(false), kept = useRef(onKept); kept.current = onKept
  const [phase, setPhase] = useState<LaunchRun<GoalAnswer>['phase']>('idle'), [answer, setAnswer] = useState<GoalAnswer | null>(null), [words, setWords] = useState<string | null>(null), [sure, setSure] = useState(true)
  const run = useCallback(async () => {
    const s = sent.current
    if (!s || busy.current) return
    busy.current = true; setPhase('building'); setWords(null); setSure(true)
    const end = (p: 'lost' | 'idle', w: string | null = null) => { busy.current = false; if (p === 'idle') sent.current = null; setPhase(p); setWords(w) }
    if (!s.goalId) {
      const out = await sendLaunch<{ goal?: { id?: string } }>(make, at('ai-goals'), s.body)
      if (out.state === 'lost') return end('lost')
      if (out.state === 'refused' || !out.body.goal?.id) return end('idle', out.state === 'refused' ? out.words : 'The goal could not be kept')
      s.goalId = out.body.goal.id; kept.current(s.goalId, JSON.stringify(s.body))
    }
    const out = await sendLaunch<LaunchAnswer & { errors?: string[] }>(build, at(`ai-goals/${encodeURIComponent(s.goalId)}/materialize`), { startAt: s.startAt })
    if (out.state === 'lost') return end('lost')
    if (out.state === 'refused') setSure(out.sure !== false)
    if (out.state === 'refused') return end('idle', out.sure === false ? out.words : `The goal is kept, but its campaigns were not built: ${out.words} Press again to build them`)
    const errors = [...(out.body.errors ?? [])]
    // A new goal asks the person. "Off" is one more word to its plan, after it is there.
    if (!s.ask) { const r = await fetch(at(`ai-goals/${encodeURIComponent(s.goalId)}`), { method: 'PATCH', headers: JSON_, body: JSON.stringify({ mode: 'OFF' }) }).catch(() => null); if (!r?.ok) errors.push('The goal could not be set to “Off”: it asks you. Turn it off in the list of goals') }
    setAnswer({ ...out.body, goalId: s.goalId, errors }); sent.current = null; busy.current = false; setPhase('done')
  }, [make, build])
  return {
    phase, progress: null, answer, words, sure, press: () => undefined, again: useCallback(() => void run(), [run]), start: useCallback((s: Sent) => { if (!sent.current) sent.current = { ...s }; void run() }, [run]),
    close: useCallback(() => setPhase((p) => (p === 'building' ? p : 'idle')), []),
  }
}
/** A change of a goal that runs: null when it went, else why not. */
export async function saveGoal(id: string, change: object): Promise<string | null> {
  try { const r = await fetch(at(`ai-goals/${encodeURIComponent(id)}`), { method: 'PATCH', headers: JSON_, body: JSON.stringify(change) }), j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null; return r.ok && j?.ok ? null : j?.error || `Nexus could not save it (${r.status})` } catch { return 'Nexus could not be reached. Nothing was changed' }
}
