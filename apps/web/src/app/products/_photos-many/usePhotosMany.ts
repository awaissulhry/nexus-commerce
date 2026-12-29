'use client'

/**
 * What the window "Send only the photos" does (28 December 2026): it asks the plan in small parts, lets Nexus look at the shops when
 * a place was not read today, hands the ticked places over under one key, and then only looks how far the send is. The worker
 * sends, so the window may close; only the handing over waits for it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { askLook, askPlan, lastSends, readSend, retrySend, sendMany, stopSend } from './api'
import { chunks, merge, MOST, nextSteps, type Chosen, type LastSend, type ManyFamily, type ManyRefusal, type ManySend } from './model'

const LOOKS_AT_ONCE = 4, LOOK_EVERY = 1500, LOOK_MOST = 5 * 60_000, READ_EVERY = 3000, READ_LATER = 30_000
const rest = (ms: number) => new Promise((done) => setTimeout(done, ms))

export interface Step { done: number; all: number }
export function usePhotosMany(first: readonly string[]) {
  const [ids, setIds] = useState<readonly string[]>(first), [round, setRound] = useState(0)
  const [families, setFamilies] = useState<ManyFamily[]>([]), [missing, setMissing] = useState(0), [asked, setAsked] = useState(0), [problem, setProblem] = useState<string | null>(null)
  const [looking, setLooking] = useState<Step | null>(null), [handing, setHanding] = useState<Step | null>(null), [refused, setRefused] = useState<ManyRefusal[]>([])
  const [press, setPress] = useState<string | null>(null), [sent, setSent] = useState<ManySend | null>(null), [last, setLast] = useState<LastSend | null>(null), [busy, setBusy] = useState(false)
  const alive = useRef(true), looks = useRef(0), running = useRef(false), handed = useRef<{ press: string; parts: Chosen['families'][]; at: number; started: number; no: ManyRefusal[] } | null>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const many = ids.length > MOST

  // ── The plan ── one part after the other; what is there already can be read meanwhile.
  useEffect(() => {
    if (!ids.length || many || press) return
    let on = true
    setProblem(null)
    void (async () => {
      let at = 0
      for (const part of chunks(ids)) {
        const answer = await askPlan(part)
        if (!on) return
        if (!answer.data) { setProblem(answer.error); return }
        const { families: next, missing: gone } = answer.data
        at += part.length
        setFamilies((old) => merge(old, next)); setMissing((n) => n + gone.length); setAsked(at)
      }
    })()
    return () => { on = false }
  }, [ids, round, many, press])
  /** From the beginning: for these products, or for the same ones again. */
  const plan = useCallback((next?: readonly string[]) => { setFamilies([]); setMissing(0); setAsked(0); setRefused([]); setPress(null); setSent(null); if (next) setIds(next); setRound((n) => n + 1) }, [])
  useEffect(() => { void lastSends().then((a) => { if (alive.current) setLast(a.data?.sends[0] ?? null) }) }, [])

  // ── Look at the shops ── a few products at a time; a place that is read stands in the plan at once.
  const look = useCallback(async (places: Array<{ family: string; key: string }>) => {
    const byFamily = [...new Set(places.map((p) => p.family))].map((id) => ({ id, keys: places.filter((p) => p.family === id).map((p) => p.key) }))
    const mine = ++looks.current
    setLooking({ done: 0, all: places.length }); setProblem(null)
    let next = 0, failed: string | null = null
    const stop = () => !alive.current || looks.current !== mine || failed !== null
    await Promise.all(Array.from({ length: Math.min(LOOKS_AT_ONCE, byFamily.length) }, async () => {
      while (next < byFamily.length && !stop()) {
        const { id, keys } = byFamily[next++]
        for (const key of keys) { if (stop()) return; const a = await askLook(id, key); if (!a.data && a.status !== 404 && a.status !== 409) { failed = a.error; return } }
        for (const until = Date.now() + LOOK_MOST; !stop(); ) {
          await rest(LOOK_EVERY)
          if (!alive.current) return
          const a = await askPlan([id])
          if (!alive.current) return
          if (!a.data) { failed = a.error; return }
          const { families: answer } = a.data
          setFamilies((old) => merge(old, answer))
          if (Date.now() > until || !answer.some((f) => f.places.some((p) => p.reading && keys.includes(p.key)))) break
        }
        if (!stop()) setLooking((now) => now && { ...now, done: now.done + keys.length })
      }
    }))
    if (!alive.current || looks.current !== mine) return
    setLooking(null)
    if (failed) setProblem(failed)
  }, [])

  // ── The press ── the same key for every part, also after a lost answer: nothing starts twice.
  const handOver = useCallback(async () => {
    const work = handed.current
    // Two presses in one moment are one: a second round beside the first would jump over a part.
    if (!work || running.current) return
    running.current = true
    const all = work.parts.reduce((n, p) => n + p.length, 0), done = () => work.parts.slice(0, work.at).reduce((n, p) => n + p.length, 0)
    setBusy(true); setProblem(null); setHanding({ done: done(), all })
    while (work.at < work.parts.length) {
      const answer = await sendMany(work.press, work.parts[work.at])
      if (!alive.current) return
      if (!answer.data) { running.current = false; setBusy(false); setProblem(answer.error); return }
      work.at++; work.started += answer.data.started.length; work.no.push(...answer.data.refused)
      setHanding({ done: done(), all })
    }
    handed.current = null; running.current = false
    setBusy(false); setHanding(null); setRefused(work.no)
    if (work.started) { setPress(work.press); return }
    // Nothing went: the plan is read again, so that each row says why.
    setFamilies([]); setMissing(0); setAsked(0); setRound((n) => n + 1)
  }, [])
  const go = useCallback((choice: Chosen) => { if (handed.current) return; handed.current = { press: crypto.randomUUID(), parts: chunks(choice.families), at: 0, started: 0, no: [] }; setRefused([]); return handOver() }, [handOver])
  /** A part did not arrive and the person does not want the rest: what was handed over is shown. */
  const enough = useCallback(() => { const work = handed.current; handed.current = null; setHanding(null); setProblem(null); if (work) { setRefused(work.no); if (work.started || work.at < work.parts.length) setPress(work.press) } }, [])

  // ── How far it is ──
  const watch = press && (!sent || sent.open ? READ_EVERY : sent.counts.SENT ? READ_LATER : 0)
  useEffect(() => {
    if (!press) return
    let on = true
    const ask = async () => { const a = await readSend(press); if (!on) return; if (a.data) { setSent(a.data); setProblem(null) } else setProblem(a.status === 404 ? 'Nothing of this send was handed over.' : a.error) }
    if (!sent || sent.press !== press) void ask()
    if (!watch) return () => { on = false }
    const timer = window.setInterval(() => void ask(), watch)
    return () => { on = false; window.clearInterval(timer) }
  }, [press, watch]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (work: () => Promise<{ data: unknown; error: string | null }>) => {
    if (!press) return
    setBusy(true); setProblem(null)
    const answer = await work()
    if (!alive.current) return
    const now = await readSend(press)
    if (!alive.current) return
    if (now.data) setSent(now.data)
    setBusy(false)
    if (answer.data === null && answer.error) setProblem(answer.error)
  }
  const stop = () => act(() => stopSend(press!))
  const again = (what: 'FAILED' | 'STOPPED') => act(async () => {
    const steps = nextSteps(sent!), no: ManyRefusal[] = []
    setRefused([])
    for (const part of chunks(what === 'FAILED' ? steps.again : steps.stopped)) {
      const a = await retrySend(press!, what, part)
      if (!a.data) { setRefused(no); return a }
      no.push(...a.data.refused)
    }
    setRefused(no)
    return { data: true, error: null }
  })
  return { ids, many, families, missing, asked, problem, looking, handing, refused, press, sent, last, busy, plan, look, stopLooking: () => { looks.current++; setLooking(null) }, go, goOn: handOver, enough, open: (id: string) => { setSent(null); setRefused([]); setProblem(null); setPress(id) }, stop, again }
}
export type PhotosManyState = ReturnType<typeof usePhotosMany>
