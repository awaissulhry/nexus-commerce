import { can, type Actor, type Permission, type ScopedRecord } from '../../core/permissions'
import { PORTAL_CHAT_GROUPS_MANAGE, THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from './permissions'

/**
 * The group wall (owr- S1 THE CHAT, owr-s1-1 step 1; LF2 plan.md § 3 D2 (a); lead's answer 1: the wall lives INSIDE the threads'
 * `mayOnThread`). A chat group is a Thread of recordType 'ChatGroup' on a ChatGroup row of ONE customer. The partner policy shows
 * every group of a party to each of its portal people, and threads.read alone opens every thread of a customer to the office: so
 * a group's thread is read, written, followed, mentioned on and its files opened ONLY by
 *
 *   - its people: an open ChatGroupMember row of the reader (`Actor.userId`: the session's person — a membership wall, never a
 *     grant), office or portal;
 *   - the customer's buyer: portal.chatGroups.manage over the group's party (D2 a "the customer's buyer");
 *   - sales and the owner: threads.groups.manageOwn or threads.groups.manage over the group's company and party (D2 a).
 *
 * A DELETED group goes away for everyone (owr-s1-l48; prototype chat.js:227 "The group and its messages go away for everyone. The history
 * keeps who deleted it and when."): every permission on it answers no — read, write, its files, its people — so each door that opens it
 * by its id answers as for an id that never existed. Only its own history stays (DELETED_GROUP_KEEPS: audit.read, the group's audit
 * rows: who made, changed and deleted it, when). Its rows stay in the database (a mark, never erased). A scope without the group's facts (a thread row read as it is,
 * never through the ChatGroup resolver) is judged by the roles alone — it fails closed: a member without the D2 roles is not let
 * in by a check that does not know the members. The system acting for the tenant is not walled (it is nobody; its own checks run).
 * Pure: the caller (apps/factory-api platform/threads/records.ts mayOnThread) has already asked `permission` itself over the scope.
 */

/** A group's facts as its resolver reads them: the people of its open member rows, and whether it was deleted. */
export interface GroupFacts {
  readonly memberIds: readonly string[]
  readonly deleted: boolean
}

/** The thread record type of a chat group (the Thread_chat_record trigger pins it). */
export const CHAT_GROUP_RECORD = 'ChatGroup'

/** owr-s1-l48: the one permission a deleted group still answers yes to — its own history (the audit rows of the group record). */
export const DELETED_GROUP_KEEPS: ReadonlySet<string> = new Set(['audit.read'])

/** The office rights that read every group of the customers they reach (D2 a: sales and the owner). */
export const OFFICE_GROUP_READERS: readonly Permission[] = Object.freeze([THREADS_GROUPS_MANAGE_OWN, THREADS_GROUPS_MANAGE])
/**
 * The portal right that reads every group of its own organisation (D2 a: the customer's buyer). Never portal.chatGroups.start
 * (owr-s1-c5): a person who starts a group of their own reads only the groups they are in (the membership above).
 */
export const PORTAL_GROUP_READERS: readonly Permission[] = Object.freeze([PORTAL_CHAT_GROUPS_MANAGE])

/** Whether the actor reads every group at this scope by its role (sales, the owner, the customer's buyer), member or not. */
export function readsEveryGroup(actor: Actor, at: ScopedRecord): boolean {
  const rights = actor.audience === 'office' ? OFFICE_GROUP_READERS : actor.audience === 'partner' ? PORTAL_GROUP_READERS : []
  return rights.some((right) => can(actor, right, at))
}

/** Whether the actor is one of the group's people (its open member rows): the session's person, never a caller's word. */
export const isGroupMember = (actor: Actor, group: GroupFacts | null | undefined): boolean => typeof actor.userId === 'string' && actor.userId !== '' && (group?.memberIds.includes(actor.userId) ?? false)

/**
 * The group wall for `permission` at the group's scope (see the module's head). `group` null or absent: the roles only (fails
 * closed). Answers true only beside the caller's own check of `permission` (mayOnThread asks both).
 */
export function groupMayOn(actor: Actor, permission: Permission, at: ScopedRecord, group: GroupFacts | null | undefined): boolean {
  if (actor.audience === 'system') return true
  if (actor.audience !== 'office' && actor.audience !== 'partner') return false
  if (group?.deleted === true && !DELETED_GROUP_KEEPS.has(permission)) return false // owr-s1-l48: gone for everyone
  return readsEveryGroup(actor, at) || isGroupMember(actor, group)
}
