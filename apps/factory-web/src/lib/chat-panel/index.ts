import type { DesignerContactApi } from '../designer-contact/api'
import type { z } from 'zod'
import type { OpenBridgeBody } from './bridge/model'
import type { Bridge, FloorPick, FloorQuestion, FloorRoom, OpenBridgeAnswer } from './bridge/schemas'
import type { ChatDoor } from './door'
import type { ChatCount, ChatKey, ChatTab, ChatTarget, ConversationRow, Conversations, Face } from './model'
import type { deleteAnswerSchema, groupAnswerSchema, GROUP_ICONS, GROUP_TONES, infoSchema, mediaSchema, peopleSchema, personSchema, searchSchema, thumbnailsSchema } from './schemas'

/**
 * owr-s1-4 — the chat panel's PUBLIC parts (web B owr-s1-6 / -7 and S5 owr-s5-3 build on these; names final, notes
 * build/notes/owr-s1-4.md): the door's port (`ChatPanelApi`), the props every slot takes (`ChatSlotProps`), the panel's navigation
 * (`useChatNav`), and the pure model. Views: `ChatPanel` and its parts (cp/view). Slots: cp/slots.ts (web B's folders).
 */

export type { ChatDoor } from './door'
export { CHAT_PANEL_NS, formOf, isFloor } from './door'
export type { ChatCount, ChatKey, ChatPicture, ChatRecordType, ChatTab, ChatTarget, ChatTitle, ChatWords, ConversationRow, Conversations, Face, LastLine, ListRow, Preview } from './model'
export { CHAT_TABS, chatCountOf, chatKeyOf, generalFirst, keyOf, listRowOf, listRowsOf, previewOf, rowsForTab, rowTimeOf, sameTarget, subOf, titleOf } from './model'
export type { ChatView } from './state'
export { ChatNavContext, useChatNav, type ChatNav } from './nav'

export type GroupTone = (typeof GROUP_TONES)[number]
export type GroupIcon = (typeof GROUP_ICONS)[number]
export type ChatPeople = z.infer<typeof peopleSchema>
export type GroupAnswer = z.infer<typeof groupAnswerSchema>
export type DeleteAnswer = z.infer<typeof deleteAnswerSchema>
export type SearchAnswer = z.infer<typeof searchSchema>
export type Thumbnails = z.infer<typeof thumbnailsSchema>
export type ChatInfoAnswer = z.infer<typeof infoSchema>
export type ChatMedia = z.infer<typeof mediaSchema>
export type PersonAnswer = z.infer<typeof personSchema>

export interface SearchQuery {
  readonly q?: string
  readonly kind?: 'ALL' | 'PHOTO' | 'FILE' | 'VOICE' | 'MENTIONS'
  /** A Face.key ("From anybody" = absent). */
  readonly from?: string
  /** `<recordType>:<recordId>`: search in one chat. */
  readonly chat?: string
  readonly cursor?: string
  readonly limit?: number
}

/**
 * The door's port (S1-contract.md § 2–4): the office's `/chat/…` routes or the portal's `/portal/chat/…` — built by `chatPanelApiOf`
 * (cp/api.ts) with the door's own client. A slot calls it; it never imports `lib/api` in a view.
 */
export interface ChatPanelApi {
  readonly door: 'office' | 'portal'
  conversations(query: { readonly tab: ChatTab; readonly cursor?: string | null; readonly limit?: number }, signal?: AbortSignal): Promise<Conversations>
  count(signal?: AbortSignal): Promise<ChatCount>
  people(chat: ChatKey, signal?: AbortSignal): Promise<ChatPeople>
  /** Office: the customer's people + its pool (`partyId` required); portal: own people + the pool. */
  pickList(partyId: string | null, signal?: AbortSignal): Promise<{ people: Face[] }>
  createGroup(body: { readonly partyId?: string; readonly name: string; readonly tone?: GroupTone; readonly icon?: GroupIcon; readonly people: readonly string[] }): Promise<GroupAnswer>
  updateGroup(groupId: string, body: { readonly version: number; readonly name?: string; readonly tone?: GroupTone; readonly icon?: GroupIcon; readonly photoFileId?: string | null }): Promise<GroupAnswer>
  deleteGroup(groupId: string, version: number): Promise<void>
  addPerson(chat: ChatKey, userId: string): Promise<ChatPeople>
  removePerson(chat: ChatKey, userId: string): Promise<ChatPeople>
  deleteMessage(messageId: string, forWhom: 'EVERYONE' | 'ME'): Promise<DeleteAnswer>
  search(query: SearchQuery, signal?: AbortSignal): Promise<SearchAnswer>
  thumbnails(fileIds: readonly string[], signal?: AbortSignal): Promise<Thumbnails>
  info(chat: ChatKey, signal?: AbortSignal): Promise<ChatInfoAnswer>
  media(chat: ChatKey, query: { readonly kind: 'PHOTO' | 'FILE' | 'VOICE'; readonly cursor?: string | null; readonly limit?: number }, signal?: AbortSignal): Promise<ChatMedia>
  person(personKey: string, signal?: AbortSignal): Promise<PersonAnswer>
  /** Office only: the New group's Customer select (today's parties list). Absent on the portal. */
  customers?(q: string, signal?: AbortSignal): Promise<{ id: string; name: string }[]>
  /** Office only (session 5, N23 N24): the chats with the floor, the rooms the floor reads and its questions. Absent on the portal. */
  readonly floor?: ChatFloorApi
  /** Office only (the designer's wall): the contact of a factory designer with the chat's customer. Absent on the portal. */
  readonly designer?: DesignerContactApi
}

/** Session 5 of the Owner round 2026-12-17: the office's routes about the floor (fa platform/threads/chat/bridges.ts, floor-rooms.ts). */
export interface ChatFloorApi {
  /** The floor people of the customer's company, the ones who lead a team first. */
  pickList(partyId: string, signal?: AbortSignal): Promise<{ people: FloorPick[] }>
  /** `idempotencyKey`: one for each window, so a second press gets the first chat and never a second one. */
  open(body: OpenBridgeBody, idempotencyKey: string): Promise<OpenBridgeAnswer>
  read(groupId: string, signal?: AbortSignal): Promise<Bridge>
  add(groupId: string, people: readonly { readonly workerId: string; readonly shownName: string }[]): Promise<Bridge>
  takeOut(groupId: string, memberId: string): Promise<Bridge>
  /** Close the chat, open it again (who opened it, or the owner). */
  setStatus(groupId: string, status: 'OPEN' | 'CLOSED', version: number): Promise<void>
  /** "Show to the brand" · "Show to the floor" on a waiting paper (the file's version as read): this one step, nothing else of its sharing. */
  showFile(groupId: string, fileId: string, to: 'brand' | 'floor', version: number): Promise<void>
  /** Next round PR-11 (D2 = A): "Hide from the brand" · "Hide from the floor" on a paper Show let through: that one step back. */
  hideFile(groupId: string, fileId: string, from: 'brand' | 'floor', version: number): Promise<void>
  rooms(signal?: AbortSignal): Promise<{ rooms: FloorRoom[] }>
  openRoom(body: { readonly teamId: string } | { readonly siteId: string }): Promise<{ recordType: 'FloorRoom' | 'TeamRoom'; recordId: string }>
  questions(signal?: AbortSignal): Promise<{ rows: FloorQuestion[]; count: number; complete: boolean }>
}

/** What every slot of cp/slots.ts takes. */
export interface ChatSlotProps {
  readonly door: ChatDoor
  /** The chat the slot is about (absent in the list). */
  readonly chat?: ChatKey
  readonly api: ChatPanelApi
}

/** A chat the panel opens from a slot (a profile's chat row, a search hit): its key or a target with words. */
export type ChatOpen = ChatTarget | ConversationRow
