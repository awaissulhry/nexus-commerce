'use client'

/**
 * Purchase orders — what a person types in an order's window. A draft saves itself a moment after the last key ("Draft
 * saved"), Undo brings back what stood there when the window opened. An order the supplier has is only changed by the button.
 * A save never writes over what somebody else changed: then the window says so and offers their numbers.
 * A field nobody can read ("12,5" pieces) holds the save: what stands there is never another number on the server.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CommandKey } from '@/lib/command-key'
import { BuyingRefusal, placeOrders, wordsOf } from '../_buying/api'
import type { OrderWindow } from '../_buying/types'
import { dayIsOver, linesOf } from '../_buying/orderModel'
import { unreadWords } from '../_buying/sizeModel'
import { draftOf, isChanged, type OrderDraft } from './poWindowModel'

export type SaveState = 'idle' | 'waiting' | 'held' | 'saving' | 'saved' | 'failed'
interface Edit { id: string; version: number; start: OrderDraft; saved: OrderDraft; now: OrderDraft; supplierId: string | null }
const WAIT = 900
/** A field nobody can read, or a new day that is over: the server saves neither. */
const cannotSave = (now: OrderDraft, saved: OrderDraft) => unreadWords(now.rows) ?? (now.date !== saved.date ? dayIsOver(now.date) : null)

/** `onLost`: the window went away by another road (the Back button of the browser), and its last save did not arrive. */
export function useOrderEdit(w: OrderWindow | null, onSaved: () => void, onLost?: (number: string) => void) {
  const [edit, setEditState] = useState<Edit | null>(null)
  const [state, setState] = useState<SaveState>('idle')
  const [problem, setProblem] = useState<{ words: string; theirs: boolean } | null>(null)
  const ref = useRef<Edit | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const running = useRef<Promise<boolean> | null>(null)
  const setEdit = useCallback((e: Edit | null) => { ref.current = e; setEditState(e) }, [])
  const byItself = w?.group === 'to-send' && !!w.supplier
  const mine = edit && edit.id === w?.id ? edit : null
  const now = mine ? mine.now : w ? draftOf(w) : null
  const dirty = !!mine && isChanged(mine.now, mine.start)
  const unsaved = !!mine && isChanged(mine.now, mine.saved)

  /** Writes what is typed. True: it stands on the server. `quiet`: by itself, a moment after the last key: a half typed number is no fault yet. */
  const save = useCallback(async (quiet = false): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (running.current) await running.current
    const e = ref.current
    if (!e || !e.supplierId || !isChanged(e.now, e.saved)) { setState((s) => (s === 'waiting' ? 'saved' : s)); return true }
    const unread = cannotSave(e.now, e.saved)
    if (unread) { setState('held'); if (!quiet) setProblem({ words: `${unread}.`, theirs: false }); return false }
    setState('saving'); setProblem(null)
    const work = (async () => {
      const sent = e.now
      try {
        const [row] = await placeOrders(new CommandKey(), {
          action: 'draft', source: 'HAND',
          blocks: [{
            key: e.id, orderId: e.id, version: e.version, supplierId: e.supplierId, warehouseId: sent.warehouseId, date: sent.date, language: sent.language, notes: sent.notes?.trim() || null, ...(sent.paymentTerms === undefined ? {} : { paymentTerms: sent.paymentTerms }),
            // Every line stands in this window, also one without a product of ours.
            allLines: true, lines: linesOf(sent.rows).map((l) => ({ ...l, note: l.note ?? null })),
          }],
        })
        if (row.outcome === 'REFUSED') throw new BuyingRefusal(row.words, 409, row.code, null)
        const latest = ref.current
        if (latest?.id === e.id) setEdit({ ...latest, version: row.version ?? latest.version, saved: sent })
        setState('saved'); onSaved()
        return true
      } catch (error) {
        setState('failed'); setProblem({ words: wordsOf(error), theirs: error instanceof BuyingRefusal && error.code === 'VERSION' })
        return false
      }
    })()
    running.current = work
    const done = await work
    running.current = null
    return done
  }, [onSaved, setEdit])

  const change = useCallback((next: Partial<OrderDraft>) => {
    if (!w) return
    const old = ref.current?.id === w.id ? ref.current : null
    const start = old?.start ?? draftOf(w)
    setEdit({ id: w.id, version: old?.version ?? w.version, supplierId: w.supplier?.id ?? null, start, saved: old?.saved ?? start, now: { ...(old?.now ?? start), ...next } })
    if (!byItself) return
    setState('waiting'); setProblem(null)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(true), WAIT)
  }, [w, byItself, save, setEdit])

  const undo = useCallback(() => {
    const e = ref.current
    if (!e) return
    // An old day that is over cannot come back: everything else does.
    const back = dayIsOver(e.start.date) ? { ...e.start, date: e.saved.date } : e.start
    if (byItself && isChanged(back, e.saved)) { setEdit({ ...e, now: back }); void save().then((ok) => { if (ok) { setEdit(null); setState('idle') } }) } else { setEdit(null); setState('idle'); setProblem(null) }
  }, [byItself, save, setEdit])
  /** What is typed was written by another door ("Save and tell the supplier"): it stays on screen until the server's own answer comes. */
  const kept = useCallback(() => { const e = ref.current; if (e) setEdit({ ...e, start: e.now, saved: e.now }); setState('idle'); setProblem(null) }, [setEdit])
  const drop = useCallback(() => { if (timer.current) clearTimeout(timer.current); setEdit(null); setState('idle'); setProblem(null) }, [setEdit])

  // Everything typed is on the server and a newer version came: somebody else changed the order, theirs is shown.
  useEffect(() => { const e = ref.current; if (e && w && e.id === w.id && w.version > e.version && !isChanged(e.now, e.saved)) setEdit(null) }, [w, setEdit])
  // Another order, or the window closes: what waits is written first.
  const id = w?.id, number = w?.number
  const lost = useRef(onLost); lost.current = onLost
  useEffect(() => () => { if (timer.current) void save(true).then((ok) => { if (!ok && number) lost.current?.(number) }) }, [id, number, save])

  /** The version on the screen, also right after a save (the next drawing comes later). */
  const versionNow = () => { const e = ref.current; return e && e.id === w?.id ? e.version : w?.version ?? 0 }

  /** Typed, and lost when the window closes now: a change of an order the supplier has, or a field nobody can read. */
  const wouldLose = unsaved && (!byItself || !!(mine && cannotSave(mine.now, mine.saved)))

  return { now, dirty, unsaved, wouldLose, state, problem, change, save, undo, drop, kept, /** Something was typed since the server's last answer. */ typed: !!mine, version: mine?.version ?? w?.version ?? 0, versionNow, start: mine?.start ?? now }
}
export type OrderEdit = ReturnType<typeof useOrderEdit>
