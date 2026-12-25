/**
 * A block that has to wait until a protection is gone. The server does both steps itself, also when the page is closed. The
 * page only looks at it and says how far it is: the protection goes after its seconds, then the block gets its own. Pure but
 * for what is handed in.
 */
import type { FollowUpView } from './wasteTypes'

const POLL = 2_000, TRIES = 30
const WAITS: ReadonlySet<string> = new Set(['pending', 'scheduled', 'approved', 'executing']), DEAD: ReadonlySet<string> = new Set(['rejected', 'expired', 'failed', 'cancelled'])
/** The request of the blocks: it still waits its seconds, it ran, or it did not. */
export const setState = (v: FollowUpView): 'queued' | 'done' | 'dead' => { const s = v.changeSet?.status; return !s ? 'done' : WAITS.has(s) ? 'queued' : DEAD.has(s) ? 'dead' : 'done' }

export interface Watch {
  /** Runs an approved request whose seconds are over. */
  runNow: (approvalId: string) => Promise<unknown>
  look: (removalId: string) => Promise<FollowUpView | null>
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** The person stopped it, or left it alone. */
  over: () => boolean
  /** The protection is gone and the blocks were asked: they have their own seconds now. */
  asked: (v: FollowUpView) => void
}
export type Ended = { kind: 'done'; view: FollowUpView } | { kind: 'late' } | { kind: 'stopped' }
export async function watchFollowUp(removalId: string, stopAt: number, d: Watch): Promise<Ended> {
  const until = (at: number) => d.sleep(Math.max(0, at - d.now()) + 500)
  await until(stopAt)
  if (d.over()) return { kind: 'stopped' }
  await d.runNow(removalId)
  let view: FollowUpView | null = null
  for (let i = 0; i < TRIES && !view; i++) {
    if (d.over()) return { kind: 'stopped' }
    const v = await d.look(removalId)
    if (v && v.status !== 'WAITING' && v.status !== 'SENDING') view = v
    else await d.sleep(POLL)
  }
  if (!view) return { kind: 'late' }
  if (view.status !== 'SENT' || !view.changeSetId || setState(view) !== 'queued') return { kind: 'done', view }
  d.asked(view)
  const at = Date.parse(view.changeSet?.executeAfter ?? '')
  await until(Number.isFinite(at) ? at : d.now())
  if (d.over()) return { kind: 'stopped' }
  await d.runNow(view.changeSetId)
  for (let i = 0; i < TRIES; i++) {
    if (d.over()) return { kind: 'stopped' }
    view = (await d.look(removalId)) ?? view
    if (setState(view) !== 'queued') return { kind: 'done', view }
    await d.sleep(POLL)
  }
  return { kind: 'late' }
}
