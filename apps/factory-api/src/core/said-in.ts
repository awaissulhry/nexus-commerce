import { AsyncLocalStorage } from 'node:async_hooks'
import type { FastifyInstance } from 'fastify'
import { saidIn } from '@nexus/factory-domain/core/errors'

/**
 * A refusal finds its Italian by its English sentence (factory-domain core/errors.ts `said`). Each request keeps its own sentences: the answer of one person
 * never depends on what somebody else was told a moment ago, not even on whether its Italian is there.
 */
const sentences = new AsyncLocalStorage<Map<string, string>>()
saidIn(() => sentences.getStore())

declare module 'fastify' {
  interface FastifyRequest {
    said: Map<string, string> | null
  }
}

export function installSaidIn(app: FastifyInstance): void {
  app.decorateRequest('said', null)
  // With a callback: what runs inside it keeps the place.
  app.addHook('onRequest', (request, _reply, done) => {
    request.said = new Map()
    sentences.run(request.said, done)
  })
  // The body is read outside of it: once more for the handler.
  app.addHook('preValidation', (request, _reply, done) => sentences.run(request.said ?? new Map(), done))
}
