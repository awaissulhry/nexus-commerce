'use client'

/**
 * Stock › Amazon FBA › "Ask Amazon now": one press asks for one fresh READ of what Amazon holds, by the same read that runs
 * every 15 minutes. It never sends a quantity. Held with its reason while a read runs, for 15 minutes after a press, without an
 * account and without the right (the server refuses the same). The read goes on in the background: the page looks every 3
 * seconds, and reads its numbers again when it ends.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { FBA_READS } from './fbaApi'
import { askHeld, type ReadNow } from './fbaMore'

const LOOK_MS = 3_000
const ASK = 'Ask Amazon now'
const ASKING = 'Asking Amazon…'

export interface AskAmazon { read: ReadNow | null; sending: boolean; failed: string | null; ask: () => Promise<void> }

export function useAskAmazon(on: boolean, onRead: () => void): AskAmazon {
  const live = useAreaLive<ReadNow>({ url: on ? FBA_READS.readNow : null, stream: 'none', intervalMs: 60_000 })
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const { refresh, data } = live
  const running = data?.running ?? false
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(refresh, LOOK_MS)
    return () => window.clearInterval(timer)
  }, [running, refresh])
  // The read ended: the numbers of the page are read again.
  const was = useRef(false)
  const ended = data?.last?.at ?? null
  useEffect(() => {
    if (was.current && !running) onRead()
    was.current = running
  }, [running, ended, onRead])
  const ask = useCallback(async () => {
    setSending(true); setFailed(null)
    try {
      const res = await fetch(`${getBackendUrl()}${FBA_READS.readNow}`, { method: 'POST' })
      const body = await res.json().catch(() => null) as { error?: string } | null
      if (res.ok) was.current = true
      else setFailed(body?.error ?? `Nexus answered ${res.status}.`)
    } catch {
      setFailed('No answer from Nexus. Look in a moment if the numbers are new.')
    } finally {
      setSending(false)
      refresh()
    }
  }, [refresh])
  return { read: data, sending, failed, ask }
}

export function AskAmazonButton({ ask, mayAsk, phone }: { ask: AskAmazon; mayAsk: boolean; phone?: boolean }) {
  const busy = ask.sending || !!ask.read?.running
  return (
    <Button size="sm" touch={phone} heldReason={askHeld(ask.read, { mayAsk, sending: ask.sending })} onClick={() => void ask.ask()}>
      <RefreshCw size={13} aria-hidden /> <SteadyWords now={busy ? ASKING : ASK} all={[ASK, ASKING]} />
    </Button>
  )
}
