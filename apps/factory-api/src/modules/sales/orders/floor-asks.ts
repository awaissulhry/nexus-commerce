import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { ConflictError, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue' // owr-s3-asks
import { openPiecePicturesOf, pictureViews } from '../../production/baskets/pictures'
import { askTo, FLOOR_ASK_CODES, isFloorAskCode, type FloorAskCode } from '@nexus/factory-domain/production/baskets/signals'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { postFactoryMessage } from '../../../platform/threads/factory-message'
import { answerCall } from '../../production/calls/answer'
import { ASK_ANSWERED } from '../../production/calls/asks'
import { designersOfCompany, designersOn } from '../../production/calls/designer-asks'
import { customersDesigners } from './designer'
import { mayOnThread, readsCustomerWords, wallScopeOf, type WallScope } from '../../../platform/threads/records' // owr-s3-asks
import { onlyOffice } from '../../../platform/threads/designer-wall'
import { openTaskInCommand } from '../../../platform/portal/tasks/store' // owr-s3-asks
import { floorAskKey } from './ask-sources' // owr-s3-asks
import { mayOn, officeContextOf } from './access'
import { officeOrder } from './moves'
import { seesOnlyWhileOn } from './on-the-order'
import type { OrderRow } from './store'
import type { floorAskView } from './walk-gaps-contract'
import type { z } from 'zod'
// owr-s2-9c (web B's ask 08:58): the ask's piece picture — the order read's line picture rule (B-SA-035), read once per distinct line.
import { linePictureFiles, linePictureKey, smallAddresses, type LinePictureFile } from '../../product/images/small-pictures'
// owr-s5-38 (S2's yes 2026-12-02; P rec.js:463 `<b class="mono nw">${a.basket}</b> asks the …`): the basket by its NAME, as the floor says it.
import { basketNameOfCode } from '../../production/baskets/name'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * owr-s2-9 G1 (walk 88; prototype fplus.js:176-180 askCustBtns / fansModal, 235-238 faskCust / faskAnswer; LF2/plan/PL-walks.md § B):
 * a worker's question passed to the customer, on the order page's Production › Problems & holds.
 *
 *   GET  /sales/orders/:orderId/floor-asks                        the order's OPEN floor asks (help calls of the five ask codes on its
 *                                                                 baskets or work orders), oldest first; the order's wall first;
 *                                                                 `noDesigner`: a question to the designer that no designer sees, with
 *                                                                 whom this reader may give the order to
 *   POST …/floor-asks/:callId/ask-customer                        "Ask the customer": ONE command — the call marked asked of the customer
 *                                                                 (BASE's HelpCall.customerAskedAt / customerAskedById: once, an open call,
 *                                                                 an active office person: its guard) and ONE factory message in the
 *                                                                 customer's ORDER chat (S1's postFactoryMessage: no author, no name —
 *                                                                 "The factory" —; the text names the product, colour and size, never a
 *                                                                 worker, a basket number or who asked)
 *                                                                 owr-s3-asks (N14 item 3): and ONE request in the portal's list (it
 *                                                                 waits for the customer: "Answer our question about your order 12", its
 *                                                                 door opens the chat at this message); the customer's reply closes it
 *                                                                 (./asks-follow.ts) and is read beside the question (`customerReply`)
 *   POST …/floor-asks/:callId/customer-answer { answer }          "Give the answer to the floor": S5's own SOLVED step (calls/answer.ts
 *                                                                 answerCall, resolution ANSWERED, the words the worker reads "An answer
 *                                                                 for you"); only an ask WITH_CUSTOMER
 *
 * Who: the order's wall (orders.view over its company and customer, or orders.view.own while on it: on-the-order.ts) for every route;
 * the two steps for sales (orders.manage over the order) or the designer on the order (orders.view.own, on it) — the prototype's
 * maySell() || isDesigner(); the answer also needs S5's right (production.calls.answer: answerCall's own check). The calls of THIS
 * order only (its baskets' or work orders' lines name it), of its customer only. The designer's wall: the question to the customer and
 * the customer's reply are the office's — a factory designer asks and reads them only where the office lets them write to the customer;
 * giving the answer to the floor stays theirs.
 * S5 (owner of the calls module) was asked in LF2/shared-asks.md 2026-11-29 23:10; no answer: S2 builds here and calls S5's exports.
 */

type Reader = FactoryClient | CommandTx
type FloorAskView = z.infer<typeof floorAskView>

const CALL_COLUMNS = {
  id: true,
  status: true,
  sentAt: true,
  customerAskedAt: true,
  // owr-s5-15 (S2's yes, shared-asks 15:20): who the worker picked; null = by the ask's code.
  askTo: true,
  type: { select: { code: true } },
  bundle: { select: { code: true, workOrderSize: { select: { size: true, salesOrderLine: { select: { id: true, orderId: true, styleId: true, colourwayId: true, style: { select: { code: true, name: true } }, colourway: { select: { name: true } } } } } } } },
} as const satisfies Prisma.HelpCallSelect
type CallRow = Prisma.HelpCallGetPayload<{ select: typeof CALL_COLUMNS }>

/** The help calls of this order: on one of its baskets, or on one of its work orders (no basket), of its customer. */
const ofOrder = (order: Pick<OrderRow, 'id' | 'partyId'>): Prisma.HelpCallWhereInput => ({
  OR: [
    { bundle: { is: { workOrderSize: { salesOrderLine: { is: { orderId: order.id } } } } } },
    { bundleId: null, workOrder: { is: { partyId: order.partyId, sizes: { some: { salesOrderLine: { is: { orderId: order.id } } } } } } },
  ],
})

/** The open floor asks of the order (or one of them). */
async function readAsks(db: Reader, order: Pick<OrderRow, 'id' | 'partyId'>, callId?: string): Promise<CallRow[]> {
  return db.helpCall.findMany({
    where: { AND: [{ status: { in: [...OPEN_CALL_STATUSES] }, type: { code: { in: [...FLOOR_ASK_CODES] } } }, ofOrder(order), ...(callId ? [{ id: callId }] : [])] },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    select: CALL_COLUMNS,
  })
}

/** Sales (orders.manage over the order) or the designer on it (it passed the order's wall with orders.view.own alone) gives the floor its answer. */
export const mayRelay = (context: OfficeContext, order: Pick<OrderRow, 'companyId' | 'partyId'>): boolean => mayOn(context, ORDERS_MANAGE, order) || seesOnlyWhileOn(context, order)

/** Where the order's conversation stands for the designer's wall (its contacts with it). */
export const orderWords = (db: Reader, order: Pick<OrderRow, 'id' | 'companyId' | 'partyId'>): Promise<WallScope> => wallScopeOf(db, { recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, siteId: null, partyId: order.partyId })

/** Who passes a question to the customer: who may relay, and whose words reach the customer (never a designer without the office's yes; the Design desk reads it too). */
export const mayAskCustomer = (context: OfficeContext, order: Pick<OrderRow, 'companyId' | 'partyId'>, scope: WallScope): boolean => mayRelay(context, order) && readsCustomerWords(actorOf(context), 'SalesOrder', scope)

/** What the ask is about in words: the product's code and name, its colour, its size (never the basket's number). */
function aboutOf(row: CallRow): string | null {
  const cell = row.bundle?.workOrderSize
  const line = cell?.salesOrderLine
  if (!line) return null
  return [`${line.style.code} ${line.style.name}`.trim(), line.colourway.name, sizeShown(cell?.size) ?? null].filter((part): part is string => !!part && part.trim() !== '').join(' · ')
}

type AskPicture = NonNullable<FloorAskView['picture']>

/**
 * owr-s2-9c: the piece picture of each ask (its basket's line: style × colour), as the order read's `lines[].picture` — the colourway's
 * own, else the style's main, only with files.read over the file's company (linePictureFiles); the small preview's address presigned
 * after the read (smallAddresses, one per distinct file). An ask on the work order (no basket) has none.
 */
async function picturesOf(caller: CommandCaller, context: OfficeContext, rows: readonly CallRow[]): Promise<Map<string, AskPicture>> {
  const lines = rows.flatMap((row) => {
    const line = row.bundle?.workOrderSize?.salesOrderLine
    return line ? [{ styleId: line.styleId, colourwayId: line.colourwayId }] : []
  })
  if (lines.length === 0) return new Map()
  // The picture its basket shows comes first: the design of the line (production/baskets/pictures.ts), one the reader may open.
  const { files, own } = await caller.withClient(async (db) => ({
    files: await linePictureFiles(db, actorOf(context), lines),
    own: await openPiecePicturesOf(db, actorOf(context), rows.flatMap((row) => (row.bundle?.workOrderSize?.salesOrderLine ? [row.bundle.workOrderSize.salesOrderLine.id] : []))),
  }))
  if (files.size + own.size === 0) return new Map()
  const designs = await pictureViews(caller, own)
  const addresses = await smallAddresses(caller, [...new Map([...files.values()].map((file: LinePictureFile) => [file.id, file])).values()])
  const out = new Map<string, AskPicture>()
  for (const row of rows) {
    const line = row.bundle?.workOrderSize?.salesOrderLine
    const design = line ? designs.get(line.id) : undefined
    if (design) {
      out.set(row.id, { fileId: design.fileId, contentType: design.contentType, small: { url: design.src, expiresAt: design.expiresAt } })
      continue
    }
    const file = line ? files.get(linePictureKey({ styleId: line.styleId, colourwayId: line.colourwayId })) : undefined
    if (file) out.set(row.id, { fileId: file.id, contentType: file.contentType, small: addresses.get(file.id) ?? null })
  }
  return out
}

type CustomerReply = NonNullable<FloorAskView['customerReply']>

/**
 * owr-s3-asks (N14 item 3): the customer's reply to each question passed to it (the call's history names the message: ./asks-follow.ts) —
 * for who passes questions and reads the order's conversation.
 */
async function repliesOf(db: Reader, context: OfficeContext, order: Pick<OrderRow, 'id' | 'companyId' | 'partyId'>, rows: readonly CallRow[]): Promise<Map<string, CustomerReply>> {
  const asked = rows.filter((row) => row.customerAskedAt !== null).map((row) => row.id)
  if (asked.length === 0) return new Map()
  const scope = await orderWords(db, order)
  if (!mayAskCustomer(context, order, scope) || !mayOnThread(actorOf(context), THREADS_READ, 'SalesOrder', scope)) return new Map()
  const rowsOf = await db.auditLog.findMany({ where: { action: 'orders.floorAsk.customerReplied', recordType: 'HelpCall', recordId: { in: asked } }, select: { recordId: true, after: true }, orderBy: { at: 'asc' } })
  const messageOf = new Map(rowsOf.flatMap((row) => { const id = (row.after as { replyMessageId?: unknown } | null)?.replyMessageId; return typeof id === 'string' && row.recordId ? [[row.recordId, id] as const] : [] }))
  const messages = await db.message.findMany({ where: { id: { in: [...messageOf.values()] }, partyId: order.partyId, direction: 'INBOUND', audience: 'PARTNER', held: false }, select: { id: true, bodyText: true, at: true } })
  return new Map([...messageOf].flatMap(([callId, id]) => { const found = messages.find((row) => row.id === id); return found ? [[callId, { messageId: found.id, text: found.bodyText.slice(0, 2000), at: toUtcIso(found.at) }] as const] : [] }))
}

/** At most this many designers are offered beside a question nobody hears. */
const GIVE_TO_MAX = 3

/**
 * No designer is on the order, so none of them sees its questions (calls/designer-asks.ts): whom this reader may put on it — the
 * customer's own designer when it has one, else the company's designers by name; null: a designer is on it.
 */
async function noDesignerOf(db: Reader, context: OfficeContext, order: Pick<OrderRow, 'id' | 'companyId' | 'partyId'>, now: Date): Promise<NoDesigner> {
  if ((await designersOn(db, [order], now)).has(order.id)) return null
  if (!mayOn(context, ORDERS_MANAGE, order)) return { giveTo: [] }
  const all = await designersOfCompany(db, order.companyId, now)
  const own = (await customersDesigners(db, [order.partyId])).get(order.partyId)
  const theirs = all.filter((person) => person.id === own)
  return { giveTo: (theirs.length > 0 ? theirs : all).slice(0, GIVE_TO_MAX) }
}
type NoDesigner = { readonly giveTo: readonly { readonly id: string; readonly name: string }[] } | null

function viewOf(row: CallRow, may: { readonly ask: boolean; readonly answer: boolean }, picture: AskPicture | null = null, customerReply: CustomerReply | null = null, noDesigner: NoDesigner = null): FloorAskView {
  const code = row.type.code as FloorAskCode
  const withCustomer = row.customerAskedAt !== null
  return {
    callId: row.id,
    typeCode: code,
    to: askTo(code, row.askTo) ?? 'TEAM_LEADER',
    since: toUtcIso(row.sentAt),
    state: withCustomer ? 'WITH_CUSTOMER' : row.status === 'ON_THE_WAY' ? 'TAKEN' : 'ASKED',
    // owr-s5-38: the basket's NAME ("B-0001J2", ./production/baskets/name basketNameOfCode), never its card code "BN-…" (display only).
    basketCode: row.bundle ? basketNameOfCode(row.bundle.code) : null,
    about: aboutOf(row),
    customerAskedAt: row.customerAskedAt ? toUtcIso(row.customerAskedAt) : null,
    may: { askCustomer: may.ask && !withCustomer, giveAnswer: may.answer && withCustomer },
    picture, // owr-s2-9c
    customerReply, // owr-s3-asks
    noDesigner: noDesigner && askTo(code, row.askTo) === 'DESIGNER' && row.status !== 'ON_THE_WAY' && !withCustomer ? { giveTo: [...noDesigner.giveTo] } : null,
  }
}

/** GET /sales/orders/:orderId/floor-asks */
export async function orderFloorAsks(caller: CommandCaller, orderId: string): Promise<{ asks: FloorAskView[] }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId)
  const may = { answer: mayRelay(context, order), ask: mayAskCustomer(context, order, await caller.withClient((db) => orderWords(db, order))) }
  const rows = (await caller.withClient((db) => readAsks(db, order))).filter((row) => isFloorAskCode(row.type.code))
  const pictures = await picturesOf(caller, context, rows) // owr-s2-9c
  const replies = await caller.withClient((db) => repliesOf(db, context, order, rows)) // owr-s3-asks
  const noDesigner = rows.some((row) => askTo(row.type.code, row.askTo) === 'DESIGNER') ? await caller.withClient((db) => noDesignerOf(db, context, order, serverClock.now())) : null
  return { asks: rows.map((row) => viewOf(row, may, pictures.get(row.id) ?? null, replies.get(row.id) ?? null, noDesigner)) }
}

/** The question the customer reads, in its language: about what, which ask (never who asked, a worker or a basket number). */
const ASK_WORDS: Readonly<Record<FloorAskCode, { readonly en: string; readonly it: string }>> = Object.freeze({
  ASK_LOGO: { en: 'the logo is missing', it: 'manca il logo' },
  ASK_PATCH: { en: 'the patch is missing', it: 'manca la toppa' },
  ASK_TO_PATCH: { en: 'it goes to the patch team', it: 'va al reparto toppe' },
  ASK_UNCLEAR: { en: 'the design is not clear', it: 'il disegno non è chiaro' },
  ASK_OTHER: { en: 'we have a question', it: 'abbiamo una domanda' },
})

export function customerQuestionOf(code: FloorAskCode, about: string | null, language: string | null): string {
  const what = ASK_WORDS[code]
  if (language === 'it') return about ? `Una domanda dalla fabbrica su ${about}: ${what.it}. Rispondete qui, per favore.` : `Una domanda dalla fabbrica: ${what.it}. Rispondete qui, per favore.`
  return about ? `A question from the factory about ${about}: ${what.en}. Please answer here.` : `A question from the factory: ${what.en}. Please answer here.`
}

/** The order (its wall), the person's right for the two steps, and the open ask of this order. */
async function stepOf(caller: CommandCaller, orderId: string, callId: string): Promise<{ context: OfficeContext; order: OrderRow; row: CallRow }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId)
  if (!mayRelay(context, order)) throw new ForbiddenError('Sales or the designer on this order passes a question to the customer.', 'Una domanda la passa al cliente chi vende, o il designer di questo ordine.')
  const rows = isUuid(callId) ? await caller.withClient((db) => readAsks(db, order, callId)) : []
  const row = rows[0]
  if (!row || !isFloorAskCode(row.type.code)) throw new NotFoundError('Ask not found.')
  return { context, order, row }
}

/** POST /sales/orders/:orderId/floor-asks/:callId/ask-customer (see the file's head). */
export async function askCustomer(caller: CommandCaller, orderId: string, callId: string, idempotencyKey?: string): Promise<{ ask: FloorAskView; messageId: string }> {
  const { context, order, row } = await stepOf(caller, orderId, callId)
  if (!mayAskCustomer(context, order, await caller.withClient((db) => orderWords(db, order)))) throw onlyOffice('ONLY_OFFICE_ASKS')
  if (row.customerAskedAt !== null) throw new InvalidStateError('The customer was asked already: give its answer to the floor when it comes.', 'Il cliente è già stato interpellato: quando risponde, di’ la sua risposta al reparto.')
  const party = await caller.withClient((db) => db.party.findUnique({ where: { id: order.partyId }, select: { language: true } }))
  const bodyText = customerQuestionOf(row.type.code as FloorAskCode, aboutOf(row), party?.language ?? null)
  const { result } = await command(caller, { name: 'orders.floorAsk.askCustomer', idempotencyKey, input: { orderId: order.id, callId: row.id } }, async (tools) => {
    const done = await tools.tx.helpCall.updateMany({ where: { id: row.id, customerAskedAt: null, status: { in: [...OPEN_CALL_STATUSES] } }, data: { customerAskedAt: tools.now, customerAskedById: context.actorId, version: { increment: 1 }, updatedAt: tools.now } })
    if (done.count === 0) throw new ConflictError('This ask changed since you read it. Read it again.', 'Questa domanda è cambiata nel frattempo: rileggila.')
    // ONE factory message in the customer's chat of the order: no author, no name ("The factory"); actorId only in its audit row.
    const posted = await postFactoryMessage(tools, { record: { type: 'SalesOrder', id: order.id }, bodyText, actorId: context.actorId })
    // owr-s3-asks (N14 item 3): a request that waits for the customer (asked as "the factory": no name), done by its reply.
    await openTaskInCommand(tools, { companyId: order.companyId, partyId: order.partyId, kind: 'ANSWER_MESSAGE', record: { type: 'SalesOrder', id: order.id, label: order.number }, sourceKey: floorAskKey(row.id, posted.messageId), dueAt: null, askedBy: null })
    tools.audit({ action: 'orders.floorAsk.askCustomer', recordType: 'HelpCall', recordId: row.id, companyId: order.companyId, before: { customerAskedAt: null }, after: { customerAskedAt: tools.now.toISOString(), orderId: order.id, messageId: posted.messageId } })
    return posted.messageId
  })
  const fresh = await caller.withClient((db) => readAsks(db, order, row.id))
  const asked = fresh[0] ?? { ...row, customerAskedAt: new Date() }
  return { ask: viewOf(asked, { ask: true, answer: true }, (await picturesOf(caller, context, [asked])).get(asked.id) ?? null), messageId: result }
}

/** POST /sales/orders/:orderId/floor-asks/:callId/customer-answer { answer } (see the file's head). */
export async function customerAnswer(caller: CommandCaller, orderId: string, callId: string, body: { readonly answer: string }, idempotencyKey?: string): Promise<{ callId: string; done: true }> {
  const { row } = await stepOf(caller, orderId, callId)
  if (row.customerAskedAt === null) throw new InvalidStateError('Ask the customer first: the answer to the floor is the customer\'s.', 'Prima chiedi al cliente: al reparto va la sua risposta.')
  // S5's own SOLVED step: the words the worker reads ("An answer for you"); its right and brand wall are answerCall's.
  await answerCall(caller, row.id, 'SOLVED', { resolutionCode: ASK_ANSWERED, resolutionNote: body.answer.trim() }, idempotencyKey)
  return { callId: row.id, done: true }
}
