import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandTx } from '../../../core/command'

/**
 * Session 5 (Owner round 2026-12-17, wish N23; Q1 = A) — the walls of a chat the office opened WITH the floor (a "bridge": a chat group
 * of one brand with a ChatFloorBridge row, its floor people ChatFloorMember rows). The reads every door asks first, in words:
 *
 *   isFloorBridge     is this group a bridge? (the portal asks it in the person's TENANT scope, after its own partner read: the partner
 *                     role has no grant on the bridge tables)
 *   bridgeOfThread    the bridge group of a thread (a ChatGroup thread with a bridge), or null
 *
 * Where each wall stands (the database holds the last word too: 202612181304_chat_floor_bridge_guards):
 *   - the portal never changes who is in a bridge, its name or picture, nor deletes it: chat/groups.ts changePortalGroup /
 *     deletePortalGroup and chat/people-write.ts (refusal BRIDGE_OFFICE_PICKS); the database: factory_chat_bridge_office_keeps
 *   - a customer's words that look like a price never reach the floor: partner/service.ts postPartnerMessage (refusal BRIDGE_PRICE)
 *   - the office's reply with words that look like a price is held hard (never "send it anyway"): replies.ts postPortalReply
 *   - a floor person's post naming another customer is refused: floor/write.ts (refusal NAMES_OTHER_CUSTOMER)
 */

type Reader = FactoryClient | CommandTx

/** Is this chat group a chat with the floor (a bridge)? `db`: the office's or the tenant's scope. */
export async function isFloorBridge(db: Pick<Reader, 'chatFloorBridge'>, groupId: string): Promise<boolean> {
  if (!isUuid(groupId)) return false
  return (await db.chatFloorBridge.count({ where: { groupId } })) > 0
}

/** The bridge group of a thread's record (a ChatGroup with a bridge), or null. */
export async function bridgeOfThread(db: Pick<Reader, 'chatFloorBridge'>, thread: { readonly recordType: string; readonly recordId: string }): Promise<string | null> {
  if (thread.recordType !== 'ChatGroup') return null
  return (await isFloorBridge(db, thread.recordId)) ? thread.recordId : null
}
