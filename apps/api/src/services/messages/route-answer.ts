/**
 * Messages — how every route of this area answers. A refusal is `{ error: a sentence, code, … }` with its status. Any other
 * fault is one plain 500 whose log line names the kind of error only: a database error can carry the words of a buyer.
 */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { REFUSAL_WORDS } from '@nexus/shared/messages'
import { logger } from '../../utils/logger.js'
import { MessageRefusal } from './refusal.js'

export async function answering<T>(reply: FastifyReply, what: string, work: () => Promise<T>): Promise<T | FastifyReply> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof MessageRefusal) return reply.code(error.statusCode).send({ error: error.message, code: error.code, ...error.extra })
    const status = (error as { statusCode?: number }).statusCode
    if (status === 401 || status === 403) throw error
    logger.error(`messages: ${what} failed`, { kind: error instanceof Error ? error.name : typeof error, code: (error as { code?: string }).code ?? null })
    return reply.code(500).send({ error: 'Nexus could not do this. Try again.', code: 'BROKE' })
  }
}
export const notReady = (reply: FastifyReply) => reply.code(501).send({ error: REFUSAL_WORDS.NOT_READY, code: 'NOT_READY' })

export const bodyOf = (request: FastifyRequest): Record<string, unknown> => (request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? (request.body as Record<string, unknown>) : {})
export const idsOf = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length < 100))] : [])
/** One press, one message: the page's Idempotency-Key, else a key of this request alone. */
export function pressKey(request: FastifyRequest): string {
  const header = request.headers['idempotency-key']
  const key = (Array.isArray(header) ? header[0] : header)?.trim()
  return `press:${key ? key.slice(0, 200) : randomUUID()}`
}
