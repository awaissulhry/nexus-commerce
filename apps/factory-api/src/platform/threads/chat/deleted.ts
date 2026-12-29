import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'

/**
 * The read side of "Delete for everyone" / "Delete for me" (owr- S1 THE CHAT, owr-s1-2 step 3; R18, D1 a; S1-contract § 1 "Message reads
 * change"): THE one read of what was deleted, and THE one mask every read applies — the office's thread and timeline, the portal's
 * thread and list, the quotes, the pins, the chat lists, the mail quotes (owr-s1-3's search and media too). The writes are ./deletions.ts.
 *
 *   deletionsOf(client, reader, ids)   for everyone (`erased`: when, by whom) and for the reader (`hidden`), two reads at most, in the
 *                                      caller's own scope (a portal session reads only its party's marks)
 *   notHiddenFor(userId)               the Prisma filter that leaves out what the person hid for themselves (their page, list, unread)
 *   noTakenOutMail                     the Prisma filter of the portal's reads: a mail of theirs that the office took out again
 *   maskedMessage(view, erased, owner) a message deleted for everyone: no words, files, mentions or amount, `deleted { at }`; the owner
 *                                      (threads.erased.read) alone also reads `deleted.byName` and the old text (`deletedText`)
 */

type Reader = FactoryClient | CommandTx

/** One message deleted for everyone: when, and by whom (null: the worker who wrote it, never named here). */
export interface ErasedMark {
  readonly at: Date
  readonly byId: string | null
}

/** What was deleted among some messages: for everyone (when, by whom) and for the reader. */
export interface Deletions {
  readonly erased: ReadonlyMap<string, ErasedMark>
  readonly hidden: ReadonlySet<string>
}
export const NO_DELETIONS: Deletions = Object.freeze({ erased: new Map<string, ErasedMark>(), hidden: new Set<string>() })

/** THE one read of the deletions among these messages (two reads at most); `reader.userId` null: the hidden ones are not read. */
export async function deletionsOf(client: Reader, reader: { readonly userId: string | null }, messageIds: readonly string[]): Promise<Deletions> {
  const ids = [...new Set(messageIds.filter((id) => isUuid(id)))]
  if (ids.length === 0) return NO_DELETIONS
  const erased = await client.messageErasure.findMany({ where: { messageId: { in: ids } }, select: { messageId: true, at: true, byId: true } })
  const hidden = reader.userId ? await client.messageHide.findMany({ where: { messageId: { in: ids }, userId: reader.userId }, select: { messageId: true } }) : []
  return { erased: new Map(erased.map((row) => [row.messageId, { at: row.at, byId: row.byId }] as const)), hidden: new Set(hidden.map((row) => row.messageId)) }
}

/** The Prisma filter that leaves out the messages a person hid for themselves (every read of that person). */
export const notHiddenFor = (userId: string | null | undefined): Prisma.MessageWhereInput => (userId ? { hides: { none: { userId } } } : {})

/**
 * For the people of the customer: a mail of theirs that the office took out of the chat again is not on their page at all. They never deleted it, and never
 * wrote it there: "This message was deleted" under their own name would say something that they did not do.
 */
export const noTakenOutMail: Prisma.MessageWhereInput = { NOT: { direction: 'INBOUND', channel: 'EMAIL', erasures: { some: {} } } }

/**
 * A message deleted for everyone as a read answers it: no words, no files, no mentions, no amount, `deleted { at }` — and, for the owner
 * alone (threads.erased.read: `owner` given), `deleted.byName` and the old text as `deletedText`. Every other message as it is.
 */
export function maskedMessage<T extends { readonly body: string; readonly bodyHtml: string | null; readonly attachments: readonly unknown[] }>(view: T, erased: ErasedMark | undefined, owner: { readonly byName: (byId: string) => string | null } | null): T {
  if (!erased) return view
  const blank = { ...view, body: '', bodyHtml: null, attachments: [], deleted: { at: toUtcIso(erased.at), ...(owner ? { byName: erased.byId ? owner.byName(erased.byId) : null } : {}) } }
  const office = blank as unknown as Record<string, unknown>
  if ('mentions' in office) office.mentions = []
  if ('amount' in office) office.amount = null
  if ('hiddenAttachments' in office) delete office.hiddenAttachments
  if (owner) office.deletedText = view.body
  return blank as unknown as T
}

