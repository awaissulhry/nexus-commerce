/** Stop a change that waits its 20 seconds (`stopTime.ts`), and the clock that says how long it can be stopped. */
import { useEffect, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { STOP_LOST, type Queued } from './stopTime'

export interface Stopped { ok: boolean; /** What the press had only saved in Nexus went back with it: their lines in the change log. */ tookBack?: readonly string[]; /** The shop has it, or gets it now: only "Take back" helps. */ sent: boolean; words: string; /** Nothing was decided: "Stop" may be pressed again. */ again?: true }

/** DELETE /advertising/mutations/:id: the change leaves the queue and Nexus has the old value again. Never throws. */
export async function stopChange(queueId: string): Promise<Stopped> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/advertising/mutations/${encodeURIComponent(queueId)}`, { method: 'DELETE' })
    const b = (await r.json().catch(() => null)) as { ok?: boolean; alreadySent?: boolean; reason?: string; error?: string } | null
    if (r.ok && b?.ok !== false) return { ok: true, sent: false, words: 'Stopped. Nothing was sent' }
    // Too late or gone: the server's own sentence says what became of it.
    if (r.status >= 500) return { ok: false, sent: false, again: true, words: b?.reason?.trim() || STOP_LOST }
    return { ok: false, sent: b?.alreadySent === true || /grace_expired/.test(b?.error ?? ''), words: b?.reason?.trim() || 'Too late to stop it. Take it back instead.' }
  } catch { return { ok: false, sent: false, again: true, words: STOP_LOST } }
}

/** The time now, once a second, as long as one of these can be stopped. */
export function useStopClock(queued: readonly Pick<Queued, 'stopAt'>[]): number {
  const [now, setNow] = useState(() => Date.now()), last = Math.max(0, ...queued.map((q) => q.stopAt))
  useEffect(() => {
    setNow(Date.now())
    if (last <= Date.now()) return
    const t = window.setInterval(() => { const at = Date.now(); setNow(at); if (at >= last) window.clearInterval(t) }, 1000)
    return () => window.clearInterval(t)
  }, [last])
  return now
}
