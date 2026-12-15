/**
 * FBA v3 FB-10 — per-market FBA settings (board design/fba-v3/F41FbaSettingsV3: capacity, Seller Central terms, pallets,
 * box content). Nothing here calls Amazon, writes an FBA quantity or switches Auto on.
 *
 *   GET /api/fba/inbound/settings/markets                (every active Amazon market; defaults where nothing is saved)
 *       → { markets: [{ marketplace, source: MARKET | DEFAULTS, active, termsAccepted, partneredTermsAcceptedAt,
 *           partneredTermsAcceptedBy, palletPcpConfirmed, palletPcpConfirmedAt, palletPcpConfirmedBy, boxContentMode,
 *           capacity: { "YYYY-MM": { m3ByType: { STANDARD: 18.4, … }, enteredAt, enteredBy } }, updatedAt, updatedBy }],
 *           storageTypes, boxContentModes, capacityStaleDays }
 *   PUT /api/fba/inbound/settings/markets/:marketplace   (Idempotency-Key) only the fields sent:
 *       { termsAccepted?: boolean, palletPcpConfirmed?: boolean, boxContentMode?: 'API' | 'BARCODE_2D',
 *         capacity?: [{ month: 'YYYY-MM', m3ByType: { STANDARD?: m³, OVERSIZE?, APPAREL?, FOOTWEAR?, EXTRA_LARGE? } | null }] }
 *       FB-17d: { expectUpdatedAt?: ISO | null } — the updatedAt read (null = never saved); another → 409 CHANGED { words }.
 *       → the market as stored (the GET's row shape). 400 REFUSED · 403 FORBIDDEN (Owner-only part) · 401/403 from RBAC.
 *
 * Permission: under `/api/fba/inbound` → `inbound.manage` read and write (permissions-manifest.ts), like the FBA
 * automation settings. Owner-only parts (tick terms, type capacity, pallets ON) are checked in the service with
 * `isOwner` = the session's roleKeys holding 'OWNER' (OWNER_ROLE_KEY) — never a body field. Who ticked = the session
 * user. Zero database calls here (check-route-prisma-ratchet).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { OWNER_ROLE_KEY } from '../lib/auth/guards.js'
import { FbaAutoError, type FbaAutoActor } from '../services/fba-automation/common.js'
import { listMarketSettings, saveMarketSetting } from '../services/fba-automation/market-settings.service.js'

function actorOf(request: FastifyRequest): FbaAutoActor {
  const user = request.authUser
  return { actor: user?.email ?? user?.id ?? 'fba-settings', userId: user?.id ?? null, isOwner: user?.roleKeys?.includes(OWNER_ROLE_KEY) ?? false }
}

async function answer<T>(reply: FastifyReply, work: () => Promise<T>) {
  try {
    return reply.send(await work())
  } catch (error) {
    if (error instanceof FbaAutoError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message, ...(error.code === 'CHANGED' ? { words: error.message } : {}) })
    // Never log a request body: only the route and the message.
    reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-market-settings] failed')
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
  }
}

export default async function fbaMarketSettingsRoutes(app: FastifyInstance) {
  app.get('/fba/inbound/settings/markets', async (_request, reply) => answer(reply, () => listMarketSettings()))
  app.put('/fba/inbound/settings/markets/:marketplace', async (request, reply) => {
    const { marketplace } = request.params as { marketplace: string }
    return answer(reply, () => saveMarketSetting(marketplace, request.body ?? {}, actorOf(request)))
  })
}
