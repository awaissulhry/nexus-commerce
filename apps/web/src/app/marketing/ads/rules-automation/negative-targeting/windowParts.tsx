'use client'

/** What the windows of Negative targeting share: the look before a press, and what stands there after it. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Undo2 } from 'lucide-react'
import { Banner, Countdown } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { lookAt, type Look, type Sending } from './waste/wasteCalls'
import type { WasteTasks } from './waste/useWasteTasks'

export interface Looked { look: Look | null; error: string | null; /** Nexus reads what the changes do now. */ reading: boolean; again: () => void }
/** What the server says these changes do. It is read again when they change; what was read for other changes never stands here. */
export function useLook(list: readonly Sending[]): Looked {
  const key = JSON.stringify(list.map((x) => x.items)), [got, setGot] = useState<{ key: string; look: Look | null; error: string | null } | null>(null), [round, setRound] = useState(0), now = useRef(list); now.current = list
  useEffect(() => {
    if (!now.current.length) { setGot({ key, look: null, error: null }); return }
    let live = true
    const t = window.setTimeout(() => { void lookAt(now.current).then((o) => { if (live) setGot({ key, look: o.ok ? o.data : null, error: o.ok ? null : o.words }) }) }, round ? 0 : 60)
    return () => { live = false; window.clearTimeout(t) }
  }, [key, round])
  const mine = got?.key === key ? got : null
  return { look: mine?.look ?? null, error: mine?.error ?? null, reading: !mine, again: useCallback(() => { setGot(null); setRound((n) => n + 1) }, []) }
}
/** Under a window's head while Nexus reads what a change does, or when it could not. */
export const LookState = ({ x, rows = 3 }: { x: Looked; rows?: number }) => (x.error ? <NotRead what="What this does" onRetry={x.again}>{x.error}</NotRead> : x.reading ? <div className="ads-col" role="status" aria-label="Reading what this does">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={40} />)}</div> : null)
export const Moved = ({ on }: { on: boolean }) => (on ? <Banner tone="warning" title="Something changed since you looked">Here is how it is now. Look once more, then press again.</Banner> : null)

/** After the press: how long it can be stopped, and the one stop for all of it. `ids`: the rows of this window. */
export function useSent(t: WasteTasks, ids: readonly string[]) {
  const mine = t.can.filter((q) => q.rows.some((id) => ids.includes(id))), at = mine.length ? Math.max(...mine.map((q) => q.stopAt)) : null
  return { at, stop: () => t.stop(mine), busy: t.stopping }
}
export const SentLine = ({ at, saved }: { at: number | null; /** Nothing goes to the shop. */ saved?: boolean }) => (at ? <Countdown to={at} label={(x) => `Goes to the shop in ${x}. Until then you can stop it without a trace.`} doneLabel="Sent" className="ads-wraps" /> : <>{saved ? 'Saved in Nexus. Nothing goes to the shop.' : 'Sent'}</>)
export function SentFoot({ sent, onClose, children }: { sent: ReturnType<typeof useSent>; onClose: () => void; children?: ReactNode }) {
  return <>{sent.at && <Button heldReason={sent.busy ? 'One moment…' : null} onClick={() => void sent.stop().then(onClose)}><Swap icon={<Undo2 size={14} aria-hidden />} now={sent.busy ? 'Stopping…' : 'Stop it'} all={['Stopping…', 'Stop it']} /></Button>}{children}<span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>
}
