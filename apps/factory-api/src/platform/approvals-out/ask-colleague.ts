import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { PORTAL_APPROVE } from '@nexus/factory-domain/auth/partners/permissions'
import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { idempotencyKeyFrom } from '../../core/command'
import { asPerson } from '../portal/tasks/as-person'
import { commandOn } from '../portal/tasks/clock'
import { partyReaders } from '../portal/tasks/people'
import { portalWho, sees } from './answer'
import { readPartner, RECORD, REQUEST_GONE } from './store'

/**
 * "Ask Bianca": a person of the customer reads a question with an amount in it, but their role sees no prices, so they cannot answer it. One
 * press tells the colleagues who can (they are named on the row): each reads it in the bell. Once a day for one question, so nobody is
 * pressed. The one who asks never reads the amount, nor here.
 */

/** Who may answer a question with an amount: the right to approve and the price grain. */
export const mayAnswerPriced = (actor: Actor, place: { readonly companyId: string; readonly partyId: string }): boolean => can(actor, PORTAL_APPROVE, place) && heldGrains(actor).has('price')

/** The colleagues who may, by name; without the one who reads. */
export async function colleaguesWhoMay(client: FactoryClient, tenantId: string, place: { readonly companyId: string; readonly partyId: string }, readerId: string | null, now: Date): Promise<string[]> {
  return (await partyReaders(client, tenantId, place.partyId, place.companyId, now)).filter((reader) => reader.personId !== readerId && mayAnswerPriced(reader.actor, place)).map((reader) => reader.displayName)
}

/** Whether anybody of the customer who reads its questions sees prices (a priced file, not only a question about a price). */
export async function somebodySeesPrices(client: FactoryClient, tenantId: string, place: { readonly companyId: string; readonly partyId: string }, now: Date): Promise<boolean> {
  return (await partyReaders(client, tenantId, place.partyId, place.companyId, now)).some((reader) => can(reader.actor, PORTAL_APPROVALS_VIEW, place) && heldGrains(reader.actor).has('price'))
}

const DAY_MS = 86_400_000
const WORDS = {
  NOBODY: { it: 'Nessuno dei vostri colleghi può rispondere: scrivete alla fabbrica nella chat.', en: 'None of your colleagues can answer this. Write to the factory in the chat.' },
  GONE: { it: 'Questa domanda non aspetta più.', en: 'This question no longer waits.' },
} as const

/** POST /portal/approvals/:requestId/ask-colleague */
export async function askColleague(app: FastifyInstance, request: FastifyRequest, requestId: string): Promise<{ readonly names: string[]; readonly again: boolean }> {
  const who = portalWho(request)
  if (who.preview || !who.userId) throw new ForbiddenError('A preview reads the portal; it asks nobody.', 'Questa è solo un’anteprima del portale: non chiede niente a nessuno.')
  const row = isUuid(requestId) ? await request.withClient((client) => readPartner(client, requestId)) : null
  if (!row || row.partyId !== who.partyId || row.companyId !== who.companyId || !sees(request, row)) throw new NotFoundError(REQUEST_GONE)
  if (row.status !== 'OPEN') throw new InvalidStateError(WORDS.GONE[who.locale])
  const { userId } = who
  const own = asPerson(request, { ...who, userId })
  const { result } = await commandOn(app, own.caller, { name: 'approvalsOut.askColleague', idempotencyKey: idempotencyKeyFrom(request), input: { requestId, userId } }, async (tools) => {
    const names = await colleaguesWhoMay(tools.tx as unknown as FactoryClient, who.tenantId, who, userId, tools.now)
    if (names.length === 0) throw new InvalidStateError(WORDS.NOBODY[who.locale])
    const before = await tools.tx.auditLog.findFirst({ where: { action: 'approvalsOut.askColleague', recordType: RECORD, recordId: requestId, after: { path: ['told'], equals: true }, at: { gte: new Date(tools.now.getTime() - DAY_MS) } }, select: { id: true } })
    tools.audit({ action: 'approvalsOut.askColleague', recordType: RECORD, recordId: requestId, companyId: row.companyId, after: { told: before === null }, as: own.as })
    if (before === null) tools.emit({ type: 'approval_request.colleague_asked', subject: requestId, companyId: row.companyId, payload: { requestId, partyId: row.partyId, askedById: userId } })
    return { names: [...names], again: before !== null }
  })
  return result
}
