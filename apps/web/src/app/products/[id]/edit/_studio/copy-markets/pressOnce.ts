/**
 * One press, one answer. When none comes (a lost connection, a server that still works) the same press is asked again with the same
 * key (`lib/command-key.ts`): the server answers what it did the first time, so what was saved never loses its Undo.
 */
import { CommandKey } from '@/lib/command-key'
import { send, type Answer } from '../../../../../insights/_lib/api'

/** So long Nexus waits for an answer that is still being made, and so often it asks when there is no answer at all. */
const WAIT_MS = 3 * 60_000, EVERY_MS = 2_000, NO_ANSWER_MOST = 4
/** The keys of presses that got no answer yet: the next press of the same thing takes the same key. */
const open = new Map<string, CommandKey>()

export async function pressOnce<T>(path: string, body: unknown): Promise<Answer<T>> {
  const name = `${path} ${JSON.stringify(body)}`, key = open.get(name) ?? new CommandKey(), until = Date.now() + WAIT_MS
  open.set(name, key)
  for (let silent = 0; ;) {
    const a = await send<T>('POST', path, body, key)
    if (!key.pending) { open.delete(name); return a }
    if (Date.now() > until || (!a.status && ++silent >= NO_ANSWER_MOST)) return a
    await new Promise((done) => setTimeout(done, EVERY_MS))
  }
}
