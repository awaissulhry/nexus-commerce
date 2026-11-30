import { isApiError, issuePath } from '../../api/errors'
import { mayDelete, mayDeleteForAll, type DeleteRight } from '../../record-thread/card/model'

/**
 * owr-s1-5 step 5.4 (S1-contract § 3; prototype chat.js `chatModal` delmsg / deltopic, core.js :473-474) — the delete windows without a
 * screen: which buttons a reader gets (office owner: any message, for me or for everyone; portal buyer: for everyone its own, for me any;
 * nobody else; the floor never), the muted line, the message's excerpt in words, the done words, a refusal in words. Pure.
 */
export type DeleteFor = 'EVERYONE' | 'ME'

export interface DeleteScope {
  readonly forAll: boolean
  readonly forMe: boolean
}

export function deleteScopeOf(right: DeleteRight | null | undefined, mine: boolean): DeleteScope {
  return { forAll: mayDeleteForAll(right, mine), forMe: Boolean(right?.me) && mayDelete(right, mine) }
}

/** The muted line: "“For everyone” leaves the line …" when For everyone is offered, else "You can take it out of your own view …". */
export const lineKeyOf = (scope: DeleteScope): string => (scope.forAll ? 'del.all' : 'del.me')

/** The done words (a polite status): "Deleted for everyone." · "Deleted for you." */
export const doneKeyOf = (forWhom: DeleteFor): string => (forWhom === 'EVERYONE' ? 'del.doneAll' : 'del.doneMe')

/** owr-s1-14 (look r29; prototype ui.js:304 `toast`: it goes after 2600 ms): how long the done words stay on screen. */
export const DONE_WORDS_MS = 2600

/** The message in the window's card: its words, or "Voice message" / "Photo" for a note of files alone (a key of `chat-panel`). */
export function excerptOf(message: { readonly body: string; readonly files: readonly { readonly contentType: string }[] }): { readonly text: string } | { readonly key: string } {
  const words = message.body.trim()
  if (words !== '') return { text: words.length > 160 ? `${words.slice(0, 159)}…` : words }
  if (message.files.some((file) => file.contentType.startsWith('audio/'))) return { key: 'del.voice' }
  if (message.files.some((file) => file.contentType.startsWith('image/'))) return { key: 'del.photo' }
  return { key: 'del.file' }
}

/** A group's delete refused: the factory wrote in it (portal), not one's own group, or else — as a key of `chat-panel`. */
export function groupRefusalKey(error: unknown): string {
  const code = isApiError(error) ? (error.issues.map(issuePath).find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? null) : null
  return code === 'GROUP_FACTORY_WROTE' || code === 'NOT_YOUR_GROUP' ? `group.refusal.${code}` : 'group.refusal.other'
}

/** A message's delete refused (`DELETE_OWN_ONLY`, `SYSTEM_LINE`) or failed — as a key of `chat-panel`. */
export function deleteRefusalKey(error: unknown): string {
  const code = isApiError(error) ? (error.issues.map(issuePath).find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? null) : null
  return code === 'DELETE_OWN_ONLY' || code === 'SYSTEM_LINE' ? `del.refusal.${code}` : 'del.refusal.other'
}
