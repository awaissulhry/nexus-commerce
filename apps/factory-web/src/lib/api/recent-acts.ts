import { UNDO_KEEP_REQUESTS } from '@nexus/factory-domain/portal/notifications/undo-keep'

/**
 * The numbers of the requests this page wrote with, a moment ago (`x-request-id` of each good answer). The message with "Undo" takes them: they say
 * to the server which acts it stands for (lib/undo/keep.ts). Nothing of a request but its number is kept, for a minute, in this page only.
 */
/** One more than the server takes for one message, so that a message knows when it stands for too many. */
const MOST = UNDO_KEEP_REQUESTS + 1
const KEPT_MS = 60_000
let acts: { readonly id: string; readonly at: number }[] = []

export function rememberAct(id: string | null, now: number = Date.now()): void {
  if (id) acts = [...acts.filter((act) => now - act.at < KEPT_MS), { id, at: now }].slice(-MOST)
}

/** Those nobody took yet: a message takes the acts since the one before it. */
export function takeActs(now: number = Date.now()): readonly string[] {
  const taken = acts.filter((act) => now - act.at < KEPT_MS).map((act) => act.id)
  acts = []
  return taken
}
