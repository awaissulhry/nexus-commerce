import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { PARTNERS_APPROVALS_ASK } from '@nexus/factory-domain/approvals-out/permissions'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { designSentLine, mayHandOver, mayUndoPass, PASS_WORDS, type DesignerPassKind, type DesignerPassState } from '@nexus/factory-domain/threads/designer/passes'
import { cleanBody, noteProblems, uniqueIds } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { currentPictures } from '../../../modules/sales/orders/floor-picture'
import { designersAmong } from '../chat/known-people'
import { onlyOffice } from '../designer-wall'
import { orderWallHolds } from '../order-wall'
import { designerStepOf, mayOnThread, wallScopeOf, type WallScope } from '../records'
import { postPortalReply } from '../replies'
import { attachmentProblems, contextOf, ensureThread, visibleAttachments, writeMessage } from '../threads'
import type { PassView } from './contract'
import { mayContact, orderPlaceOf, type OrderType } from './office-contacts'
import { hideFiles, showFiles } from './show-files'

/** The audit action of an answer's settle (../../approvals-out/settle.ts), which names the message it became. */
const SETTLE_ACTION = 'approvalsOut.settle'

/**
 * What goes between a factory designer and a customer THROUGH THE OFFICE, on one order (factory-domain threads/designer/passes; DesignerPass):
 *
 *   hand over   the designer writes words for the customer (at "you pass it on"), or asks to write. It waits; the office is told at once.
 *   send        one press of the office: its own message to the customer, in its own name (`body`: its own words instead), with those pictures
 *               only, which the press shows to the customer. Nothing reads "the designer" but "from our designer".
 *   decline     it does not go; the designer reads why, when there are words.
 *   take back   the designer, while it waits.
 *   show        the office passes ONE word of the customer (a message, or the change it asks on a design) on to a designer: they read that one.
 *   undo        the office's own press, for ten minutes: the message is deleted for everyone, the pictures are the office's again, the thing
 *               waits. A word passed on is taken back at any time.
 *
 * Who of the office: whoever may open a contact with this customer (./office-contacts.ts mayContact). A designer reads their own things alone.
 * The customer reads none of it (no grant). A finished design is made by its own press (../../approvals-out/design-to-office.ts) and goes out with
 * the office's own ask (`designSent`, called there).
 */

type Client = FactoryClient | CommandTx
type Place = { readonly type: OrderType; readonly id: string }

const officeOf = (caller: CommandCaller): { readonly context: OfficeContext; readonly actor: Actor } => {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return { context: context as OfficeContext, actor: actorOf(context) }
}

interface Opened {
  readonly at: Place
  readonly companyId: string
  readonly partyId: string
  readonly scope: WallScope
  /** The reader is a designer here: their step; null: somebody of the office. */
  readonly step: 'NONE' | 'PASS' | 'WRITE' | null
  readonly mayPass: boolean
}

/** The order's conversation, as this person reaches it (its own walls), else not found. */
async function opened(client: Client, context: OfficeContext, at: Place): Promise<Opened> {
  const place = isUuid(at.id) ? await orderPlaceOf(client, at.type, at.id) : null
  if (!place) throw new NotFoundError('Record not found.', 'Non si trova.')
  const actor = actorOf(context)
  const scope = await wallScopeOf(client, { recordType: at.type, recordId: at.id, companyId: place.companyId, siteId: null, partyId: place.partyId })
  if (!mayOnThread(actor, THREADS_READ, at.type, scope) || !(await orderWallHolds(client, context, at, scope))) throw new NotFoundError('Record not found.', 'Non si trova.')
  const step = designerStepOf(actor, at.type, scope)
  return { at, companyId: place.companyId, partyId: place.partyId, scope, step, mayPass: step === null && mayContact(actor, place) && mayOnThread(actor, THREADS_POST, at.type, scope) }
}

const PASS = { id: true, version: true, kind: true, state: true, userId: true, partyId: true, recordType: true, recordId: true, bodyText: true, attachmentFileIds: true, messageId: true, approvalRequestId: true, sentMessageId: true, movedById: true, movedAt: true, movedWords: true, movedActId: true, createdAt: true, createdById: true } as const satisfies Prisma.DesignerPassSelect
type Row = Prisma.DesignerPassGetPayload<{ select: typeof PASS }>

/** The things as this reader reads them (its own file walls on the pictures). */
async function viewsOf(client: Client, context: OfficeContext, rows: readonly Row[], place: Pick<Opened, 'step' | 'mayPass' | 'scope'>, now: Date): Promise<PassView[]> {
  if (rows.length === 0) return []
  const names = new Map((await client.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((row) => [row.userId, row.movedById, row.createdById].filter((id): id is string => id !== null)))] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const files = await visibleAttachments(client, context, rows.flatMap((row) => row.attachmentFileIds))
  const changeIds = rows.flatMap((row) => (row.kind === 'SHOWN' && row.approvalRequestId ? [row.approvalRequestId] : []))
  const changes = new Map((changeIds.length > 0 ? await client.approvalRequest.findMany({ where: { id: { in: changeIds } }, select: { id: true, status: true, answer: true } }) : []).map((row) => [row.id, row]))
  const sentIds = rows.flatMap((row) => (row.kind === 'DESIGN' && row.state === 'SENT' && row.approvalRequestId ? [row.approvalRequestId] : []))
  const asked = new Map((sentIds.length > 0 ? await client.approvalRequest.findMany({ where: { id: { in: sentIds } }, select: { id: true, version: true, status: true, typedName: true, answeredAt: true, reversedAt: true } }) : []).map((row) => [row.id, row]))
  const actor = actorOf(context)
  const maySend = place.mayPass && can(actor, ORDERS_MANAGE, place.scope) && can(actor, PARTNERS_APPROVALS_ASK, place.scope)
  const newest = await currentPictures(client, rows.flatMap((row) => (row.kind === 'DESIGN' && row.state === 'WAITS' ? row.attachmentFileIds.slice(0, 1) : [])))
  const order = place.mayPass && rows.some((row) => row.kind === 'DESIGN' && row.state === 'WAITS') ? await orderFactsOf(client, { type: rows[0]!.recordType as OrderType, id: rows[0]!.recordId }) : null
  return rows.map((row) => {
    const kind = row.kind as DesignerPassKind
    const state = row.state as DesignerPassState
    // The customer's change belongs to what the office passed on, never to the design itself (it names the same approval).
    const change = kind === 'SHOWN' && row.approvalRequestId ? changes.get(row.approvalRequestId) : undefined
    const by = row.movedById ?? (kind === 'SHOWN' ? row.createdById : null)
    const movedAt = row.movedAt ?? (kind === 'SHOWN' ? row.createdAt : null)
    const waits = state === 'WAITS'
    const request = kind === 'DESIGN' && state === 'SENT' && row.approvalRequestId ? asked.get(row.approvalRequestId) : undefined
    const office = place.step === null
    // What the customer said is the office's to pass on: a designer reads "sent" until it is approved.
    const told = request !== undefined && (office || request.status === 'APPROVED')
    return {
      id: row.id,
      version: row.version,
      kind,
      state,
      designer: { id: row.userId, name: names.get(row.userId) ?? '' },
      words: row.bodyText,
      attachments: row.attachmentFileIds.flatMap((id) => (files.has(id) ? [files.get(id)!] : [])),
      messageId: row.messageId,
      sentMessageId: row.sentMessageId,
      change: change ? { requestId: change.id, status: change.status, words: change.answer } : null,
      design: order && kind === 'DESIGN' && state === 'WAITS' ? { ...order, fileId: newest.get(row.attachmentFileIds[0] ?? '') ?? row.attachmentFileIds[0] ?? order.fileId } : null,
      approval: request ? { requestId: request.id, version: request.version, status: !told ? 'OPEN' : request.reversedAt !== null ? 'BACK' : request.status, by: office && request.reversedAt === null ? request.typedName : null, at: told && request.answeredAt ? toUtcIso(request.reversedAt ?? request.answeredAt) : null, takeBack: maySend && request.status === 'OPEN' } : null,
      at: toUtcIso(row.createdAt),
      moved: movedAt && !waits ? { at: toUtcIso(movedAt), by: by ? (names.get(by) ?? null) : null, words: row.movedWords, stopped: state === 'DECLINED' && row.movedActId !== null } : null,
      may: {
        send: place.mayPass && waits && kind === 'MESSAGE',
        decline: place.mayPass && waits,
        takeBack: place.step !== null && waits && row.userId === context.actorId,
        undo: place.mayPass && mayUndoPass({ kind, state, movedAt: row.movedAt }, now),
      },
    }
  })
}

/** What the office's ask of a design needs of its order (every row of one read is of one order). */
async function orderFactsOf(client: Client, at: Place): Promise<{ readonly fileId: string | null; readonly number: string | null; readonly language: 'it' | 'en' }> {
  const words = (language: string | null | undefined): 'it' | 'en' => (language === 'en' ? 'en' : 'it')
  if (at.type === 'SalesOrder') {
    const order = await client.salesOrder.findUnique({ where: { id: at.id }, select: { number: true, language: true, pictureFileId: true } })
    return { fileId: order?.pictureFileId ?? null, number: order?.number ?? null, language: words(order?.language) }
  }
  const request = await client.portalOrderRequest.findUnique({ where: { id: at.id }, select: { number: true, pictureFileId: true, party: { select: { language: true } } } })
  return { fileId: request?.pictureFileId ?? null, number: request?.number ?? null, language: words(request?.party.language) }
}

/** How long an answered thing stays on the office's card (what went over stays: its message says so), and how many a conversation lists. */
const ANSWERED_SHOWS_MS = 24 * 60 * 60_000
const PASSES_MAX = 100

/** A design of the order the customer asks to change, and no newer one went since: what the office passes on, or answers. */
interface OpenChange {
  readonly requestId: string
  readonly words: string | null
  readonly at: Date
}

/** The open changes of an order's designs: on the order or its sent order (one design), and on each of its lines (its proof). */
async function openChanges(client: Client, at: Place, partyId: string): Promise<OpenChange[]> {
  const orders = [{ recordType: at.type as string, recordId: at.id }, ...(await linkedTo(client, at))]
  const orderIds = orders.filter((record) => record.recordType === 'SalesOrder').map((record) => record.recordId)
  const lines = orderIds.length === 0 ? [] : await client.salesOrderLine.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })
  const rows = await client.approvalRequest.findMany({
    where: { partyId, kind: { in: ['ARTWORK', 'PROOF'] }, OR: [...orders, ...(lines.length === 0 ? [] : [{ recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }])] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, recordType: true, recordId: true, status: true, answer: true, answeredAt: true, createdAt: true, reversedAt: true },
  })
  const newest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    const of = row.recordType === 'SalesOrderLine' ? row.recordId : 'order'
    if (!newest.has(of) && row.status !== 'WITHDRAWN') newest.set(of, row)
  }
  // An answer that the office took back asks for no change any more.
  return [...newest.values()].filter((row) => row.reversedAt === null && (row.status === 'REFUSED' || row.status === 'APPROVED_WITH_CHANGES')).map((row) => ({ requestId: row.id, words: row.answer, at: row.answeredAt ?? row.createdAt }))
}

/** The designers who work on this order: the ones a word may be passed to. */
async function designersOn(client: Client, place: Opened): Promise<{ id: string; name: string }[]> {
  const follows = await client.recordFollower.findMany({ where: { OR: [{ recordType: place.at.type, recordId: place.at.id }, ...(await linkedTo(client, place.at))] }, select: { userId: true } })
  const designers = await designersAmong(client, follows.map((row) => row.userId), place.scope, serverClock.now())
  if (designers.size === 0) return []
  return (await client.user.findMany({ where: { id: { in: [...designers] }, status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: { id: true, displayName: true } })).map((user) => ({ id: user.id, name: user.displayName }))
}

export interface PassesView {
  readonly party: { readonly id: string; readonly name: string } | null
  readonly passes: PassView[]
  /** For the office: a design the customer asks to change that nobody passed on yet, and to whom it may be. */
  readonly changes: { readonly requestId: string; readonly words: string | null; readonly at: string; readonly designers: { readonly id: string; readonly name: string }[] }[]
}

/** GET /threads/:recordType/:recordId/designer-passes */
export async function passesHere(caller: CommandCaller, at: Place): Promise<PassesView> {
  const { context } = officeOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const place = await opened(client, context, at)
    // Neither the designer nor somebody who may pass things on: nothing here is theirs.
    if (place.step === null && !place.mayPass) return { party: null, passes: [], changes: [] }
    const party = await client.party.findUnique({ where: { id: place.partyId }, select: { id: true, legalName: true, tradeName: true } })
    const own: Prisma.DesignerPassWhereInput = place.step === null ? { OR: [{ state: 'WAITS' }, { kind: { in: ['MESSAGE', 'SHOWN'] }, state: 'SENT' }, { movedAt: { gte: new Date(now.getTime() - ANSWERED_SHOWS_MS) } }] } : { userId: context.actorId }
    const rows = await client.designerPass.findMany({ where: { AND: [{ recordType: at.type, recordId: at.id }, own] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: PASSES_MAX, select: PASS })
    const open = await openChanges(client, at, place.partyId)
    const isOpen = new Set(open.map((change) => change.requestId))
    const views = await viewsOf(client, context, rows.reverse(), place, now)
    const passedOn = new Set(rows.flatMap((row) => (row.kind === 'SHOWN' && row.state === 'SENT' && row.approvalRequestId ? [row.approvalRequestId] : [])))
    const waiting = place.step === null ? open.filter((change) => !passedOn.has(change.requestId)) : []
    const designers = waiting.length === 0 ? [] : await designersOn(client, place)
    return {
      party: party ? { id: party.id, name: party.tradeName ?? party.legalName } : null,
      // A change a newer design answered is history: its message stays, its card goes.
      passes: views.map((view) => (view.change && !isOpen.has(view.change.requestId) ? { ...view, change: null } : view)),
      changes: designers.length === 0 ? [] : waiting.map((change) => ({ requestId: change.requestId, words: change.words, at: toUtcIso(change.at), designers })),
    }
  })
}

/** One thing again after an act, as its reader reads it. */
async function readBack(caller: CommandCaller, passId: string): Promise<{ pass: PassView }> {
  const { context } = officeOf(caller)
  return caller.withClient(async (client) => {
    const row = await client.designerPass.findUniqueOrThrow({ where: { id: passId }, select: PASS })
    const place = await opened(client, context, { type: row.recordType as OrderType, id: row.recordId })
    return { pass: (await viewsOf(client, context, [row], place, serverClock.now()))[0]! }
  })
}

/** POST /threads/:recordType/:recordId/designer-passes */
export async function handOver(caller: CommandCaller, at: Place, body: { readonly kind: 'MESSAGE' | 'ASK'; readonly body: string; readonly attachments?: readonly string[] | undefined }, idempotencyKey?: string): Promise<{ pass: PassView }> {
  const { context } = officeOf(caller)
  const text = cleanBody(body.body)
  const attachments = body.kind === 'MESSAGE' ? uniqueIds(body.attachments) : []
  if (body.kind === 'MESSAGE') {
    const problems = noteProblems({ bodyText: text, mentions: [], attachments })
    if (problems.length > 0) throw new ValidationError('The message is not valid.', problems, 'Il messaggio così non si può mandare.')
  }
  const place = await caller.withClient((client) => opened(client, context, at))
  // Somebody of the office writes to the customer themself; a designer who may write does so in the chat; at no contact they ask first.
  if (place.step === null) throw new ForbiddenError()
  if (!mayHandOver(body.kind, place.step)) {
    if (place.step === 'WRITE') throw new InvalidStateError(PASS_WORDS.WRITES_ALREADY.en, PASS_WORDS.WRITES_ALREADY.it)
    throw onlyOffice('NOT_PASSED')
  }
  const { result } = await command(caller, { name: 'threads.designerPass.handOver', idempotencyKey, input: { recordType: at.type, recordId: at.id, kind: body.kind, bodyText: text, attachments } }, async (tools) => {
    if (body.kind === 'ASK' && (await tools.tx.designerPass.findFirst({ where: { userId: context.actorId, recordType: at.type, recordId: at.id, kind: 'ASK', state: 'WAITS' }, select: { id: true } }))) throw new InvalidStateError(PASS_WORDS.ASKED_ALREADY.en, PASS_WORDS.ASKED_ALREADY.it)
    if (attachments.length > 0) {
      const { thread } = await ensureThread(tools, at, context.actorId)
      const problems = await attachmentProblems(tools.tx, context, thread, attachments, 'OFFICE')
      if (problems.length > 0) throw new ValidationError('The message is not valid.', problems, 'Il messaggio così non si può mandare.')
    }
    const id = newId()
    await tools.tx.designerPass.create({ data: { id, partyId: place.partyId, userId: context.actorId, recordType: at.type, recordId: at.id, kind: body.kind, state: 'WAITS', bodyText: text, attachmentFileIds: attachments, createdById: context.actorId, createdAt: tools.now, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'orders.designer.pass', recordType: at.type, recordId: at.id, companyId: place.companyId, after: { passId: id, kind: body.kind, state: 'WAITS' } })
    tools.emit({ type: 'thread.designer_waits', subject: at.id, companyId: place.companyId, payload: { passId: id, kind: body.kind, recordType: at.type, recordId: at.id, userId: context.actorId, partyId: place.partyId } })
    return id
  })
  return readBack(caller, result)
}

/** A thing the office may answer (or a designer their own), at the version read; else not found, or changed meanwhile. */
async function passFor(caller: CommandCaller, passId: string, version: number, who: 'OFFICE' | 'DESIGNER'): Promise<{ readonly row: Row; readonly place: Opened }> {
  const { context } = officeOf(caller)
  const found = await caller.withClient(async (client) => {
    const row = isUuid(passId) ? await client.designerPass.findUnique({ where: { id: passId }, select: PASS }) : null
    if (!row) return null
    const place = await opened(client, context, { type: row.recordType as OrderType, id: row.recordId })
    return (who === 'OFFICE' ? place.mayPass : place.step !== null && row.userId === context.actorId) ? { row, place } : null
  })
  if (!found) throw new NotFoundError('Not found.')
  if (found.row.version !== version) throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
  return found
}

interface Move {
  readonly state: DesignerPassState
  readonly words?: string | null
  readonly sentMessageId?: string | null
}

/** One move of a thing, once, at the version read; told to the designer and the open screens. */
async function moveIn(tools: CommandTools, row: Pick<Row, 'id' | 'version' | 'kind' | 'userId' | 'partyId' | 'recordType' | 'recordId'>, companyId: string | null, byId: string, move: Move): Promise<void> {
  const moved = await tools.tx.designerPass.updateMany({
    where: { id: row.id, version: row.version },
    data: { state: move.state, movedById: byId, movedAt: tools.now, movedWords: move.words ?? null, movedActId: null, ...(move.sentMessageId === undefined ? {} : { sentMessageId: move.sentMessageId }), version: { increment: 1 }, updatedAt: tools.now },
  })
  if (moved.count === 0) throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
  tools.audit({ action: 'orders.designer.pass', recordType: row.recordType, recordId: row.recordId, companyId, after: { passId: row.id, kind: row.kind, state: move.state } })
  tools.emit({ type: 'thread.designer_answered', subject: row.recordId, companyId, payload: { passId: row.id, kind: row.kind as DesignerPassKind, state: move.state, recordType: row.recordType, recordId: row.recordId, userId: row.userId, byId, partyId: row.partyId } })
}

/** The pictures of a thing, as its send shows them to the customer (./show-files.ts). */
const shownBy = (row: Row) => ({ shownFor: row.id, record: { type: row.recordType, id: row.recordId }, partyId: row.partyId, fileIds: row.attachmentFileIds })

/** POST /designer-passes/:passId/send */
export async function sendPass(caller: CommandCaller, passId: string, body: { readonly version: number; readonly body?: string | undefined; readonly namesNoOtherCustomer?: boolean | undefined; readonly sameFileOk?: boolean | undefined; readonly pricesInWordsOk?: boolean | undefined }): Promise<{ pass: PassView }> {
  const { context } = officeOf(caller)
  const { row, place } = await passFor(caller, passId, body.version, 'OFFICE')
  if (row.kind !== 'MESSAGE' || row.state !== 'WAITS') throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
  const shown = shownBy(row)
  await showFiles(caller, context, { ...shown, sameFileOk: body.sameFileOk === true })
  // The office's own message, by its one way to the customer (every check of it: the mis-send text, a price in words, the portal's readers). The
  // key is the thing's own: pressed twice, or again after a lost answer, the customer reads it once.
  // Claimed in the message's own step: taken back, declined or stopped meanwhile, the customer reads nothing.
  await postPortalReply(caller, place.at, { body: body.body ?? row.bodyText, attachments: row.attachmentFileIds, namesNoOtherCustomer: body.namesNoOtherCustomer, sameFileOk: body.sameFileOk, pricesInWordsOk: body.pricesInWordsOk, keepDraft: true, undoable: true, within: (tools, messageId) => moveIn(tools, row, place.companyId, context.actorId, { state: 'SENT', sentMessageId: messageId }) }, `designer-pass:${row.id}:${row.version}`).catch(async (error: unknown) => {
    // Not sent (a warning first, the chat closed meanwhile): its pictures are the office's again.
    await command(caller, { name: 'threads.designerPass.hideAgain', input: { passId: row.id } }, async (tools) => {
      await hideFiles(tools, { ...shown, companyId: place.companyId })
      tools.audit({ action: 'orders.designer.pass', recordType: row.recordType, recordId: row.recordId, companyId: place.companyId, after: { passId: row.id, kind: row.kind, state: 'WAITS', notSent: true } })
      return null
    })
    throw error
  })
  return readBack(caller, passId)
}

/** POST /designer-passes/:passId/decline */
export async function declinePass(caller: CommandCaller, passId: string, body: { readonly version: number; readonly words?: string | undefined }, idempotencyKey?: string): Promise<{ pass: PassView }> {
  const { context } = officeOf(caller)
  const { row, place } = await passFor(caller, passId, body.version, 'OFFICE')
  if (row.kind === 'SHOWN' || row.state !== 'WAITS') throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
  await command(caller, { name: 'threads.designerPass.decline', idempotencyKey, input: { passId, version: body.version, words: body.words ?? null } }, async (tools) => {
    await moveIn(tools, row, place.companyId, context.actorId, { state: 'DECLINED', words: cleanBody(body.words ?? '') || null })
    return null
  })
  return readBack(caller, passId)
}

/** POST /designer-passes/:passId/take-back */
export async function takeBackPass(caller: CommandCaller, passId: string, version: number, idempotencyKey?: string): Promise<{ pass: PassView }> {
  const { context } = officeOf(caller)
  const { row, place } = await passFor(caller, passId, version, 'DESIGNER')
  if (row.kind === 'SHOWN' || row.state !== 'WAITS') throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
  await command(caller, { name: 'threads.designerPass.takeBack', idempotencyKey, input: { passId, version } }, async (tools) => {
    await moveIn(tools, row, place.companyId, context.actorId, { state: 'TAKEN_BACK' })
    return null
  })
  return readBack(caller, passId)
}

/** POST /designer-passes/:passId/undo */
export async function undoPass(caller: CommandCaller, passId: string, version: number, idempotencyKey?: string): Promise<{ pass: PassView }> {
  const { context } = officeOf(caller)
  const { row, place } = await passFor(caller, passId, version, 'OFFICE')
  await command(caller, { name: 'threads.designerPass.undo', idempotencyKey, input: { passId, version } }, async (tools) => {
    if (!mayUndoPass({ kind: row.kind as DesignerPassKind, state: row.state as DesignerPassState, movedAt: row.movedAt }, tools.now)) throw new InvalidStateError(PASS_WORDS.NO_UNDO.en, PASS_WORDS.NO_UNDO.it)
    if (row.kind === 'SHOWN') {
      await moveIn(tools, row, place.companyId, context.actorId, { state: 'TAKEN_BACK' })
      return null
    }
    // Asked anew meanwhile: that wish waits already, one at a time.
    if (row.kind === 'ASK' && (await tools.tx.designerPass.findFirst({ where: { kind: 'ASK', state: 'WAITS', userId: row.userId, recordType: row.recordType, recordId: row.recordId }, select: { id: true } }))) throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
    if (row.sentMessageId !== null) await unsend(tools, context, row, place)
    await moveIn(tools, row, place.companyId, context.actorId, { state: 'WAITS', sentMessageId: null })
    return null
  })
  return readBack(caller, passId)
}

/** The message a press sent, deleted for everyone (it reads as deleted, never as if it was not), and the pictures that press showed are the office's again. */
async function unsend(tools: CommandTools, context: OfficeContext, row: Row, place: Opened): Promise<void> {
  const { tx } = tools
  const message = await tx.message.findUnique({ where: { id: row.sentMessageId! }, select: { id: true, threadId: true, partyId: true, authorId: true } })
  if (message && !(await tx.messageErasure.findFirst({ where: { messageId: message.id }, select: { id: true } }))) {
    await tx.messageErasure.create({ data: { id: newId(), threadId: message.threadId, messageId: message.id, partyId: message.partyId, byId: context.actorId, at: tools.now }, select: { id: true } })
    tools.audit({ action: 'threads.messageDeleted', recordType: 'Message', recordId: message.id, companyId: place.companyId, after: { for: 'EVERYONE', threadId: message.threadId, forPassId: row.id } })
    tools.emit({ type: 'thread.message_deleted', subject: row.recordId, companyId: place.companyId, payload: { threadId: message.threadId, messageId: message.id, recordType: row.recordType, recordId: row.recordId, partyId: row.partyId } })
  }
  await hideFiles(tools, { ...shownBy(row), companyId: place.companyId, exceptMessageId: row.sentMessageId })
}

/** POST /threads/:recordType/:recordId/designer-passes/show */
export async function showToDesigner(caller: CommandCaller, at: Place, body: { readonly userId: string; readonly messageId?: string | undefined; readonly approvalRequestId?: string | undefined }, idempotencyKey?: string): Promise<{ pass: PassView }> {
  const { context } = officeOf(caller)
  if ((body.messageId === undefined) === (body.approvalRequestId === undefined)) throw new ValidationError('Name one word of the customer.', [{ path: 'body/messageId', ...inWords('Name a message, or an answer to a design.', 'Scegli un messaggio, oppure una risposta a un disegno.') }], 'Scegli una sola frase del cliente.')
  const read = await caller.withClient(async (client) => {
    const place = await opened(client, context, at)
    if (!place.mayPass) throw new ForbiddenError()
    // Only to a designer who works on this order.
    const works = await client.recordFollower.findFirst({ where: { userId: body.userId, OR: [{ recordType: at.type, recordId: at.id }, ...(await linkedTo(client, at))] }, select: { id: true } })
    if (!works || !(await designersAmong(client, [body.userId], place.scope, serverClock.now())).has(body.userId)) throw new ValidationError(PASS_WORDS.NOT_A_DESIGNER.en, [{ path: 'body/userId', message: PASS_WORDS.NOT_A_DESIGNER.en, words: PASS_WORDS.NOT_A_DESIGNER }], PASS_WORDS.NOT_A_DESIGNER.it)
    const notTheirs = () => new ValidationError(PASS_WORDS.NOT_A_CUSTOMER_WORD.en, [{ path: 'body/messageId', message: PASS_WORDS.NOT_A_CUSTOMER_WORD.en, words: PASS_WORDS.NOT_A_CUSTOMER_WORD }], PASS_WORDS.NOT_A_CUSTOMER_WORD.it)
    if (body.messageId) {
      const message = await client.message.findFirst({ where: { id: body.messageId, audience: 'PARTNER', held: false, eventKey: null, thread: { recordType: at.type, recordId: at.id } }, select: { id: true, threadId: true } })
      if (!message) throw notTheirs()
      // The customer's answer to a design is its message too: passed on, the design desk and the approvals say the change.
      return { place, threadId: message.threadId, messageId: message.id, approvalRequestId: await requestOfAnswer(client, { messageId: message.id, partyId: place.partyId }) }
    }
    const request = await client.approvalRequest.findFirst({ where: { id: body.approvalRequestId!, partyId: place.partyId, kind: { in: ['ARTWORK', 'PROOF'] }, status: { in: ['REFUSED', 'APPROVED_WITH_CHANGES'] }, reversedAt: null }, select: { id: true } })
    if (!request) throw notTheirs()
    const answer = await answerMessageOf(client, request.id, at)
    return { place, threadId: answer?.threadId ?? null, messageId: answer?.id ?? null, approvalRequestId: request.id }
  })
  const { result } = await command(caller, { name: 'threads.designerPass.show', idempotencyKey, input: { recordType: at.type, recordId: at.id, ...body } }, async (tools) => {
    // Passed on already: the same one again.
    const there = await tools.tx.designerPass.findFirst({ where: { userId: body.userId, kind: 'SHOWN', state: 'SENT', OR: [...(read.messageId ? [{ messageId: read.messageId }] : []), ...(read.approvalRequestId ? [{ approvalRequestId: read.approvalRequestId }] : [])] }, select: { id: true } })
    const id = there?.id ?? newId()
    if (!there) {
      await tools.tx.designerPass.create({ data: { id, partyId: read.place.partyId, userId: body.userId, recordType: at.type, recordId: at.id, kind: 'SHOWN', state: 'SENT', threadId: read.threadId, messageId: read.messageId, approvalRequestId: read.approvalRequestId, createdById: context.actorId, createdAt: tools.now, updatedAt: tools.now }, select: { id: true } })
      tools.emit({ type: 'thread.designer_answered', subject: at.id, companyId: read.place.companyId, payload: { passId: id, kind: 'SHOWN', state: 'SENT', recordType: at.type, recordId: at.id, userId: body.userId, byId: context.actorId, partyId: read.place.partyId } })
    }
    tools.audit({ action: 'orders.designer.pass', recordType: at.type, recordId: at.id, companyId: read.place.companyId, after: { passId: id, kind: 'SHOWN', state: 'SENT', userId: body.userId } })
    return id
  })
  return readBack(caller, result)
}

/** The customer's message that IS its answer to this design, in this conversation (the settle names it; an answer from before does not). */
async function answerMessageOf(client: Client, requestId: string, at: Place): Promise<{ readonly id: string; readonly threadId: string } | null> {
  const settled = await client.auditLog.findFirst({ where: { action: SETTLE_ACTION, recordType: 'ApprovalRequest', recordId: requestId }, orderBy: { at: 'desc' }, select: { after: true } })
  const messageId = (settled?.after as { messageId?: unknown } | null)?.messageId
  if (typeof messageId !== 'string') return null
  return client.message.findFirst({ where: { id: messageId, audience: 'PARTNER', thread: { recordType: at.type, recordId: at.id } }, select: { id: true, threadId: true } })
}

/** The design this message answers with a change; null: it is no such answer. */
async function requestOfAnswer(client: Client, input: { readonly messageId: string; readonly partyId: string }): Promise<string | null> {
  const changes = await client.approvalRequest.findMany({ where: { partyId: input.partyId, kind: { in: ['ARTWORK', 'PROOF'] }, status: { in: ['REFUSED', 'APPROVED_WITH_CHANGES'] }, reversedAt: null }, orderBy: [{ answeredAt: 'desc' }, { id: 'desc' }], take: PASSES_MAX, select: { id: true } })
  if (changes.length === 0) return null
  const settled = await client.auditLog.findFirst({ where: { action: SETTLE_ACTION, recordType: 'ApprovalRequest', recordId: { in: changes.map((row) => row.id) }, after: { path: ['messageId'], equals: input.messageId } }, select: { recordId: true } })
  return settled?.recordId ?? null
}

/** The order made from a sent order, and the sent orders an order came from: a designer on one is on the other. */
async function linkedTo(client: Client, at: Place): Promise<{ recordType: string; recordId: string }[]> {
  if (at.type === 'SalesOrder') return (await client.portalOrderRequest.findMany({ where: { salesOrderId: at.id }, select: { id: true } })).map((row) => ({ recordType: 'PortalOrderRequest', recordId: row.id }))
  const made = (await client.portalOrderRequest.findUnique({ where: { id: at.id }, select: { salesOrderId: true } }))?.salesOrderId
  return made ? [{ recordType: 'SalesOrder', recordId: made }] : []
}

// ---- the finished design (../../approvals-out) ----------------------------------------------------------------------------------------------

/** A designer's finished design waits for the office's look, beside its note in the chat. */
export async function designWaits(tools: CommandTools, input: { readonly at: Place; readonly partyId: string; readonly companyId: string | null; readonly userId: string; readonly threadId: string; readonly noteId: string; /** Their word to the office beside it. */ readonly words?: string; readonly fileIds: readonly string[] }): Promise<string> {
  // A newer design of the same person takes the place of the one that waits.
  for (const row of await tools.tx.designerPass.findMany({ where: { recordType: input.at.type, recordId: input.at.id, userId: input.userId, kind: 'DESIGN', state: 'WAITS' }, select: PASS })) await moveIn(tools, row, input.companyId, input.userId, { state: 'TAKEN_BACK' })
  const id = newId()
  await tools.tx.designerPass.create({ data: { id, partyId: input.partyId, userId: input.userId, recordType: input.at.type, recordId: input.at.id, kind: 'DESIGN', state: 'WAITS', bodyText: input.words ?? '', attachmentFileIds: [...input.fileIds], threadId: input.threadId, messageId: input.noteId, createdById: input.userId, createdAt: tools.now, updatedAt: tools.now }, select: { id: true } })
  tools.emit({ type: 'thread.designer_waits', subject: input.at.id, companyId: input.companyId, payload: { passId: id, kind: 'DESIGN', recordType: input.at.type, recordId: input.at.id, userId: input.userId, partyId: input.partyId } })
  return id
}

/** A designer may put a newer version in the place of a file they handed over: that one is looked at, and that one goes to the customer. */
async function newestOf(client: Client, fileIds: readonly string[]): Promise<string[]> {
  const newest = await currentPictures(client, fileIds)
  return [...new Set(fileIds.map((id) => newest.get(id) ?? id))]
}

/**
 * What a designer handed to the office for this order and nobody sent on or declined yet: the files of the newest one, and the customer's language.
 * This is what the office looks at next, never the order's own picture, which may be the drawing the customer refused. Null: none waits.
 */
export async function handedOverDesign(client: Client, at: Place): Promise<{ readonly fileIds: string[]; readonly language: 'it' | 'en' } | null> {
  const row = await client.designerPass.findFirst({ where: { OR: [{ recordType: at.type, recordId: at.id }, ...(await linkedTo(client, at))], kind: 'DESIGN', state: 'WAITS' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { attachmentFileIds: true } })
  return row && row.attachmentFileIds.length > 0 ? { fileIds: await newestOf(client, row.attachmentFileIds), language: (await orderFactsOf(client, at)).language } : null
}

/** Of these orders and sent orders, the drawing a designer handed over last and the office has not sent on: what its card sends, not the order's own picture. */
export async function handedOverFiles(client: Client, recordIds: readonly string[]): Promise<Map<string, string>> {
  if (recordIds.length === 0) return new Map()
  const rows = await client.designerPass.findMany({ where: { kind: 'DESIGN', state: 'WAITS', recordId: { in: [...recordIds] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { recordId: true, attachmentFileIds: true } })
  const newest = await currentPictures(client, rows.flatMap((row) => row.attachmentFileIds.slice(0, 1)))
  return new Map(rows.flatMap((row) => (row.attachmentFileIds[0] ? [[row.recordId, newest.get(row.attachmentFileIds[0]) ?? row.attachmentFileIds[0]] as const] : [])))
}

/** The designs that went with these questions: when a press takes the questions back to ask again, they are what the new one takes the place of. */
export const designsGoneWith = async (client: Client, requestIds: readonly string[]): Promise<string[]> =>
  requestIds.length === 0 ? [] : (await client.designerPass.findMany({ where: { kind: 'DESIGN', state: 'SENT', approvalRequestId: { in: [...requestIds] } }, select: { id: true } })).map((row) => row.id)

/**
 * The office asked the customer to approve these files (`asked`) of this order. Of the designs that waited, only these are sent with it: one whose file
 * went, an older one of the same designer, one this same press took back from the customer (`takenBack`), and one that names no file. Every other
 * goes on waiting: another designer's, and one handed over between the look and the press. Answers whose they were, and their files (newest first).
 */
export async function designSent(tools: CommandTools, at: Place, requestId: string, byId: string, asked: readonly string[], takenBack: readonly string[] = []): Promise<{ designers: string[]; files: string[] }> {
  const designers: string[] = []
  const linked = await linkedTo(tools.tx, at)
  const files: string[] = []
  const wentOf = new Set<string>()
  for (const row of await tools.tx.designerPass.findMany({ where: { OR: [{ recordType: at.type, recordId: at.id }, ...linked], kind: 'DESIGN', state: 'WAITS' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: PASS })) {
    // The newest first: once a design of this person went, the ones they handed over before it are over too. A newer version of its file is the same design.
    const own = [...new Set([...row.attachmentFileIds, ...(await newestOf(tools.tx, row.attachmentFileIds))])]
    if (own.some((id) => asked.includes(id))) wentOf.add(row.userId)
    else if (!wentOf.has(row.userId) && !takenBack.includes(row.id) && row.attachmentFileIds.length > 0) continue
    const moved = await tools.tx.designerPass.updateMany({ where: { id: row.id, version: row.version }, data: { state: 'SENT', approvalRequestId: requestId, movedById: byId, movedAt: tools.now, version: { increment: 1 }, updatedAt: tools.now } })
    if (moved.count === 0) continue
    designers.push(row.userId)
    files.push(...own)
    tools.emit({ type: 'thread.designer_answered', subject: row.recordId, payload: { passId: row.id, kind: 'DESIGN', state: 'SENT', recordType: row.recordType, recordId: row.recordId, userId: row.userId, byId, partyId: row.partyId } })
  }
  return { designers, files }
}

/** A design a designer made went to the customer: one line in the order's chat says who sent it (the office, or a designer it lets write), and who follows the order is told; `told`: heard it another way. */
export async function designGone(tools: CommandTools, at: Place, byId: string, told: readonly string[] = []): Promise<void> {
  const { thread } = await ensureThread(tools, at, null)
  if (thread.status !== 'OPEN') return
  const name = (await tools.tx.user.findUnique({ where: { id: byId }, select: { displayName: true } }))?.displayName ?? ''
  await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: designSentLine(name), alreadyTold: [byId, ...told] })
}

/** The ask was taken back before the customer answered: the design that went with it waits for the office again. */
export async function designWithdrawn(tools: CommandTools, requestId: string, byId: string | null): Promise<void> {
  if (byId === null) return
  for (const row of await tools.tx.designerPass.findMany({ where: { kind: 'DESIGN', state: 'SENT', approvalRequestId: requestId }, select: { id: true, version: true } })) {
    await tools.tx.designerPass.updateMany({ where: { id: row.id, version: row.version }, data: { state: 'WAITS', approvalRequestId: null, movedById: byId, movedAt: tools.now, version: { increment: 1 }, updatedAt: tools.now } })
  }
}

export interface WaitingDesign {
  readonly passId: string
  readonly version: number
  /** Since when the office has it. */
  readonly since: string
}

/** The designs of this person that wait for the office, by their order or sent order: "waits for the office", "take it back". */
export async function waitingDesigns(client: Client, userId: string, recordIds: readonly string[]): Promise<Map<string, WaitingDesign>> {
  if (recordIds.length === 0) return new Map()
  const rows = await client.designerPass.findMany({ where: { userId, kind: 'DESIGN', state: 'WAITS', recordId: { in: [...recordIds] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, version: true, recordId: true, createdAt: true } })
  return new Map(rows.map((row) => [row.recordId, { passId: row.id, version: row.version, since: toUtcIso(row.createdAt) }]))
}

/** Of these approvals, the ones whose change the office passed on to this designer. */
export async function passedChanges(client: Client, userId: string, requestIds: readonly string[]): Promise<Set<string>> {
  if (requestIds.length === 0) return new Set()
  const rows = await client.designerPass.findMany({ where: { userId, kind: 'SHOWN', state: 'SENT', approvalRequestId: { in: [...requestIds] } }, select: { approvalRequestId: true } })
  return new Set(rows.map((row) => row.approvalRequestId!))
}

export interface PassedWord {
  readonly by: string | null
  readonly at: string
  readonly words: string
}

/**
 * The newest word of the customer the office passed on to this designer on each of these orders or sent orders, and who passed it on: a message (theirs to
 * read, that one alone), or the change asked on a design. What the desk's card says over the work.
 */
export async function passedWords(client: Client, userId: string, recordIds: readonly string[]): Promise<Map<string, PassedWord>> {
  if (recordIds.length === 0) return new Map()
  const rows = await client.designerPass.findMany({ where: { userId, kind: 'SHOWN', state: 'SENT', recordId: { in: [...recordIds] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1000, select: { recordId: true, messageId: true, approvalRequestId: true, createdById: true, createdAt: true } })
  if (rows.length === 0) return new Map()
  const idsOf = (values: readonly (string | null)[]) => [...new Set(values.filter((id): id is string => id !== null))]
  const [messages, changes, people] = await Promise.all([
    client.message.findMany({ where: { id: { in: idsOf(rows.map((row) => row.messageId)) } }, select: { id: true, bodyText: true } }),
    client.approvalRequest.findMany({ where: { id: { in: idsOf(rows.map((row) => row.approvalRequestId)) } }, select: { id: true, answer: true, reversedAt: true } }),
    client.user.findMany({ where: { id: { in: idsOf(rows.map((row) => row.createdById)) } }, select: { id: true, displayName: true } }),
  ])
  const said = new Map(messages.map((message) => [message.id, message.bodyText.trim()]))
  const asked = new Map(changes.map((change) => [change.id, change.answer?.trim() ?? '']))
  const names = new Map(people.map((person) => [person.id, person.displayName]))
  const back = new Set(changes.flatMap((change) => (change.reversedAt === null ? [] : [change.id])))
  const out = new Map<string, PassedWord>()
  const none = new Set<string>()
  for (const row of rows) {
    // The newest word was an answer that the office took back: it counts no more, and an older one does not come up in its place.
    if (row.approvalRequestId && back.has(row.approvalRequestId) && !out.has(row.recordId)) none.add(row.recordId)
    if (none.has(row.recordId)) continue
    // The change's own words before the message that carries them; a picture alone has none.
    const words = (row.approvalRequestId ? asked.get(row.approvalRequestId) : '') || (row.messageId ? said.get(row.messageId) : '') || ''
    if (words && !out.has(row.recordId)) out.set(row.recordId, { by: row.createdById ? (names.get(row.createdById) ?? null) : null, at: toUtcIso(row.createdAt), words })
  }
  return out
}

/** The design the office did not send, by its order or sent order: who said so, and why. Only while no newer design of this person went to the office. */
export async function sentBack(client: Client, userId: string, recordIds: readonly string[]): Promise<Map<string, { readonly by: string | null; readonly at: string; readonly words: string | null }>> {
  if (recordIds.length === 0) return new Map()
  const rows = await client.designerPass.findMany({ where: { userId, kind: 'DESIGN', recordId: { in: [...recordIds] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1000, select: { recordId: true, state: true, movedById: true, movedAt: true, movedWords: true } })
  const newest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) if (!newest.has(row.recordId)) newest.set(row.recordId, row)
  const back = [...newest.values()].filter((row) => row.state === 'DECLINED' && row.movedAt !== null)
  if (back.length === 0) return new Map()
  const people = await client.user.findMany({ where: { id: { in: [...new Set(back.flatMap((row) => (row.movedById ? [row.movedById] : [])))] } }, select: { id: true, displayName: true } })
  const names = new Map(people.map((person) => [person.id, person.displayName]))
  return new Map(back.map((row) => [row.recordId, { by: row.movedById ? (names.get(row.movedById) ?? null) : null, at: toUtcIso(row.movedAt!), words: row.movedWords }]))
}

/** Of these messages the customer reads, the ones the office sent for a designer ("from our designer"); read in the tenant's scope. */
export async function sentForDesigner(client: Client, at: { readonly type: string; readonly id: string }, messageIds: readonly string[]): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set()
  const rows = await client.designerPass.findMany({ where: { recordType: at.type, recordId: at.id, kind: 'MESSAGE', state: 'SENT', sentMessageId: { in: [...messageIds] } }, select: { sentMessageId: true } })
  return new Set(rows.map((row) => row.sentMessageId!))
}

