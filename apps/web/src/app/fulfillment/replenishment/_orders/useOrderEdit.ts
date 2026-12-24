'use client'

/**
 * Purchase orders — what a person types in an order's window. A draft saves itself a moment after the last key ("Draft
 * saved"), Undo brings back what stood there when the window opened. An order the supplier has is only changed by the button.
 * A save never writes over what somebody else changed: then the window says so and offers their numbers.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CommandKey } from '@/lib/command-key'
import { BuyingRefusal, placeOrders, wordsOf } from '../_buying/api'
import type { OrderWindow } from '../_buying/types'
import { draftOf, isChanged, type OrderDraft } from './poWindowModel'

export type SaveState = 'idle' | 'waiting' | 'saving' | 'saved' | 'failed'
interface Edit { id: string; version: number; start: OrderDraft; saved: OrderDraft; now: OrderDraft; supplierId: string | null }
const WAIT = 900

export function useOrderEdit(w: OrderWindow | null, onSaved: () => void) {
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

  /** Writes what is typed. True: it stands on the server. */
  const save = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (running.current) await running.current
    const e = ref.current
    if (!e || !e.supplierId || !isChanged(e.now, e.saved)) return true
    setState('saving'); setProblem(null)
    const work = (async () => {
      const sent = e.now
      try {
        const [row] = await placeOrders(new CommandKey(), {
          action: 'draft', source: 'HAND',
          blocks: [{
            key: e.id, orderId: e.id, version: e.version, supplierId: e.supplierId, warehouseId: sent.warehouseId, date: sent.date, language: sent.language, notes: sent.notes?.trim() || null, ...(sent.paymentTerms === undefined ? {} : { paymentTerms: sent.paymentTerms }),
            lines: sent.rows.flatMap((r) => r.cells.filter((c) => c.quantity > 0 && c.productId).map((c) => { const cost = r.costPerSize ? c.unitCostCents : r.unitCostCents ?? c.unitCostCents; return { productId: c.productId, sku: c.sku, quantity: c.quantity, ...(cost == null ? {} : { unitCostCents: cost }), note: c.note ?? null } })),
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
    setState('waiting')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), WAIT)
  }, [w, byItself, save, setEdit])

  const undo = useCallback(() => {
    const e = ref.current
    if (!e) return
    if (byItself && isChanged(e.start, e.saved)) { setEdit({ ...e, now: e.start }); void save().then((ok) => { if (ok) { setEdit(null); setState('idle') } }) } else { setEdit(null); setState('idle'); setProblem(null) }
  }, [byItself, save, setEdit])
  const drop = useCallback(() => { if (timer.current) clearTimeout(timer.current); setEdit(null); setState('idle'); setProblem(null) }, [setEdit])

  // Everything typed is on the server and a newer version came: somebody else changed the order, theirs is shown.
  useEffect(() => { const e = ref.current; if (e && w && e.id === w.id && w.version > e.version && !isChanged(e.now, e.saved)) setEdit(null) }, [w, setEdit])
  // Another order, or the window closes: what waits is written first.
  const id = w?.id
  useEffect(() => () => { if (timer.current) void save() }, [id, save])

  return { now, dirty, unsaved, state, problem, change, save, undo, drop, version: mine?.version ?? w?.version ?? 0, start: mine?.start ?? now }
}
export type OrderEdit = ReturnType<typeof useOrderEdit>
