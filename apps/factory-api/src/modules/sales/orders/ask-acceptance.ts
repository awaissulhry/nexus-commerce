import type { FastifyRequest } from 'fastify'
import { saidAlways, ConflictError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { PARTNERS_APPROVALS_ASK } from '@nexus/factory-domain/approvals-out/permissions'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { command } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { askApproval, type AskFirst } from '../../../platform/approvals-out/office'
import { mayOn, officeContextOf } from './access'
import { officeOrder } from './moves'
import type { OrderRow } from './store'
import { ACCEPTANCE_HELD, acceptanceFactsOf } from './acceptance-state'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth' // owr-s3-asks
import { revisedQuestion } from './ask-revised' // owr-s3-asks

/**
 * owr-s2-9 G2 (walks 44, 50; prototype rec.js:89, 354, 510 "Ask <customer> to accept"; LF2/plan/PL-walks.md § B): a change saved
 * WITHOUT the tick in Review and save asks the customer after all — the SAME re-acceptance the tick starts, both in ONE command
 * (gh-s1-rest, glitch hunt S1-B2: they were two, and an ask refused after the first left the order waiting with no request):
 *
 *   1. the order waits for the customer (reapprovalNeededAt: the tick's own mark, amend.ts) at the version read, with its audit row
 *      `orders.askAcceptance` (the amendment it is for) — approvals-out's `first` write, inside the ask's own command
 *   2. the REVISED_ORDER request on the order's latest amendment, through approvals-out's own ask (platform/approvals-out askApproval:
 *      the link, the e-mail, the customer's Waiting list) — to the customer's BUYER only: its ACTIVE contact with the ORDERS role and an
 *      e-mail (the oldest). The re-acceptance adapter (./reacceptance.ts) lets an amendment saved without the tick be asked while the
 *      order waits (its re-read inside the command sees step 1).
 *
 * Either both happen or neither: a refusal of the ask (the buyer's address bounced, the recipient rule, the order moved) writes nothing.
 *
 * Refused in words (InvalidStateError, the same words `askAcceptanceStateOf` gives the Changes tab): a closed or cancelled order, no
 * change saved, the latest change accepted already, a request waiting already, nobody to ask (no portal person who may answer, no buyer with
 * an e-mail: owr-s3-asks). orders.manage over the order
 * (officeOrder: out of reach is not found). Same party only: the buyer is a contact of the order's own customer.
 */

export const NEEDS_ASK_RIGHT = saidAlways("Asking the customer to accept needs the right to send requests to customers (partners.approvals.ask).", 'Per chiedere al cliente di accettare serve il permesso di mandare richieste ai clienti.')

/** POST /sales/orders/:orderId/ask-acceptance (see the file's head). */
export async function askAcceptance(request: FastifyRequest, orderId: string, body: { readonly version: number; readonly question?: string | undefined }, idempotencyKey?: string) {
  const order = await officeOrder(request, orderId, ORDERS_MANAGE)
  // approvals-out's own ask needs partners.approvals.ask over the customer: checked BEFORE any write (never an order left waiting
  // without its request because the second step was refused).
  if (!can(actorOf(officeContextOf(request)), PARTNERS_APPROVALS_ASK, { companyId: order.companyId, partyId: order.partyId })) throw new ForbiddenError(NEEDS_ASK_RIGHT)
  const facts = await request.withClient((db) => acceptanceFactsOf(db, officeContextOf(request).tenantId, order, officeAuthOf(request.server).clock.now()))
  if (facts.held || !facts.amendment) throw new InvalidStateError(facts.held ?? ACCEPTANCE_HELD.nothingSaved)
  if (order.version !== body.version) throw new ConflictError(`The order changed since you read it (now version ${order.version}). Read it again.`, 'L’ordine è cambiato nel frattempo: rileggilo.')
  const amendment = facts.amendment
  // 1. The order waits for the customer (the tick's own mark), unless it waits already (a ticked change never asked) — written first in
  // the ask's own command (gh-s1-rest, S1-B2: one outcome).
  const waits: AskFirst | undefined =
    order.reapprovalNeededAt !== null
      ? undefined
      : async (tools) => {
          const done = await tools.tx.salesOrder.updateMany({ where: { id: order.id, version: body.version, reapprovalNeededAt: null }, data: { reapprovalNeededAt: tools.now, version: { increment: 1 }, updatedAt: tools.now } })
          if (done.count === 0) throw new ConflictError('The order changed since you read it. Read it again.', 'L’ordine è cambiato nel frattempo: rileggilo.')
          tools.audit({ action: 'orders.askAcceptance', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { reapprovalNeededAt: null }, after: { reapprovalNeededAt: toUtcIso(tools.now), amendmentId: amendment.id, revision: amendment.revision } })
        }
  // A second person of the factory answers about the price first: the order waits for the customer from now on, who is asked after that yes.
  if (facts.secondFirst && waits) {
    await command(request, { name: 'orders.askAcceptance', idempotencyKey, input: { orderId: order.id, ...body } }, async (tools) => {
      await waits(tools)
      return null
    })
    return { orderId: order.id, version: order.version + 1, amendment: { id: amendment.id, revision: amendment.revision }, approvalRequestId: null, sentTo: null }
  }
  // 2. The same request the tick's path asks: REVISED_ORDER on the latest amendment, its link e-mailed to the buyer only. owr-s3-asks
  // (N14 item 12): no buyer with an e-mail → no link is mailed; the customer's portal people who may answer get the task and its notice.
  const asked = await askApproval(
    request,
    { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: amendment.id, partyId: order.partyId, ...(facts.buyer ? { contactId: facts.buyer.id } : {}), question: body.question ?? revisedQuestion(amendment.revision, facts.buyer?.language ?? facts.partyLanguage), send: facts.buyer !== null },
    idempotencyKey ? `${idempotencyKey}:revised-order` : undefined,
    waits,
  )
  return { orderId: order.id, version: waits ? order.version + 1 : order.version, amendment: { id: amendment.id, revision: amendment.revision }, approvalRequestId: asked.request.id, sentTo: facts.buyer?.email ?? null }
}

/** May the person ask (orders.manage over the order) — the Changes tab's `may` before the facts. */
export const mayAskAcceptance = (request: FastifyRequest, order: Pick<OrderRow, 'companyId' | 'partyId'>): boolean => mayOn(officeContextOf(request), ORDERS_MANAGE, order)
