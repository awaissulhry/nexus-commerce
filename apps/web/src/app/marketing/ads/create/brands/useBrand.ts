'use client'

/** The run of a campaign that is made piece by piece: one key for each piece, an answer that got lost, what is there. The order is in `chain.ts`. */
import { useCallback, useRef, useState } from 'react'
import type { AdsStartPart } from '@nexus/shared/ads-makers'
import { CommandKey, sendCommand } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import { readBackAgain, sayParts } from '../_makers/api'
import { outcomeOf, readable, type ReadBack } from '../_makers/launch'
import { makeBrand, type Answer, type BrandForm, type BrandMade, type BrandTemplate, type Send, type Step, type Went } from './chain'

/** Where the first piece is made. The look before the start asks the same address with `dryRun`: that makes nothing and needs no key. */
export const createUrl = (): string => `${getBackendUrl()}/api/advertising/campaigns/create`

export interface BrandRun {
  phase: 'idle' | 'building' | 'lost' | 'half' | 'done'
  step: Step | null
  parts: AdsStartPart[]
  /** What Amazon said when everything was read back; null when it could not be read. */
  back: ReadBack | null
  /** What stopped it goes past a limit of the person's own. */
  limits: boolean
  press: (f: BrandForm, t: BrandTemplate | null, past?: boolean) => void
  again: () => void
  close: () => void
}
type Wire = Answer & { ok?: boolean }

export function useBrand(display: boolean, onMade: (m: BrandMade) => void): BrandRun {
  const [phase, setPhase] = useState<BrandRun['phase']>('idle'), [step, setStep] = useState<Step | null>(null), [parts, setParts] = useState<AdsStartPart[]>([]), [back, setBack] = useState<ReadBack | null>(null), [limits, setLimits] = useState(false)
  const keys = useRef(new Map<string, CommandKey>()), sent = useRef<{ f: BrandForm; t: BrandTemplate | null; past: boolean } | null>(null), busy = useRef(false), made = useRef(onMade); made.current = onMade

  const send = useCallback<Send>(async (id, path, body) => {
    let key = keys.current.get(id)
    if (!key) keys.current.set(id, (key = new CommandKey()))
    try {
      const a = await sendCommand<Wire>(key, `${getBackendUrl()}/api/advertising/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      // Nexus says itself what became of this piece (`outcome`), also when Amazon's refusal comes with a 502: that is an answer.
      if (a.body?.outcome && !a.body.ok) { key.forget(); return { state: 'refused', words: a.body.reason ?? a.body.error ?? 'Amazon did not take it', limits: a.body.outcome === 'needs_confirmation' } }
      return outcomeOf<Answer>(a.response.status, a.body, a.conflict)
    } catch { return { state: 'lost' } }
  }, [])

  const run = useCallback(async () => {
    const now = sent.current
    if (busy.current || !now) return
    busy.current = true; setPhase('building'); setBack(null)
    const went: Went = await makeBrand(now.f, display, now.t, send, { made: (m) => { if (sent.current) sent.current.f = { ...sent.current.f, made: m }; made.current(m) }, step: setStep }, now.past)
    setParts(went.parts); setLimits(went.limits)
    const id = went.made?.startId
    // The record of this start learns what is there; a second try, because it is what "Started before" shows.
    if (id) await sayParts(id, went.parts).catch(() => sayParts(id, went.parts)).catch(() => undefined)
    const all = !went.lost && went.parts.every((p) => p.state === 'made')
    if (all) { setStep({ part: went.parts.length, done: 0, of: 1 }); setBack(await readBackAgain<ReadBack>([went.made!.campaignId]).then(readable).catch(() => null)) }
    busy.current = false
    if (!went.lost) sent.current = null
    setPhase(went.lost ? 'lost' : all ? 'done' : 'half')
  }, [display, send])
  return {
    phase, step, parts, back, limits,
    /** While the answer of a piece is not known, the form of that press goes on: another body would be refused for its key. */
    press: useCallback((f, t, past = false) => { if (!sent.current) sent.current = { f, t, past }; void run() }, [run]),
    again: useCallback(() => void run(), [run]),
    close: useCallback(() => setPhase((p) => (p === 'building' || p === 'lost' ? p : 'idle')), []),
  }
}
