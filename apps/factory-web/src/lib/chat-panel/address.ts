import { chatKeyOf, type ChatTarget } from './model'

/** The parameter that opens a chat in the panel, on any page of the office: `?chat=Party:<id>`. Never a name: an address stands in the browser's history. */
export const CHAT_PARAM = 'chat'

/** A chat with no record page of its own: beside Today. */
export const chatAddress = (record: { readonly type: string; readonly id: string }): string => `/home/today?${CHAT_PARAM}=${encodeURIComponent(`${record.type}:${record.id}`)}`

/** The chat an address asks for, its name still to be read (areas/_shared/chat-panel/unlisted.ts); null: none, or no kind of chat. */
export function chatInAddress(value: string | null): ChatTarget | null {
  const at = value?.indexOf(':') ?? -1
  const target = value && at > 0 ? { type: value.slice(0, at), id: value.slice(at + 1), label: '' } : null
  return target && target.id !== '' && chatKeyOf(target) ? target : null
}
