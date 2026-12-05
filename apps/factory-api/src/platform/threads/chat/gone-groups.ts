import type { FactoryClient } from '@nexus/factory-db'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import type { CommandTx } from '../../../core/command'

/**
 * owr-s1-l48b (FINISH PORTAL L48; prototype chat.js:227 "The group and its messages go away for everyone. The history keeps who
 * deleted it and when."). owr-s1-l48a closed every door of a deleted group (the group wall: as an id that never existed). The rows
 * written BEFORE the delete that a list shows without asking that wall again — a bell item and its counts, a portal inbox item, a
 * mail digest's line, a reminder, a draft, a task, a Home card — leave those lists too, so nothing shows a link that opens nothing.
 * Nothing is written: the rows stay in the database (left out on read); the group's own history keeps the delete.
 */

type Reader = FactoryClient | CommandTx

/** The ids of the tenant's deleted groups the reader's scope holds (few: a mark only a person's delete sets). */
export async function goneGroupIds(db: Reader): Promise<string[]> {
  return (await db.chatGroup.findMany({ where: { deletedAt: { not: null } }, select: { id: true } })).map((row) => row.id)
}

/** A row on a record (recordType and recordId both set) that is not a deleted group's; no condition when none was deleted. */
export function notOnGoneGroups(ids: readonly string[]): { OR?: [{ recordType: { not: string } }, { recordId: { notIn: string[] } }] } {
  return ids.length === 0 ? {} : { OR: [{ recordType: { not: CHAT_GROUP_RECORD } }, { recordId: { notIn: [...ids] } }] }
}

/** The same for a row whose record is optional (a task, a draft): a row of no record stays. */
export function notOnGoneGroupsOrNone(ids: readonly string[]): { OR?: [{ recordType: null }, { recordType: { not: string } }, { recordId: { notIn: string[] } }] } {
  return ids.length === 0 ? {} : { OR: [{ recordType: null }, { recordType: { not: CHAT_GROUP_RECORD } }, { recordId: { notIn: [...ids] } }] }
}

/** Whether a row read by its id (a task) is on a deleted group: then it answers as a row that is not there. */
export async function onGoneGroup(db: Reader, record: { readonly recordType: string | null; readonly recordId: string | null }): Promise<boolean> {
  if (record.recordType !== CHAT_GROUP_RECORD || record.recordId === null) return false
  return (await db.chatGroup.findFirst({ where: { id: record.recordId, deletedAt: { not: null } }, select: { id: true } })) !== null
}
