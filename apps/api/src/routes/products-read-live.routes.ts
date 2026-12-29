/**
 * Products › "Read from the shop" for ticked products (28 December 2026). Looking asks Amazon or eBay for one listing at a time;
 * taking over writes Nexus only. The right is the one of the older file pages (`listings.flatfile.edit`); taking over also needs
 * the right to change products, and a price in it the right to change prices.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { FEATURES } from '@nexus/shared/permissions'
import { assertRequestPermission } from '../lib/auth/request-permission.js'
import { WorkspaceScopeError } from '../services/pim/workspace-destination.js'
import { livePlaces, readLive, ReadLiveError, takeLive, undoLive, type LiveTake } from '../services/products-tabs/read-live.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const texts = (value: unknown, max: number) => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && !!v.trim()))].slice(0, max) : [])
const body = (request: FastifyRequest) => (request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>
const person = (request: FastifyRequest) => ({ id: request.authUser?.id ?? null, name: request.authUser?.displayName || request.authUser?.email || null, ip: request.ip, can: permissionCheckerFor(request) })
/** What a person can be told goes out as one sentence; everything else is a fault and stays one. */
function answer(reply: FastifyReply, error: unknown) {
  if (error instanceof ReadLiveError || error instanceof WorkspaceScopeError) return reply.code(error.statusCode).send({ error: error.message })
  throw error
}
const valueOf = (v: unknown): LiveTake['value'] => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : '')
const takesOf = (value: unknown): LiveTake[] => (Array.isArray(value) ? value : []).map((raw) => { const t = (raw ?? {}) as Record<string, unknown>; return { fact: text(t.fact), productIds: texts(t.productIds, 1_000), was: typeof t.was === 'string' ? t.was : '', value: valueOf(t.value) } })

export default async function productsReadLiveRoutes(fastify: FastifyInstance) {
  fastify.post('/products-tabs/read-live/places', async (request, reply) => { try { return await livePlaces(texts(body(request).ids, 5_000)) } catch (error) { return answer(reply, error) } })
  fastify.post('/products-tabs/read-live/look', async (request, reply) => { const b = body(request); try { return await readLive(text(b.id), text(b.spot), person(request)) } catch (error) { return answer(reply, error) } })
  fastify.post('/products-tabs/read-live/take', async (request, reply) => {
    const b = body(request)
    try {
      await assertRequestPermission(request, FEATURES.productsEdit)
      return await takeLive(text(b.id), text(b.spot), takesOf(b.take), text(b.readAt), person(request))
    } catch (error) { return answer(reply, error) }
  })
  fastify.post('/products-tabs/read-live/undo', async (request, reply) => { try { await assertRequestPermission(request, FEATURES.productsEdit); return await undoLive(text(body(request).undo), person(request)) } catch (error) { return answer(reply, error) } })
}
