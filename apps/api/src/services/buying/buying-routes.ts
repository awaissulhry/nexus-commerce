/** Small helpers of every Buying route: the refusal in words, the key of a press, and who may give a second yes. */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { assertRequestPermission } from '../../lib/auth/request-permission.js'
import { logger } from '../../utils/logger.js'
import { financialFilterHookWith } from '../../lib/auth/field-filter.js'
import { BuyingError } from './buying-error.js'
import { BUYING_MONEY } from './buying-money.js'

const withoutMoney = financialFilterHookWith(BUYING_MONEY)

/** Runs the work and answers a refusal with its status, its code and its words. `error` is the sentence people read. */
export async function buying<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T | FastifyReply> {
  try {
    return await work()
  } catch (error) {
    // A refusal passes the money filter too, also on the older routes, which do not have it.
    if (error instanceof BuyingError) return reply.code(error.status).send(await withoutMoney(reply.request, reply, { error: error.message, code: error.code, ...error.more }) as object)
    if ((error as { message?: string })?.message === 'REVISION_CHANGED') throw error
    logger.error('buying route failed', { error: error instanceof Error ? error.message : String(error) })
    return reply.code(500).send({ error: 'Something went wrong on our side. Nothing was saved. Try again.', code: 'FAILED' })
  }
}

/** One press, one order: the key the page made for this press (header Idempotency-Key), apart for each kind of press. */
export function pressKey(request: FastifyRequest, kind: string): string | null {
  const key = request.headers['idempotency-key']
  return typeof key === 'string' && key.trim() ? `${kind}:${key.trim().slice(0, 120)}` : null
}

export async function mayApproveOrders(request: FastifyRequest): Promise<boolean> {
  try { await assertRequestPermission(request, 'po.approve'); return true } catch { return false }
}

/** The supplier's link reads every price and answers in the supplier's name: for people who may make orders AND see that money. */
export async function mayCopyLink(request: FastifyRequest): Promise<boolean> {
  try { await assertRequestPermission(request, 'po.create') } catch { return false }
  return maySeeSupplierMoney(request)
}

/** May this person see what we pay suppliers? Asked where the ORDER of rows or a filter would tell it. */
export async function maySeeSupplierMoney(request: FastifyRequest): Promise<boolean> {
  // The same two rights as the field filter: "all money" opens this part too.
  for (const right of [FIELDS.financialsSuppliersView, FIELDS.financialsView]) { try { await assertRequestPermission(request, right); return true } catch { /* the next one may do */ } }
  return false
}
