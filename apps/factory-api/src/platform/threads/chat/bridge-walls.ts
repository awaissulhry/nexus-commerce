import type { FactoryClient } from '@nexus/factory-db'
import { FILES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { floorPaperWaits, paperSideOf, type PaperSide } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { isFloorKind, type FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat'
import { THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from '@nexus/factory-domain/threads/chat/permissions'
import type { CommandTx } from '../../../core/command'

/**
 * Session 5 (Owner round 2026-12-17, wish N23; Q1 = A) — the walls of a chat the office opened WITH the floor (a "bridge": a chat group
 * of one brand with a ChatFloorBridge row, its floor people ChatFloorMember rows). The reads every door asks first, in words:
 *
 *   isFloorBridge     is this group a bridge? (the portal asks it in the person's TENANT scope, after its own partner read: the partner
 *                     role has no grant on the bridge tables)
 *   bridgeOfThread    the bridge group of a thread (a ChatGroup thread with a bridge), or null
 *   floorBridgeOf     the company and the customer of a bridge, or null (no bridge)
 *   mayShowBridgeFile may this office person let a waiting paper of the chat through ("Show to the brand" · "Show to the floor")?
 *
 * Where each wall stands (the database holds the last word too: 202612181304_chat_floor_bridge_guards):
 *   - the portal never changes who is in a bridge, its name or picture, nor deletes it: chat/groups.ts changePortalGroup /
 *     deletePortalGroup and chat/people-write.ts (refusal BRIDGE_OFFICE_PICKS); the database: factory_chat_bridge_office_keeps
 *   - a customer's words that look like a price never reach the floor: partner/service.ts postPartnerMessage (refusal BRIDGE_PRICE)
 *   - the office's reply with words that look like a price is held hard (never "send it anyway"): replies.ts postPortalReply
 *   - a floor person's post naming another customer is refused: floor/write.ts (refusal NAMES_OTHER_CUSTOMER)
 *   - a floor person's PAPER waits for the office (it can show another brand's goods): announced OFFICE + FLOOR without the brand's mark
 *     (floor/write.ts announceChatFile), the brand reads nothing of it (its row names no party: row-level security; left out of every
 *     count: files/content-wall.ts waitingFloorPapers), the office sees `waitsForOffice` (threads.ts visibleAttachments) and lets it out
 *     ("Show to the brand", chat/bridge-files.ts)
 *   - who lets a paper through, both ways: mayShowBridgeFile — the holders of the group rights over the chat's company and customer (the
 *     owner, Sales), or of files.manage; the buttons and the route ask the same rule. Next round PR-11 (D2 = A): the same people take
 *     it back ("Hide from the brand" · "Hide from the floor", chat/bridge-files.ts hideBridgeFile): only the mark Show added, never
 *     the customer's own file from the customer nor a floor person's from the floor (paperSidesOf)
 *   - the NAME of a floor person's file never reaches the brand: the server names a photo and a voice message (floor/write.ts
 *     announceChatFile, floor/rules.ts keptFileName), and every portal read gives any of them its plain name (files/content-wall.ts
 *     plainFloorNames); a brand's paper has no name on the floor (files/floor-view.ts)
 *   - the customer's NAME in the chat's own name never reaches the floor: floor/rules.ts bridgeTitleOnFloor, on every read
 *     (floor/access.ts bridgesOf)
 *   - emails: none goes out of a bridge (email-out/outbound.ts sendFromThread, refusal BRIDGE_NO_MAIL); one that joins its thread anyway
 *     (sorted there by the office) is the office's and the brand's, never the floor's (floor/access.ts bridgeMessagesWhere)
 */

type Reader = FactoryClient | CommandTx

/** Is this chat group a chat with the floor (a bridge)? `db`: the office's or the tenant's scope. */
export async function isFloorBridge(db: Pick<Reader, 'chatFloorBridge'>, groupId: string): Promise<boolean> {
  if (!isUuid(groupId)) return false
  return (await db.chatFloorBridge.count({ where: { groupId } })) > 0
}

/** Whose a chat with the floor is: its company and its customer; null: the group is no bridge. `db`: the office's or the tenant's scope. */
export async function floorBridgeOf(db: Pick<Reader, 'chatFloorBridge'>, groupId: string): Promise<BridgePlace | null> {
  if (!isUuid(groupId)) return null
  return db.chatFloorBridge.findFirst({ where: { groupId }, select: { companyId: true, partyId: true } })
}

export interface BridgePlace {
  readonly companyId: string
  readonly partyId: string
}

/**
 * May this office person let a waiting paper of this chat through, to the brand or to the floor (the Owner's answer of 2026-12-17: Sales
 * too, only in a chat the office opened with the floor)? Who holds a group right over the chat's company AND its customer (the owner,
 * Sales; any such chat they read, not only the ones they opened), or files.manage over the file, as PUT /files/:id/visibility asks. Asked
 * of a person who reads the chat (the group wall stands before it).
 */
export function mayShowBridgeFile(actor: Actor, bridge: BridgePlace, file: { readonly companyId: string | null; readonly floorSiteId: string | null }): boolean {
  const chat = { companyId: bridge.companyId, partyId: bridge.partyId }
  if (can(actor, THREADS_GROUPS_MANAGE_OWN, chat) || can(actor, THREADS_GROUPS_MANAGE, chat)) return true
  return can(actor, FILES_MANAGE, { companyId: file.companyId, siteId: null, partyId: null }) && can(actor, FILES_MANAGE, { companyId: file.companyId, siteId: file.floorSiteId, partyId: bridge.partyId })
}

/**
 * Next round PR-11 (the Owner's answer D2 = A, 2026-12-18): whose each paper of a chat with the floor is — the customer's, a floor
 * person's or the office's (factory-domain floor-bridge paperSideOf) — by the author kinds of the chat's messages that carry it or its
 * first version; one read for all of them. `db`: the office's or the tenant's scope (the partner role never asks it). Hide (chat/
 * bridge-files.ts) and its button's word `mayHide` (threads.ts) ask the same.
 */
export async function paperSidesOf(db: Pick<Reader, 'message'>, files: readonly { readonly id: string; readonly recordId: string; readonly seriesId?: string | null | undefined }[]): Promise<Map<string, PaperSide>> {
  if (files.length === 0) return new Map()
  const ids = [...new Set(files.flatMap((file) => (file.seriesId ? [file.id, file.seriesId] : [file.id])))]
  const carriers = await db.message.findMany({
    where: { thread: { is: { recordType: 'ChatGroup', recordId: { in: [...new Set(files.map((file) => file.recordId))] } } }, attachmentFileIds: { hasSome: ids } },
    select: { authorKind: true, attachmentFileIds: true, thread: { select: { recordId: true } } },
  })
  return new Map(
    files.map((file) => {
      const riders = carriers.filter((row) => row.thread.recordId === file.recordId && row.attachmentFileIds.some((id) => id === file.id || (file.seriesId && id === file.seriesId))).map((row) => row.authorKind)
      return [file.id, paperSideOf(riders)] as const
    }),
  )
}

/** The bridge group of a thread's record (a ChatGroup with a bridge), or null. */
export async function bridgeOfThread(db: Pick<Reader, 'chatFloorBridge'>, thread: { readonly recordType: string; readonly recordId: string }): Promise<string | null> {
  if (thread.recordType !== 'ChatGroup') return null
  return (await isFloorBridge(db, thread.recordId)) ? thread.recordId : null
}

/**
 * Session 5 N24 on the brand's side (the design's portal picture): what a floor person's post in a chat with the floor is — "Update" or
 * "Question" — by message id, for a page of the BRAND's. `db`: the TENANT scope (the partner role has no grant on Message.floorKind);
 * only the floor's own posts among `rows` (the messages the brand already reads) are asked, nothing else of them.
 */
export async function floorKindsOf(inTenant: <T>(work: (db: Reader) => Promise<T>) => Promise<T>, rows: readonly { readonly id: string; readonly authorKind: string }[]): Promise<Map<string, FloorKind>> {
  const ids = rows.filter((row) => row.authorKind === 'WORKER').map((row) => row.id)
  if (ids.length === 0) return new Map()
  const found = await inTenant((db) => db.message.findMany({ where: { id: { in: ids }, audience: 'PARTNER', floorKind: { not: null } }, select: { id: true, floorKind: true } }))
  return new Map(found.flatMap((row) => (isFloorKind(row.floorKind) ? [[row.id, row.floorKind] as const] : [])))
}

/**
 * The messages among `rows` (a page of a chat group, as the BRAND reads it) that carry a floor paper the office has not let out yet, by
 * message id: the portal says one neutral line ("A file waits for the office"), so a message of a paper alone is not an empty bubble —
 * never the file's name, size, id or how many. `seen`: the files the brand reads. `db`: the TENANT scope (the brand cannot read the file).
 */
export async function messagesWithWaitingPaper(
  inTenant: <T>(work: (db: Reader) => Promise<T>) => Promise<T>,
  rows: readonly { readonly id: string; readonly authorKind: string; readonly attachmentFileIds: readonly string[] }[],
  seen: ReadonlyMap<string, unknown>,
): Promise<Set<string>> {
  const unseen = rows.filter((row) => row.authorKind === 'WORKER').map((row) => ({ id: row.id, fileIds: row.attachmentFileIds.filter((fileId) => !seen.has(fileId)) })).filter((row) => row.fileIds.length > 0)
  if (unseen.length === 0) return new Set()
  const files = await inTenant((db) => db.storedFile.findMany({ where: { id: { in: [...new Set(unseen.flatMap((row) => row.fileIds))] }, recordType: 'ChatGroup', status: 'AVAILABLE' }, select: { id: true, recordType: true, kind: true, visibility: true } }))
  const waiting = new Set(files.filter((file) => floorPaperWaits(file)).map((file) => file.id))
  return new Set(unseen.filter((row) => row.fileIds.some((fileId) => waiting.has(fileId))).map((row) => row.id))
}
