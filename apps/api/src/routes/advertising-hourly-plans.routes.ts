/**
 * The reads of the Hourly bids page and of the page that makes or changes one plan
 * (services/advertising/hourly-plans/reads.service.ts). The plans themselves are saved where they always were
 * (/advertising/rank-schedule-groups, advertising.routes.ts).
 *
 *   GET  /advertising/hourly-plans/board              the list in one read: every campaign a plan can hold with its 30 days,
 *                                                     its normal bid in the middle, whether Nexus may change it, today's
 *                                                     changes; the special days; whether plans set anything now
 *   GET  /advertising/hourly-plans/without?markets=&days=&limit=
 *                                                     the campaigns no plan holds, biggest spenders first, and what stands
 *                                                     beside them (plan off, Brands, Display, archived)
 *   POST /advertising/hourly-plans/touch              { campaignIds, timezone }: what a plan would touch, saved or not
 *   POST /advertising/hourly-plans/hours              { campaignIds, timezone, days }: what their ads did in each hour of the
 *                                                     week over the last full weeks
 *   POST /advertising/hourly-plans/writes             { campaignIds, windows, defaultTargetKey, values }: about how many
 *                                                     changes a day this week sends, saved or not
 *   GET  /advertising/rank-schedule-groups/:id/versions?limit=   the saved versions of a plan, newest first
 *
 * Reads only, the three POSTs too (their question is too long for an address): ads.view (permissions-manifest.ts). Money a
 * person may not see is taken out. No Prisma here (scripts/check-route-prisma-ratchet.mjs).
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHookWith } from '../lib/auth/field-filter.js'
import { campaignsWithoutPlan, hourlyBoard, HOURLY_PLANS_MONEY_KEYS, planHours, planTouch, planVersions, planWrites } from '../services/advertising/hourly-plans/reads.service.js'

const MONEY = Object.fromEntries(HOURLY_PLANS_MONEY_KEYS.map((k) => [k, FIELDS.financialsAdspendView]))
const ID = z.string().trim().min(1).max(64)
const IDS = z.array(ID).max(2000)
const MARKETS = z.string().trim().max(400).optional().transform((s) => (s ?? '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)))
const WITHOUT = z.object({ markets: MARKETS, days: z.coerce.number().int().min(7).max(90).default(30), limit: z.coerce.number().int().min(1).max(500).default(200) })
const TOUCH = z.object({ campaignIds: IDS, timezone: z.string().max(40).optional() })
const HOURS = TOUCH.extend({ days: z.coerce.number().int().min(7).max(182).default(56) })
const WRITES = z.object({ campaignIds: IDS, windows: z.array(z.unknown()).max(2000), defaultTargetKey: z.string().max(120).nullable().default(null), values: z.record(z.string(), z.unknown()).nullish() })
const VERSIONS = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) })

async function answer<Q, T>(reply: FastifyReply, schema: z.ZodType<Q>, asked: unknown, work: (q: Q) => Promise<T>) {
  const parsed = schema.safeParse(asked ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return reply.code(400).send({ error: issue ? `${issue.path.join('.') || 'question'}: ${issue.message}` : 'this read does not take that question' })
  }
  reply.header('Cache-Control', 'no-store')
  return work(parsed.data)
}

const advertisingHourlyPlansRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(MONEY))
  app.get('/advertising/hourly-plans/board', (_request, reply) => answer(reply, z.object({}), {}, () => hourlyBoard()))
  app.get('/advertising/hourly-plans/without', (request, reply) => answer(reply, WITHOUT, request.query, (q) => campaignsWithoutPlan(q)))
  app.post('/advertising/hourly-plans/touch', (request, reply) => answer(reply, TOUCH, request.body, (q) => planTouch(q)))
  app.post('/advertising/hourly-plans/hours', (request, reply) => answer(reply, HOURS, request.body, (q) => planHours(q)))
  app.post('/advertising/hourly-plans/writes', (request, reply) => answer(reply, WRITES, request.body, (q) => planWrites(q)))
  app.get('/advertising/rank-schedule-groups/:id/versions', (request, reply) => {
    const id = ID.safeParse((request.params as { id?: string }).id)
    if (!id.success) return reply.code(400).send({ error: 'which plan?' })
    return answer(reply, VERSIONS, request.query, (q) => planVersions(id.data, q.limit))
  })
}

export default advertisingHourlyPlansRoutes
