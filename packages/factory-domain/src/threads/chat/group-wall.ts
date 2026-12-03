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
 * A DELETED group stays readable by those readers through its id (its thread and messages stay), but every write is refused: a
 * write permission (GROUP_WRITE_PERMISSIONS) on it answers no. A scope without the group's facts (a thread row read as it is,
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

/** The permissions that WRITE on a group's thread or its files: refused on a deleted group. */
export const GROUP_WRITE_PERMISSIONS: ReadonlySet<string> = new Set(['threads.post', 'threads.manage', 'portal.comment', 'portal.upload', 'files.upload', 'files.manage', 'files.delete'])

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
  if (group?.deleted === true && GROUP_WRITE_PERMISSIONS.has(permission)) return false
  return readsEveryGroup(actor, at) || isGroupMember(actor, group)
}
