import { can, type Actor, type ScopedRecord } from '../../core/permissions'
import type { ChatKind } from './conversations'
import { PORTAL_CHAT_GROUPS_MANAGE, PORTAL_ORDER_PEOPLE_MANAGE, THREADS_ERASED_READ, THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from './permissions'

/**
 * Who may do what in the chat (owr- S1 THE CHAT, owr-s1-2; the prototype's rules `prototype/js/core.js` 473-492 and 661-668, the design
 * § 5e / § 5f, R25, D1 a, D2 a — they bind; BASE-LANDED's rights). Pure: the API (platform/threads/chat/groups.ts, people-write.ts,
 * deletions.ts) reads the facts and asks here. `you` is always the SESSION's person (the maker test and the "own message" test are
 * walls of the person, never a grant); the rights are asked with can() over the chat's scope (its company and customer).
 *
 *   rename + picture   (mayRename)  the owner any group · the maker its own (sales; the customer's buyer) · never a deleted group
 *   delete a group     (mayDelTopic) the owner any · the buyer its own, only before the factory wrote in it · sales never
 *   people             (mayPeople)  the owner any group and order · sales (threads.groups.manageOwn) the orders and the groups it
 *                                   made (the right's own words: BASE owr-b-2, never widened) · the buyer: its party's groups
 *                                   (portal.chatGroups.manage) and orders (portal.orderPeople.manage) · never General, never a
 *                                   deleted group
 *   delete a message   (mayDelMe / mayDelAll, the lead's settle) the Owner (threads.erased.read) any message, for me or for everyone ·
 *                                   the customer's buyer only its own for everyone, any message it reads for me · nobody else ·
 *                                   never a quiet or system line
 */

/** The longest name of a group (the database's ChatGroup_guard holds the same). */
export const GROUP_NAME_MAX = 60

/** A group's name as stored: trimmed, 1 to GROUP_NAME_MAX characters, no control character; null: not a name. */
export function cleanGroupName(raw: string | null | undefined): string | null {
  const name = (raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return name.length >= 1 && name.length <= GROUP_NAME_MAX ? name : null
}

/** The facts of a group the rights read. */
export interface GroupRightsFacts {
  readonly createdById: string
  readonly deleted: boolean
}

const isMaker = (group: GroupRightsFacts, you: string): boolean => you !== '' && group.createdById === you

/** Rename a group or change its picture (core.js mayRename). */
export function mayRenameGroup(actor: Actor, at: ScopedRecord, group: GroupRightsFacts, you: string): boolean {
  if (group.deleted) return false
  if (actor.audience === 'office') return can(actor, THREADS_GROUPS_MANAGE, at) || (can(actor, THREADS_GROUPS_MANAGE_OWN, at) && isMaker(group, you))
  if (actor.audience === 'partner') return can(actor, PORTAL_CHAT_GROUPS_MANAGE, at) && isMaker(group, you)
  return false
}

/** The answer to "delete this group" (core.js mayDelTopic): YES, or why not. */
export type GroupDeleteAnswer = 'YES' | 'NOT_YOUR_GROUP' | 'GROUP_FACTORY_WROTE'

export function groupDeleteAnswer(actor: Actor, at: ScopedRecord, group: GroupRightsFacts, you: string, wrote: boolean): GroupDeleteAnswer {
  if (actor.audience === 'office') return can(actor, THREADS_GROUPS_MANAGE, at) ? 'YES' : 'NOT_YOUR_GROUP'
  if (actor.audience === 'partner') {
    if (!can(actor, PORTAL_CHAT_GROUPS_MANAGE, at) || !isMaker(group, you)) return 'NOT_YOUR_GROUP'
    return wrote ? 'GROUP_FACTORY_WROTE' : 'YES'
  }
  return 'NOT_YOUR_GROUP'
}

export const mayDeleteGroup = (actor: Actor, at: ScopedRecord, group: GroupRightsFacts, you: string, wrote: boolean): boolean => !group.deleted && groupDeleteAnswer(actor, at, group, you, wrote) === 'YES'

/** Add or take out the people of a chat (core.js mayPeople): never General, never a deleted group. */
export function mayManagePeople(actor: Actor, kind: ChatKind, at: ScopedRecord, group: GroupRightsFacts | null, you: string): boolean {
  if (kind === 'GENERAL') return false
  if (kind === 'GROUP' && (group === null || group.deleted)) return false
  if (actor.audience === 'office') {
    if (can(actor, THREADS_GROUPS_MANAGE, at)) return true
    if (!can(actor, THREADS_GROUPS_MANAGE_OWN, at)) return false
    return kind === 'ORDER' || (group !== null && isMaker(group, you))
  }
  if (actor.audience === 'partner') return can(actor, kind === 'GROUP' ? PORTAL_CHAT_GROUPS_MANAGE : PORTAL_ORDER_PEOPLE_MANAGE, at)
  return false
}

/** A message as the "factory wrote" test reads it (its direction, author kind and quiet line's key and arguments). */
export interface WrittenFacts {
  readonly direction: string
  readonly authorKind: string
  readonly eventKey: string | null
  readonly eventArgs: unknown
}

/**
 * The factory wrote in a group: any message not written by a portal person — an office note, a reply, a mail, the factory's own
 * message — the quiet lines of the customer's own acts aside (a quiet line whose `by` is CUSTOMER).
 */
export function factoryWrote(messages: readonly WrittenFacts[]): boolean {
  return messages.some((message) => {
    if (message.eventKey !== null) {
      const by = message.eventArgs !== null && typeof message.eventArgs === 'object' ? (message.eventArgs as Record<string, unknown>).by : undefined
      return by !== 'CUSTOMER'
    }
    return !(message.direction === 'INBOUND' && message.authorKind === 'PARTY')
  })
}

/** For whom a message is deleted. */
export const DELETE_FOR = ['EVERYONE', 'ME'] as const
export type DeleteFor = (typeof DELETE_FOR)[number]

/** The answer to "delete this message" (core.js mayDelMe / mayDelAll): YES, or why not. */
export type MessageDeleteAnswer = 'YES' | 'NO_RIGHT' | 'SYSTEM_LINE' | 'DELETE_OWN_ONLY'

/**
 * `mine`: the reader wrote it (read by the API, never a caller's word). Everybody deletes their OWN message for everyone, in the office, on the portal
 * and on the floor (the floor's own route: floor/write.ts): the line "deleted" stays, and the Owner still reads the words. More than that — somebody
 * else's message, or one hidden for oneself — is the Owner's and the customer's buyer's.
 */
export function messageDeleteAnswer(actor: Actor, at: ScopedRecord, message: { readonly authorKind: string; readonly eventKey: string | null }, mine: boolean, deleteFor: DeleteFor): MessageDeleteAnswer {
  const right = actor.audience === 'office' ? can(actor, THREADS_ERASED_READ, at) : actor.audience === 'partner' ? can(actor, PORTAL_CHAT_GROUPS_MANAGE, at) : false
  const own = mine && deleteFor === 'EVERYONE' && (actor.audience === 'office' || actor.audience === 'partner')
  if (!right && !own) return 'NO_RIGHT'
  if (message.authorKind === 'SYSTEM' || message.eventKey !== null) return 'SYSTEM_LINE'
  if (actor.audience === 'partner' && deleteFor === 'EVERYONE' && !mine) return 'DELETE_OWN_ONLY'
  return 'YES'
}

export const mayDeleteMessage = (actor: Actor, at: ScopedRecord, message: { readonly authorKind: string; readonly eventKey: string | null }, mine: boolean, deleteFor: DeleteFor): boolean => messageDeleteAnswer(actor, at, message, mine, deleteFor) === 'YES'

/** Whether a reader reads the old text of a message deleted for everyone (D1 a: the Owner alone). */
export const readsErasedText = (actor: Actor, at: ScopedRecord): boolean => actor.audience === 'office' && can(actor, THREADS_ERASED_READ, at)
