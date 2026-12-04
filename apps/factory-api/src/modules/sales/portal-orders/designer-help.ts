import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { portalOf } from '../../../platform/auth/portal/service'
import { postPartnerMessage } from '../../../platform/threads/partner/service'
import { customersDesigners } from '../orders/designer'
import { ORDER_RECORD, REQUEST_RECORD } from '../orders/on-the-order'
import { putPeopleOnOrder, putPeopleOnRequest } from '../orders/people-writer'
import { readRequest } from '../portal-ordering/store'
import { partnerOrder, portalReader } from './access'

/**
 * owr-s1-p2 (FINISH PORTAL H9; P/core.js:746 `designHelp`, rec.js:121 the card "Need help with the graphics?"): the customer's ONE press
 * "Ask the factory designer" on its order (POST /portal/sales-orders/:orderId/designer-help) or its Draft / Sent order
 * (POST /portal/order-requests/:requestId/designer-help) — portal.comment, the party's own record of the portal's company, else 404.
 *  1. The customer's Factory designer (PortalSettings.factoryDesignerId, else the backup: the office's ONE rule, orders/designer.ts
 *     customersDesigners) follows the record through the ONE people writer (people-writer.ts) — so the order reads "The designer helps"
 *     (designer-helps.ts: followed, the design not approved), on both doors. Written in the tenant's office scope as the person after the
 *     party check (the partner role may not write RecordFollower), ONE command; its audit row is the office's `orders.designer.give`
 *     (the office log's "Given to the designer"; never on the customer's ALLOW-list), `by: CUSTOMER`. No designer: 409 in the person's
 *     words, nothing written, nothing posted.
 *  2. Then the person posts P's words in the record's chat, in its own language ("Can your designer help us with the graphics of this
 *     order?") through the ONE partner post (its own walls, its live message and its read mark).
 * A second press (the same idempotency key, or later) adds no second follow; the words are posted again only for a new key.
 */

export const DESIGNER_HELP_ASK = Object.freeze({
  en: 'Can your designer help us with the graphics of this order?',
  it: 'Il vostro designer può aiutarci con la grafica di questo ordine?',
})

export const NO_DESIGNER_FOR_YOU = Object.freeze({
  en: 'The factory has no designer for you yet. Write your question in the chat of this order.',
  it: 'La fabbrica non ha ancora un designer per voi. Scrivete la vostra domanda nella chat di questo ordine.',
})

export const DESIGNER_HELP_CLOSED = Object.freeze({
  en: 'This order is closed: ask the factory in its chat.',
  it: 'Questo ordine è chiuso: chiedete alla fabbrica nella sua chat.',
})

const designerHelpAnswer = output({ added: z.boolean(), messageId: id() })
export const orderDesignerHelpContract = defineContract({ params: input({ orderId: id() }), response: { 200: designerHelpAnswer } })
export const requestDesignerHelpContract = defineContract({ params: input({ requestId: id() }), response: { 200: designerHelpAnswer } })

type HelpRecord = { readonly type: typeof ORDER_RECORD | typeof REQUEST_RECORD; readonly id: string; readonly companyId: string; readonly partyId: string }

/** POST /portal/sales-orders/:orderId/designer-help and POST /portal/order-requests/:requestId/designer-help (see the file's head). */
export async function askDesignerHelp(app: FastifyInstance, request: FastifyRequest, ref: { readonly type: typeof ORDER_RECORD | typeof REQUEST_RECORD; readonly id: string }, idempotencyKey?: string): Promise<{ added: boolean; messageId: string }> {
  const reader = portalReader(app, request)
  const { session } = reader
  const locale = partnerLocaleOf(session.person.locale)
  const record = await helpRecordOf(request, reader, ref, locale)
  const p = portalOf(app)
  const { result: added } = await p.auth.command(p.auth.contextFor(request, session.tenantId, session.userId), { name: 'orders.designer.portalHelp', idempotencyKey, input: { recordType: record.type, recordId: record.id } }, async (tools) => {
    const designer = (await customersDesigners(tools.tx, [record.partyId])).get(record.partyId)
    if (!designer) throw new InvalidStateError(NO_DESIGNER_FOR_YOU[locale])
    const isNew = record.type === ORDER_RECORD ? await putPeopleOnOrder(tools, { salesOrderId: record.id, userIds: [designer], byUserId: null }) : await putPeopleOnRequest(tools, { requestId: record.id, userIds: [designer], byUserId: null })
    tools.audit({ action: 'orders.designer.give', recordType: record.type, recordId: record.id, companyId: record.companyId, after: { userId: designer, added: isNew > 0, by: 'CUSTOMER' } })
    return isNew > 0
  })
  const posted = await postPartnerMessage(request, { type: record.type, id: record.id }, { body: DESIGNER_HELP_ASK[locale], attachments: [] }, idempotencyKey ? `${idempotencyKey}:post` : undefined)
  return { added, messageId: posted.message.id }
}

/** The party's own order (not closed) or Draft / Sent order of the portal's company; else 404 (409 for a closed one). */
async function helpRecordOf(request: FastifyRequest, reader: ReturnType<typeof portalReader>, ref: { readonly type: typeof ORDER_RECORD | typeof REQUEST_RECORD; readonly id: string }, locale: 'it' | 'en'): Promise<HelpRecord> {
  const { session } = reader
  if (ref.type === ORDER_RECORD) {
    const order = await partnerOrder(request, reader, ref.id)
    const facts = await reader.inTenant((client) => client.salesOrder.findUnique({ where: { id: order.id }, select: { companyId: true, partyId: true, status: true } }))
    if (!facts || facts.partyId !== session.partyId || facts.companyId !== session.company.id) throw new NotFoundError('Order not found.')
    if (facts.status === 'CLOSED' || facts.status === 'CANCELLED') throw new InvalidStateError(DESIGNER_HELP_CLOSED[locale])
    return { type: ORDER_RECORD, id: order.id, companyId: facts.companyId, partyId: facts.partyId }
  }
  const row = await reader.inTenant((client) => readRequest(client, ref.id))
  if (!row || row.partyId !== session.partyId || row.companyId !== session.company.id) throw new NotFoundError('Order request not found.')
  if (row.status !== 'DRAFT' && row.status !== 'SENT') throw new InvalidStateError(DESIGNER_HELP_CLOSED[locale])
  return { type: REQUEST_RECORD, id: row.id, companyId: row.companyId, partyId: row.partyId }
}
