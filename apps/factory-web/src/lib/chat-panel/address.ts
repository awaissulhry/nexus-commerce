import { chatKeyOf, type ChatTarget } from './model'

/** The parameter that opens a chat in the panel, on any page of the office: `?chat=Party:<id>:<its name>`. */
export const CHAT_PARAM = 'chat'

/** A chat with no record page of its own: beside Today. The name goes with it: the list may not hold this chat yet (an older one stands further down). */
export const chatAddress = (record: { readonly type: string; readonly id: string; readonly label: string }): string =>
  `/home/today?${CHAT_PARAM}=${encodeURIComponent(`${record.type}:${record.id}:${record.label}`)}`

/** The chat an address asks for; null: none, or no kind of chat. */
export function chatInAddress(value: string | null): ChatTarget | null {
  const [type = '', id = '', ...name] = (value ?? '').split(':')
  const target = { type, id, label: name.join(':') }
  return id !== '' && chatKeyOf(target) ? target : null
}
