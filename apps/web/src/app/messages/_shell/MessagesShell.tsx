'use client'

/**
 * The frame of the four Messages pages: the shared area frame with the low band — title, the pages as tabs, and at the
 * right one thing only: does every channel still talk to us? It holds what all pages share: the counts, the health of the
 * channels, the one live stream, and the messages at the bottom of the screen ("Done. Undo").
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { HealthView, SourceView, ThreadCounts } from '@nexus/shared/messages'
import { ToastProvider } from '@/design-system/components'
import { useAuth } from '@/lib/auth/AuthProvider'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { AreaPage, AreaShell, type AreaPageProps } from '../../fulfillment/_area/AreaShell'
import { get, messagesPath } from '../_lib/api'
import { openLive, type LiveEvent } from '../_lib/liveEvents'
import { messagesHref, MESSAGES_AREA } from '../_lib/messagesRoutes'
import { HealthLine } from '../_parts/HealthLine'
import './messages-frame.css'

interface Shared {
  counts: ThreadCounts | null
  /** A page that read fresher counts gives them to the tab. */
  setCounts: (counts: ThreadCounts) => void
  sources: SourceView[]
  /** The channels were read from the server; before that an empty list says nothing. */
  sourcesKnown: boolean
  band: HealthView[]
  /** Is the live stream open? While it is not, a page reads by itself every 30 s. */
  live: boolean
  onLive: (listener: (event: LiveEvent) => void) => () => void
}
const MessagesContext = createContext<Shared | null>(null)
export function useMessagesArea(): Shared {
  const shared = useContext(MessagesContext)
  if (!shared) throw new Error('A Messages page stands inside MessagesShell (messages/layout.tsx).')
  return shared
}

const BAND_EVERY = 60_000

export function MessagesShell({ children }: { children?: ReactNode }) {
  const { status } = useAuth()
  const authed = status === 'authed'
  const [counts, setCounts] = useState<ThreadCounts | null>(null)
  const [health, setHealth] = useState<{ sources: SourceView[]; sourcesKnown: boolean; band: HealthView[] }>({ sources: [], sourcesKnown: false, band: [] })
  const [live, setLive] = useState(false)
  const listeners = useRef(new Set<(event: LiveEvent) => void>())

  const read = useCallback(async () => {
    const [sources, numbers] = await Promise.all([
      get<{ sources: SourceView[]; band: HealthView[] }>(messagesPath('/sources')),
      get<{ counts: ThreadCounts }>(messagesPath('/counts')),
    ])
    // A failed read keeps what stands: the band never says "fine" or "broken" because of us.
    if (sources.data) setHealth({ sources: sources.data.sources ?? [], sourcesKnown: true, band: sources.data.band ?? [] })
    if (numbers.data) setCounts(numbers.data.counts)
  }, [])

  useEffect(() => {
    if (!authed) return
    void read()
    const timer = window.setInterval(() => { if (!document.hidden) void read() }, BAND_EVERY)
    return () => window.clearInterval(timer)
  }, [authed, read])

  useEffect(() => {
    if (!authed || typeof EventSource === 'undefined' || !streamsEnabled()) return
    let timer: number | null = null
    const stop = openLive({
      onState: setLive,
      onEvent: (event) => {
        listeners.current.forEach((listener) => listener(event))
        if (event.type === 'message.writing' || timer !== null) return
        timer = window.setTimeout(() => { timer = null; void read() }, 1_000)
      },
    })
    return () => { if (timer !== null) window.clearTimeout(timer); stop() }
  }, [authed, read])

  const onLive = useCallback((listener: (event: LiveEvent) => void) => {
    listeners.current.add(listener)
    return () => { listeners.current.delete(listener) }
  }, [])
  const shared = useMemo<Shared>(() => ({ counts, setCounts, ...health, live, onLive }), [counts, health, live, onLive])

  return (
    <ToastProvider>
      <MessagesContext.Provider value={shared}>
        <AreaShell area={MESSAGES_AREA} counts={{ toAnswer: counts?.answer }}>{children}</AreaShell>
      </MessagesContext.Provider>
    </ToastProvider>
  )
}

/** A page's header: the health of the channels always stands in the band. */
export function MessagesPage(props: AreaPageProps) {
  const { band } = useMessagesArea()
  return <AreaPage {...props} status={band.length > 0 ? <HealthLine items={band} href={messagesHref('settings')} /> : undefined} />
}
