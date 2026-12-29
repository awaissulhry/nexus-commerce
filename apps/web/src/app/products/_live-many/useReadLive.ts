'use client'

/**
 * The two walks of "Read from the shop": asking the channel, and taking over. One listing after the other; Stop ends after the one
 * that runs. What was read or saved until then stays. A place that fails three times in a row is not asked any more.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CommandKey } from '@/lib/command-key'
import { send as sendOnce, type Answer } from '../../insights/_lib/api'
import { send } from '../_tabs/api'
import { plural } from '../_tabs/places'
import { DOWN_AFTER, jobsOf, lookKey, takeBody, withoutLines, type Chosen, type LiveLook, type LivePlaces, type TakeAnswer } from './model'

export interface Walk { what: 'read' | 'take'; at: number; of: number; started: number }
/** Everything this window brought in, with one Undo for all of it. */
export interface Taken { n: number; undo: () => Promise<Undone> }
/** Null: everything is as it was. `said`: it ended, and this is what is true now. A string: it did not go, it can be tried again. */
export type Undone = string | null | { said: string }
const DOOR = '/products-tabs/read-live'
type Job = Pick<LiveLook, 'id' | 'spot'>

export function useReadLive(ids: readonly string[], onSaved?: () => void) {
  const [places, setPlaces] = useState<LivePlaces | null>(null), [problem, setProblem] = useState<string | null>(null), [looks, setLooks] = useState<Readonly<Record<string, LiveLook>>>({}), [trouble, setTrouble] = useState<Readonly<Record<string, string[]>>>({}), [down, setDown] = useState<Readonly<Record<string, string>>>({}), [walk, setWalk] = useState<Walk | null>(null), [taken, setTaken] = useState(0), [already, setAlready] = useState(0), [final, setFinal] = useState(false)
  const stop = useRef(false), alive = useRef(true), undos = useRef<string[]>([]), count = useRef(0), touched = useRef(new Map<string, Job>()), keys = useRef(new Map<string, CommandKey>())
  useEffect(() => { alive.current = true; return () => { alive.current = false; stop.current = true } }, [])

  const start = useCallback(async () => {
    setProblem(null)
    const a = await send<LivePlaces>(`${DOOR}/places`, { ids })
    if (!alive.current) return
    if (a.data) setPlaces(a.data); else { setProblem(a.error); setFinal(a.status === 400 || a.status === 403) }
  }, [ids])
  useEffect(() => { void start() }, [start])

  const look = useCallback(async (id: string, spot: string): Promise<LiveLook | string> => { const a = await send<LiveLook>(`${DOOR}/look`, { id, spot }); return a.data ?? a.error ?? '' }, [])
  const put = useCallback((l: LiveLook) => setLooks((x) => ({ ...x, [lookKey(l)]: l })), [])

  /** One press, one answer: when none comes it is asked once more with the same key, so the Undo of what was saved is not lost. */
  const once = useCallback(async <T,>(path: string, body: unknown): Promise<Answer<T>> => {
    const name = `${path} ${JSON.stringify(body)}`, key = keys.current.get(name) ?? new CommandKey()
    keys.current.set(name, key)
    let a = await sendOnce<T>('POST', `${DOOR}${path}`, body, key)
    if (!a.status) { await new Promise((r) => setTimeout(r, 1_500)); a = await sendOnce<T>('POST', `${DOOR}${path}`, body, key) }
    if (!key.pending) keys.current.delete(name)
    return a
  }, [])

  const walkOver = useCallback(async (jobs: readonly Job[]) => {
    const fails: Record<string, number> = {}, gone = new Set<string>()
    stop.current = false; setProblem(null); setDown({})
    for (let i = 0; i < jobs.length && !stop.current; i++) {
      const job = jobs[i]
      if (gone.has(job.spot)) continue
      setWalk((w) => ({ what: 'read', at: i, of: jobs.length, started: w?.started ?? Date.now() }))
      const answer = await look(job.id, job.spot)
      if (!alive.current) return
      // Nexus itself does not answer: asking on makes no sense.
      if (typeof answer === 'string') { setProblem(answer); break }
      put(answer)
      fails[job.spot] = answer.down ? (fails[job.spot] ?? 0) + 1 : 0
      if (fails[job.spot] >= DOWN_AFTER && jobs.slice(i + 1).some((j) => j.spot === job.spot)) { gone.add(job.spot); setDown((d) => ({ ...d, [job.spot]: answer.stop ?? '' })) }
    }
    setWalk(null)
  }, [look, put])
  const read = useCallback((spots: ReadonlySet<string>) => walkOver(places ? jobsOf(places, spots, looks) : []), [places, looks, walkOver])
  const again = useCallback((l: Job) => { setTrouble((t) => ({ ...t, [lookKey(l)]: [] })); return walkOver([l]) }, [walkOver])

  const take = useCallback(async (chosen: readonly Chosen[]): Promise<string[]> => {
    const answered: string[] = []
    stop.current = false; setProblem(null); setAlready(0)
    let n = 0, before = 0
    for (let i = 0; i < chosen.length && !stop.current; i++) {
      const c = chosen[i], key = lookKey(c.look)
      setWalk((w) => ({ what: 'take', at: i, of: chosen.length, started: w?.started ?? Date.now() }))
      const a = await once<TakeAnswer>('/take', takeBody(c))
      if (a.data === null) { setTrouble((t) => ({ ...t, [key]: [a.error] })); if (!a.status) break; continue }
      answered.push(key); before += a.data.already; n += a.data.saved; count.current += a.data.saved
      if (a.data.undo) { undos.current.push(a.data.undo); touched.current.set(key, { id: c.look.id, spot: c.look.spot }) }
      setTaken(count.current)
      setTrouble((t) => ({ ...t, [key]: a.data.problems.map((p) => `${p.label}: ${p.words}`) }))
      // Not all of it came in: what Nexus holds now is read again, so that no line shows an old word.
      if (a.data.problems.length) { const fresh = await look(c.look.id, c.look.spot); if (typeof fresh !== 'string') put(fresh) } else put(withoutLines(c.look, c.lines))
    }
    if (alive.current) { setWalk(null); setAlready(before) }
    if (n) onSaved?.()
    return answered
  }, [look, put, once, onSaved])

  /** Takes back everything this window brought in, the last one first. What somebody changed since stays, and it is said. */
  const undo = useCallback(async (): Promise<Undone> => {
    let kept = 0
    while (undos.current.length) {
      const a = await once<{ back: number; kept: number }>('/undo', { undo: undos.current[undos.current.length - 1] })
      // 410: it was taken back already. Nothing is left to do for it.
      if (a.data === null && a.status !== 410) { onSaved?.(); return a.error }
      kept += a.data?.kept ?? 0; undos.current.pop()
    }
    const jobs = [...touched.current.values()]
    count.current = 0; touched.current.clear(); onSaved?.()
    // The listings that went back are read again: their differences are there once more.
    if (alive.current) { setTaken(0); setTrouble({}); setLooks((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !jobs.some((j) => lookKey(j) === k)))); void walkOver(jobs) }
    return kept ? { said: `${plural(kept, 'value')} ${kept === 1 ? 'was' : 'were'} changed since. ${kept === 1 ? 'It stays' : 'They stay'}, the rest is as it was.` } : null
  }, [once, onSaved, walkOver])

  return useMemo(() => ({ places, problem, looks, trouble, down, walk, taken, already, /** Trying again would say the same. */ final, start, read, again, take, undo, stop: () => { stop.current = true } }), [places, problem, looks, trouble, down, walk, taken, already, final, start, read, again, take, undo])
}
