'use client'

/**
 * What the window "Copy to other markets" for many products does: it looks at one product after the other (a few at once), then
 * copies what is ticked one product after the other. Stop ends after the one that runs; what was read or copied until then stays.
 * Everything one window copied carries one name (`run`), so it is taken back together, also after the page was closed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { withWords } from '../[id]/edit/_studio/copy-markets/model'
import { plural } from '../_tabs/places'
import { askPlan, askStart, askWords, copyOne, takeBack, type WordAsk } from './api'
import { canGo, chunks, isOpen, jobsOf, MOST, planBody, putLook, questionsOf, ticksAfter, ticksFor, troubleWords, withoutWritten, type Choice, type Lists, type Look, type ManyStart, type Question, type Typed } from './model'

const LOOKS_AT_ONCE = 3, WORDS_AT_ONCE = 20, UNDO_AT_ONCE = 10, WORDS_OF_A_LIST = 150
/** The right is gone or the person is signed out: the next product would say the same. */
const ENDS = [0, 401, 403]

export interface Walk { what: 'look' | 'words' | 'copy' | 'undo'; at: number; of: number; started: number }
/** Null: everything is as it was. `said`: it ended, and this is what is true now. A string: it did not go, it can be tried again. */
export type Undone = string | null | { said: string }
export interface Copied { values: number; products: number; undo: () => Promise<Undone> }

export function useCopyMany(ids: readonly string[], onSaved?: () => void) {
  const [start, setStart] = useState<ManyStart | null>(null), [problem, setProblem] = useState<string | null>(null), [final, setFinal] = useState(false)
  const [choice, setChoice] = useState<Choice | null>(null), [looks, setLooks] = useState<readonly Look[]>([]), [lists, setLists] = useState<Lists>({}), [walk, setWalk] = useState<Walk | null>(null)
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set()), [typed, setTyped] = useState<Typed>({}), [byAi, setByAi] = useState<ReadonlySet<string>>(new Set()), [proposed, setProposed] = useState<number | null>(null)
  const [trouble, setTrouble] = useState<Readonly<Record<string, string[]>>>({}), [copied, setCopied] = useState<{ values: number; products: number; /** Which press it was. */ press: number; undone: boolean } | null>(null)
  const stop = useRef(false), alive = useRef(true), running = useRef(false), run = useRef(''), undos = useRef<string[]>([]), done = useRef({ values: 0, products: new Set<string>() }), now = useRef<readonly Look[]>([]), words = useRef<Typed>({})
  useEffect(() => { alive.current = true; return () => { alive.current = false; stop.current = true } }, [])

  const load = useCallback(async () => {
    if (!ids.length || ids.length > MOST) return
    setProblem(null)
    const a = await askStart(ids)
    if (!alive.current) return
    if (a.data) setStart(a.data); else { setProblem(a.error); setFinal(a.status === 400 || a.status === 403) }
  }, [ids])
  useEffect(() => { void load() }, [load])

  const put = useCallback((next: Look) => { const before = now.current.find((l) => l.id === next.id); now.current = putLook(now.current, next); setLooks(now.current); if (before) setTicks((t) => ticksAfter(t, before.items, next.items)) }, [])
  /** One product read again; the answer says when nothing more can be asked. */
  const lookAt = useCallback(async (id: string, want: Choice): Promise<string | null> => {
    const product = start?.products.find((p) => p.id === id)
    if (!start || !product) return null
    const a = await askPlan(id, planBody(product, start.places, want))
    if (!alive.current) return null
    if (a.data) { const { lists: more, items } = a.data; setLists((l) => ({ ...l, ...more })); put({ id, items, problem: null }); return null }
    if (ENDS.includes(a.status)) return a.error
    put({ id, items: [], problem: a.error }); return null
  }, [start, put])
  /** One walk at a time: two presses in one moment are one. */
  const walking = useCallback(async (what: Walk['what'], of: number, work: (step: (at: number) => void) => Promise<string | null>) => {
    if (running.current) return
    running.current = true; stop.current = false; setProblem(null); setWalk({ what, at: 0, of, started: Date.now() })
    const ended = await work((at) => { if (alive.current) setWalk((w) => w && { ...w, at }) })
    running.current = false
    if (alive.current) { setWalk(null); if (ended) setProblem(ended) }
  }, [])

  const look = useCallback((want: Choice, only?: readonly string[]) => {
    if (!start) return
    const jobs = only ?? canGo(start, want.from).map((p) => p.id).filter((id) => !now.current.some((l) => l.id === id && !l.problem))
    setChoice(want)
    return walking('look', jobs.length, async (step) => {
      let next = 0, read = 0, ended: string | null = null
      await Promise.all(Array.from({ length: Math.min(LOOKS_AT_ONCE, jobs.length) }, async () => { while (next < jobs.length && !stop.current && ended === null) { const id = jobs[next++], end = await lookAt(id, want); if (end !== null) ended = end; else step(++read) } }))
      return ended
    })
  }, [start, walking, lookAt])
  /** Another choice: the plan is made new, and nothing is ticked. */
  const chooseAgain = useCallback(() => { if (running.current) return; now.current = []; setLooks([]); setLists({}); setTicks(new Set()); words.current = {}; setTyped({}); setByAi(new Set()); setProposed(null); setTrouble({}); setProblem(null); setChoice(null) }, [])

  const flip = useCallback((keys: readonly string[], to: boolean) => setTicks((t) => { const x = new Set(t); for (const k of keys) if (to) x.add(k); else x.delete(k); return x }), [])
  const say = useCallback((q: Question, value: string) => { words.current = { ...words.current, [q.key]: value }; setTyped(words.current); setByAi((a) => { const x = new Set(a); x.delete(q.key); return x }); setTicks((t) => ticksFor(t, q, value)) }, [])
  /** The AI proposes a word for each question that is still open. Nothing is ticked: a person looks first. */
  const propose = useCallback(() => {
    const asks = questionsOf(now.current).filter((q) => isOpen(q, words.current) && q.from), parts = chunks(asks, WORDS_AT_ONCE)
    setProposed(null)
    return walking('words', asks.length, async (step) => {
      let n = 0
      for (const [i, part] of parts.entries()) {
        if (stop.current) break
        const a = await askWords(part[0].products[0], part.map((q): WordAsk => ({ key: q.key, label: q.label, value: q.from, spot: q.spot, options: q.open || !q.list ? null : (lists[q.list] ?? []).slice(0, WORDS_OF_A_LIST), max: q.max })))
        if (!alive.current) return null
        if (a.data === null) { setProposed(n); return a.error }
        const next = withWords(words.current, a.data.words)
        n += next.taken.length; words.current = next.typed
        setTyped(next.typed); setByAi((x) => new Set([...x, ...next.taken]))
        step(Math.min(asks.length, (i + 1) * WORDS_AT_ONCE))
      }
      setProposed(n)
      return null
    })
  }, [walking, lists])

  const copy = useCallback(() => {
    const jobs = jobsOf(now.current, ticks, typed), want = choice
    if (!jobs.length || !want || !start) return
    run.current ||= crypto.randomUUID()
    const press = (copied?.press ?? 0) + 1
    return walking('copy', jobs.length, async (step) => {
      let saved = 0, ended: string | null = null
      for (const [i, { look: one, writes }] of jobs.entries()) {
        if (stop.current) break
        step(i)
        const a = await copyOne(one.id, writes, run.current)
        if (a.data === null) { if (alive.current) setTrouble((t) => ({ ...t, [one.id]: [a.error] })); if (ENDS.includes(a.status)) { ended = a.error; break } continue }
        const { data } = a
        undos.current.push(...data.undo); saved += data.saved
        if (data.saved) { done.current.values += data.saved; done.current.products.add(one.id); if (alive.current) setCopied({ values: done.current.values, products: done.current.products.size, press, undone: false }) }
        if (!alive.current) continue
        setTrouble((t) => ({ ...t, [one.id]: troubleWords(start.places, data.problems) }))
        // A place that was not saved is read again, so that nobody ticks an old word.
        if (!data.problems.length) put(withoutWritten(one, writes)); else ended = await lookAt(one.id, want)
        if (ended) break
      }
      if (saved) onSaved?.()
      return ended
    })
  }, [walking, ticks, typed, choice, start, copied, put, lookAt, onSaved])

  /** Takes these lines back, the last ones first. What somebody changed since stays, and it is said. */
  const back = useCallback(async (list: string[], step?: (at: number) => void): Promise<Undone> => {
    const all = list.length
    let kept = 0
    while (list.length) {
      const part = list.slice(-UNDO_AT_ONCE), a = await takeBack(part)
      // 410: it was taken back already. Nothing is left to do for it.
      if (a.data === null && a.status !== 410) { onSaved?.(); return a.error }
      kept += a.data?.kept ?? 0; list.splice(-part.length); step?.(all - list.length)
    }
    onSaved?.()
    return kept ? { said: `${plural(kept, 'value')} ${kept === 1 ? 'was' : 'were'} changed since. ${kept === 1 ? 'It stays' : 'They stay'}, the rest is as it was.` } : null
  }, [onSaved])
  const undo = useCallback(async (): Promise<Undone> => {
    // The window is closed: only the taking back is left to do.
    if (!alive.current) return back(undos.current)
    if (running.current) return 'Nexus still works. Wait a moment, or stop it.'
    const touched = [...done.current.products]
    let answer: Undone = null
    await walking('undo', undos.current.length, async (step) => { answer = await back(undos.current, step); return null })
    if (typeof answer !== 'string') { done.current = { values: 0, products: new Set() }; if (alive.current) { setCopied((c) => c && { ...c, undone: true }); setTrouble({}); if (choice) void look(choice, touched) } }
    return answer
  }, [back, walking, look, choice])
  /** The last press of this person, from before this window was opened. */
  const undoLast = useCallback(async (): Promise<Undone> => {
    if (running.current) return 'Nexus still works. Wait a moment, or stop it.'
    const list = [...(start?.last?.undo ?? [])].reverse()
    let answer: Undone = null
    await walking('undo', list.length, async (step) => { answer = await back(list, step); return null })
    return answer
  }, [start, back, walking])

  return { start, problem, final, choice, looks, lists, walk, ticks, typed, byAi, proposed, trouble, copied, load, look, chooseAgain, flip, say, propose, copy, undo, undoLast, stop: () => { stop.current = true } }
}
