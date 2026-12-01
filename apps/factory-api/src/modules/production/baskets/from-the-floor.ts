import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { LateReason, LateState } from '@nexus/factory-domain/production/baskets/signals'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, SYSTEM_ACTOR_ID, type OfficeContext } from '../../../core/context'
import { orderWallHolds } from '../../../platform/threads/order-wall'
import { mayOnThread } from '../../../platform/threads/records'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { smallAddresses } from '../../product/images/small-pictures'
import { refuse } from '../calls/access'
import { stepsOfOperation } from '../checklists/store'
import { officeOf } from '../scans/access'
import { workerNames } from '../scans/store'
import { reachesWorkOrder, workOrderWhere } from '../work-orders/scope'

/**
 * From the floor (owb- order workflow, S5 fl4 step 4; `_owb-fl-common.md` § 3 "fl4"; design P/fplus.js floorSec "From the
 * floor": Share with the customer / Keep inside; "Changed on the floor"; Will be late with its answer). The base's slot
 * `W/areas/production/baskets/parts/FromTheFloorPart.tsx`, mounted in S2's order Production tab, reads it:
 *
 *   GET  /production/baskets/from-the-floor?salesOrderId=   workorders.view, the brand wall (an order of a customer the reader
 *                                                          does not reach is not found)
 *     started   owr-s5-29 step 1 (P rec.js:449/472 `started ? floorSec(o) : ''`): the order is past the factory's yes — the order's
 *               own status, the rule of S2's Production now (flow-now.ts BEFORE: DRAFT, PENDING_APPROVAL); before it the card is
 *               not drawn and nothing else is read
 *     photos    the floor's photos of the order's work orders: a floor note's picture (a PHOTO of the work order the floor
 *               uploaded: shared with the site's floor, made by the system for the tablet), the quality step's photo (the same
 *               kind of file, named by its tick) and a problem's photo (a PHOTO of a help call on one of them); `shared` once a
 *               copy reached the customer (a PARTNER copy naming it as its source: today's POST /files/:fileId/use-on, sales or
 *               the owner — nothing else shares a floor photo).
 *               owr-s5-29 step 1 (P fplus.js:195 "Quality check · front" or the STEP's name): `what` — as STORED, never guessed:
 *               the quality step's photo → QUALITY with its step's words (OperationChecklistResult.fileId → the step of the
 *               operation's checklist, e.g. "Photo of the front"); a floor note's picture → STEP with the operation the note
 *               named (the note's audit row production.postFloorNote: its messageId, bundleId, operationId — the note's message
 *               lists the file); a problem's photo, or a note that named no operation → null (the card says "Photo"). The
 *               basket: the tick's, the note's (same audit row) or the help call's
 *     changes   "Changed on the floor": baskets moved BACK and route edits, one line per act (its groupId), who did it as the
 *               office reads people (an office user by name; a worker only through the site's worker gate, else "The floor")
 *     late      the Will be late warnings of the order's work orders and their state. owr-s5-29 step 1 (P fplus.js:193
 *               `tPerson(l.by).name`): `by` — the team leader who told, through the site's worker gate exactly as the changes'
 *               who; null (gate closed, or nobody named) → the card says "The floor"
 *     customerPhotos  owr-s5-29 step 1 (P round 36 W3-26: the photos the customer really has): `fromFloor` — the floor photos
 *               shared (above); `fromChat` — the PHOTOS the customer sees in the order's own chat (the SalesOrder's thread:
 *               messages shared with the party, not held, not erased; their AVAILABLE PHOTO files shared with the PARTNER), read
 *               only behind the thread's walls (threads.read over the order and S2's order wall, imported): null when the reader
 *               may not read that chat (the card then names the floor's photos only)
 *   POST /production/baskets/late/:id/answer {state}        orders.manage: OPEN → KEPT ("The date holds") or CHANGED ("Change the
 *                                                          promise…": the promise itself is changed by its own command), once
 *                                                          (the base's guard G6); the brand wall: company + that customer
 *
 * The customer reads none of this: no stage notice comes from a move or a warning, and a floor photo reaches them only when sales
 * shares it.
 */

const MAX_ROWS = 100
const basketsOfWords = (codes: readonly string[]): string[] => codes.slice(0, 20)
/** S2's Production now (areas/sales/orders/record/production/flow-now.ts BEFORE): before the factory's yes production is not followed. */
const BEFORE_THE_YES: readonly string[] = ['DRAFT', 'PENDING_APPROVAL']
/** The order's own chat: its record thread. */
const ORDER_RECORD = 'SalesOrder'
/** The audit action of a floor note (floornotes/notes.ts postFloorNote): its `after` names the message, the basket and the operation. */
const FLOOR_NOTE_ACTION = 'production.postFloorNote'

/** What a floor photo shows, as stored: the quality step's photo (its step's words) or a floor note's step; null: nothing stored. */
export interface PhotoWhat {
  readonly kind: 'QUALITY' | 'STEP'
  readonly words: string | null
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)

/**
 * owr-s5-29 step 1: what each photo shows and its basket, from what was stored with it (never guessed): the quality step's tick (its
 * photo), else the floor note that carried it (its audit row and message). A file neither names: none.
 */
async function photoFacts(db: FactoryClient, photoIds: readonly string[], workOrderIds: readonly string[]): Promise<Map<string, { readonly what: PhotoWhat | null; readonly bundleId: string | null }>> {
  const facts = new Map<string, { what: PhotoWhat | null; bundleId: string | null }>()
  if (photoIds.length === 0) return facts
  // The quality step's photo: its tick names the step (its words are the operation's checklist's) and the basket.
  const ticks = await db.operationChecklistResult.findMany({ where: { fileId: { in: [...photoIds] } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: { fileId: true, stepCode: true, workOrderOperationId: true, bundleId: true } })
  const wordsOf = new Map<string, Map<string, string>>()
  for (const operationId of new Set(ticks.map((tick) => tick.workOrderOperationId))) {
    wordsOf.set(operationId, new Map((await stepsOfOperation(db, operationId)).map((step) => [step.code, step.words])))
  }
  for (const tick of ticks) {
    if (tick.fileId) facts.set(tick.fileId, { what: { kind: 'QUALITY', words: wordsOf.get(tick.workOrderOperationId)?.get(tick.stepCode) ?? null }, bundleId: tick.bundleId })
  }
  // A floor note's picture: the note's audit row names its message, its basket and its operation; the message lists its files.
  const rest = new Set(photoIds.filter((id) => !facts.has(id)))
  if (rest.size === 0 || workOrderIds.length === 0) return facts
  const notes = (
    await db.auditLog.findMany({ where: { action: FLOOR_NOTE_ACTION, recordType: 'WorkOrder', recordId: { in: [...workOrderIds] } }, orderBy: [{ at: 'desc' }, { id: 'asc' }], take: MAX_ROWS * 2, select: { after: true } })
  ).flatMap((row) => {
    const after = row.after && typeof row.after === 'object' && !Array.isArray(row.after) ? (row.after as Record<string, unknown>) : null
    const messageId = textOf(after?.messageId)
    return messageId && isUuid(messageId) ? [{ messageId, bundleId: textOf(after?.bundleId), operationId: textOf(after?.operationId) }] : []
  })
  if (notes.length === 0) return facts
  const filesOf = new Map((await db.message.findMany({ where: { id: { in: notes.map((note) => note.messageId) } }, select: { id: true, attachmentFileIds: true } })).map((message) => [message.id, message.attachmentFileIds]))
  const operationIds = [...new Set(notes.flatMap((note) => (note.operationId && isUuid(note.operationId) ? [note.operationId] : [])))]
  const nameOf = new Map((operationIds.length === 0 ? [] : await db.workOrderOperation.findMany({ where: { id: { in: operationIds } }, select: { id: true, name: true } })).map((operation) => [operation.id, operation.name]))
  for (const note of notes) {
    for (const fileId of filesOf.get(note.messageId) ?? []) {
      if (!rest.has(fileId) || facts.has(fileId)) continue
      const step = note.operationId ? (nameOf.get(note.operationId) ?? null) : null
      facts.set(fileId, { what: step ? { kind: 'STEP', words: step } : null, bundleId: note.bundleId })
    }
  }
  return facts
}

/**
 * owr-s5-29 step 1: how many PHOTOS the customer sees in the order's own chat — the files of the messages shared with the party (not
 * held, not erased) that are AVAILABLE photos shared with the PARTNER. Read-only: S1's thread tables, never written here.
 */
async function chatPhotosOf(db: FactoryClient, orderId: string): Promise<number> {
  const thread = await db.thread.findFirst({ where: { recordType: ORDER_RECORD, recordId: orderId }, select: { id: true } })
  if (!thread) return 0
  const messages = await db.message.findMany({ where: { threadId: thread.id, audience: 'PARTNER', held: false, NOT: { attachmentFileIds: { isEmpty: true } } }, select: { id: true, attachmentFileIds: true } })
  if (messages.length === 0) return 0
  const erased = new Set((await db.messageErasure.findMany({ where: { threadId: thread.id, messageId: { in: messages.map((message) => message.id) } }, select: { messageId: true } })).map((row) => row.messageId))
  const fileIds = [...new Set(messages.filter((message) => !erased.has(message.id)).flatMap((message) => message.attachmentFileIds))]
  return fileIds.length === 0 ? 0 : db.storedFile.count({ where: { id: { in: fileIds }, kind: 'PHOTO', status: 'AVAILABLE', visibility: { has: 'PARTNER' } } })
}

/** The reader may read the order's own chat: threads.read over the order, and S2's order wall (orders.view, or on the order). */
async function mayReadOrderChat(db: FactoryClient, context: OfficeContext, actor: Actor, order: { readonly id: string; readonly companyId: string; readonly partyId: string }): Promise<boolean> {
  const scope = { companyId: order.companyId, partyId: order.partyId }
  return mayOnThread(actor, THREADS_READ, ORDER_RECORD, scope) && (await orderWallHolds(db, context, { type: ORDER_RECORD, id: order.id }, scope))
}

/** GET /production/baskets/from-the-floor. */
export async function fromTheFloor(caller: CommandCaller, query: { readonly salesOrderId: string }) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const order = isUuid(query.salesOrderId) ? await caller.withClient((db) => db.salesOrder.findUnique({ where: { id: query.salesOrderId }, select: { id: true, companyId: true, partyId: true, status: true } })) : null
  if (!order || !can(actor, WORKORDERS_VIEW, { companyId: order.companyId, partyId: order.partyId })) throw new NotFoundError('Order not found.')
  // owr-s5-29 step 1: before the factory's yes the card is not drawn (P rec.js:472): nothing more is read.
  const started = !BEFORE_THE_YES.includes(order.status)
  if (!started) return { started, photos: [], changes: [], late: [], customerPhotos: { fromFloor: 0, fromChat: null } }
  const fromChat = await caller.withClient(async (db) => ((await mayReadOrderChat(db, context, actor, order)) ? chatPhotosOf(db, order.id) : null))
  const read = await caller.withClient(async (db) => {
    const workOrders = await db.workOrder.findMany({
      where: { AND: [workOrderWhere(actor, WORKORDERS_VIEW), { sizes: { some: { salesOrderLine: { is: { orderId: order.id } } } } }] },
      select: { id: true, siteId: true },
    })
    const workOrderIds = workOrders.map((workOrder) => workOrder.id)
    if (workOrderIds.length === 0) return null
    const bundles = await db.bundle.findMany({ where: { workOrderId: { in: workOrderIds } }, select: { id: true, code: true, workOrderId: true, status: true } })
    const codeOf = new Map(bundles.map((bundle) => [bundle.id, bundle.code]))

    // Photos: the floor notes' pictures (uploaded for the tablet by the system, shared with the site's floor) and problems' photos.
    const calls = await db.helpCall.findMany({ where: { workOrderId: { in: workOrderIds } }, select: { id: true, workOrderId: true, bundleId: true } })
    const callOf = new Map(calls.map((call) => [call.id, call]))
    const photos = await db.storedFile.findMany({
      where: {
        kind: 'PHOTO',
        status: 'AVAILABLE',
        OR: [
          { recordType: 'WorkOrder', recordId: { in: workOrderIds }, createdById: SYSTEM_ACTOR_ID, floorSiteId: { not: null } },
          ...(calls.length > 0 ? [{ recordType: 'HelpCall', recordId: { in: calls.map((call) => call.id) } }] : []),
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: MAX_ROWS,
      select: { id: true, recordType: true, recordId: true, createdAt: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true },
    })
    const sharedIds = new Set(
      photos.length === 0 ? [] : (await db.storedFile.findMany({ where: { sourceFileId: { in: photos.map((photo) => photo.id) }, visibility: { has: 'PARTNER' }, status: { not: 'DELETED' } }, select: { sourceFileId: true } })).map((row) => row.sourceFileId),
    )
    // owr-s5-29 step 1: what each photo shows and its basket, as stored.
    const facts = await photoFacts(db, photos.filter((photo) => photo.recordType === 'WorkOrder').map((photo) => photo.id), workOrderIds)

    // Changed on the floor: BACK moves and route edits, one line per act.
    const moves = await db.basketMove.findMany({ where: { workOrderId: { in: workOrderIds }, kind: 'BACK' }, orderBy: [{ serverTime: 'desc' }, { id: 'asc' }], take: MAX_ROWS, select: { groupId: true, bundleId: true, reason: true, note: true, serverTime: true, workerId: true, userId: true, siteId: true, toOperation: { select: { name: true } } } })
    const edits = await db.basketRouteEdit.findMany({ where: { workOrderId: { in: workOrderIds } }, orderBy: [{ serverTime: 'desc' }, { id: 'asc' }], take: MAX_ROWS, select: { groupId: true, bundleId: true, kind: true, reason: true, note: true, serverTime: true, workerId: true, userId: true, siteId: true, operation: { select: { name: true } } } })

    // Will be late: each warning, about its basket or the whole work order (then the work order's live baskets).
    const lates = await db.floorLateWarning.findMany({ where: { workOrderId: { in: workOrderIds } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: MAX_ROWS, select: { id: true, siteId: true, workOrderId: true, bundleId: true, days: true, reason: true, state: true, createdAt: true, version: true, workerId: true } })

    // Who: the worker only through the site's worker gate (the changes' who and owr-s5-29's late `by`), an office user by name.
    const gates = await workerGatesFor(db, [...moves, ...edits, ...lates].map((row) => row.siteId))
    const workerIds = [...moves, ...edits, ...lates].filter((row) => gates.at(row.siteId).open).map((row) => row.workerId)
    const names = await workerNames(db, workerIds)
    const userIds = [...new Set([...moves, ...edits].flatMap((row) => (row.userId ? [row.userId] : [])))]
    const users = new Map((userIds.length === 0 ? [] : await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
    const whoOf = (row: { readonly workerId: string | null; readonly userId: string | null; readonly siteId: string }) => (row.userId ? (users.get(row.userId) ?? 'The office') : (gates.at(row.siteId).name(row.workerId, names) ?? 'The floor'))
    const EDIT_WORDS: Record<string, string> = { SKIP: 'Skipped', PUT_BACK: 'Put back', ADD: 'Added', NORMAL: 'Back to the normal route' }
    const groups = new Map<string, { at: Date; kind: 'BACK' | 'ROUTE'; codes: string[]; words: string; reason: string | null; who: string }>()
    for (const move of moves) {
      const group = groups.get(move.groupId) ?? { at: move.serverTime, kind: 'BACK' as const, codes: [], words: `Back to ${move.toOperation?.name ?? 'an earlier step'}${move.note ? `: ${move.note}` : ''}`, reason: move.reason ?? null, who: whoOf(move) }
      group.codes.push(codeOf.get(move.bundleId) ?? move.bundleId)
      groups.set(move.groupId, group)
    }
    for (const edit of edits) {
      const group = groups.get(edit.groupId) ?? { at: edit.serverTime, kind: 'ROUTE' as const, codes: [], words: edit.kind === 'NORMAL' ? EDIT_WORDS.NORMAL! : `${EDIT_WORDS[edit.kind] ?? edit.kind} ${edit.operation.name}${edit.note ? `: ${edit.note}` : ''}`, reason: edit.reason, who: whoOf(edit) }
      if (!group.codes.includes(codeOf.get(edit.bundleId) ?? edit.bundleId)) group.codes.push(codeOf.get(edit.bundleId) ?? edit.bundleId)
      groups.set(edit.groupId, group)
    }

    return {
      photos,
      sharedIds,
      callOf,
      facts,
      changes: [...groups.values()].sort((a, b) => b.at.getTime() - a.at.getTime()),
      late: lates.map((late) => ({
        id: late.id,
        days: late.days,
        reason: late.reason as LateReason,
        state: late.state as LateState,
        at: toUtcIso(late.createdAt),
        basketCodes: basketsOfWords(late.bundleId ? [codeOf.get(late.bundleId) ?? late.bundleId] : bundles.filter((bundle) => bundle.workOrderId === late.workOrderId && bundle.status === 'ACTIVE').map((bundle) => bundle.code)),
        version: late.version,
        // owr-s5-29 step 1: who told, behind the site's worker gate (null: the card says "The floor").
        by: gates.at(late.siteId).name(late.workerId, names),
      })),
      codeOf,
    }
  })
  if (!read) return { started, photos: [], changes: [], late: [], customerPhotos: { fromFloor: 0, fromChat } }
  const addresses = await smallAddresses(caller, read.photos)
  const photos = read.photos.map((photo) => {
    const call = photo.recordType === 'HelpCall' ? read.callOf.get(photo.recordId) : undefined
    const fact = read.facts.get(photo.id)
    const bundleId = call?.bundleId ?? fact?.bundleId ?? null
    return {
      fileId: photo.id,
      src: addresses.get(photo.id)?.url ?? null,
      at: toUtcIso(photo.createdAt),
      basketCode: bundleId ? (read.codeOf.get(bundleId) ?? null) : null,
      workOrderId: call?.workOrderId ?? photo.recordId,
      shared: read.sharedIds.has(photo.id),
      what: fact?.what ?? null,
    }
  })
  return {
    started,
    photos,
    changes: read.changes.map((change) => ({ at: toUtcIso(change.at), kind: change.kind, basketCodes: basketsOfWords(change.codes), words: change.words, reason: change.reason, who: change.who })),
    late: read.late,
    customerPhotos: { fromFloor: photos.filter((photo) => photo.shared).length, fromChat },
  }
}

/** POST /production/baskets/late/:id/answer: the office answers a late warning once. */
export async function answerLate(caller: CommandCaller, lateId: string, body: { readonly state: 'KEPT' | 'CHANGED'; readonly version?: number | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = isUuid(lateId)
    ? await caller.withClient((db) => db.floorLateWarning.findUnique({ where: { id: lateId }, select: { id: true, state: true, version: true, workOrder: { select: { id: true, companyId: true, siteId: true, partyId: true } } } }))
    : null
  // The brand wall: a warning on a work order of a customer the reader does not reach is not found.
  if (!known || !reachesWorkOrder(actorOf(context), ORDERS_MANAGE, known.workOrder)) throw new NotFoundError('Late warning not found.')
  const answered = { code: 'ANSWERED', message: 'This warning was answered already.', fix: 'Read the order again: it shows the answer.' }
  if (known.state !== 'OPEN') refuse(answered)
  const { result, replayed } = await command(caller, { name: 'production.answerLate', idempotencyKey, input: { lateId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "FloorLateWarning" WHERE "id" = ${lateId}::uuid FOR UPDATE`
    const row = await tx.floorLateWarning.findUnique({ where: { id: lateId }, select: { state: true, version: true } })
    if (!row || row.state !== 'OPEN') refuse(answered)
    if (body.version !== undefined && body.version !== row!.version) refuse({ code: 'STALE', message: `This warning changed since you read it (version ${row!.version}).`, fix: 'Read it again.' })
    await tx.floorLateWarning.update({ where: { id: lateId }, data: { state: body.state, answeredAt: now, answeredById: context.actorId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'production.answerLate', recordType: 'WorkOrder', recordId: known.workOrder.id, companyId: known.workOrder.companyId, siteId: known.workOrder.siteId, before: { lateId, state: 'OPEN' }, after: { lateId, state: body.state, answeredAt: toUtcIso(now) } })
    return { late: { id: lateId, state: body.state as LateState, answeredAt: toUtcIso(now) } }
  })
  return { ...result, replayed }
}
