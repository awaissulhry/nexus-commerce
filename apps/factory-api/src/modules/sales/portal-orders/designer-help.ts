import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { portalOf } from '../../../platform/auth/portal/service'
import { partnerCallerOf } from '../../../platform/search/partner/session'
import { askOfficeForGraphics } from '../../../platform/threads/partner/designer-ask'
import { postPartnerMessage } from '../../../platform/threads/partner/service'
import { GRAPHICS_HELP_ASKED } from '../orders/graphics-help'
import { ORDER_RECORD, REQUEST_RECORD } from '../orders/on-the-order'
import { readRequest } from '../portal-ordering/store'
import { partnerOrder, portalReader } from './access'

/**
 * "Ask for help with the graphics": the customer's ONE press on its order (POST /portal/sales-orders/:orderId/designer-help) or its Draft /
 * Sent order (POST /portal/order-requests/:requestId/designer-help) — portal.comment, the party's own record of the portal's company, else
 * 404. The ask goes to the OFFICE (the designer's wall, factory-domain threads/designer/contact): the customer puts nobody of ours on its
 * order and calls no designer in.
 *  1. ONE audit row on the record (`orders.designer.ask`, `by: CUSTOMER`): the office's log says so, and the customer's page reads "asked"
 *     (../orders/graphics-help.ts) until the office gives the order to a designer. Written in the tenant's scope as the person, after the
 *     party check. Never a refusal because no designer is named for the customer: who helps is the office's pick.
 *  2. Then the person's words go to the record's chat, in its own language, through the ONE partner post (its own walls, its live message
 *     and its read mark): the office reads them as new.
 *  3. The office people who act on the customer's orders are told at once (a note only the office reads, with a bell).
 * A second press with the same idempotency key writes nothing more.
 */

export const DESIGNER_HELP_ASK = Object.freeze({
  en: 'Can you help us with the graphics of this order?',
  it: 'Potete aiutarci con la grafica di questo ordine?',
})

export const DESIGNER_HELP_CLOSED = Object.freeze({
  en: 'This order is closed: ask the factory in its chat.',
  it: 'Questo ordine è chiuso: chiedete alla fabbrica nella sua chat.',
})

const designerHelpAnswer = output({ /** Whether it is new (false: asked before, by the same key). */ added: z.boolean(), messageId: id() })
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
  const { replayed } = await p.auth.command(p.auth.contextFor(request, session.tenantId, session.userId), { name: 'orders.designer.portalHelp', idempotencyKey, input: { recordType: record.type, recordId: record.id } }, async (tools) => {
    tools.audit({ action: GRAPHICS_HELP_ASKED, recordType: record.type, recordId: record.id, companyId: record.companyId, after: { by: 'CUSTOMER' } })
    return true
  })
  const posted = await postPartnerMessage(request, { type: record.type, id: record.id }, { body: DESIGNER_HELP_ASK[locale], attachments: [] }, idempotencyKey ? `${idempotencyKey}:post` : undefined)
  // The office is told at once: a note only it reads, naming who acts on the customer's orders (platform/threads/partner/designer-ask.ts).
  await askOfficeForGraphics(request, partnerCallerOf(request), { type: record.type, id: record.id }, posted, idempotencyKey)
  return { added: !replayed, messageId: posted.message.id }
}

/** The party's own order (not closed) or Draft / Sent order of the portal's company; else 404 (409 for a closed one). */
async function helpRecordOf(request: FastifyRequest, reader: ReturnType<typeof portalReader>, ref: { readonly type: typeof ORDER_RECORD | typeof REQUEST_RECORD; readonly id: string }, locale: 'it' | 'en'): Promise<HelpRecord> {
  const { session } = reader
  if (ref.type === ORDER_RECORD) {
    const order = await partnerOrder(request, reader, ref.id)
    const facts = await reader.inTenant((client) => client.salesOrder.findUnique({ where: { id: order.id }, select: { companyId: true, partyId: true, status: true } }))
    if (!facts || facts.partyId !== session.partyId || facts.companyId !== session.company.id) throw new NotFoundError('Order not found.', 'L’ordine non si trova.')
    if (facts.status === 'CLOSED' || facts.status === 'CANCELLED') throw new InvalidStateError(DESIGNER_HELP_CLOSED[locale])
    return { type: ORDER_RECORD, id: order.id, companyId: facts.companyId, partyId: facts.partyId }
  }
  const row = await reader.inTenant((client) => readRequest(client, ref.id))
  if (!row || row.partyId !== session.partyId || row.companyId !== session.company.id) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  if (row.status !== 'DRAFT' && row.status !== 'SENT') throw new InvalidStateError(DESIGNER_HELP_CLOSED[locale])
  return { type: REQUEST_RECORD, id: row.id, companyId: row.companyId, partyId: row.partyId }
}
