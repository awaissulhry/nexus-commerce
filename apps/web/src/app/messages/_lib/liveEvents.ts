/**
 * Messages — the live hints of GET /api/messages/events (SSE): ids only, never a word or a name. One stream for the whole
 * area (the shell opens it); a page asks for a call with `onLive`. The browser reconnects a dropped stream by itself; when
 * the server closed it for good this opens it again after a growing wait. Without a stream the pages read every 30 seconds.
 */
import type { MessageLiveEvent } from '@nexus/shared/messages'
import { getBackendUrl } from '@/lib/backend-url'

export const LIVE_TYPES = ['message.received', 'message.thread.changed', 'message.writing'] as const
export type LiveEvent = Exclude<MessageLiveEvent, { type: 'ping' }>

/** Wait before reopening a closed stream: 2 s, 4 s, 8 s … at most 60 s. */
export const reopenAfter = (attempt: number): number => Math.min(60_000, 2_000 * 2 ** Math.max(0, attempt))

/** One hint, or null when it is not one this area knows. */
export function readLive(type: string, data: string): LiveEvent | null {
  if (!(LIVE_TYPES as readonly string[]).includes(type)) return null
  try {
    const body = JSON.parse(data) as Partial<LiveEvent> | null
    if (!body || typeof body !== 'object' || typeof body.threadId !== 'string') return null
    return { ...body, type, ts: typeof body.ts === 'number' ? body.ts : Date.now() } as LiveEvent
  } catch { return null }
}

export interface LiveHandlers { onEvent: (event: LiveEvent) => void; onState: (open: boolean) => void }
/** Opens the stream and keeps it open; answers the function that ends it. */
export function openLive({ onEvent, onState }: LiveHandlers): () => void {
  let source: EventSource | null = null
  let timer: number | null = null
  let attempt = 0
  let stopped = false
  let lastTs = 0
  const open = () => {
    if (stopped) return
    // After a gap the server says again what happened in it (it keeps 5 minutes).
    source = new EventSource(`${getBackendUrl()}/api/messages/events${lastTs ? `?since=${lastTs}` : ''}`)
    source.addEventListener('ping', () => { attempt = 0; onState(true) })
    for (const type of LIVE_TYPES) {
      source.addEventListener(type, (event) => {
        const hint = readLive(type, (event as MessageEvent<string>).data)
        if (!hint) return
        lastTs = Math.max(lastTs, hint.ts)
        onEvent(hint)
      })
    }
    source.addEventListener('error', () => {
      onState(false)
      if (!source || source.readyState !== EventSource.CLOSED || stopped) return
      source.close()
      timer = window.setTimeout(open, reopenAfter(attempt++))
    })
  }
  open()
  return () => {
    stopped = true
    if (timer !== null) window.clearTimeout(timer)
    source?.close()
  }
}
