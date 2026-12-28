/**
 * eBay NEW_MESSAGE notice (Notification API, since November 2025): somebody wrote to a seller. A per-seller (USER) topic.
 *
 * The notice carries the buyer's words, both names and the number of the conversation. Nexus uses it as a HINT only:
 * "look at this conversation". The words are thrown away at the door (`ebayMessageNoticeWithoutWords`), so they never
 * stand in the inbound ledger, and the conversation is read back from eBay with the account's own sign-in.
 *
 * The exact place of each field is not proven yet (no real notice was seen; eBay's page is not readable from here). So
 * the conversation is looked for by its field name, and a notice without one starts a read of the whole account.
 */
export const EBAY_MESSAGE_TOPIC = 'NEW_MESSAGE'

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
/** Fields that hold a number, a kind or a time; every other text could be words or a name. */
const PLAIN_FIELD = /^(topic|schemaVersion|\w*(?:Id|Type|Status|Date))$/
/** One token without a space or an "@": eBay's ids may be base64. */
const PLAIN_VALUE = /^[\w.:+/=*!-]{1,200}$/
export const LEFT_OUT = '[left out]'

/** The same notice with every text that could be a person's words, name or file address taken out. */
export function ebayMessageNoticeWithoutWords(payload: unknown): unknown {
  const clean = (value: unknown, key: string, depth: number): unknown => {
    if (depth > 8) return LEFT_OUT
    if (Array.isArray(value)) return value.slice(0, 20).map((entry) => clean(entry, key, depth + 1))
    if (object(value)) return Object.fromEntries(Object.entries(value as object).map(([name, entry]) => [name, clean(entry, name, depth + 1)]))
    return typeof value === 'string' && !(PLAIN_FIELD.test(key) && PLAIN_VALUE.test(value)) ? LEFT_OUT : value
  }
  return clean(payload, '', 0)
}

/** The first plain value of a field with this name, wherever eBay put it inside the notice's data. */
function fieldOf(value: unknown, name: string, depth = 0): string | null {
  const row = object(value)
  if (!row || depth > 4) return null
  const own = row[name]
  if (typeof own === 'string' && PLAIN_VALUE.test(own)) return own
  for (const entry of Object.values(row)) { const hit = fieldOf(entry, name, depth + 1); if (hit) return hit }
  return null
}

/** Which conversation to look at; null = the notice names none. */
export function ebayMessageNoticeTarget(payload: unknown): { conversationId: string; type: 'FROM_MEMBERS' | 'FROM_EBAY' } | null {
  const data = object(object(payload)?.notification)?.data
  const conversationId = fieldOf(data, 'conversationId')
  return conversationId ? { conversationId, type: fieldOf(data, 'conversationType') === 'FROM_EBAY' ? 'FROM_EBAY' : 'FROM_MEMBERS' } : null
}
