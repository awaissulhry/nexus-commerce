import { processPush } from '../../../../platform/notifications/push/service'
import type { Reader } from '../store'
import { rangFor } from './rang'

/**
 * Of these calls for a person hurt, those that no phone of the floor has: no phone can ring at all (no keys), or it rang and none took it. The first ring still
 * on its way: not yet known, so not in here. For the office's pages: nobody has the call in a pocket, so they do not wait for half a minute before they say it loudly.
 */
export async function noPhoneHas(db: Reader, calls: readonly { readonly id: string; readonly siteId: string }[], now: Date): Promise<ReadonlySet<string>> {
  if (processPush().unavailable !== null) return new Set(calls.map((call) => call.id))
  const none = new Set<string>()
  // One after the other: they share one connection. Few people are hurt at the same time.
  for (const call of calls) if ((await rangFor(db, call.siteId, call.id, now))?.sent === 0) none.add(call.id)
  return none
}
