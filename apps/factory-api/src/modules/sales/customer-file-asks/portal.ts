import type { FastifyInstance, FastifyRequest } from 'fastify'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { saidAlways, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { FILE_ASK_ACCEPT_ACTION, FILE_ASK_ACTION, FILE_ASK_AGAIN_ACTION, FILE_ASK_WITHDRAW_ACTION } from '@nexus/factory-domain/sales/order-log/faces' // owr-s2-9b: + accept, again
import { contentWalledFor } from '../../../platform/files/content-wall'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { writeQuietLineAfter } from '../../../platform/threads/quiet-lines'
import { quietText } from '@nexus/factory-domain/threads/quiet-lines'
import { partnerOrder, portalReader, type PortalReader } from '../portal-orders/access'
import type { FileAskRecord, PortalFileAskView } from './contract'
import { ASK_NOT_FOUND, earlierWhysOf, LISTED_WHERE, PORTAL_ASK_COLUMNS, portalIdsOf, portalViewOf, stateOf, type PortalAskRow } from './views'
import { portalDay } from '../../../platform/portal/clock'

/**
 * owr-s2-2 P10 (R5 P10; prototype files.js:52-55, 78-79, 90): "Ask the factory for a file…" in the portal — on one of the customer's
 * OWN orders (a confirmed order, or a Draft / Sent order):
 *
 *   POST /portal/sales-orders/:orderId/file-asks        ask (which file, due day) on a confirmed order still going
 *   POST /portal/order-requests/:requestId/file-asks    ask on a Draft or Sent order
 *   GET  the same two paths                             the record's asks: OPEN and ARRIVED, oldest first, and whether the person may ask
 *   POST /portal/file-asks/:askId/withdraw              "Cancel this ask": an OPEN ask of the customer's own, at the version read
 *
 * Walls: the record is read in the PARTNER scope first (row-level security by party; another customer's order, or an order of another
 * company, is "Order not found." — the words of an unknown id); the ask is written in the partner scope (its role inserts and withdraws
 * only, BASE's guard the last word: the order's party and company, an active portal person of the party). Asking and withdrawing need
 * portal.upload over the order (the person who may add files), never in an office preview. The answer's file is named only when the
 * portal may open it (the content wall); who in the office answered is never read. No office series anywhere. ONE command each, with an
 * audit row on the ask and one on its order (the ONE log, faces.ts ALLOW-list: both doors read "File asked" / "File ask cancelled").
 */

const CLOSED_ORDERS: ReadonlySet<string> = new Set(['CLOSED', 'CANCELLED'])
const OPEN_REQUESTS: ReadonlySet<string> = new Set(['DRAFT', 'SENT'])

export const PAST_DUE_WORDS = saidAlways('The due day is in the past. Pick today or a later day.', 'Questo giorno è passato. Scegliete oggi o un giorno dopo.')
export const ORDER_CLOSED_WORDS = saidAlways('This order is closed: it takes no more files.', 'Questo ordine è chiuso: non prende più file.')
export const REQUEST_CLOSED_WORDS = saidAlways('This order is no longer a draft or sent: ask on the confirmed order.', 'Questo ordine non è più una bozza e non aspetta più: chiedete sull’ordine confermato.')

interface AskRecord {
  readonly recordType: FileAskRecord
  readonly recordId: string
  readonly companyId: string
  readonly partyId: string
  /** Whether the record still takes asks (an order still going; a Draft or Sent order). */
  readonly open: boolean
  readonly closedWords: string
}

const asDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`)

/** The confirmed order of the party (partner read first: else 404). */
async function orderRecord(request: FastifyRequest, reader: PortalReader, orderId: string): Promise<AskRecord> {
  const order = await partnerOrder(request, reader, orderId)
  return { recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, partyId: order.partyId, open: !CLOSED_ORDERS.has(order.status), closedWords: ORDER_CLOSED_WORDS }
}

/** The Draft or Sent order of the party in the portal's company (partner read first: else 404). */
async function requestRecord(request: FastifyRequest, reader: PortalReader, requestId: string): Promise<AskRecord> {
  const row = isUuid(requestId) ? await request.withClient((client) => client.portalOrderRequest.findFirst({ where: { id: requestId, companyId: reader.session.company.id }, select: { id: true, companyId: true, partyId: true, status: true } })) : null
  if (!row) throw new NotFoundError('Order not found.', 'L’ordine non si trova.')
  return { recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, partyId: row.partyId, open: OPEN_REQUESTS.has(row.status), closedWords: REQUEST_CLOSED_WORDS }
}

/** May this person ask and withdraw on the record (portal.upload over it, never a preview). */
const mayAskOn = (reader: PortalReader, record: Pick<AskRecord, 'companyId' | 'partyId'>): boolean => !reader.session.preview && can(reader.actor, PORTAL_UPLOAD, { companyId: record.companyId, partyId: record.partyId })

/** The portal views of these rows of the party (names and files read in the tenant's scope, this party's only). */
export async function portalViewsOf(request: FastifyRequest, reader: PortalReader, rows: readonly PortalAskRow[], record: Pick<AskRecord, 'companyId' | 'partyId'>, now: Date): Promise<PortalFileAskView[]> {
  if (rows.length === 0) return []
  const partyId = reader.session.partyId
  const ids = portalIdsOf(rows)
  // The answered files the portal may open: shared with the party (its partner read), then the content wall.
  const shared = ids.files.length > 0 ? await request.withClient((client) => client.storedFile.findMany({ where: { id: { in: ids.files }, status: 'AVAILABLE', visibility: { has: 'PARTNER' }, ...(reader.seesPrices ? {} : { priced: false }) }, select: { id: true, originalName: true } })) : []
  // owr-s2-9b: the why of each later round's round before (the party's own rows: the partner read).
  const whys = await request.withClient((client) => earlierWhysOf(client, rows))
  const { people, walled } = await reader.inTenant(async (client) => ({
    people: await client.user.findMany({ where: { id: { in: ids.people } }, select: { id: true, displayName: true, audience: true, partyId: true } }),
    walled: shared.length > 0 ? await contentWalledFor(client, partyId, shared.map((file) => file.id)) : new Set<string>(),
  }))
  const facts = {
    readerId: reader.session.userId,
    partyId,
    people: new Map(people.map((person) => [person.id, person])),
    files: new Map(shared.filter((file) => !walled.has(file.id)).map((file) => [file.id, file.originalName])),
    mayWithdraw: mayAskOn(reader, record),
    whys,
    today: await portalDay(request, now),
  }
  return rows.map((row) => portalViewOf(row, facts))
}

/** The record's listed asks (partner read: the party's own rows) and whether the person may ask. */
async function listOf(request: FastifyRequest, reader: PortalReader, record: AskRecord, now: Date) {
  const rows = await request.withClient((client) => client.customerFileAsk.findMany({ where: LISTED_WHERE(record), select: PORTAL_ASK_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }))
  return { asks: await portalViewsOf(request, reader, rows, record, now), may: { ask: record.open && mayAskOn(reader, record) } }
}

/** GET /portal/sales-orders/:orderId/file-asks */
export async function asksOfOrder(app: FastifyInstance, request: FastifyRequest, orderId: string) {
  const reader = portalReader(app, request)
  return listOf(request, reader, await orderRecord(request, reader, orderId), appClock(app).now())
}

/** GET /portal/order-requests/:requestId/file-asks */
export async function asksOfRequest(app: FastifyInstance, request: FastifyRequest, requestId: string) {
  const reader = portalReader(app, request)
  return listOf(request, reader, await requestRecord(request, reader, requestId), appClock(app).now())
}

/** POST /portal/sales-orders/:orderId/file-asks */
export async function askOnOrder(app: FastifyInstance, request: FastifyRequest, orderId: string, body: AskBody, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  return ask(app, request, reader, await orderRecord(request, reader, orderId), body, idempotencyKey)
}

/** POST /portal/order-requests/:requestId/file-asks */
export async function askOnRequest(app: FastifyInstance, request: FastifyRequest, requestId: string, body: AskBody, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  return ask(app, request, reader, await requestRecord(request, reader, requestId), body, idempotencyKey)
}

interface AskBody {
  readonly what: string
  readonly dueOn?: string | null | undefined
}

/** The ask itself: ONE command in the partner scope (the guard checks the order's party and company and the asker). */
async function ask(app: FastifyInstance, request: FastifyRequest, reader: PortalReader, record: AskRecord, body: AskBody, idempotencyKey: string | undefined): Promise<{ ask: PortalFileAskView }> {
  if (reader.session.preview) throw new ForbiddenError('A preview reads only.', 'Questa è solo un’anteprima: qui non si cambia niente.')
  if (!mayAskOn(reader, record)) throw new ForbiddenError('You may not ask for files on this order.', 'Il vostro accesso non vi permette di chiedere file per questo ordine: chiedete al vostro amministratore.')
  if (!record.open) throw new InvalidStateError(record.closedWords)
  const now = appClock(app).now()
  const dueOn = body.dueOn ?? null
  if (dueOn !== null && dueOn < (await portalDay(request, now))) throw new ValidationError(PAST_DUE_WORDS, [{ path: 'body/dueOn', message: PAST_DUE_WORDS }])
  const id = newId()
  await commandOn(app, request, { name: 'portal.customerFileAsk.ask', idempotencyKey, input: { recordType: record.recordType, recordId: record.recordId, what: body.what, dueOn } }, async (tools) => {
    await tools.tx.customerFileAsk.create({
      data: { id, companyId: record.companyId, partyId: record.partyId, recordType: record.recordType, recordId: record.recordId, what: body.what, dueOn: dueOn === null ? null : asDay(dueOn), askedById: reader.session.userId, createdAt: tools.now, updatedAt: tools.now },
      select: { id: true },
    })
    tools.audit({ action: 'portal.customerFileAsk.ask', recordType: 'CustomerFileAsk', recordId: id, companyId: record.companyId, after: { recordType: record.recordType, recordId: record.recordId, what: body.what, dueOn } })
    // The ONE log's row on the order (the customer's own words; both doors read it).
    tools.audit({ action: FILE_ASK_ACTION, recordType: record.recordType, recordId: record.recordId, companyId: record.companyId, after: { askId: id, what: body.what, dueOn } })
    // owr-s3-asks (N14 item 4): the office hears it (one bell: platform/notifications rules/customer-answers.ts). Ids only.
    tools.emit({ type: 'customer_file_ask.asked', subject: record.recordId, companyId: record.companyId, payload: { askId: id, recordType: record.recordType, recordId: record.recordId, partyId: record.partyId, again: false } })
    return null
  })
  return { ask: await oneAsk(request, reader, record, id, now) }
}

/** One ask of the party, as the portal shows it (after a write). */
async function oneAsk(request: FastifyRequest, reader: PortalReader, record: Pick<AskRecord, 'companyId' | 'partyId'>, askId: string, now: Date): Promise<PortalFileAskView> {
  const row = await request.withClient((client) => client.customerFileAsk.findFirst({ where: { id: askId }, select: PORTAL_ASK_COLUMNS }))
  if (!row) throw new NotFoundError(ASK_NOT_FOUND)
  return (await portalViewsOf(request, reader, [row], record, now))[0]!
}

/** POST /portal/file-asks/:askId/withdraw — an OPEN ask of the party's own, at the version read. */
export async function withdrawAsk(app: FastifyInstance, request: FastifyRequest, askId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<{ ask: PortalFileAskView }> {
  const reader = portalReader(app, request)
  if (reader.session.preview) throw new ForbiddenError('A preview reads only.', 'Questa è solo un’anteprima: qui non si cambia niente.')
  // The partner read: the party's own asks only (another customer's is as unknown as a wrong id), of the portal's company.
  const row = isUuid(askId) ? await request.withClient((client) => client.customerFileAsk.findFirst({ where: { id: askId }, select: PORTAL_ASK_COLUMNS })) : null
  if (!row || row.companyId !== reader.session.company.id) throw new NotFoundError(ASK_NOT_FOUND)
  const record = { companyId: row.companyId ?? reader.session.company.id, partyId: row.partyId }
  if (!mayAskOn(reader, record)) throw new ForbiddenError('You may not cancel asks on this order.', 'Il vostro accesso non vi permette di annullare richieste per questo ordine: chiedete al vostro amministratore.')
  const state = stateOf(row)
  if (state === 'ARRIVED' || state === 'ACCEPTED' || state === 'ASKED_AGAIN') throw new InvalidStateError('The factory sent the file for this ask: it can no longer be cancelled.', 'La fabbrica ha già mandato il file per questa richiesta: non si può più annullare.') // owr-s2-9b: + the customer's answer
  if (state === 'WITHDRAWN') throw new InvalidStateError('This ask was cancelled already.', 'Questa richiesta è già annullata.')
  if (row.version !== body.version) throw new ConflictError(`This ask changed since you read it (now version ${row.version}). Read it again.`, 'Questa richiesta è cambiata nel frattempo: rileggetela.')
  const now = appClock(app).now()
  await commandOn(app, request, { name: 'portal.customerFileAsk.withdraw', idempotencyKey, input: { askId, version: body.version } }, async (tools) => {
    const done = await tools.tx.customerFileAsk.updateMany({ where: { id: row.id, version: body.version, answeredAt: null, withdrawnAt: null }, data: { withdrawnAt: tools.now, version: { increment: 1 }, updatedAt: tools.now } })
    if (done.count === 0) throw new ConflictError('This ask changed since you read it. Read it again.', 'Questa richiesta è cambiata nel frattempo: va riletta.')
    tools.audit({ action: 'portal.customerFileAsk.withdraw', recordType: 'CustomerFileAsk', recordId: row.id, companyId: row.companyId, before: { state: 'OPEN' }, after: { state: 'WITHDRAWN', withdrawnAt: toUtcIso(tools.now) } })
    tools.audit({ action: FILE_ASK_WITHDRAW_ACTION, recordType: row.recordType, recordId: row.recordId, companyId: row.companyId, after: { askId: row.id, what: row.what } })
    // Next round PR-11b (the Owner's answer D3 = A): the office's notice of this ask is settled, the bell goes down by 1 (platform/
    // notifications rules/customer-answers.ts). Ids only.
    tools.emit({ type: 'customer_file_ask.withdrawn', subject: row.recordId, companyId: row.companyId, payload: { askId: row.id, recordType: row.recordType, recordId: row.recordId, partyId: row.partyId } })
    return null
  })
  return { ask: await oneAsk(request, reader, record, row.id, now) }
}

// ---- owr-s2-9b: the customer's answer to the file that came (prototype files.js:28 "Accept" / "Ask again…", 101-104) ------------

export const ACCEPT_WORDS = Object.freeze({
  OPEN: saidAlways('The factory has not sent the file for this ask yet.', 'La fabbrica non ha ancora mandato il file per questa richiesta.'),
  WITHDRAWN: saidAlways('This ask was cancelled already.', 'Questa richiesta è già stata annullata.'),
  ACCEPTED: saidAlways('You accepted this file already.', 'Avete già accettato questo file.'),
  ASKED_AGAIN: saidAlways('You asked again for this file already: its next round waits for the factory.', 'Avete già chiesto di rifare questo file: adesso tocca alla fabbrica.'),
})

/** The party's own ARRIVED ask of the portal's company, for a person who may act on it (partner read first: else 404). */
async function arrivedAsk(request: FastifyRequest, reader: PortalReader, askId: string, version: number, verb: 'accept' | 'ask again for'): Promise<PortalAskRow> {
  if (reader.session.preview) throw new ForbiddenError('A preview reads only.', 'Questa è solo un’anteprima: qui non si cambia niente.')
  const row = isUuid(askId) ? await request.withClient((client) => client.customerFileAsk.findFirst({ where: { id: askId }, select: PORTAL_ASK_COLUMNS })) : null
  if (!row || row.companyId !== reader.session.company.id) throw new NotFoundError(ASK_NOT_FOUND)
  if (!mayAskOn(reader, { companyId: row.companyId, partyId: row.partyId })) throw new ForbiddenError(`You may not ${verb} files on this order.`, 'Il vostro accesso non vi permette di farlo con i file di questo ordine: chiedete al vostro amministratore.')
  const state = stateOf(row)
  if (state !== 'ARRIVED') throw new InvalidStateError(ACCEPT_WORDS[state])
  if (row.version !== version) throw new ConflictError(`This ask changed since you read it (now version ${row.version}). Read it again.`, 'Questa richiesta è cambiata nel frattempo: rileggetela.')
  return row
}

/** POST /portal/file-asks/:askId/accept { version } — "Accept": the file that came is right; the ask is ACCEPTED (it leaves the list). */
export async function acceptAsk(app: FastifyInstance, request: FastifyRequest, askId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<{ ask: PortalFileAskView }> {
  const reader = portalReader(app, request)
  const row = await arrivedAsk(request, reader, askId, body.version, 'accept')
  const now = appClock(app).now()
  await commandOn(app, request, { name: 'portal.customerFileAsk.accept', idempotencyKey, input: { askId, version: body.version } }, async (tools) => {
    const done = await tools.tx.customerFileAsk.updateMany({
      where: { id: row.id, version: body.version, answeredAt: { not: null }, acceptedAt: null, askedAgainAt: null, withdrawnAt: null },
      data: { acceptedAt: tools.now, acceptedById: reader.session.userId, version: { increment: 1 }, updatedAt: tools.now },
    })
    if (done.count === 0) throw new ConflictError('This ask changed since you read it. Read it again.', 'Questa richiesta è cambiata nel frattempo: va riletta.')
    tools.audit({ action: 'portal.customerFileAsk.accept', recordType: 'CustomerFileAsk', recordId: row.id, companyId: row.companyId, before: { state: 'ARRIVED' }, after: { state: 'ACCEPTED', acceptedAt: toUtcIso(tools.now) } })
    // The ONE log's row on the order: "File accepted" (both doors; the file by id only — the reader's own wall names it).
    tools.audit({ action: FILE_ASK_ACCEPT_ACTION, recordType: row.recordType, recordId: row.recordId, companyId: row.companyId, after: { askId: row.id, what: row.what, fileId: row.answeredFileId } })
    return null
  })
  return { ask: await oneAsk(request, reader, { companyId: row.companyId ?? reader.session.company.id, partyId: row.partyId }, row.id, now) }
}

/**
 * POST /portal/file-asks/:askId/ask-again { version, why } — "Ask again…": the ask is ASKED_AGAIN with the why (it keeps its file:
 * nothing is erased) and its next round is a new OPEN ask of the same order, words and day (round + 1), asked by this person. ONE
 * command; BASE's guard: one later round for each asked-again ask. The order must still take files (as a new ask).
 */
export async function askAgain(app: FastifyInstance, request: FastifyRequest, askId: string, body: { readonly version: number; readonly why: string }, idempotencyKey?: string): Promise<{ ask: PortalFileAskView; earlier: PortalFileAskView }> {
  const reader = portalReader(app, request)
  const row = await arrivedAsk(request, reader, askId, body.version, 'ask again for')
  const record = row.recordType === 'SalesOrder' ? await orderRecord(request, reader, row.recordId) : await requestRecord(request, reader, row.recordId)
  if (!record.open) throw new InvalidStateError(record.closedWords)
  const now = appClock(app).now()
  const id = newId()
  await commandOn(app, request, { name: 'portal.customerFileAsk.askAgain', idempotencyKey, input: { askId, version: body.version, why: body.why } }, async (tools) => {
    const done = await tools.tx.customerFileAsk.updateMany({
      where: { id: row.id, version: body.version, answeredAt: { not: null }, acceptedAt: null, askedAgainAt: null, withdrawnAt: null },
      data: { askedAgainAt: tools.now, askedAgainWhy: body.why, version: { increment: 1 }, updatedAt: tools.now },
    })
    if (done.count === 0) throw new ConflictError('This ask changed since you read it. Read it again.', 'Questa richiesta è cambiata nel frattempo: va riletta.')
    await tools.tx.customerFileAsk.create({
      data: { id, companyId: row.companyId, partyId: row.partyId, recordType: row.recordType, recordId: row.recordId, what: row.what, dueOn: row.dueOn, askedById: reader.session.userId, rounds: row.rounds + 1, createdAt: tools.now, updatedAt: tools.now },
      select: { id: true },
    })
    tools.audit({ action: 'portal.customerFileAsk.askAgain', recordType: 'CustomerFileAsk', recordId: row.id, companyId: row.companyId, before: { state: 'ARRIVED' }, after: { state: 'ASKED_AGAIN', nextAskId: id, round: row.rounds + 1 } })
    // The ONE log's row on the order: "File asked again" with the customer's why (both doors read it; the factory reads the why).
    tools.audit({ action: FILE_ASK_AGAIN_ACTION, recordType: row.recordType, recordId: row.recordId, companyId: row.companyId, after: { askId: row.id, nextAskId: id, what: row.what, why: body.why, fileId: row.answeredFileId } })
    tools.emit({ type: 'customer_file_ask.asked', subject: row.recordId, companyId: row.companyId, payload: { askId: id, recordType: record.recordType, recordId: row.recordId, partyId: row.partyId, again: true } }) // owr-s3-asks
    return null
  })
  // owr-s2-c6 (CHAT row 4, S1's key; P files.js:89 "asked again for the file “X”: why"): the order's (or Sent order's) chat says it —
  // an ask between the customer and the factory only; the ask's words and the why cut to 100 characters (written as the tenant's
  // system right after, as a file the customer adds).
  await writeQuietLineAfter(request, reader.session.tenantId, { record: { type: row.recordType as 'SalesOrder' | 'PortalOrderRequest', id: row.recordId }, by: 'CUSTOMER', eventKey: 'quiet.fileAskedAgain', eventArgs: { what: quietText(row.what), why: quietText(body.why) } })
  const place = { companyId: row.companyId ?? reader.session.company.id, partyId: row.partyId }
  return { ask: await oneAsk(request, reader, place, id, now), earlier: await oneAsk(request, reader, place, row.id, now) }
}
