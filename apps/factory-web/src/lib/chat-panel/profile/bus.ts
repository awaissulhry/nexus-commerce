import type { ChatKey } from '../model'

/**
 * owr-s1-6 — three small signals inside one browser tab, so the parts of the ONE people read never disagree and the band can open the
 * panel at a chat's info without a prop through BASE's frame:
 * 1. `peopleChanged(chat)` — the info's Add / Take out changed a chat's people: every `PeopleFaces` of that chat reads again (the live
 *    thread change does the same for other tabs and people).
 * 2. `askChatInfo(chat, { add })` — the band's People button asks the panel to show that chat's info (prototype app.js:119 `chatPeople`);
 *    the panel listens with `onChatInfoAsk` (cp/use-chat-panel.ts `useChatPanelCore`) and switches to its view `info`.
 * 3. `rememberGroupVersion(groupId, version)` — a group's last version this tab saw (New group's and PATCH's answers): the info's rename
 *    and picture send it when the info read answers none (a server before the info's `version`).
 * Pure module state; no React. A listener that throws never stops the others.
 */

export interface ChatInfoAsk {
  readonly chat: ChatKey
  /** Open with the add box open (the band said "Add people": nobody is in the chat yet). */
  readonly add: boolean
  /**
   * The asker already opened the panel at that chat (the office band: the frame's `showThread`, with the frame's own label): the panel
   * only switches to the info. False: the panel opens at the chat first (the portal band).
   */
  readonly opened: boolean
}

const peopleListeners = new Set<(chat: ChatKey) => void>()
const infoListeners = new Set<(ask: ChatInfoAsk) => void>()

const each = <T>(listeners: ReadonlySet<(value: T) => void>, value: T) => {
  for (const listener of [...listeners]) {
    try {
      listener(value)
    } catch {
      // one listener's failure is its own
    }
  }
}

export function peopleChanged(chat: ChatKey): void {
  each(peopleListeners, chat)
}
export function onPeopleChanged(listener: (chat: ChatKey) => void): () => void {
  peopleListeners.add(listener)
  return () => {
    peopleListeners.delete(listener)
  }
}

let pendingAdd: string | null = null
const keyText = (chat: ChatKey): string => `${chat.recordType}:${chat.recordId}`

export function askChatInfo(chat: ChatKey, options: { readonly add?: boolean; readonly opened?: boolean } = {}): void {
  pendingAdd = options.add ? keyText(chat) : null
  each(infoListeners, { chat, add: options.add ?? false, opened: options.opened ?? false })
}
/** The chat info, on mount: whether the band asked it to open with the add box open (once). */
export function takePendingAdd(chat: ChatKey): boolean {
  const ask = pendingAdd === keyText(chat)
  if (ask) pendingAdd = null
  return ask
}
/** The panel listens: it shows the asked chat's info. Answers the unsubscribe. */
export function onChatInfoAsk(listener: (ask: ChatInfoAsk) => void): () => void {
  infoListeners.add(listener)
  return () => {
    infoListeners.delete(listener)
  }
}

const versions = new Map<string, number>()
export function rememberGroupVersion(groupId: string, version: number): void {
  versions.set(groupId, version)
}
export const groupVersionOf = (groupId: string): number | null => versions.get(groupId) ?? null
