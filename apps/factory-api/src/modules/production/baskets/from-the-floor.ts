import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_MANAGE, FILES_UPLOAD, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
// owr-s5-35: the name of the copy the customer receives (the design's words in the order's language, never the floor's upload name).
import { sharedPhotoName } from '@nexus/factory-domain/production/baskets/share-name'
import type { LateReason, LateState } from '@nexus/factory-domain/production/baskets/signals'
// owr-s5-37 step 2: a floor note's step is its DEPARTMENT, as the floor's chips read it (the base's look of a department).
import type { DepartmentLook } from '@nexus/factory-domain/production/baskets/steps'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
// owr-s5-32 step 2: the files platform's own copy steps (exported for modules, as payables and accounting use them), for the ONE named
// exception below (shareFloorPhoto) and nothing else in this module.
import { prepareFileCopy, recordGeneratedFile } from '../../../platform/files/files'
// owr-s5-31 step 1: the floor's own mark of a work order file (every floor upload of a work order is born with it).
import { sharedWithFloorAt } from '../../../platform/files/floor-view'
import { processFiles } from '../../../platform/files/service'
import { orderWallHolds } from '../../../platform/threads/order-wall'
import { mayOnThread } from '../../../platform/threads/records'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { smallAddresses } from '../../product/images/small-pictures'
import { refuse } from '../calls/access'
import { stepsOfOperation } from '../checklists/store'
import { officeOf } from '../scans/access'
import { workerNames } from '../scans/store'
import { reachesWorkOrder, workOrderWhere } from '../work-orders/scope'
// owr-s5-31 step 2: a basket is named as the floor names it ("B-0001J2"), never by its card code.
import { basketNameOfCode } from './name'
// owr-s5-37 step 2: S5's ONE step → department rule (the floor's step bar, the home, the leader's rows read it).
import { departmentLooks, operationsOf, stepDepartmentsOf } from './store'

/**
 * From the floor (owb- order workflow, S5 fl4 step 4; `_owb-fl-common.md` § 3 "fl4"; design P/fplus.js floorSec "From the
 * floor": Share with the customer / Keep inside; Will be late with its answer). The base's slot
 * `W/areas/production/baskets/parts/FromTheFloorPart.tsx`, mounted in S2's order Production tab, reads it:
 *
 *   GET  /production/baskets/from-the-floor?salesOrderId=   workorders.view, the brand wall (an order of a customer the reader
 *                                                          does not reach is not found)
 *     started   owr-s5-29 step 1 (P rec.js:449/472 `started ? floorSec(o) : ''`): the order is past the factory's yes — the order's
 *               own status, the rule of S2's Production now (flow-now.ts BEFORE: DRAFT, PENDING_APPROVAL); before it the card is
 *               not drawn and nothing else is read
 *     photos    the floor's photos of the order's work orders: a floor note's picture (the basket's Photo button is one: a PHOTO of
 *               the work order the floor uploaded, named by the note), the quality step's photo (the same kind of file, named by its
 *               tick) and a problem's photo (a PHOTO of a help call on one of them) — owr-s5-31 step 1: ONLY the floor's own uploads
 *               (no office maker, never a copy; see floorPhotoWhere for the mark and why); `shared` once a
 *               copy reached the customer (a PARTNER copy naming it as its source: owr-s5-32 step 2, the card's Share — the share
 *               command below; or the generic POST /files/:fileId/use-on of a files.manage holder). owr-s5-29 step 4: `kept` once
 *               the office kept it inside
 *               (StoredFile.keptInsideAt, below)
 *               owr-s5-29 step 1 (P fplus.js:195 "Quality check · front" or the STEP's name): `what` — as STORED, never guessed:
 *               the quality step's photo → QUALITY with its step's words (OperationChecklistResult.fileId → the step of the
 *               operation's checklist, e.g. "Photo of the front"); a floor note's picture → STEP with the operation the note
 *               named (the note's audit row production.postFloorNote: its messageId, bundleId, operationId — the note's message
 *               lists the file); a problem's photo, or a note that named no operation → null (the card says "Photo"). The
 *               basket: the tick's, the note's (same audit row) or the help call's
 *               owr-s5-37 step 2 (the lead d3 12-02, "B — follow the design"; P fplus.js:212 fphoto `step: b.stage`, :195
 *               `STG(m.step).en`): a STEP is the DEPARTMENT of the operation the note named — S5's ONE step → department rule
 *               (./store stepDepartmentsOf: the route step's department, else its library operation's, else its work centre
 *               kind's) — sent as `department` (the department's look, as the floor's chips read it: the web draws its name in
 *               the READER's language, nameI18n[locale] || name, the lead d3's pick A) with `words` = its stored name; never
 *               the office's operation name. An operation with no department (a subcontracted step) or of none of the order's
 *               work orders → null (the card says "Photo"). QUALITY unchanged (`department` null)
 *     late      the Will be late warnings of the order's work orders and their state. owr-s5-29 step 1 (P fplus.js:193
 *               `tPerson(l.by).name`): `by` — the team leader who told, only through the site's worker gate (the people
 *               worker gate, as every office read of a floor act); null (gate closed, or nobody named) → the card says "The floor"
 *     (owr-s5-29 step 2: "Changed on the floor" — the BACK moves and route edits — left this read: the design draws it under each
 *     line's route (P prod.js:284 floorStepsNote), which S4's line routes show (product/line-routes extras.ts reads BasketRouteEdit
 *     itself); nothing else read `changes` — one path per change)
 *     mayDecide owr-s5-32 step 4 (P fplus.js:184 `act = maySell()`): this reader may decide on the floor photos of THIS order (Share with
 *               the customer, Keep inside) — the commands' own rule, mayDecideOnFloorPhoto; the card draws the two acts from it, never
 *               from the session's permissions
 *     customerPhotos  owr-s5-29 step 1 (P round 36 W3-26: the photos the customer really has): `fromFloor` — the floor photos
 *               shared (above); `fromChat` — the PHOTOS the customer sees in the order's own chat (the SalesOrder's thread:
 *               messages shared with the party, not held, not erased; their AVAILABLE PHOTO files shared with the PARTNER), read
 *               only behind the thread's walls (threads.read over the order and S2's order wall, imported): null when the reader
 *               may not read that chat (the card then names the floor's photos only)
 *   POST /production/baskets/late/:id/answer {state}        orders.manage: OPEN → KEPT ("The date holds") or CHANGED ("Change the
 *                                                          promise…": the promise itself is changed by its own command), once
 *                                                          (the base's guard G6); the brand wall: company + that customer
 *   POST /production/baskets/from-the-floor/photos/:fileId/keep {salesOrderId}
 *                                                          owr-s5-29 step 4 (the lead's pick A: STORED; P fplus.js:215 fphKeep
 *                                                          "Keep inside"): office only, the same right as Share with the customer
 *                                                          (owr-s5-32 step 1, the lead d3 "RIGHTS = A": mayDecideOnFloorPhoto —
 *                                                          files.upload + files.manage over the order, OR orders.manage on THAT
 *                                                          order; the route asks workorders.view, the card's read); the
 *                                                          file is one of THAT order's floor photos the person already sees (the
 *                                                          read's own query: the order's work orders under workorders.view, the
 *                                                          brand wall), else "Photo not found." (404); once — a second keep, or a
 *                                                          keep of a photo the customer has (shared), answers in words (409);
 *                                                          StoredFile.keptInsideAt / keptInsideById (hidden from the floor and
 *                                                          partner roles), its audit row, its idempotency key
 *   POST /production/baskets/from-the-floor/photos/:fileId/share {salesOrderId}
 *                                                          owr-s5-32 step 2 (P fplus.js:213 fphShare "Share with the customer";
 *                                                          :214 fphShareAll = one per photo): THE NAMED EXCEPTION to the files
 *                                                          platform's files.manage rule for sharing — see shareFloorPhoto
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
/** owr-s5-31 step 1: at most this many floor notes of the order's work orders are read, newest first (the card lists MAX_ROWS photos). */
const MAX_NOTES = 500

/** What a floor photo shows, as stored: the quality step's photo (its step's words) or a floor note's step; null: nothing stored. */
export interface PhotoWhat {
  readonly kind: 'QUALITY' | 'STEP'
  /** QUALITY: its step's words (null: none). owr-s5-37 step 2: STEP — the department's stored name (Department.name). */
  readonly words: string | null
  /** owr-s5-37 step 2: STEP — the department of the operation the note named (its look, as the floor's chips read it); QUALITY: null. */
  readonly department: DepartmentLook | null
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)

/** owr-s5-31 step 1: the quality step's photo as its tick stored it (OperationChecklistResult.fileId): its step and its basket. */
interface PhotoTick {
  readonly fileId: string
  readonly stepCode: string
  readonly workOrderOperationId: string
  readonly bundleId: string
}

/** owr-s5-31 step 1: a floor note as its audit row (production.postFloorNote) and its message stored it: the files it carried. */
interface FloorNote {
  readonly messageId: string
  readonly bundleId: string | null
  readonly operationId: string | null
  readonly fileIds: readonly string[]
}

/** The order's floor as the reader sees it — the read's and Keep inside's ONE scope (orderFloor). */
interface OrderFloor {
  readonly workOrders: readonly { readonly id: string; readonly siteId: string }[]
  readonly workOrderIds: string[]
  readonly calls: readonly { readonly id: string; readonly workOrderId: string | null; readonly bundleId: string | null }[]
  /** owr-s5-31 step 1: the floor's photo acts on those work orders — the quality step's ticks with a photo, oldest first … */
  readonly ticks: readonly PhotoTick[]
  /** … and the floor notes that carried files, newest first (at most MAX_NOTES). */
  readonly notes: readonly FloorNote[]
}

/** owr-s5-31 step 1: the floor notes of these work orders that carried files (the note's audit row names its message; the message its files). */
async function floorNotesOf(db: FactoryClient, workOrderIds: readonly string[]): Promise<FloorNote[]> {
  if (workOrderIds.length === 0) return []
  const rows = (
    await db.auditLog.findMany({ where: { action: FLOOR_NOTE_ACTION, recordType: 'WorkOrder', recordId: { in: [...workOrderIds] } }, orderBy: [{ at: 'desc' }, { id: 'asc' }], take: MAX_NOTES, select: { after: true } })
  ).flatMap((row) => {
    const after = row.after && typeof row.after === 'object' && !Array.isArray(row.after) ? (row.after as Record<string, unknown>) : null
    const messageId = textOf(after?.messageId)
    return messageId && isUuid(messageId) ? [{ messageId, bundleId: textOf(after?.bundleId), operationId: textOf(after?.operationId) }] : []
  })
  if (rows.length === 0) return []
  const filesOf = new Map((await db.message.findMany({ where: { id: { in: rows.map((row) => row.messageId) } }, select: { id: true, attachmentFileIds: true } })).map((message) => [message.id, message.attachmentFileIds]))
  return rows.flatMap((row) => {
    const fileIds = filesOf.get(row.messageId) ?? []
    return fileIds.length === 0 ? [] : [{ ...row, fileIds }]
  })
}

/**
 * owr-s5-29 step 1: what each photo shows and its basket, from what was stored with it (never guessed): the quality step's tick (its
 * photo), else the floor note that carried it (its audit row and message). A file neither names: none. owr-s5-31 step 1: the ticks and
 * the notes are the floor's own (orderFloor reads them once, for the read's scope and for this).
 */
async function photoFacts(db: FactoryClient, photoIds: readonly string[], floor: OrderFloor): Promise<Map<string, { readonly what: PhotoWhat | null; readonly bundleId: string | null }>> {
  const facts = new Map<string, { what: PhotoWhat | null; bundleId: string | null }>()
  if (photoIds.length === 0) return facts
  const wanted = new Set(photoIds)
  // The quality step's photo: its tick names the step (its words are the operation's checklist's) and the basket.
  const ticks = floor.ticks.filter((tick) => wanted.has(tick.fileId))
  const wordsOf = new Map<string, Map<string, string>>()
  for (const operationId of new Set(ticks.map((tick) => tick.workOrderOperationId))) {
    wordsOf.set(operationId, new Map((await stepsOfOperation(db, operationId)).map((step) => [step.code, step.words])))
  }
  for (const tick of ticks) facts.set(tick.fileId, { what: { kind: 'QUALITY', words: wordsOf.get(tick.workOrderOperationId)?.get(tick.stepCode) ?? null, department: null }, bundleId: tick.bundleId })
  // A floor note's picture: the note's audit row names its message, its basket and its operation; the message lists its files.
  const rest = new Set(photoIds.filter((id) => !facts.has(id)))
  const notes = floor.notes.filter((note) => note.fileIds.some((fileId) => rest.has(fileId)))
  if (notes.length === 0) return facts
  const operationIds = [...new Set(notes.flatMap((note) => (note.operationId && isUuid(note.operationId) ? [note.operationId] : [])))]
  // owr-s5-37 step 2: the step is the operation's DEPARTMENT (the one the floor's step bar shows for it), never the office's operation name.
  const departmentOf = await departmentsOfOperations(db, operationIds, floor)
  for (const note of notes) {
    for (const fileId of note.fileIds) {
      if (!rest.has(fileId) || facts.has(fileId)) continue
      const department = note.operationId ? (departmentOf.get(note.operationId) ?? null) : null
      facts.set(fileId, { what: department ? { kind: 'STEP', words: department.name, department } : null, bundleId: note.bundleId })
    }
  }
  return facts
}

/**
 * owr-s5-37 step 2: the department of each named operation, by S5's ONE step → department rule (./store stepDepartmentsOf, as the floor's
 * step bar, the basket home and the order log's moves read it), over the work orders those operations belong to — only the order's own
 * (the floor's scope). An operation of another work order, or one with no department (a subcontracted step): none.
 */
async function departmentsOfOperations(db: FactoryClient, operationIds: readonly string[], floor: OrderFloor): Promise<Map<string, DepartmentLook | null>> {
  if (operationIds.length === 0) return new Map()
  const owners = await db.workOrderOperation.findMany({ where: { id: { in: [...operationIds] }, workOrderId: { in: floor.workOrderIds } }, select: { workOrderId: true } })
  const workOrderIds = [...new Set(owners.map((row) => row.workOrderId))]
  if (workOrderIds.length === 0) return new Map()
  const operations = await operationsOf(db, workOrderIds)
  const departments = await departmentLooks(db)
  return stepDepartmentsOf(db, workOrderIds, [...operations.values()].flat(), departments)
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

/** The order as the reader reaches it: workorders.view over its customer (the brand wall); else null. */
async function reachedOrder(caller: CommandCaller, actor: Actor, salesOrderId: string) {
  const order = isUuid(salesOrderId) ? await caller.withClient((db) => db.salesOrder.findUnique({ where: { id: salesOrderId }, select: { id: true, companyId: true, partyId: true, status: true, language: true } })) : null
  return order && can(actor, WORKORDERS_VIEW, { companyId: order.companyId, partyId: order.partyId }) ? order : null
}

/**
 * owr-s5-32 (the lead d3 12-02, "RIGHTS = A"; P fplus.js:213-215 fphShare / fphShareAll / fphKeep, each `maySell()`): who may DECIDE on a
 * floor photo of THIS order — Share with the customer or Keep inside: ONE right for both acts, said to the card (the read's `mayDecide`)
 * and asked by both commands, always after the order was reached (reachedOrder: workorders.view, the brand wall):
 *   files.upload + files.manage over the order's company and customer   today's right (the owner): kept as it was
 *   OR orders.manage on THAT order (its company and customer)          sales: the person who keeps this order
 * Nothing wider: the Sales role gets no files.manage (factory-domain auth/roles/templates.ts unchanged), and the generic
 * POST /files/:fileId/use-on keeps its files.manage rule (platform/files/use-on.ts unchanged).
 */
function mayDecideOnFloorPhoto(actor: Actor, order: { readonly companyId: string; readonly partyId: string }): boolean {
  const scope = { companyId: order.companyId, partyId: order.partyId }
  return (can(actor, FILES_UPLOAD, scope) && can(actor, FILES_MANAGE, scope)) || can(actor, ORDERS_MANAGE, scope)
}

/** owr-s5-32: that one right in words — the 403 of Keep inside and of Share with the customer. */
const DECIDE_NEEDS_RIGHTS =
  'Sharing a floor photo with the customer, or keeping it inside, is for whoever manages this order: it needs the right to manage this order (or the rights to upload and to manage files).'

/**
 * The order's work orders the reader sees (workorders.view: the brand wall), their help calls and (owr-s5-31 step 1) the floor's photo
 * acts on them: the quality step's ticks with a photo and the floor notes that carried files — the read's and Keep inside's ONE scope.
 */
async function orderFloor(db: FactoryClient, actor: Actor, orderId: string): Promise<OrderFloor> {
  const workOrders = await db.workOrder.findMany({ where: { AND: [workOrderWhere(actor, WORKORDERS_VIEW), { sizes: { some: { salesOrderLine: { is: { orderId } } } } }] }, select: { id: true, siteId: true } })
  const workOrderIds = workOrders.map((workOrder) => workOrder.id)
  if (workOrderIds.length === 0) return { workOrders, workOrderIds, calls: [], ticks: [], notes: [] }
  const calls = await db.helpCall.findMany({ where: { workOrderId: { in: workOrderIds }, perPerson: false /* a photo of a person who is hurt is no picture of the order */ }, select: { id: true, workOrderId: true, bundleId: true } })
  const ticks = (
    await db.operationChecklistResult.findMany({ where: { workOrderId: { in: workOrderIds }, fileId: { not: null } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: { fileId: true, stepCode: true, workOrderOperationId: true, bundleId: true } })
  ).flatMap((tick) => (tick.fileId ? [{ fileId: tick.fileId, stepCode: tick.stepCode, workOrderOperationId: tick.workOrderOperationId, bundleId: tick.bundleId }] : []))
  return { workOrders, workOrderIds, calls, ticks, notes: await floorNotesOf(db, workOrderIds) }
}

/**
 * A floor photo of those work orders — owr-s5-31 step 1 (look10 S5-19 (1); the lead d3 12-02: "createdById null ALONE is too wide"):
 * ONLY the floor's own uploads, by the narrowest mark the floor's paths store. Every one of them goes through the site's SYSTEM uploader
 * (floornotes siteUploader, calls/floor.ts siteUploader), and the files platform writes `createdById` only for an office caller
 * (platform/files/files.ts requestUpload and recordGeneratedFile), so a floor upload is born with:
 *
 *   kind PHOTO, AVAILABLE                  a picture the office may decide on (a floor note's short clip is a PHOTO too; a voice
 *                                          message, AUDIO, is not)
 *   createdById null                       no office maker: an office upload on the work order, shared with the floor or not, is out
 *   sourceFileId null                      never a copy: an office "Use on" copy, a restored or renamed version (each names its
 *                                          source) is out
 *   and ONE of:
 *   · a work order's file shared with the work order's own site floor (sharedWithFloorAt, the mark every floor upload of a work order
 *     is born with: OFFICE + FLOOR, floorSiteId the site) that a floor PHOTO ACT names — the quality step's tick (photo.ts completePhoto:
 *     OperationChecklistResult.fileId) or a floor note (floornotes/notes.ts postFloorNote, its audit row production.postFloorNote: the
 *     basket's Photo button, the Operation screen's note, a photo for an office ask). The basket chat's photo is born the same way
 *     (platform/threads/floor/write.ts) but its act is the chat (audit threads.postFloorChat): its one path is the chat, as the design's
 *     chat photo carries no `fph` (P fplus.js:91 fphotosOf; only fphoto and qcPass make one). An upload no note named yet is not listed.
 *   · a problem's photo: a PHOTO of one of their help calls (calls/floor.ts announceCallFile; an office file on a call has its maker)
 *
 * The read and Keep inside ask THIS where, so Keep inside answers "Photo not found." for every file the card does not list.
 */
function floorPhotoWhere(floor: OrderFloor): Prisma.StoredFileWhereInput {
  const named = [...new Set([...floor.ticks.map((tick) => tick.fileId), ...floor.notes.flatMap((note) => note.fileIds)])]
  const sites = new Map<string, string[]>()
  for (const workOrder of floor.workOrders) sites.set(workOrder.siteId, [...(sites.get(workOrder.siteId) ?? []), workOrder.id])
  const branches: Prisma.StoredFileWhereInput[] = [
    ...(named.length === 0 ? [] : [...sites].map(([siteId, recordIds]): Prisma.StoredFileWhereInput => ({ recordType: 'WorkOrder', recordId: { in: recordIds }, id: { in: named }, ...sharedWithFloorAt(siteId) }))),
    ...(floor.calls.length === 0 ? [] : [{ recordType: 'HelpCall', recordId: { in: floor.calls.map((call) => call.id) } }]),
  ]
  return {
    kind: 'PHOTO',
    status: 'AVAILABLE',
    createdById: null,
    sourceFileId: null,
    // Nothing named and no help call: a where that matches no file.
    OR: branches.length > 0 ? branches : [{ id: { in: [] } }],
  }
}

/** GET /production/baskets/from-the-floor. */
export async function fromTheFloor(caller: CommandCaller, query: { readonly salesOrderId: string }) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const order = await reachedOrder(caller, actor, query.salesOrderId)
  if (!order) throw new NotFoundError('Order not found.', 'Ordine non trovato.')
  // owr-s5-32 step 4: whether THIS reader may decide on the floor photos of THIS order (Share with the customer, Keep inside) — the
  // commands' own rule (mayDecideOnFloorPhoto), so the card never guesses from the session's permissions.
  const mayDecide = mayDecideOnFloorPhoto(actor, order)
  // owr-s5-29 step 1: before the factory's yes the card is not drawn (P rec.js:472): nothing more is read.
  const started = !BEFORE_THE_YES.includes(order.status)
  if (!started) return { started, mayDecide, photos: [], late: [], customerPhotos: { fromFloor: 0, fromChat: null } }
  const fromChat = await caller.withClient(async (db) => ((await mayReadOrderChat(db, context, actor, order)) ? chatPhotosOf(db, order.id) : null))
  const read = await caller.withClient(async (db) => {
    const floor = await orderFloor(db, actor, order.id)
    const workOrderIds = floor.workOrderIds
    if (workOrderIds.length === 0) return null
    const bundles = await db.bundle.findMany({ where: { workOrderId: { in: workOrderIds } }, select: { id: true, code: true, workOrderId: true, status: true } })
    // owr-s5-31 step 2 (look10 S5-19 (3); P "basket B-0402"): the basket's NAME as the floor screens say it — ./name basketNameOfCode, the
    // ONE rule of the floor's read and notes (the web's floor/basket/model basketNameOf) — never the card code "BN-NZ-0001J2-2".
    const basketOf = new Map(bundles.map((bundle) => [bundle.id, basketNameOfCode(bundle.code)]))

    // Photos: the floor notes' pictures and the quality step's photos (the floor's own uploads that a note or a tick names) and problems'
    // photos (owr-s5-31 step 1: floorPhotoWhere). owr-s5-29 step 4: + whether the office kept it inside (the office's own column; the
    // floor and the partner roles have no grant on it).
    const callOf = new Map(floor.calls.map((call) => [call.id, call]))
    const photos = await db.storedFile.findMany({
      where: floorPhotoWhere(floor),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: MAX_ROWS,
      select: { id: true, recordType: true, recordId: true, createdAt: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true, keptInsideAt: true },
    })
    const sharedIds = new Set(
      photos.length === 0 ? [] : (await db.storedFile.findMany({ where: { sourceFileId: { in: photos.map((photo) => photo.id) }, visibility: { has: 'PARTNER' }, status: { not: 'DELETED' } }, select: { sourceFileId: true } })).map((row) => row.sourceFileId),
    )
    // owr-s5-29 step 1: what each photo shows and its basket, as stored.
    const facts = await photoFacts(db, photos.filter((photo) => photo.recordType === 'WorkOrder').map((photo) => photo.id), floor)

    // Will be late: each warning, about its basket or the whole work order (then the work order's live baskets).
    const lates = await db.floorLateWarning.findMany({ where: { workOrderId: { in: workOrderIds }, state: { not: 'TAKEN_BACK' } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: MAX_ROWS, select: { id: true, siteId: true, workOrderId: true, bundleId: true, days: true, reason: true, state: true, createdAt: true, version: true, workerId: true } })

    // Who told: the worker only through the site's worker gate (owr-s5-29's late `by`); closed or nobody named: null.
    const gates = await workerGatesFor(db, lates.map((row) => row.siteId))
    const names = await workerNames(db, lates.filter((row) => gates.at(row.siteId).open).map((row) => row.workerId))

    return {
      photos,
      sharedIds,
      callOf,
      facts,
      late: lates.map((late) => ({
        id: late.id,
        days: late.days,
        reason: late.reason as LateReason,
        state: late.state as LateState,
        at: toUtcIso(late.createdAt),
        basketCodes: basketsOfWords(late.bundleId ? [basketOf.get(late.bundleId) ?? late.bundleId] : bundles.filter((bundle) => bundle.workOrderId === late.workOrderId && bundle.status === 'ACTIVE').map((bundle) => basketNameOfCode(bundle.code))),
        version: late.version,
        // owr-s5-29 step 1: who told, behind the site's worker gate (null: the card says "The floor").
        by: gates.at(late.siteId).name(late.workerId, names),
      })),
      basketOf,
    }
  })
  if (!read) return { started, mayDecide, photos: [], late: [], customerPhotos: { fromFloor: 0, fromChat } }
  const addresses = await smallAddresses(caller, read.photos)
  const photos = read.photos.map((photo) => {
    const call = photo.recordType === 'HelpCall' ? read.callOf.get(photo.recordId) : undefined
    const fact = read.facts.get(photo.id)
    const bundleId = call?.bundleId ?? fact?.bundleId ?? null
    return {
      fileId: photo.id,
      src: addresses.get(photo.id)?.url ?? null,
      at: toUtcIso(photo.createdAt),
      basketCode: bundleId ? (read.basketOf.get(bundleId) ?? null) : null,
      workOrderId: call?.workOrderId ?? photo.recordId,
      shared: read.sharedIds.has(photo.id),
      // owr-s5-29 step 4: kept inside by the office (stored; no page memory).
      kept: photo.keptInsideAt !== null,
      what: fact?.what ?? null,
    }
  })
  return {
    started,
    mayDecide,
    photos,
    late: read.late,
    customerPhotos: { fromFloor: photos.filter((photo) => photo.shared).length, fromChat },
  }
}

/** POST /production/baskets/late/:id/answer: the office answers a late warning (orders.manage), answers it again, or takes its answer back. */
export async function answerLate(caller: CommandCaller, lateId: string, body: { readonly state: LateState; readonly version?: number | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = isUuid(lateId)
    ? await caller.withClient((db) => db.floorLateWarning.findUnique({ where: { id: lateId }, select: { id: true, state: true, version: true, bundleId: true, workOrder: { select: { id: true, companyId: true, siteId: true, partyId: true } } } }))
    : null
  // The brand wall: a warning on a work order of a customer the reader does not reach is not found.
  if (!known || !reachesWorkOrder(actorOf(context), ORDERS_MANAGE, known.workOrder)) throw new NotFoundError('Late warning not found.', 'Avviso di ritardo non trovato.')
  // A second answer is allowed (the date holds after all; the promise moved after all), and an answer may be taken back: only the same one again is not.
  const answered = { code: 'ANSWERED', ...inWords('This warning has this answer already.', 'Questo avviso ha già questa risposta.'), fix: 'Read the order again: it shows the answer.' }
  const { result, replayed } = await command(caller, { name: 'production.answerLate', idempotencyKey, input: { lateId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "FloorLateWarning" WHERE "id" = ${lateId}::uuid FOR UPDATE`
    const row = await tx.floorLateWarning.findUnique({ where: { id: lateId }, select: { state: true, version: true } })
    if (row?.state === 'TAKEN_BACK') refuse({ code: 'TAKEN_BACK', ...inWords('The team leader took this back: there is nothing to answer.', 'Il capo squadra ha ritirato l’avviso: non c’è niente a cui rispondere.'), fix: 'Read the order again.' })
    if (!row || row.state === body.state) refuse(answered)
    if (body.version !== undefined && body.version !== row!.version) refuse({ code: 'STALE', ...inWords(`This warning changed since you read it (version ${row!.version}).`, `Questo avviso è cambiato da quando lo hai letto (versione ${row!.version}).`), fix: 'Read it again.' })
    await tx.floorLateWarning.update({ where: { id: lateId }, data: { state: body.state, ...(body.state === 'OPEN' ? { answeredAt: null, answeredById: null } : { answeredAt: now, answeredById: context.actorId }), version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const answeredAt = body.state === 'OPEN' ? null : toUtcIso(now)
    tools.audit({ action: 'production.answerLate', recordType: 'WorkOrder', recordId: known.workOrder.id, companyId: known.workOrder.companyId, siteId: known.workOrder.siteId, before: { lateId, state: row!.state }, after: { lateId, state: body.state, answeredAt } })
    // The leader's phone reads the answer at once.
    tools.emit({ type: 'production.basket_late_changed', subject: known.workOrder.id, companyId: known.workOrder.companyId, siteId: known.workOrder.siteId, payload: { workOrderId: known.workOrder.id, partyId: known.workOrder.partyId, warningId: lateId, bundleId: known.bundleId } })
    return { late: { id: lateId, state: body.state, answeredAt } }
  })
  return { ...result, replayed }
}

/** owr-s5-29 step 4: Keep inside's words (the office's; a refusal is read in its danger line). */
export const KEEP_WORDS = Object.freeze({
  notFound: 'Photo not found.',
  // owr-s5-32 step 1: the one right of both acts (mayDecideOnFloorPhoto).
  needsRights: DECIDE_NEEDS_RIGHTS,
  kept: { code: 'KEPT_INSIDE', ...inWords('This photo is kept inside already.', 'Questa foto è già solo per l’azienda.'), fix: 'Read the order again: it shows it as kept inside.' },
  shared: { code: 'SHARED', ...inWords('The customer has this photo already: it was shared with them.', 'Il cliente ha già questa foto: è stata condivisa.'), fix: 'Read the order again: it shows it as shared.' },
})

/**
 * POST /production/baskets/from-the-floor/photos/:fileId/keep {salesOrderId} (owr-s5-29 step 4): the office keeps a floor photo of the
 * order inside, once (see the head of this file). The customer never learns it; the floor never reads it.
 */
export async function keepPhotoInside(caller: CommandCaller, fileId: string, body: { readonly salesOrderId: string }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  // The brand wall first: an order the reader does not reach, or a file that is not one of its floor photos they see, is not found.
  const order = await reachedOrder(caller, actor, body.salesOrderId)
  const photo =
    order && isUuid(fileId)
      ? await caller.withClient(async (db) => {
          const floor = await orderFloor(db, actor, order.id)
          if (floor.workOrderIds.length === 0) return null
          return db.storedFile.findFirst({ where: { AND: [{ id: fileId }, floorPhotoWhere(floor)] }, select: { id: true, companyId: true, floorSiteId: true, recordType: true, recordId: true } })
        })
      : null
  if (!order || !photo) throw new NotFoundError(KEEP_WORDS.notFound)
  // owr-s5-32 step 1 (the lead d3 "RIGHTS = A"): the same right as Share with the customer — files.upload + files.manage over the order,
  // OR orders.manage on THAT order (its company and customer). Found first (404), then refused in words (403).
  if (!mayDecideOnFloorPhoto(actor, order)) throw new ForbiddenError(KEEP_WORDS.needsRights)
  const { result, replayed } = await command(caller, { name: 'production.keepFloorPhoto', idempotencyKey, input: { fileId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "StoredFile" WHERE "id" = ${fileId}::uuid FOR UPDATE`
    const row = await tx.storedFile.findUnique({ where: { id: fileId }, select: { status: true, keptInsideAt: true } })
    if (!row || row.status !== 'AVAILABLE') throw new NotFoundError(KEEP_WORDS.notFound)
    // Once: kept already, or the customer has it (a PARTNER copy names it as its source, as the read's `shared`), is said in words.
    if (row.keptInsideAt !== null) refuse(KEEP_WORDS.kept)
    const shared = await tx.storedFile.count({ where: { sourceFileId: fileId, visibility: { has: 'PARTNER' }, status: { not: 'DELETED' } } })
    if (shared > 0) refuse(KEEP_WORDS.shared)
    await tx.storedFile.update({ where: { id: fileId }, data: { keptInsideAt: now, keptInsideById: context.actorId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({
      action: 'production.keepFloorPhoto',
      recordType: 'StoredFile',
      recordId: fileId,
      companyId: photo.companyId,
      siteId: photo.floorSiteId,
      before: { keptInsideAt: null },
      after: { keptInsideAt: toUtcIso(now), keptInsideById: context.actorId, salesOrderId: order.id, recordType: photo.recordType, recordId: photo.recordId },
    })
    // owr-s5-30 (the lead d3 12-02 "follow the design": P fplus.js:215 fphKeep logs on the ORDER, internal; S2's yes on its map): the
    // office's row on the order's Changes tab — FLOOR_PHOTO_KEPT in factory-domain sales/order-log/faces.ts, OFFICE only (never on the
    // customer's ALLOW-list). Its `after` is the file's id ONLY: never a file name or words (a floor photo's name may be sensitive; a log
    // value is one language). The design's "From the floor → Kept inside" is said by the action's words.
    tools.audit({ action: 'production.keepFloorPhoto', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, siteId: photo.floorSiteId, after: { fileId } })
    return { photo: { fileId, kept: true, keptAt: toUtcIso(now) } }
  })
  return { ...result, replayed }
}

// ---- owr-s5-32 step 2: Share with the customer — THE NAMED EXCEPTION -----------------------------------------------------------

/** owr-s5-32 step 2: Share with the customer's words (the office's; a refusal is read in its danger line). */
export const SHARE_WORDS = Object.freeze({
  notFound: 'Photo not found.',
  needsRights: DECIDE_NEEDS_RIGHTS,
  kept: { code: 'KEPT_INSIDE', ...inWords('This photo is kept inside: the customer does not see it.', 'Questa foto resta in azienda: il cliente non la vede.'), fix: 'Read the order again: it shows it as kept inside.' },
  shared: { code: 'SHARED', ...inWords('The customer has this photo already: it was shared with them.', 'Il cliente ha già questa foto: è stata condivisa.'), fix: 'Read the order again: it shows it as shared.' },
})

/** The audit action of a share (the copy's row, written by the files platform's recordGeneratedFile under this command's name). */
const SHARE_ACTION = 'production.shareFloorPhoto'

/**
 * POST /production/baskets/from-the-floor/photos/:fileId/share {salesOrderId} — owr-s5-32 step 2. THE NAMED EXCEPTION (the lead d3
 * 12-02, "RIGHTS = A"; P fplus.js:213 fphShare "Share with the customer", :214 fphShareAll = this, once per photo).
 *
 * Sharing a file with a customer is the files platform's and asks files.manage (POST /files/:fileId/use-on, platform/files/use-on.ts
 * `shareNeedsManage`). This command is the ONE exception to that rule, for ONE case only: a FLOOR photo of an order, shared with THAT
 * order's own customer, by whoever may decide on it — orders.manage on that order (sales), or today's files.upload + files.manage
 * (mayDecideOnFloorPhoto). Nothing else widens: the generic use-on and its files.manage rule stay exactly as they are, no role changes,
 * and this module reaches the files platform's copy steps (prepareFileCopy + recordGeneratedFile, exported by platform/files/files.ts
 * for modules) HERE ONLY. In this order:
 *   1. 404 "Photo not found."  the order through the brand wall (reachedOrder: workorders.view over its customer), then the file
 *                              through the card's own scope (orderFloor + floorPhotoWhere: ONLY the floor's own photos of that
 *                              order's work orders and help calls — never an office file, a copy, a chat photo or another order's
 *                              photo); never another company's file (the file's company must be the order's) and never a priced one
 *                              (as unknown as a wrong id, as the files platform answers a priced file changed by id)
 *   2. 403 in words            unless the person may decide on THIS order (mayDecideOnFloorPhoto)
 *   3. 409 KEPT_INSIDE         a photo kept inside is not shared (as Keep inside refuses a shared one)
 *   4. 409 SHARED              once: a PARTNER copy naming it as its source (the read's `shared`) is a share already
 * Then the copy, as use-on makes one: prepareFileCopy outside the transaction (the bytes read, checked against their SHA-256, put under
 * a new key) and recordGeneratedFile inside this command (the row, its audit row, file.available): on the ORDER (SalesOrder), OFFICE +
 * PARTNER, the party = the order's own customer (the body names none: it takes salesOrderId only), the company = the order's,
 * sourceFileId = the floor photo, never priced. The copy's audit row (production.shareFloorPhoto) names its source as use-on's does;
 * the idempotency key answers a resend with the first share. 3 and 4 are asked under the photo's row lock (FOR UPDATE), as Keep inside
 * asks them, so a share and a keep of one photo never both happen.
 * Not here: the order's Changes row of a share (P: "Photo · From the floor → Shared with the customer", read by the customer) waits for
 * S2's log map (factory-domain sales/order-log/faces.ts has no entry); the photo in the customer's chat (P: "Photo from the factory: …")
 * is S1's.
 */
export async function shareFloorPhoto(caller: CommandCaller, fileId: string, body: { readonly salesOrderId: string }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  // 1. The brand wall first: an order the reader does not reach, or a file that is not one of its floor photos they see, is not found.
  const order = await reachedOrder(caller, actor, body.salesOrderId)
  const photo =
    order && isUuid(fileId)
      ? await caller.withClient(async (db) => {
          const floor = await orderFloor(db, actor, order.id)
          if (floor.workOrderIds.length === 0) return null
          const found = await db.storedFile.findFirst({ where: { AND: [{ id: fileId }, floorPhotoWhere(floor)] }, select: { id: true, companyId: true, recordType: true, recordId: true, versionNo: true, priced: true, contentType: true } })
          if (!found) return null
          // owr-s5-35: what it shows, as stored (the card's title): the copy is named by it.
          const what = found.recordType === 'WorkOrder' ? ((await photoFacts(db, [found.id], floor)).get(found.id)?.what ?? null) : null
          return { ...found, what }
        })
      : null
  // Never another company's file, never a priced one: as unknown as a wrong id.
  if (!order || !photo || photo.companyId !== order.companyId || photo.priced) throw new NotFoundError(SHARE_WORDS.notFound)
  // 2. The right on THIS order, in words.
  if (!mayDecideOnFloorPhoto(actor, order)) throw new ForbiddenError(SHARE_WORDS.needsRights)
  // The copy's bytes, outside the transaction (as use-on): the order's record, OFFICE + PARTNER, the order's own customer and company.
  // owr-s5-35 (the lead d3, pick A; P fplus.js:213 "Photo from the factory: <the step>"): the copy's NAME is the design's words in the
  // ORDER's language + the step's stored words (share-name.ts) — never the floor's upload name (its basket code and time stamp).
  // owr-s5-37 step 4 (the lead d3, pick A): a STEP's words are its DEPARTMENT's name in the order's language (photo.what.department:
  // nameI18n[language], else its name) — never the office's operation name.
  const originalName = sharedPhotoName({ language: order.language, what: photo.what, contentType: photo.contentType })
  const prepared = await prepareFileCopy(processFiles(), caller, photo.id, { companyId: order.companyId, recordType: ORDER_RECORD, recordId: order.id, kind: 'PHOTO', originalName, visibility: ['OFFICE', 'PARTNER'], floorSiteId: null, partyId: order.partyId })
  const { result, replayed } = await command(caller, { name: SHARE_ACTION, idempotencyKey, input: { fileId, ...body } }, async (tools) => {
    const { tx } = tools
    await tx.$queryRaw`SELECT "id" FROM "StoredFile" WHERE "id" = ${fileId}::uuid FOR UPDATE`
    const row = await tx.storedFile.findUnique({ where: { id: fileId }, select: { status: true, priced: true, keptInsideAt: true } })
    // Still the photo that was checked: available, not priced (nor its copy).
    if (!row || row.status !== 'AVAILABLE' || row.priced || prepared.priced === true) throw new NotFoundError(SHARE_WORDS.notFound)
    // 3. Kept inside: not shared. 4. Once: a PARTNER copy naming it is a share already.
    if (row.keptInsideAt !== null) refuse(SHARE_WORDS.kept)
    const shared = await tx.storedFile.count({ where: { sourceFileId: fileId, visibility: { has: 'PARTNER' }, status: { not: 'DELETED' } } })
    if (shared > 0) refuse(SHARE_WORDS.shared)
    const copy = await recordGeneratedFile(tools, prepared, {
      details: { floorPhotoShare: true, salesOrderId: order.id, sourceFileId: photo.id, sourceRecordType: photo.recordType, sourceRecordId: photo.recordId, sourceVersionNo: photo.versionNo },
    })
    return { photo: { fileId, shared: true, copyFileId: copy.id } }
  })
  return { ...result, replayed }
}
// ---- end owr-s5-32 step 2
