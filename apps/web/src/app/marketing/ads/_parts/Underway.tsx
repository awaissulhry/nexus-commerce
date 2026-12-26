'use client'

/**
 * Inside a question about some changes of a press: the others went already, and their time to stop runs while the person reads.
 * Without this line it would be over before anybody knows.
 */
import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { Swap } from './Swap'
import { useStopClock } from './stopChange'
import { secondsLeft, stopSays, type Queued } from './stopTime'

/** `n` went; `queued`: one for each that waits its seconds. What the line says at this moment. Pure. */
export function underwaySays(n: number, queued: readonly Pick<Queued, 'stopAt'>[], now: number, stopped = false): string {
  const others = n === 1 ? '1 other change' : `${n} other changes`
  if (stopped) return `${others} ${n === 1 ? 'was' : 'were'} stopped. Nothing of ${n === 1 ? 'it' : 'them'} was sent.`
  const can = queued.filter((q) => q.stopAt > now)
  return `${others} ${n === 1 ? 'is' : 'are'} on ${n === 1 ? 'its' : 'their'} way already. ${can.length ? stopSays(can.length, secondsLeft(Math.max(...can.map((q) => q.stopAt)), now), n) : queued.length ? `The time to stop ${n === 1 ? 'it' : 'them'} is over: take ${n === 1 ? 'it' : 'them'} back after this.` : ''}`.trim()
}

/** `onStop` answers why it did not work, else null. */
export function Underway({ n, queued, onStop }: { n: number; queued: readonly Queued[]; onStop: () => Promise<string | null> }) {
  const now = useStopClock(queued), [busy, setBusy] = useState(false), [stopped, setStopped] = useState(false), [no, setNo] = useState<string | null>(null)
  if (!n) return null
  const words = `Stop ${n === 1 ? 'it' : 'them'}`, stop = async () => { setBusy(true); const why = await onStop(); setBusy(false); setNo(why); setStopped(why === null) }
  return (
    <div className="ads-underway" role="status"><span>{no ? `${no}${/[.!?]$/.test(no) ? '' : '.'}` : underwaySays(n, queued, now, stopped)}</span>
      {!stopped && queued.some((q) => q.stopAt > now) && <Button size="sm" disabled={busy} aria-busy={busy || undefined} onClick={() => void stop()}><Swap icon={<Undo2 size={13} aria-hidden />} now={busy ? 'Stopping…' : words} all={['Stopping…', words]} /></Button>}</div>
  )
}
