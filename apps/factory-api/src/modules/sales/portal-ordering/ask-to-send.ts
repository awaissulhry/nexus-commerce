import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_ORDER_REQUESTS_MANAGE } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import { portalWho } from '../../../platform/approvals-out/answer'
import { asPerson } from '../../../platform/portal/tasks/as-person'
import { commandOn } from '../../../platform/portal/tasks/clock'
import { partyReaders } from '../../../platform/portal/tasks/people'
import { ownRequest } from './requests'
import { portalWriter } from './writer'

/**
 * POST /portal/order-requests/:requestId/ask-to-send: a person of the customer who fills orders but may not send them (its designer) is ready. The
 * press tells the colleagues who may order, by name; each reads it in the bell with a door to the draft. Once in some hours for one draft, so nobody
 * is pressed: a second press says who has it already. Nothing goes to the factory.
 */
const AGAIN_MS = 4 * 3_600_000
const ACTION = 'portalOrdering.askToSend'
const WORDS = {
  NOT_DRAFT: { it: 'Questo ordine non è più una bozza.', en: 'This order is no draft any more.' },
  YOU_MAY: { it: 'Potete inviarlo voi.', en: 'You may send it yourself.' },
  NOBODY: { it: 'Nessuno dei vostri colleghi può ordinare: chiedete al vostro amministratore.', en: 'None of your colleagues may order: ask your admin.' },
} as const

export async function askToSend(app: FastifyInstance, request: FastifyRequest, requestId: string, idempotencyKey?: string): Promise<{ readonly names: string[]; readonly again: boolean }> {
  const writer = portalWriter(app, request)
  const row = await ownRequest(writer, requestId)
  const place = { companyId: writer.companyId, partyId: writer.partyId }
  if (writer.preview) throw new ForbiddenError('A preview reads the portal; it asks nobody.', 'Questa è solo un’anteprima del portale: non chiede niente a nessuno.')
  const own = asPerson(request, { ...portalWho(request), userId: writer.userId })
  const { result } = await commandOn(app, own.caller, { name: ACTION, idempotencyKey, input: { requestId, userId: writer.userId } }, async (tools) => {
    if (row.status !== 'DRAFT') throw new InvalidStateError(WORDS.NOT_DRAFT[writer.locale])
    const who = await partyReaders(tools.tx as unknown as FactoryClient, writer.tenantId, place.partyId, place.companyId, tools.now)
    const may = who.filter((reader) => can(reader.actor, PORTAL_ORDER_REQUESTS_MANAGE, place))
    if (can(writer.actor, PORTAL_ORDER_REQUESTS_MANAGE, place)) throw new InvalidStateError(WORDS.YOU_MAY[writer.locale])
    if (may.length === 0) throw new InvalidStateError(WORDS.NOBODY[writer.locale])
    const before = await tools.tx.auditLog.findFirst({ where: { action: ACTION, recordType: 'PortalOrderRequest', recordId: row.id, after: { path: ['told'], equals: true }, at: { gte: new Date(tools.now.getTime() - AGAIN_MS) } }, select: { id: true } })
    tools.audit({ action: ACTION, recordType: 'PortalOrderRequest', recordId: row.id, companyId: writer.companyId, after: { told: before === null }, as: own.as })
    if (before === null) tools.emit({ type: 'portal_order_request.send_asked', subject: row.id, companyId: writer.companyId, payload: { requestId: row.id, partyId: writer.partyId, askedById: writer.userId } })
    return { names: may.map((reader) => reader.displayName), again: before !== null }
  })
  return result
}
