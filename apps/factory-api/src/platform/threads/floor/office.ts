import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { workerGateFor } from '../../../modules/people/privacy/worker-gate'
import { officeOf } from '../../../modules/production/scans/access'
import { workerNames } from '../../../modules/production/scans/store'
import { mayOnThread, resolveRecord } from '../records'
import { MESSAGE_COLUMNS } from './read'
import { FLOOR_CHAT_LIMITS, isFloorMention, type FloorMention } from './rules'

/**
 * The office's read of a work order's floor chat (owr-s5-1 step 5; the design's "For the floor · B-0405" in the order's chat,
 * prototype chat.js:61-62; S1's owr-s1-3 step 5): ONE reader, so the office reads the basket chats where they are stored and never a
 * second store.
 *
 *   floorChatOfWorkOrder(caller, workOrderId, page?)
 *     caller   an OFFICE caller (a request or `callerFor`); another audience is refused (403)
 *     the wall the work order's thread as the office reaches it: threads.read over the work order's company, site and WALL party
 *              (records.ts mayOnThread, the brand wall, B-PR-08a) — who may not read the order's work order reads nothing (404
 *              "Work order not found.", as an unknown one: the order wall #2209)
 *     what     the work order's notes for the floor (forFloor), oldest first, at most a page (FLOOR_CHAT_LIMITS.page) after `after`:
 *              the basket chats' messages (`basket` = the basket they are about) and the work order's own floor notes (`basket`
 *              null). Never "Floor · everybody" (the room's thread is no order's)
 *     faces    an office person by their id (the reader's own office names them); a worker by name only where the site's
 *              PERFORMANCE gate is open (people/privacy/worker-gate: THE office rule), else `hidden`; a station by its code
 *     never    an amount (the floor's notes carry none), a mail, an office note that is not for the floor; a deleted message's words
 *
 * S1 today reads the same messages itself (LF2/shared-asks.md 2026-11-29 23:29: forFloor + aboutKind 'Bundle'); this reader is the one
 * contract for any office screen that wants them later.
 */

export interface OfficeFloorMessage {
  readonly id: string
  readonly at: string
  readonly author: { readonly kind: 'OFFICE' | 'WORKER' | 'STATION' | 'SYSTEM'; readonly userId: string | null; readonly name: string | null; readonly hidden: boolean }
  readonly text: string
  readonly fileIds: string[]
  readonly basket: { readonly id: string; readonly code: string } | null
  readonly mention: FloorMention | null
  readonly replyToMessageId: string | null
  readonly erased: boolean
}

export async function floorChatOfWorkOrder(caller: CommandCaller, workOrderId: string, page: { readonly after?: string | undefined } = {}): Promise<{ readonly workOrderId: string; readonly messages: OfficeFloorMessage[]; readonly more: boolean }> {
  const context = officeOf(caller)
  return caller.withClient(async (db: FactoryClient) => {
    const scope = await resolveRecord(db, 'WorkOrder', workOrderId)
    if (!scope || !mayOnThread(actorOf(context), THREADS_READ, 'WorkOrder', scope)) throw new NotFoundError('Work order not found.')
    const thread = await db.thread.findFirst({ where: { recordType: 'WorkOrder', recordId: workOrderId }, select: { id: true, siteId: true } })
    if (!thread) return { workOrderId, messages: [], more: false }
    const where = { threadId: thread.id, direction: 'INTERNAL_NOTE' as const, channel: 'APP' as const, forFloor: true, amount: null }
    const anchor = page.after ? await db.message.findFirst({ where: { ...where, id: page.after }, select: { id: true, at: true } }) : null
    if (page.after && !anchor) throw new NotFoundError('Message not found.')
    const found = await db.message.findMany({
      where: anchor ? { AND: [where, { OR: [{ at: { gt: anchor.at } }, { at: anchor.at, id: { gt: anchor.id } }] }] } : where,
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
      take: FLOOR_CHAT_LIMITS.page + 1,
      select: { ...MESSAGE_COLUMNS, aboutKind: true, aboutId: true },
    })
    const rows = found.slice(0, FLOOR_CHAT_LIMITS.page)
    const bundleIds = [...new Set(rows.flatMap((row) => (row.aboutKind === 'Bundle' && row.aboutId ? [row.aboutId] : [])))]
    const codes = new Map((bundleIds.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: bundleIds } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
    const erased = new Set((rows.length === 0 ? [] : await db.messageErasure.findMany({ where: { messageId: { in: rows.map((row) => row.id) } }, select: { messageId: true } })).map((row) => row.messageId))
    const gate = await workerGateFor(db, thread.siteId ?? scope.siteId ?? '')
    const names = await workerNames(db, gate.lookup(rows.map((row) => (row.authorKind === 'WORKER' ? row.authorId : null))))
    const authorOf = (row: (typeof rows)[number]): OfficeFloorMessage['author'] => {
      if (row.authorKind === 'USER') return { kind: 'OFFICE', userId: row.authorId, name: row.authorName, hidden: false }
      if (row.authorKind === 'WORKER') return { kind: 'WORKER', userId: null, name: gate.name(row.authorId, names), hidden: gate.hidden(row.authorId) }
      return row.authorName === null ? { kind: 'SYSTEM', userId: null, name: null, hidden: false } : { kind: 'STATION', userId: null, name: row.authorName, hidden: false }
    }
    return {
      workOrderId,
      more: found.length > FLOOR_CHAT_LIMITS.page,
      messages: rows.map((row) => {
        const gone = erased.has(row.id)
        const basketId = row.aboutKind === 'Bundle' ? row.aboutId : null
        return {
          id: row.id,
          at: toUtcIso(row.at),
          author: authorOf(row),
          text: gone ? '' : row.bodyText,
          fileIds: gone ? [] : [...row.attachmentFileIds],
          basket: basketId ? { id: basketId, code: codes.get(basketId) ?? '' } : null,
          mention: gone || !isFloorMention(row.floorMention) ? null : row.floorMention,
          replyToMessageId: row.replyToMessageId,
          erased: gone,
        }
      }),
    }
  })
}
