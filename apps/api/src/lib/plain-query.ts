/**
 * What the address of a request may hold, asked once for every route (25 December 2026).
 *
 *   a zero byte        No keyboard types it and PostgreSQL refuses it: ten searches answered 500. Now 400 with words.
 *   a search twice     `?q=a&q=b` arrives as a list, while every route reads a text: four pages answered 500. The first one counts.
 *                      Only the names that are one text everywhere; a filter may stand there twice on purpose.
 */
import type { FastifyInstance } from 'fastify'

const ONE_TEXT = ['q', 'search', 'page', 'pageSize', 'cursor'] as const

export function installPlainQuery(app: FastifyInstance): void {
  app.addHook('onRequest', async (request, reply) => {
    if (/%00|\0/.test(request.raw.url ?? '')) return reply.code(400).send({ error: 'This address holds a sign that cannot be read. Type the words again.', code: 'BAD_ADDRESS' })
    const query = request.query as Record<string, unknown> | null
    if (query) for (const name of ONE_TEXT) { const value = query[name]; if (Array.isArray(value)) query[name] = value[0] }
  })
}
