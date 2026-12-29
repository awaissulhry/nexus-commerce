'use client'

/**
 * Messages — what a person does to chats: done, nothing to do, snooze, who answers, delete. The change stands on the screen
 * before the server answers; a refusal puts everything back and says why; "Undo" stands for ten seconds (Z does the same).
 */
import { createElement, useCallback, useEffect, useRef } from 'react'
import type { ThreadChange, ThreadChangeAnswer, ThreadRow, ThreadView } from '@nexus/shared/messages'
import { useToast } from '@/design-system/components'
import { UndoToast, type UndoEntry } from '../_parts/UndoToast'
import { messagesPath, paths, send } from './api'
import { howMany, overlayOf, type Overlay } from './listModel'
import type { Threads } from './useThreads'

export interface Changes {
  /** Changes chats the page shows. `words` = the sentence with Undo; null = say nothing. */
  change: (rows: readonly ThreadRow[], change: ThreadChange, words: string | null, afterUndo?: () => void) => Promise<boolean>
  remove: (rows: readonly ThreadRow[], what: 'delete' | 'restore' | 'erase') => Promise<boolean>
  /** Something else that can be taken back with Z. */
  offer: (words: string, undo: () => Promise<string | null>) => void
  undoLast: () => void
}

const UNDO_FOR = 10_000

export function useChanges({ threads, view, people, onChanged }: { threads: Threads; view: ThreadView; people: (userId: string) => string; onChanged: (ids: readonly string[]) => void }): Changes {
  const { toast } = useToast()
  const last = useRef<{ entry: UndoEntry; until: number } | null>(null)
  const latest = useRef({ threads, view, people, onChanged })
  useEffect(() => { latest.current = { threads, view, people, onChanged } })

  const offer = useCallback((words: string, undo: () => Promise<string | null>) => {
    // The button and the key Z are one press: the second one finds it used, and the message says what happened.
    const entry: UndoEntry = {
      state: { step: 'ready', problem: null }, listeners: new Set(),
      run: async () => {
        if (entry.state.step !== 'ready') return null
        const tell = (state: UndoEntry['state']) => { entry.state = state; entry.listeners.forEach((listen) => listen()) }
        tell({ step: 'busy', problem: null })
        const problem = await undo()
        tell(problem ? { step: 'ready', problem } : { step: 'done', problem: null })
        return problem
      },
    }
    last.current = { entry, until: Date.now() + UNDO_FOR }
    toast(createElement(UndoToast, { words, entry }), 'success', { duration: UNDO_FOR })
  }, [toast])

  const change = useCallback<Changes['change']>(async (rows, what, words, afterUndo) => {
    const { threads: list, view: place, people: names, onChanged: changed } = latest.current
    const ids = rows.map((row) => row.id)
    if (ids.length === 0) return false
    const now = new Date()
    list.put(new Map<string, Overlay>(rows.map((row) => [row.id, overlayOf(row, what, place, now, names)])))
    const answer = await send<ThreadChangeAnswer>('POST', paths.state, { ids, ...what })
    if (!answer.data) {
      list.drop(ids)
      toast(`${ids.length === 1 ? rows[0].buyer : howMany(ids.length)}: not changed. ${answer.error}`, 'danger', { duration: 7_000 })
      return false
    }
    const { undo, skipped, done } = answer.data
    if (skipped.length > 0 && words) toast(`${howMany(skipped.length)} not changed: ${skipped[0].words}`, 'warning', { duration: 7_000 })
    if (words && undo && done.length > 0) {
      offer(words, async () => {
        const back = await send<ThreadChangeAnswer>('POST', paths.state, { undo })
        if (!back.data) return back.error
        await latest.current.threads.refresh()
        latest.current.onChanged(ids)
        afterUndo?.()
        return null
      })
    } else if (words && done.length > 0) toast(words, 'success')
    await list.settle(ids)
    changed(ids)
    return done.length > 0
  }, [offer, toast])

  const remove = useCallback<Changes['remove']>(async (rows, what) => {
    const { threads: list, onChanged: changed } = latest.current
    const ids = rows.map((row) => row.id)
    list.put(new Map<string, Overlay>(ids.map((id) => [id, { patch: { deleted: what === 'delete' }, hidden: true }])))
    const answer = what === 'delete' ? await send('DELETE', messagesPath('/threads'), { ids }) : await send('POST', messagesPath(what === 'restore' ? '/threads/restore' : '/threads/delete-for-good'), { ids })
    if (answer.error) {
      list.drop(ids)
      toast(answer.error, 'danger', { duration: 7_000 })
      return false
    }
    const count = howMany(ids.length)
    if (what === 'erase') toast(`${count} deleted for good.`, 'success')
    else {
      offer(what === 'delete' ? `${count} deleted.` : `${count} brought back.`, async () => {
        const back = what === 'delete' ? await send('POST', messagesPath('/threads/restore'), { ids }) : await send('DELETE', messagesPath('/threads'), { ids })
        if (back.error) return back.error
        await latest.current.threads.refresh()
        latest.current.onChanged(ids)
        return null
      })
    }
    await list.settle(ids)
    changed(ids)
    return true
  }, [offer, toast])

  const undoLast = useCallback(() => {
    const now = last.current
    if (!now || now.entry.state.step !== 'ready' || Date.now() > now.until) { toast('There is nothing to undo.', 'info'); return }
    void now.entry.run()
  }, [toast])

  return { change, remove, offer, undoLast }
}
