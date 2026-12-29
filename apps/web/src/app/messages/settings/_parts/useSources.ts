'use client'

/**
 * Messages › Settings — the accounts and what a person does to them. The band's own read (every minute, and after live
 * events) keeps the rows fresh; a press answers with the new row, which stands at once. While a test waits for a mail the
 * page looks every 10 seconds.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SourceView } from '@nexus/shared/messages'
import { useToast } from '@/design-system/components'
import { useAuth } from '@/lib/auth/AuthProvider'
import { get, messagesPath, send, type Answer } from '../../_lib/api'
import { useMessagesArea } from '../../_shell/MessagesShell'
import { testable, testWords, waits } from './settingsModel'

export interface Sources {
  rows: SourceView[]
  /** Nothing was read yet. */
  loading: boolean
  error: string | null
  readAt: Date | null
  /** Rows with a press that is on its way. */
  busy: ReadonlySet<string>
  refresh: () => Promise<void>
  /** False = refused; the reason was said. */
  setUp: (source: SourceView, more?: Record<string, unknown>) => Promise<boolean>
  change: (source: SourceView, change: Record<string, unknown>) => Promise<boolean>
  test: (source: SourceView) => Promise<void>
  testAll: () => Promise<void>
}

const LOOK_EVERY = 10_000
const path = (source: SourceView, more = '') => messagesPath(`/sources/${encodeURIComponent(source.id)}${more}`)

export function useSources(): Sources {
  const { status } = useAuth()
  const { toast } = useToast()
  const { sources: band } = useMessagesArea()
  const [read, setRead] = useState<{ rows: SourceView[]; at: Date } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const latest = useRef<SourceView[]>([])
  useEffect(() => { latest.current = read?.rows ?? [] })

  const refresh = useCallback(async () => {
    const answer = await get<{ sources: SourceView[] }>(messagesPath('/sources'))
    if (answer.data) setRead({ rows: answer.data.sources ?? [], at: new Date() })
    setError(answer.error)
  }, [])
  useEffect(() => { if (status === 'authed') void refresh() }, [status, refresh])
  // The band read again: its rows are newer than ours.
  useEffect(() => { if (band.length > 0) { setRead({ rows: band, at: new Date() }); setError(null) } }, [band])

  const waiting = (read?.rows ?? []).some(waits)
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, LOOK_EVERY)
    return () => window.clearInterval(timer)
  }, [waiting, refresh])

  /** One press on one row: the row says that it works, then the new row stands, or the reason is said. */
  const press = useCallback(async (source: SourceView, work: () => Promise<Answer<{ source: SourceView }>>, quiet = false): Promise<SourceView | null> => {
    setBusy((now) => new Set(now).add(source.id))
    const answer = await work()
    setBusy((now) => { const next = new Set(now); next.delete(source.id); return next })
    if (!answer.data) {
      if (!quiet) toast(`${source.label}: ${answer.error}`, 'danger', { duration: 8_000 })
      void refresh()
      return null
    }
    const { source: fresh } = answer.data
    setRead((now) => ({ rows: (now?.rows ?? []).map((row) => (row.id === source.id ? fresh : row)), at: new Date() }))
    return fresh
  }, [refresh, toast])

  const setUp = useCallback<Sources['setUp']>(async (source, more = {}) => !!(await press(source, () => send('POST', messagesPath('/sources'), { kind: source.kind, connectionId: source.connectionId, markets: source.markets, ...more }))), [press])
  const change = useCallback<Sources['change']>(async (source, what) => !!(await press(source, () => send('PATCH', path(source), what))), [press])
  const test = useCallback<Sources['test']>(async (source) => {
    const fresh = await press(source, () => send('POST', path(source, '/test'), {}))
    if (fresh) { const { words, tone } = testWords(fresh); toast(words, tone, { duration: 6_000 }) }
  }, [press, toast])
  const testAll = useCallback<Sources['testAll']>(async () => {
    const rows = testable(latest.current)
    let good = 0
    // One after the other: a channel is never asked for all accounts at once.
    for (const source of rows) if (await press(source, () => send('POST', path(source, '/test'), {}), true)) good++
    const failed = rows.length - good
    toast(failed ? `${good} of ${rows.length} accounts answer. The others say why in their row.` : `The test runs on ${rows.length === 1 ? '1 account' : `${rows.length} accounts`}. No buyer gets anything.`, failed ? 'warning' : 'success', { duration: 6_000 })
  }, [press, toast])

  return { rows: read?.rows ?? [], loading: !read && !error, error, readAt: read?.at ?? null, busy, refresh, setUp, change, test, testAll }
}
