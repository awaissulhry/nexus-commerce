import type { PublicationDestinationOption } from './model'
import type { PickerChoice } from './pickers'

/**
 * "Publish on eBay DE…" (Not listed yet, Make ready, Ready per market): exactly the places the person pressed, and no other
 * market where the product is on sale already. Null while the options are not there yet, or when none of them is known.
 * Several keys count only inside the first one's channel and account: the window sends to one account at a time.
 */
export function exactChoice(options: readonly PublicationDestinationOption[], keys: readonly string[]): PickerChoice | null {
  const byKey = new Map(options.map((o) => [o.key, o])), first = keys.map((k) => byKey.get(k)).find(Boolean)
  if (!first) return null
  return { channel: first.scope.channel, accountId: first.scope.accountId, keys: [...new Set(keys)].filter((k) => { const o = byKey.get(k); return !!o && o.scope.channel === first.scope.channel && o.scope.accountId === first.scope.accountId }) }
}
