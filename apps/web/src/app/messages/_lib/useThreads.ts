'use client'

/**
 * Messages — the list of one place (view, search, channel, order). What was read once shows at once when a person comes
 * back to it; the old rows stay while the new ones are read, and when a read fails (the page then says so: never "All
 * answered"). A press changes the rows before the server answers (`overlay`), the next read settles it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ThreadCounts, ThreadList, ThreadRow, WeekNumbers } from '@nexus/shared/messages'
import { get, messagesPath } from './api'
import { countsWith, drawn, type Overlay } from './listModel'
import { listQuery, type ChatsAddress } from './params'

type Place = Pick<ChatsAddress, 'view' | 'sort' | 'q' | 'place'>
interface Read { rows: ThreadRow[]; next: string | null; counts: ThreadCounts; week: WeekNumbers; readAt: string }

/** Server time − this computer's time, from the newest list: a countdown then runs by the server's clock. */
let skewMs = 0
export const serverSkew = (): number => skewMs

const MAX_ROWS = 500

export interface Threads {
  rows: ThreadRow[]
  /** Nothing was read yet for this place: draw grey rows. */
  loading: boolean
  /** Reading more, or reading again. */
  busy: boolean
  error: string | null
  readAt: string | null
  hasMore: boolean
  counts: ThreadCounts | null
  week: WeekNumbers | null
  refresh: () => Promise<void>
  more: () => Promise<void>
  /** Shows a change at once. */
  put: (overlays: ReadonlyMap<string, Overlay>) => void
  /** The press was refused: the rows are as they were. */
  drop: (ids: readonly string[]) => void
  /** The press went through: read again, then the server's rows stand. */
  settle: (ids: readonly string[]) => Promise<void>
}

export function useThreads(place: Place, enabled: boolean): Threads {
  const key = new URLSearchParams(Object.entries(listQuery(place)).flatMap(([k, v]) => (v ? [[k, v]] : []))).toString()
  const [reads, setReads] = useState<ReadonlyMap<string, Read>>(new Map())
  const [error, setError] = useState<{ key: string; words: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [overlays, setOverlays] = useState<ReadonlyMap<string, Overlay>>(new Map())
  const [last, setLast] = useState<Pick<Read, 'counts' | 'week'> | null>(null)
  const running = useRef<AbortController | null>(null)
  const latest = useRef({ key, place, reads })
  useEffect(() => { latest.current = { key, place, reads } })

  const page = useCallback(async (at: Place, cursor: string | null, signal: AbortSignal) => {
    const before = Date.now()
    const answer = await get<ThreadList>(messagesPath('/threads', listQuery(at, cursor)), signal)
    if (answer.data) skewMs = new Date(answer.data.readAt).getTime() - (before + Date.now()) / 2
    return answer
  }, [])

  const refresh = useCallback(async () => {
    const { key: now, place: at, reads: known } = latest.current
    running.current?.abort()
    const control = new AbortController()
    running.current = control
    setBusy(true)
    try {
      const wanted = Math.min(MAX_ROWS, known.get(now)?.rows.length ?? 0)
      const first = await page(at, null, control.signal)
      if (!first.data) { setError({ key: now, words: first.error }); return }
      const rows = [...first.data.rows]
      let next = first.data.next
      // A person who read further down keeps every row they had.
      while (next && rows.length < wanted) {
        const more = await page(at, next, control.signal)
        if (!more.data) break
        rows.push(...more.data.rows.filter((row) => !rows.some((r) => r.id === row.id)))
        next = more.data.next
      }
      const { counts, week, readAt } = first.data
      setReads((map) => new Map(map).set(now, { rows, next, counts, week, readAt }))
      setLast({ counts, week })
      setError(null)
    } catch { /* A newer read took its place. */ } finally {
      if (running.current === control) { running.current = null; setBusy(false) }
    }
  }, [page])

  useEffect(() => { if (enabled) void refresh() }, [key, enabled, refresh])
  useEffect(() => () => running.current?.abort(), [])

  const more = useCallback(async () => {
    const { key: now, place: at, reads: known } = latest.current
    const read = known.get(now)
    if (!read?.next || running.current) return
    const control = new AbortController()
    running.current = control
    setBusy(true)
    try {
      const answer = await page(at, read.next, control.signal)
      if (!answer.data) { setError({ key: now, words: answer.error }); return }
      const { rows, next } = answer.data
      setReads((map) => { const old = map.get(now) ?? read; return new Map(map).set(now, { ...old, rows: [...old.rows, ...rows.filter((row) => !old.rows.some((r) => r.id === row.id))], next }) })
    } catch { /* as above */ } finally {
      if (running.current === control) { running.current = null; setBusy(false) }
    }
  }, [page])

  const put = useCallback((over: ReadonlyMap<string, Overlay>) => setOverlays((map) => new Map([...map, ...over])), [])
  const drop = useCallback((ids: readonly string[]) => setOverlays((map) => new Map([...map].filter(([id]) => !ids.includes(id)))), [])
  const settle = useCallback(async (ids: readonly string[]) => { await refresh(); drop(ids) }, [refresh, drop])

  const read = reads.get(key)
  const rows = useMemo(() => drawn(read?.rows ?? [], overlays), [read, overlays])
  const counts = useMemo(() => (last ? countsWith(last.counts, read?.rows ?? [], overlays, new Date()) : null), [last, read, overlays])
  return { rows, loading: !read && error?.key !== key, busy, error: error?.key === key ? error.words : null, readAt: read?.readAt ?? null, hasMore: !!read?.next, counts, week: last?.week ?? null, refresh, more, put, drop, settle }
}
