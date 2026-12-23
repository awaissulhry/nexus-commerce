import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { designStepOf, mustBeDrawn } from '@nexus/factory-domain/sales/before-work/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { officePeopleWho } from '../../../platform/auth/who-may'
import { orderPicturesOf, pictureMovedSince } from '../../../platform/approvals-out/picture-before'
import { readsCustomerWords } from '../../../platform/threads/records'
import { priceFactsOf, priceRecordOf } from '../order-price/facts'
import { setsPrices } from '../order-price/read'
import { readLines, readRequest } from '../portal-ordering/store'
import { assertSees, assertSeesPage, officeContextOf } from './access'
import { designersOn } from './designer-helps'
import { customersDesigners } from './designer'
import { REQUEST_RECORD } from './on-the-order'
import { dayOf, type Reader } from './store'
import { usualDayFor } from './usual-day'

/**
 * GET /sales/orders/requests/:requestId/before-work — who has the design of an order that is not confirmed yet, and which day it would get
 * (factory-domain sales/before-work). The price says it itself (../order-price/read readPriceState), the pieces stand on the lines.
 *
 *   who     whoever reads the order's page (the band's rule: ./band.ts)
 *   words   what the customer wants changed: only for who reads the customer's words here — a factory designer reads them once passed on
 *   giveTo  the person one press gives the design to: the customer's own factory designer; null: the office picks one
 */
export async function beforeWork(caller: CommandCaller, requestId: string) {
  const context = officeContextOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const row = await readRequest(client, requestId)
    await assertSeesPage(client, context, row, { requestId }, 'Order request')
    const request = row!
    const at = { recordType: REQUEST_RECORD, recordId: request.id }
    const lines = await readLines(client, [request.id])
    const styleIds = [...new Set(lines.flatMap((line) => (line.styleId === null ? [] : [line.styleId])))]
    const styles = new Map((styleIds.length > 0 ? await client.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, status: true, brandPartyId: true } }) : []).map((row) => [row.id, row]))
    const asks = await client.approvalRequest.findMany({ where: { ...at, kind: 'ARTWORK', status: { not: 'WITHDRAWN' } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, status: true, createdAt: true, answeredAt: true, answer: true } })
    const passes = await client.designerPass.findMany({ where: { ...at, state: { in: ['WAITS', 'SENT'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, kind: true, state: true, userId: true, approvalRequestId: true, createdAt: true } })
    const ask = asks[0] ?? null
    const handed = passes.find((pass) => pass.kind === 'DESIGN' && pass.state === 'WAITS') ?? null
    const passedOn = ask ? (passes.find((pass) => pass.kind === 'SHOWN' && pass.state === 'SENT' && pass.approvalRequestId === ask.id) ?? null) : null
    const on = await designersOn(client, { partyId: request.partyId, requestIds: [request.id] })
    // Asked about a copy of the picture of that day: another one since makes the yes a yes for the picture before.
    const copies = ask ? await client.storedFile.findMany({ where: { recordType: 'ApprovalRequest', recordId: ask.id, status: 'AVAILABLE', supersededAt: null }, select: { id: true, sourceFileId: true } }) : []
    const picture = ask ? (await orderPicturesOf(client, [{ kind: 'ARTWORK', ...at, createdAt: ask.createdAt }])).get(`${at.recordType}:${at.recordId}`) : undefined
    const step = designStepOf({
      needed: lines.length === 0 || lines.some((line) => mustBeDrawn(line.styleId === null ? null : (styles.get(line.styleId) ?? null))),
      ask: ask ? { status: ask.status, at: ask.createdAt, passedAt: passedOn?.createdAt ?? null, pictureBefore: pictureMovedSince(ask, picture, copies) } : null,
      handedOver: handed?.createdAt ?? null,
      withDesigner: on.length > 0,
    })
    const slot = (await customersDesigners(client, [request.partyId])).get(request.partyId) ?? null
    const people = new Map((await client.user.findMany({ where: { id: { in: [...new Set([...on.map((one) => one.userId), ...(slot ? [slot] : []), ...(handed ? [handed.userId] : []), ...(passedOn ? [passedOn.userId] : [])])] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
    const named = (id: string | null) => (id !== null && people.has(id) ? { id, name: people.get(id)! } : null)
    // Whose it is now: the one who handed it over, or was handed the change; else whoever was given it last.
    const designer = named(step === 'OFFICE' ? handed!.userId : (passedOn?.userId ?? on[0]?.userId ?? null))
    const since = step === 'OFFICE' ? handed!.createdAt : step === 'CUSTOMER' ? ask!.createdAt : step === 'YES' || step === 'BEFORE' || step === 'CHANGE' ? (ask!.answeredAt ?? ask!.createdAt) : step === 'DESIGNER' ? (passedOn?.createdAt ?? on[0]?.since ?? null) : null
    const usual = await usualDayFor(client, request, now)
    return {
      design: {
        step,
        designer,
        giveTo: named(slot),
        since: since ? toUtcIso(since) : null,
        version: asks.length + (handed && (!ask || handed.createdAt > ask.createdAt) ? 1 : 0),
        approvalId: ask?.id ?? null,
        words: step === 'CHANGE' && readsCustomerWords(actorOf(context), REQUEST_RECORD, { companyId: request.companyId, siteId: null, partyId: request.partyId }) ? ask!.answer : null,
      },
      day: { wanted: request.requestedDate ? dayOf(request.requestedDate) : null, today: businessDate(now), usual },
    }
  })
}

/** How long one reminder counts: a second press in this time rings nobody again. */
export const REMINDER_HOURS = 4
export const REMINDED_ACTION = 'orders.reminded'

export interface RemindBody {
  readonly kind: 'REQUEST' | 'ORDER'
  readonly recordId: string
  readonly what: 'PRICE' | 'DESIGN'
}

/** Who has it, on this order: whoever sets prices while one is missing or too high; the designers on it. */
export async function whoHas(db: Reader, tenantId: string, body: RemindBody, now: Date): Promise<readonly { readonly id: string; readonly name: string }[]> {
  const record = await priceRecordOf(db, body.kind, body.recordId)
  if (!record) return []
  if (body.what === 'PRICE') {
    const { state } = await priceFactsOf(db, record, now)
    return state === 'MISSING' || state === 'TOO_HIGH' ? officePeopleWho(db, tenantId, setsPrices(record), now) : []
  }
  if (body.kind !== 'REQUEST') return []
  const on = await designersOn(db, { partyId: record.partyId, requestIds: [record.id] })
  return on.length === 0 ? [] : db.user.findMany({ where: { id: { in: on.map((one) => one.userId) }, status: 'ACTIVE' }, select: { id: true, displayName: true } }).then((rows) => rows.map((row) => ({ id: row.id, name: row.displayName })))
}

/**
 * POST /sales/orders/remind — "Remind" on a line somebody else has: one bell for each of them (platform/notifications rules/arrivals), at most once in
 * REMINDER_HOURS. Answers who was reminded, and when.
 */
export async function remind(caller: CommandCaller, body: RemindBody, idempotencyKey?: string): Promise<{ who: string[]; at: string }> {
  const context = officeContextOf(caller)
  const recordType = body.kind === 'ORDER' ? ('SalesOrder' as const) : ('PortalOrderRequest' as const)
  const record = await caller.withClient(async (client) => {
    const found = await priceRecordOf(client, body.kind, body.recordId)
    await assertSees(client, context, ORDERS_MANAGE, found, body.kind === 'ORDER' ? { salesOrderId: body.recordId } : { requestId: body.recordId }, body.kind === 'ORDER' ? undefined : 'Order request')
    return found!
  })
  const { result } = await command(caller, { name: REMINDED_ACTION, idempotencyKey, input: body }, async (tools) => {
    const who = await whoHas(tools.tx, context.tenantId, body, tools.now)
    if (who.length === 0) throw new InvalidStateError(body.what === 'PRICE' ? 'The price of this order is there.' : 'No designer has this order.')
    const names = who.map((person) => person.name)
    const last = await tools.tx.auditLog.findFirst({ where: { action: REMINDED_ACTION, recordType, recordId: record.id, at: { gt: new Date(tools.now.getTime() - REMINDER_HOURS * 3_600_000) }, after: { path: ['what'], equals: body.what } }, orderBy: { at: 'desc' }, select: { at: true } })
    tools.audit({ action: last ? 'orders.remindedAlready' : REMINDED_ACTION, recordType, recordId: record.id, companyId: record.companyId, after: { what: body.what } })
    if (!last) tools.emit({ type: 'open_order_point.reminded', subject: record.id, companyId: record.companyId, payload: { recordType, recordId: record.id, partyId: record.partyId, what: body.what } })
    return { who: names, at: toUtcIso(last?.at ?? tools.now) }
  })
  return result
}
