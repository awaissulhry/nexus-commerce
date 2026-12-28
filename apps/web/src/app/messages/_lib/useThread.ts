'use client'

/**
 * Messages — the open chat. A chat that was read before (or that J/K is about to reach) shows at once and is read again
 * behind it; a failed read keeps what stands and says so.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MessageView, ThreadDetail } from '@nexus/shared/messages'
import { get, paths } from './api'
import { joinMessages, refreshed } from './chatModel'

export interface OpenThread {
  detail: ThreadDetail | null
  loading: boolean
  error: { words: string; gone: boolean } | null
  refresh: () => Promise<ThreadDetail | null>
  /** Reads a chat before a person opens it. */
  prefetch: (id: string | null | undefined) => void
  /** The messages before the first one on the page. */
  earlier: () => Promise<void>
  loadingEarlier: boolean
  /** A change of the page's own (a message on its way) until the next read. */
  patch: (id: string, change: (detail: ThreadDetail) => ThreadDetail) => void
}

const KEEP = 40

export function useThread(id: string | null): OpenThread {
  const [known, setKnown] = useState<ReadonlyMap<string, ThreadDetail>>(new Map())
  const [error, setError] = useState<{ id: string; words: string; gone: boolean } | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const reading = useRef(new Map<string, { turn: number; answer: Promise<ThreadDetail | null> }>())
  const turns = useRef(0)
  const current = useRef({ id, known })
  useEffect(() => { current.current = { id, known } })

  const keep = useCallback((detail: ThreadDetail) => setKnown((map) => {
    const next = new Map(map)
    const merged = refreshed(map.get(detail.thread.id) ?? null, detail)
    next.delete(detail.thread.id)
    next.set(detail.thread.id, merged)
    for (const old of next.keys()) { if (next.size <= KEEP) break; if (old !== current.current.id) next.delete(old) }
    return next
  }), [])

  const read = useCallback((which: string, fresh = false): Promise<ThreadDetail | null> => {
    const running = reading.current.get(which)
    if (running && !fresh) return running.answer
    const turn = ++turns.current
    const work = async (): Promise<ThreadDetail | null> => {
      const answer = await get<ThreadDetail>(paths.thread(which))
      // Two reads of one chat can cross: only the newest one may write.
      if (reading.current.get(which)?.turn !== turn) return answer.data
      reading.current.delete(which)
      if (answer.data) { keep(answer.data); setError((old) => (old?.id === which ? null : old)) }
      else if (which === current.current.id) setError({ id: which, words: answer.error, gone: answer.status === 404 })
      return answer.data
    }
    // The network answers later than this line, so the entry stands before `work` looks for it.
    const answer = work()
    reading.current.set(which, { turn, answer })
    return answer
  }, [keep])

  useEffect(() => { if (id) void read(id) }, [id, read])
  const refresh = useCallback(async () => { const now = current.current.id; return now ? read(now, true) : null }, [read])
  const prefetch = useCallback((which: string | null | undefined) => { if (which && !current.current.known.has(which)) void read(which) }, [read])

  const earlier = useCallback(async () => {
    const now = current.current.id
    const detail = now ? current.current.known.get(now) : null
    if (!now || !detail?.messages.length || loadingEarlier) return
    setLoadingEarlier(true)
    const answer = await get<ThreadDetail>(paths.thread(now, detail.messages[0].id))
    setLoadingEarlier(false)
    if (!answer.data) return
    const page = answer.data
    setKnown((map) => {
      const old = map.get(now)
      if (!old) return map
      return new Map(map).set(now, { ...old, messages: joinMessages(page.messages, old.messages), thread: { ...old.thread, hasEarlier: page.thread.hasEarlier }, copy: { ...old.copy, messages: joinWords(page, old) } })
    })
  }, [loadingEarlier])

  const patch = useCallback((which: string, change: (detail: ThreadDetail) => ThreadDetail) => setKnown((map) => { const old = map.get(which); return old ? new Map(map).set(which, change(old)) : map }), [])
  const detail = id ? known.get(id) ?? null : null
  return { detail, loading: !!id && !detail && error?.id !== id, error: error && error.id === id ? error : null, refresh, prefetch, earlier, loadingEarlier, patch }
}

const joinWords = (page: ThreadDetail, old: ThreadDetail): ThreadDetail['copy']['messages'] => {
  const shown = new Set(old.copy.messages.map((message) => message.id))
  return [...page.copy.messages.filter((message) => !shown.has(message.id)), ...old.copy.messages]
}
export const withMessage = (detail: ThreadDetail, message: MessageView): ThreadDetail => ({ ...detail, messages: [...detail.messages.filter((m) => m.id !== message.id), message] })
