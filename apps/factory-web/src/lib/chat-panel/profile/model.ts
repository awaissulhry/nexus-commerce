import type { Translate } from '../../i18n/messages'
import { senderTone, toneClass, type FaceTone, type SenderTone } from '../../record-thread/parts/tones'
import { formOf, type ChatDoor } from '../door'
import type { ChatInfoAnswer, ChatMedia, ChatPeople, PersonAnswer } from '../index'
import { subOf, titleOf, type ChatKey, type ConversationRow, type Face } from '../model'

/**
 * owr-s1-6 (web B; plan § 1 group 2 "The WhatsApp-like chat", LF2/plan/S1-contract.md § 2–4) — the chat's PEOPLE and PROFILES, the pure
 * part, on web A's shapes (cp/schemas.ts, cp/index.ts — names final, build/notes/owr-s1-4.md): the face rule (one person, one colour:
 * the bubble's), the people section's words and buttons, the hero's words (web A's `titleOf` / `subOf`, so the info says what the chat
 * head and the list say), the media tabs and the band's faces. No React, no call. Prototype: chat.js `chatProfile` (:146-172),
 * `personProfile` (:174-181), `peopleBtn` (:38), `listFace` (:40-44).
 *
 * The rights live on the server (BASE-LANDED: `threads.groups.manageOwn`, `threads.groups.manage`, `portal.chatGroups.manage`,
 * `portal.orderPeople.manage`): every button follows the answer's `may` flags (`people.may.addPeople`, `info.may.*`,
 * `people[].mayTakeOut`), never a role name — the screen never offers what the server would refuse.
 */

export type { ChatDoor } from '../door'
export type PersonRow = ChatPeople['people'][number]
export type ChatKind = ChatPeople['kind']
export type MediaItem = ChatMedia['items'][number]
export type MediaKind = 'PHOTO' | 'FILE' | 'VOICE'
export const MEDIA_KINDS: readonly MediaKind[] = ['PHOTO', 'FILE', 'VOICE']

/** This part's own words (`messages/<locale>/chat-profile.json`); the hero's words come from the panel's (`chat-panel`, `order-life`). */
export const CHAT_PROFILE_NS = 'chat-profile'
export const PROFILE_NAMESPACES: readonly string[] = [CHAT_PROFILE_NS, 'chat-panel', 'order-life']

export const sameChat = (a: ChatKey | null | undefined, b: ChatKey | null | undefined): boolean => !!a && !!b && a.recordType === b.recordType && a.recordId === b.recordId
export const chatKeyText = (key: ChatKey): string => `${key.recordType}:${key.recordId}`

// ── the face: one person, one colour (the bubble's) ─────────────────────────────────────────────────────────────────────

/**
 * A face as the tone rule reads it: `you` (the reader's own face) is optional — a list that does not know the reader leaves it out;
 * `key` (the face key, owr-s1-21) finds the colour the open chat's bubbles gave the person.
 */
export type ToneFace = Pick<Face, 'userId' | 'hidden'> & { readonly you?: boolean; readonly key?: string }

/**
 * The S1 lead's settle: a face takes the BUBBLE's colour (`senderTone('USER:' + userId)`), not `Face.tone` — one person, one colour in
 * the bubbles, the band and the profile. A hidden face ("The factory") and a face with no id are slate (never a person colour).
 * owr-s1-17 (look F1, r16, r34): the reader's OWN face is the shell's person tone (`own`: the top bar's letters), everywhere.
 */
export function faceTone(face: ToneFace, chatTones?: ReadonlyMap<string, SenderTone> | null): FaceTone {
  if (face.hidden || !face.userId) return 'slate'
  if (face.you) return 'own'
  // owr-s1-21 (r5-left L5, look r17 r21): inside a chat's info or a profile opened from a chat, the colour that chat's bubbles gave the
  // person (the list moves a second person on one tone to the next free one, parts/tones `tonesFor`); else the key's own colour.
  return (face.key ? chatTones?.get(face.key) : undefined) ?? senderTone(`USER:${face.userId}`)
}
export const faceToneClass = (face: ToneFace, chatTones?: ReadonlyMap<string, SenderTone> | null): string => toneClass(faceTone(face, chatTones))

/** The face's letters: the server's (1–2), "F" for a hidden face (the design's "The factory" tile). */
export const faceLetters = (face: Pick<Face, 'letters' | 'hidden'>): string => (face.hidden ? 'F' : face.letters.trim().slice(0, 2).toLocaleUpperCase() || '·')

/** A face's name in words: its name, or "The factory" (null name or hidden: the server's face rule, C1). */
export function faceName(face: Pick<Face, 'name' | 'hidden'>, factoryWord: string): string {
  return face.hidden || !face.name ? factoryWord : face.name
}
/**
 * owr-s1-11 (look r3 r4 r5 cv-C4 cv-C5; prototype chat.js:26 `c.name.slice(0, 1)`, the portal's "S"): General's picture is ONE letter. The
 * server sends the name's 1–2 letters (`lettersOf`): the first is the name's own first letter.
 */
export const generalLetter = (letters: string): string => [...letters.trim()][0]?.toLocaleUpperCase() ?? ''

/** The first word of a name ("Sam Sales" → "Sam"): the chips and "All messages of Sam". */
export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] ?? name

/**
 * The sub line of a face (prototype `listFace`): role · company. A customer face: "Buyer · Seed Racing". A factory face on the portal:
 * "Sales · <factory>"; on the office the server sends no company for its own people → "Sales · Factory office" (`officeWord`). A hidden
 * face: the factory's name alone.
 */
export function faceSub(face: Pick<Face, 'role' | 'company' | 'side' | 'hidden'>, door: ChatDoor, locale: 'en' | 'it', officeWord: string): string {
  if (face.hidden) return face.company ?? ''
  const role = face.role ? face.role[locale] : null
  const company = face.company ?? (door === 'office' && face.side === 'FACTORY' ? officeWord : null)
  return [role, company].filter((part): part is string => !!part).join(' · ')
}

/**
 * The side flag of a person row (chat.js:150 `side`): a customer's own person is "Your team" on the portal and "Customer" on the
 * office (emerald); a factory person is "Factory" (blue).
 */
export function sideFlag(face: Pick<Face, 'side'>, door: ChatDoor): { readonly key: 'info.side.team' | 'info.side.customer' | 'info.side.factory'; readonly tone: 'emerald' | 'blue' } {
  if (face.side === 'CUSTOMER') return { key: door === 'portal' ? 'info.side.team' : 'info.side.customer', tone: 'emerald' }
  return { key: 'info.side.factory', tone: 'blue' }
}

/** The end of a person row: "made it" (a group's maker stays), an × when the reader may take the person out, else nothing. */
export function rowEnd(person: Pick<PersonRow, 'madeIt' | 'mayTakeOut'>): 'madeIt' | 'takeOut' | null {
  if (person.madeIt) return 'madeIt'
  return person.mayTakeOut ? 'takeOut' : null
}

/** The people the add box offers: the pick list minus those already in the chat (never a hidden face, never the reader). */
export function candidatesOf(pick: readonly Face[], people: readonly Pick<Face, 'key' | 'userId'>[]): Face[] {
  const inChat = new Set(people.map((person) => person.userId ?? person.key))
  return pick.filter((face) => !face.hidden && face.userId !== null && !face.you && !inChat.has(face.userId))
}

/**
 * "Also reads it": who may open this chat without being put into it — by what they do, never by name. The office reads both sides' ("Also
 * reads it: Owner, Sales. At Seed Racing: Buyer."); the customer its own people's, and of the factory only that somebody there reads it.
 */
export function alsoReadsLine(info: Pick<ChatInfoAnswer, 'alsoReads' | 'party' | 'title'>, door: ChatDoor, locale: 'en' | 'it', t: Translate): string | null {
  const also = info.alsoReads
  if (!also) return null
  const list = (words: readonly { readonly en: string; readonly it: string }[]) => words.map((word) => word[locale]).join(', ')
  const parts: string[] = []
  if (door === 'portal') {
    if (also.officeReads) parts.push(t('info.also.factory'))
    if (also.customer.length > 0) parts.push(t('info.also.team', { roles: list(also.customer) }))
  } else {
    if (also.office.length > 0) parts.push(t('info.also.office', { roles: list(also.office) }))
    if (also.customer.length > 0) parts.push(t('info.also.customer', { party: info.party?.name ?? info.title.customerName ?? t('info.side.customer'), roles: list(also.customer) }))
  }
  return parts.length > 0 ? parts.join(' ') : null
}

// ── the info view ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The info head's word (chat.js:165): "Order chat info" · "Group info" · "Chat info". */
export const infoTitleKey = (kind: ChatKind): 'info.order' | 'info.group' | 'info.chat' => (kind === 'ORDER' ? 'info.order' : kind === 'GROUP' ? 'info.group' : 'info.chat')

/** The people head (chat.js:152): "{n} people on this order" on an order, "{n} people" elsewhere. */
export const peopleHeadKey = (kind: ChatKind): 'info.peopleOrder' | 'info.people' => (kind === 'ORDER' ? 'info.peopleOrder' : 'info.people')

/** The General note (C4, chat.js:158): everybody of the customer is in its general chat. */
export const everybodyKey = (door: ChatDoor): 'info.everyPortal' | 'info.everyOffice' => (door === 'portal' ? 'info.everyPortal' : 'info.everyOffice')

/** The lock note under the add box (chat.js:156). */
export const pickOnlyKey = (door: ChatDoor): 'info.pickOnlyPortal' | 'info.pickOnlyOffice' => (door === 'portal' ? 'info.pickOnlyPortal' : 'info.pickOnlyOffice')

/** A verb sentence's key for the reader's door (office IT "tu", portal IT "voi"; the floor reads the office's): `<section>.<form>.<key>`. */
export const doorKey = (door: ChatDoor, section: 'groups' | 'info' | 'person' | 'faces', key: string): string => `${section}.${formOf(door)}.${key}`

/**
 * The hero's title and sub (prototype `threadInfo`, chat.js:22-29), in the words the panel's head and list use (web A's `titleOf` /
 * `subOf`): office "SEED-SO-0107 · Race suits 2027" / "Seed Racing · Confirmed"; portal "Your order 14 · Race suits 2027" /
 * "Confirmed"; a group's name / "Group · 4 people" (+ " · Seed Racing" on the office); General "<customer> · General" (office) or
 * "<factory> · General" (portal) / "Anything that is not one order". The group's people count is the people read's when it is in.
 */
export function heroOf(
  info: Pick<ChatInfoAnswer, 'kind' | 'title' | 'life' | 'memberCount'>,
  door: ChatDoor,
  peopleCount: number | null,
  words: { readonly t: Translate; readonly life: Translate },
): { readonly title: string; readonly sub: string } {
  const row = { kind: info.kind, title: info.title, party: null, life: info.life, memberCount: info.kind === 'GROUP' ? (peopleCount ?? info.memberCount) : info.memberCount }
  return { title: titleOf(row, door, words.t), sub: subOf(row, door, words) }
}

/** A chat row of a person's profile, in the same words. */
export function rowWordsOf(row: ConversationRow, door: ChatDoor, words: { readonly t: Translate; readonly life: Translate }): { readonly title: string; readonly sub: string } {
  return { title: titleOf(row, door, words.t), sub: subOf(row, door, words) }
}

// ── the media tabs ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const mediaTabKey = (kind: MediaKind): 'info.tab.photos' | 'info.tab.files' | 'info.tab.voice' => (kind === 'PHOTO' ? 'info.tab.photos' : kind === 'FILE' ? 'info.tab.files' : 'info.tab.voice')
export const mediaCount = (counts: ChatInfoAnswer['counts'], kind: MediaKind): number => (kind === 'PHOTO' ? counts.photos : kind === 'FILE' ? counts.files : counts.voice)

/** AttachmentView (th/contract.ts:76) as these rows draw it; web A reads it loosely (`{ id }` + the rest), so each field is checked. */
export interface MediaFile {
  readonly id: string
  readonly originalName: string
  readonly contentType: string
  readonly locked: 'MEASUREMENTS' | 'PRICED' | null
}
export function mediaFileOf(file: { readonly id: string } & { readonly [field: string]: unknown }): MediaFile {
  const text = (value: unknown): string => (typeof value === 'string' ? value : '')
  return { id: file.id, originalName: text(file.originalName), contentType: text(file.contentType), locked: file.locked === 'PRICED' || file.locked === 'MEASUREMENTS' ? file.locked : null }
}

/** A file's tag (chat.js:46-47 `fileTag`): its extension, upper case, at most 4 letters ("PDF", "XLSX"); a locked file names none. */
export function fileTagOf(file: Pick<MediaFile, 'originalName' | 'locked'>): string {
  if (file.locked) return ''
  const dot = file.originalName.lastIndexOf('.')
  const ext = dot > 0 ? file.originalName.slice(dot + 1) : 'file'
  return ext.toUpperCase().slice(0, 4)
}
/** A locked file is named by its lock words, never by its name (the price grain, B-CP-023; a measurement sheet, B-TH-083): the door's key. */
export const lockedKey = (file: Pick<MediaFile, 'locked'>): 'lockedPriced' | 'lockedSheet' | null => (file.locked === 'PRICED' ? 'lockedPriced' : file.locked === 'MEASUREMENTS' ? 'lockedSheet' : null)

// ── the person profile ──────────────────────────────────────────────────────────────────────────────────────────────────

/** What a person's profile shows (chat.js:174-181): a hidden face shows no button, no chats, only the lock note. */
export function personShows(answer: Pick<PersonAnswer, 'face' | 'mayFindMessages'>): { readonly findMessages: boolean; readonly chats: boolean; readonly lockNote: boolean } {
  if (answer.face.hidden) return { findMessages: false, chats: false, lockNote: true }
  return { findMessages: answer.mayFindMessages, chats: true, lockNote: false }
}

// ── the band faces (chat.js:38 `peopleBtn`) ─────────────────────────────────────────────────────────────────────────────
export const FACES_SHOWN = 4

/** The band's faces: up to four; the count is every person. */
export function bandFaces(people: readonly PersonRow[]): { readonly faces: readonly PersonRow[]; readonly count: number } {
  return { faces: people.slice(0, FACES_SHOWN), count: people.length }
}

/** The record types whose page band draws the People faces (an order, and a request with no order yet). */
export function bandChatOf(record: { readonly type: string; readonly id: string } | null | undefined): ChatKey | null {
  if (!record) return null
  if (record.type === 'SalesOrder' || record.type === 'PortalOrderRequest') return { recordType: record.type, recordId: record.id }
  return null
}

// ── refusals (contract § 0: `{ message, issues: [{ path: 'refusal/<CODE>' }] }`) ────────────────────────────────────────────
interface ErrorLike {
  readonly kind?: string
  readonly status?: number
  readonly name?: string
  readonly issues?: ReadonlyArray<{ readonly path?: string | ReadonlyArray<string | number>; readonly message?: string }>
}
const pathOf = (path: string | ReadonlyArray<string | number> | undefined): string => (typeof path === 'string' ? path : Array.isArray(path) ? path.join('/') : '').replace(/\./g, '/')

/** The refusal code of an API error (`GROUP_NAME`, `MAKER_STAYS`, …), `NOT_FOUND` for a 404, `STALE` for a 409 without a code, else null. */
export function refusalOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const e = error as ErrorLike
  const refusal = (e.issues ?? []).map((issue) => pathOf(issue.path)).find((path) => path.startsWith('refusal/'))
  if (refusal) return refusal.slice('refusal/'.length)
  if (e.kind === 'not_found' || e.status === 404) return 'NOT_FOUND'
  if (e.kind === 'conflict' || e.status === 409) return 'STALE'
  return null
}
export const isAbort = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as ErrorLike).name === 'AbortError'

/** The words of a refusal of the people writes and the group changes (contract § 3), as these screens say them. */
export function changeRefusalKey(code: string | null): string {
  switch (code) {
    case 'MAKER_STAYS':
      return 'info.refused.makerStays'
    case 'NOT_IN_PICK_LIST':
      return 'info.refused.notInPickList'
    case 'GENERAL_HAS_EVERYBODY':
      return 'info.refused.generalHasEverybody'
    case 'GROUP_DELETED':
      return 'info.refused.groupDeleted'
    case 'NOT_YOUR_GROUP':
      return 'info.refused.notYourGroup'
    case 'GROUP_NAME':
      return 'info.refused.name'
    case 'GROUP_PHOTO':
      return 'info.refused.photo'
    case 'STALE':
      return 'info.refused.stale'
    case 'NOT_FOUND':
      return 'info.notFound'
    default:
      return 'info.refused.other'
  }
}

/** The office's People by customer page (`roles.assign`, areas/people/nav.ts): the owner's link under the add box. */
export const peopleByCustomerHref = (companyCode: string | null, permissions: readonly string[]): string | null =>
  companyCode && permissions.includes('roles.assign') ? `/w/${encodeURIComponent(companyCode)}/people/by-customer` : null
