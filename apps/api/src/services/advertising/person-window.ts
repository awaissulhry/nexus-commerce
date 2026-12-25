/**
 * One act of a person that writes more than once, or under another name: the yes to a rule's question (the rule stays the
 * writer), a budget moved from one campaign to another, a bulk. The route that hears the person opens the window; every change
 * queued inside it can be stopped for 20 seconds (ads-mutation.service.ts `leaves`), and the answer names them all.
 *
 * Only a route that a person pressed opens it. An engine, a rule on Auto and a team rule's yes never pass through here, so
 * their writes wait as before.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { StopWindow } from './stop-window.js'

/** A queued change, and until when it can be stopped (null: it went at once). */
export interface QueuedWrite { outboundQueueId: string; stopUntil: string | null }
/** The yes a write carries out: when all of its writes are stopped, the question waits again (ads-mutation.service.ts stoppedYes). */
export interface Yes { id: string; suggestionId?: string; decisionId?: string; proposalId?: string }
interface PersonsWindow { queued: QueuedWrite[]; yes?: Yes }

const open = new AsyncLocalStorage<PersonsWindow>()
export const personsWindow = (): PersonsWindow | undefined => open.getStore()

/** Runs the work in the person's window when they asked for it; else as it is, and `queued` stays empty. */
export async function inPersonsWindow<T>(asked: { stopWindow?: StopWindow }, work: () => Promise<T>, about: Omit<Yes, 'id'> = {}): Promise<{ result: T; queued: QueuedWrite[] }> {
  if (asked.stopWindow !== 'person') return { result: await work(), queued: [] }
  const window: PersonsWindow = { queued: [], ...(Object.keys(about).length ? { yes: { id: randomUUID(), ...about } } : {}) }
  return { result: await open.run(window, work), queued: window.queued }
}

/** What an answer says about what it queued: every change, and until when all of them can still be stopped. Nothing queued: nothing. */
export function stopFields(queued: readonly QueuedWrite[]): { queued?: QueuedWrite[]; stopUntil?: string | null } {
  if (!queued.length) return {}
  const times = queued.map((q) => q.stopUntil)
  return { queued: [...queued], stopUntil: times.includes(null) ? null : (times as string[]).sort()[0]! }
}
