import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { CHAT_WORDS, chatDoorWords } from '@nexus/factory-domain/threads/chat/words'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import type { MessageView } from '../contract'
import { BASKET_ABOUT_KIND } from '../about'
import { orderWallHolds } from '../order-wall'
import { mayOnThread, wallScopesOf } from '../records'
import { contextOf, floorPriceHeld, officeRecord, postNote } from '../threads'
import { basketNameOfCode } from '../../../modules/production/baskets/name'
import { filesForTheFloor } from './floor-files'

/**
 * owr-s1-3 s3.5 — "For the floor" in the office order chat (LF2 plan.md § 1 group 2; S1-contract § 4; the design's "For the floor"
 * and "For the floor · B-<basket>" lines; the floornotes pattern, modules/production/floornotes/notes.ts: a floor note is an OFFICE
 * message `forFloor` on the WORK ORDER's thread, which the tablets read):
 *
 *   read    GET /threads/SalesOrder/:recordId?withFloor=true (the office's only): the page also holds the `forFloor` notes of the
 *           order's work orders' threads — floor notes and S5's basket chat messages (OFFICE + forFloor on the basket's work order
 *           thread, aboutKind 'Bundle' + the bundle's id), read DIRECTLY here (the lead's answer 7: no call into S5's code) — on the
 *           same cursor; each such message carries `floor: { workOrderId, workOrderNumber, basketCode }` (`basketCode`: the Bundle's
 *           code when it is about one, else null). A reader who may not read a work order's thread (threads.read over it with its
 *           wall party: the customer it is made for) gets none of its notes. A worker's name stays behind its site's gate, as on the
 *           work order's own page. A portal or link read ignores `withFloor` (it never reads a work order's thread: records.ts).
 *   write   POST /chat/threads/SalesOrder/:recordId/floor-notes (threads.post): the order's walls (threads.read over it, the order
 *           wall #2209: 404 "Chat not found."), its open work orders (none → 409 refusal/NO_WORK_ORDER; several and no `workOrderId`
 *           → 400 refusal/PICK_WORK_ORDER, the issues naming each { id, number }), then the work order's own note with `forFloor`
 *           (threads.ts postNote: its walls, the floor's price hold 409 FLOOR_PRICE, a WorkOrder's only — noteMayGoToFloor stays as it
 *           is). The answer: the work order and the note as the office reads it. No `amount` ever (the body has none).
 *   to      whom: one work order (`workOrderId`), one of its baskets (`basketId`: that basket's chat alone), or everybody (`all`: the same words into
 *           each work order that is being made, one note each — a basket's chat holds its own work order's notes). `floorWorkOf` says before the
 *           press what there is to pick: the open work orders by what they make, with their baskets; none yet, or all over.
 *   files   the photos, voice messages and papers of the order go with it as the work order's own, shared with its floor (./floor-files.ts).
 *   answer  `replyToMessageId`: a floor note, or a basket's message, of one of the order's work orders. The answer goes where it stands — that
 *           work order (nobody is asked which), and its basket's chat when it is about a basket. A work order that takes no new note (made,
 *           closed, cancelled) → 409 refusal/WORK_ORDER_OVER; the page says it before the press (`floor.open` on each such message).
 */

/** A work order whose floor notes an order's chat shows to this reader. */
export interface FloorThread {
  readonly threadId: string
  readonly workOrderId: string
  readonly workOrderNumber: string
  readonly siteId: string | null
  /** The work order still takes a note for the floor. */
  readonly open: boolean
}

export interface FloorThreads {
  readonly threads: readonly FloorThread[]
  /** By the work order's thread id. */
  readonly byThread: ReadonlyMap<string, FloorThread>
}

export const NO_FLOOR: FloorThreads = Object.freeze({ threads: [], byThread: new Map() })

/** Work orders still being made (the floor reads their notes); a finished, closed or cancelled one takes no new note. */
const OPEN_WORK = new Set(['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'])

/** The order's work orders (not cancelled, not repairs: print-start's workOrdersOf, by the order's lines). */
async function orderWorkOrders(client: FactoryClient | CommandTx, orderId: string) {
  const lines = await client.salesOrderLine.findMany({ where: { orderId }, select: { id: true } })
  // owr-s1-8: loaded when used, never at module load. platform/threads/threads.ts imports this file, and print-start/store pulls
  // sales/configurator → sales/orders/moves → views → contract.ts, which closed an import cycle (contract.ts:749 read a half-loaded
  // product/images/small-pictures: "pictureIds is not a function", no-price-writers.vitest). Keep modules/** stores out of the
  // top-level imports of platform/threads.
  const { workOrdersOf } = await import('../../../modules/production/print-start/store')
  return workOrdersOf(client, lines.map((line) => line.id))
}

/**
 * The work orders' threads of a sales order whose floor notes this office reader may read: each thread checked as its own page
 * checks it (threads.read with its wall party — records.ts wallScopesOf), in ONE read of their scopes.
 */
export async function floorThreadsOf(client: FactoryClient | CommandTx, actor: Actor, orderId: string): Promise<FloorThreads> {
  const workOrders = await orderWorkOrders(client, orderId)
  if (workOrders.length === 0) return NO_FLOOR
  const numberOf = new Map(workOrders.map((row) => [row.id, row.number] as const))
  const openOf = new Set(workOrders.filter((row) => OPEN_WORK.has(row.status)).map((row) => row.id))
  const threads = await client.thread.findMany({ where: { recordType: 'WorkOrder', recordId: { in: workOrders.map((row) => row.id) } }, select: { id: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } })
  if (threads.length === 0) return NO_FLOOR
  const scopeOf = await wallScopesOf(client, threads)
  const kept = threads
    .filter((thread) => mayOnThread(actor, THREADS_READ, 'WorkOrder', scopeOf(thread)))
    .map((thread) => ({ threadId: thread.id, workOrderId: thread.recordId, workOrderNumber: numberOf.get(thread.recordId) ?? '', siteId: thread.siteId, open: openOf.has(thread.recordId) }))
  return { threads: kept, byThread: new Map(kept.map((thread) => [thread.threadId, thread] as const)) }
}

/**
 * The same threads for many orders in one read (a search over the reader's chats): thread id → the order whose chat shows its floor notes. The same
 * walls; a work order of several orders stands in the first of them.
 */
export async function floorThreadsOfOrders(client: FactoryClient | CommandTx, actor: Actor, orderIds: readonly string[]): Promise<Map<string, string>> {
  if (orderIds.length === 0) return new Map()
  const lines = await client.salesOrderLine.findMany({ where: { orderId: { in: [...orderIds] } }, select: { id: true, orderId: true } })
  if (lines.length === 0) return new Map()
  const orderOf = new Map(lines.map((line) => [line.id, line.orderId] as const))
  const workOrders = await client.workOrder.findMany({
    where: { kind: { not: 'REPAIR' }, status: { not: 'CANCELLED' }, sizes: { some: { salesOrderLineId: { in: [...orderOf.keys()] } } } },
    select: { id: true, sizes: { select: { salesOrderLineId: true } } },
  })
  if (workOrders.length === 0) return new Map()
  const shownIn = new Map(workOrders.flatMap((row) => {
    const order = row.sizes.map((size) => (size.salesOrderLineId ? orderOf.get(size.salesOrderLineId) : undefined)).find((id) => id !== undefined)
    return order ? [[row.id, order] as const] : []
  }))
  const threads = await client.thread.findMany({ where: { recordType: 'WorkOrder', recordId: { in: [...shownIn.keys()] } }, select: { id: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } })
  if (threads.length === 0) return new Map()
  const scopeOf = await wallScopesOf(client, threads)
  return new Map(threads.filter((thread) => mayOnThread(actor, THREADS_READ, 'WorkOrder', scopeOf(thread))).map((thread) => [thread.id, shownIn.get(thread.recordId)!] as const))
}

/** The basket code of each message about a basket (aboutKind 'Bundle'): ONE read of the page's bundles. */
export async function basketCodesOf(client: FactoryClient | CommandTx, rows: readonly { readonly id: string; readonly aboutKind?: string | null; readonly aboutId?: string | null }[]): Promise<Map<string, string>> {
  const named = rows.filter((row) => row.aboutKind === 'Bundle' && row.aboutId)
  if (named.length === 0) return new Map()
  const bundles = await client.bundle.findMany({ where: { id: { in: [...new Set(named.map((row) => row.aboutId!))] } }, select: { id: true, code: true } })
  const codeOf = new Map(bundles.map((bundle) => [bundle.id, bundle.code] as const))
  return new Map(named.flatMap((row) => (codeOf.has(row.aboutId!) ? [[row.id, codeOf.get(row.aboutId!)!] as const] : [])))
}

/** The `floor` label of a work order's message on the order's page (null: a message of the order's own thread). */
export function floorLabelOf(floor: FloorThreads, row: { readonly id: string; readonly threadId: string }, codes: ReadonlyMap<string, string>): { workOrderId: string; workOrderNumber: string; basketCode: string | null; open: boolean } | null {
  const thread = floor.byThread.get(row.threadId)
  return thread ? { workOrderId: thread.workOrderId, workOrderNumber: thread.workOrderNumber, basketCode: codes.get(row.id) ?? null, open: thread.open } : null
}

/** Whom a message for the floor of an order can reach now. */
export interface FloorWorkFacts {
  readonly state: 'NOT_STARTED' | 'OVER' | 'RUNS'
  readonly work: { id: string; number: string; name: string; baskets: { id: string; name: string }[] }[]
}

/** The most baskets a work order offers by name (a bigger one is written to as a whole). */
const BASKETS_OFFERED = 40

/** The order's work that is being made, as this person may write to it, with its baskets by name. Null: it runs, but not for this person. */
export async function floorWorkOf(client: FactoryClient | CommandTx, actor: Actor, orderId: string): Promise<FloorWorkFacts | null> {
  const all = await orderWorkOrders(client, orderId)
  if (all.length === 0) return { state: 'NOT_STARTED', work: [] }
  const open = all.filter((row) => OPEN_WORK.has(row.status))
  if (open.length === 0) return { state: 'OVER', work: [] }
  const places = open.map((row) => ({ recordType: 'WorkOrder', recordId: row.id, companyId: row.companyId, siteId: row.siteId, partyId: null }))
  const scopeOf = await wallScopesOf(client, places)
  const mine = open.filter((_row, index) => mayOnThread(actor, THREADS_READ, 'WorkOrder', scopeOf(places[index]!)) && mayOnThread(actor, THREADS_POST, 'WorkOrder', scopeOf(places[index]!)))
  if (mine.length === 0) return null
  const names = new Map((await client.style.findMany({ where: { id: { in: [...new Set(mine.map((row) => row.styleId))] } }, select: { id: true, name: true } })).map((style) => [style.id, style.name] as const))
  const bundles = await client.bundle.findMany({ where: { workOrderId: { in: mine.map((row) => row.id) }, status: 'ACTIVE' }, orderBy: [{ code: 'asc' }], select: { id: true, code: true, workOrderId: true } })
  return {
    state: 'RUNS',
    work: mine.map((row) => {
      const baskets = bundles.filter((bundle) => bundle.workOrderId === row.id)
      return { id: row.id, number: row.number, name: names.get(row.styleId)?.trim() || row.number, baskets: baskets.length > BASKETS_OFFERED ? [] : baskets.map((bundle) => ({ id: bundle.id, name: basketNameOfCode(bundle.code) })) }
    }),
  }
}

export interface FloorNoteInput {
  readonly body: string
  readonly workOrderId?: string | undefined
  /** One basket of that work order: only its people read it. */
  readonly basketId?: string | undefined
  /** Everybody: the same words for each work order that is being made. */
  readonly all?: boolean | undefined
  readonly attachments?: readonly string[] | undefined
  readonly replyToMessageId?: string | undefined
}

/** The floor message an answer names, on one of these work orders' threads: which work order, and which basket it is about (null: none). */
async function answeredFloorMessage(client: FactoryClient, messageId: string, workOrderIds: readonly string[]): Promise<{ workOrderId: string; basketId: string | null }> {
  const found = await client.message.findFirst({
    where: { id: messageId, audience: 'OFFICE', forFloor: true, thread: { recordType: 'WorkOrder', recordId: { in: [...workOrderIds] } } },
    select: { aboutKind: true, aboutId: true, thread: { select: { recordId: true } } },
  })
  if (!found) throw new ValidationError('The note is not valid.', [{ path: 'body/replyToMessageId', ...inWords('Not a message of the floor about this order.', 'Non è un messaggio del reparto su questo ordine.') }], 'La nota così non si può mandare.')
  return { workOrderId: found.thread.recordId, basketId: found.aboutKind === BASKET_ABOUT_KIND ? found.aboutId : null }
}

/** POST /chat/threads/SalesOrder/:recordId/floor-notes (see the file's head). */
export async function postFloorNote(caller: CommandCaller, orderId: string, input: FloorNoteInput, idempotencyKey?: string): Promise<{ workOrderId: string; message: MessageView }> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const record = { type: 'SalesOrder', id: orderId }
  const { workOrders, answered } = await caller.withClient(async (client) => {
    let found: Awaited<ReturnType<typeof officeRecord>>
    try {
      found = await officeRecord(client, record)
    } catch (error) {
      if (error instanceof NotFoundError) throw new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
      throw error
    }
    if (!mayOnThread(actor, THREADS_READ, record.type, found.scope) || !(await orderWallHolds(client, context, record, found.scope))) throw new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
    if (!mayOnThread(actor, THREADS_POST, record.type, found.scope)) throw new ForbiddenError()
    const all = await orderWorkOrders(client, orderId)
    return {
      workOrders: all.filter((row) => OPEN_WORK.has(row.status)),
      answered: input.replyToMessageId === undefined ? null : await answeredFloorMessage(client, input.replyToMessageId, all.map((row) => row.id)),
    }
  })
  if (answered && !workOrders.some((row) => row.id === answered.workOrderId)) {
    const words = chatDoorWords('WORK_ORDER_OVER', 'office', 'en')
    throw new DomainError('conflict', words, [{ path: 'refusal/WORK_ORDER_OVER', message: words }])
  }
  if (workOrders.length === 0) {
    const words = chatDoorWords('NO_WORK_ORDER', 'office', 'en')
    throw new DomainError('conflict', words, [{ path: 'refusal/NO_WORK_ORDER', message: words }])
  }
  // The words first (a price never goes to the floor): nothing is copied for a note that is held.
  const held = floorPriceHeld(input.body)
  if (held) throw held
  if (input.all && !answered) {
    // One note each, one after another; a press sent again after a lost answer writes none twice (the key names the work order).
    let last: { workOrderId: string; message: MessageView } | null = null
    for (const row of workOrders) {
      const attachments = await filesForTheFloor(caller, orderId, row, input.attachments ?? [], idempotencyKey)
      const { message } = await postNote(caller, { type: 'WorkOrder', id: row.id }, { body: input.body, forFloor: true, attachments }, idempotencyKey ? `${idempotencyKey}:${row.id}` : undefined)
      last = { workOrderId: row.id, message }
    }
    return last!
  }
  let workOrderId: string
  if (answered) {
    // The answer goes where the message stands: a work order named beside it must be that one.
    if (input.workOrderId !== undefined && input.workOrderId !== answered.workOrderId) throw new ValidationError('The note is not valid.', [{ path: 'body/workOrderId', ...inWords('The message you answer is of another work order.', 'Il messaggio a cui rispondi è di un altro ordine di lavoro.') }], 'La nota così non si può mandare.')
    workOrderId = answered.workOrderId
  } else if (input.workOrderId !== undefined) {
    if (!workOrders.some((row) => row.id === input.workOrderId)) throw new ValidationError('Not an open work order of this order.', [{ path: 'body/workOrderId', ...inWords('Pick one of the order’s open work orders.', 'Scegli uno degli ordini di lavoro aperti dell’ordine.') }], 'Non è un ordine di lavoro aperto di questo ordine.')
    workOrderId = input.workOrderId
  } else if (workOrders.length === 1) {
    workOrderId = workOrders[0]!.id
  } else {
    const words = chatDoorWords('PICK_WORK_ORDER', 'office', 'en')
    throw new ValidationError(words, [{ path: 'refusal/PICK_WORK_ORDER', message: words }, ...workOrders.map((row) => ({ path: `workOrders/${row.id}`, message: row.number }))])
  }
  const basketId = answered ? answered.basketId : (input.basketId ?? null)
  if (!answered && basketId !== null && !(await caller.withClient((client) => client.bundle.findFirst({ where: { id: basketId, workOrderId, status: 'ACTIVE' }, select: { id: true } })))) {
    const words = chatDoorWords('BASKET_GONE', 'office', 'en')
    throw new DomainError('conflict', words, [{ path: 'refusal/BASKET_GONE', message: words }])
  }
  // The work order's own note for the floor: its walls (wall party), the floor's price hold and the WorkOrder-only rule stay postNote's.
  const attachments = await filesForTheFloor(caller, orderId, workOrders.find((row) => row.id === workOrderId)!, input.attachments ?? [], idempotencyKey)
  const { message } = await postNote(caller, { type: 'WorkOrder', id: workOrderId }, { body: input.body, forFloor: true, attachments, replyToMessageId: input.replyToMessageId, ...(basketId ? { basket: { kind: BASKET_ABOUT_KIND, id: basketId } } : {}) }, idempotencyKey)
  return { workOrderId, message }
}
