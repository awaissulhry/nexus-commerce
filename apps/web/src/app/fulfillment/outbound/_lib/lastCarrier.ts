/**
 * The carrier a tracking number is typed for. The list used to open on its first name, so a number typed in a hurry went to
 * the channel (and to the buyer) under a carrier that never had the parcel. Now it opens on the carrier this person used
 * last (on any channel), and on nothing ("Choose the carrier…") when there is none or the channel does not know it.
 *
 *   startCarrier(options, last)   the key the list opens on; '' = the person chooses
 *   lastCarrier / rememberCarrier the choice, kept in this browser for this business
 */
import { keptLong } from '@/lib/workspaces/kept'
export const CHOOSE_CARRIER = 'Choose the carrier first'

export function startCarrier(options: ReadonlyArray<{ key: string }>, last: string | null): string {
  if (options.length === 1) return options[0].key
  return last && options.some((o) => o.key === last) ? last : ''
}

const KEY = 'nexus.outbound.carrier'
export function lastCarrier(): string | null {
  return keptLong.get(KEY, KEY)
}
export function rememberCarrier(key: string): void {
  keptLong.set(KEY, key)
}
