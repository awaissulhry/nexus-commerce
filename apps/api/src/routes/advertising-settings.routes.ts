/**
 * The page Ads settings over HTTP (services/advertising/settings/). Every setting is saved where it always was: a limit by the ads strategy
 * (/advertising/automation/strategy), a raise limit by /advertising/spend-ceilings, the brakes by /advertising/automation/thresholds, a
 * market by /advertising/connection/…; here is what the page reads beside them.
 *
 *   GET  /advertising/ads-settings/limits     the limits of every market in one table, what is used of them, and what they stopped in 7 days
 *   GET  /advertising/ads-settings/older-limit?market=IT&min=30&max=90   what moves when the older limit of a market goes and these cents stand in its place
 *   POST /advertising/ads-settings/older-limit/drop   { market, understood }  takes it away; what lets a bid go higher needs settings.security.manage and the tick
 *   POST /advertising/ads-settings/older-limit/back   { market }  the one that was taken away stands there again, from the log of Nexus
 *   GET  /advertising/ads-settings/connections  every market of Amazon and eBay: read, open for changes, campaigns let in, last read, last change
 *   GET  /advertising/ads-settings/trust      what is not the same in Nexus and at Amazon, by name; what was put right in 7 days
 *   POST /advertising/ads-settings/compare    compare all values now, in the background; it changes nothing at Amazon and repairs nothing
 *   POST /advertising/ads-settings/take       { items: [{ id, seen }] }  Nexus takes the value of the shop; only the copy in Nexus changes
 *   POST /advertising/ads-settings/take-back  { ids }                    puts back what Nexus had
 *
 * Reads: ads.view; money only with the right to see it. Writes: ads.campaigns.manage.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { z } from 'zod'
import { financialFilterHookWith } from '../lib/auth/field-filter.js'
import { hasPermission } from '../lib/auth/rbac.js'
import { refusalWithoutAmounts, withoutAmounts } from '../services/advertising/one/history.js'
import { readConnections } from '../services/advertising/settings/connections.js'
import { readLimits } from '../services/advertising/settings/limits.js'
import { dropOlderLimit, olderLimitLook, putBackOlderLimit } from '../services/advertising/settings/older-limit.js'
import { readTrust, startCompare, takeBack, takeTheirs } from '../services/advertising/settings/trust.js'
import { noteUnknownFields } from '../services/advertising/known-fields.js'
import { answer, rightsOf } from './advertising-manager.routes.js'

const TAKE = z.object({ items: z.array(z.object({ id: z.string().min(1).max(64), seen: z.string().max(400).nullable() })).min(1).max(500) }), BACK = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(500) })
const cents = z.string().max(9).optional().transform((v) => (v ? Number(v) : null)).refine((v) => v === null || (Number.isInteger(v) && v >= 0), 'whole cents')
const OLDER = z.object({ market: z.string().min(2).max(20), min: cents, max: cents }), DROP = z.object({ market: z.string().min(2).max(20), understood: z.boolean().default(false) })
/** To let more happen is the right of the security settings, as every raise of the ads strategy. The same switch as the rights to money. */
const mayRaise = (request: FastifyRequest): boolean => (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') || (!!request.__rbacResolved && hasPermission(request.__rbacResolved, FEATURES.settingsSecurityManage))
const personOf = (request: FastifyRequest): string | undefined => { const id = (request as { authUser?: { id?: string } }).authUser?.id; return id ? `user:${id}` : undefined }
const SPEND = ['spentCents', 'capCents', 'usedCents', 'minBidCents', 'maxBidCents', 'targetAcosPct', 'nexusCents', 'shopCents', 'fromCents', 'toCents']
export const ADS_SETTINGS_MONEY: Readonly<Record<string, string>> = Object.fromEntries(SPEND.map((k) => [k, FIELDS.financialsAdspendView]))

const advertisingSettingsRoutes: FastifyPluginAsync = async (app) => {
  noteUnknownFields(app) // known-fields.ts
  app.addHook('preSerialization', financialFilterHookWith(ADS_SETTINGS_MONEY))
  app.get('/advertising/ads-settings/limits', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const a = await readLimits()
    // What a limit stopped is told in a sentence with the bid and the limit in it: "bid 71¢ exceeds the 70¢ ceiling". The filter by field names does not see it.
    return rightsOf(request).adSpend ? a : { ...a, stopped: { ...a.stopped, lines: a.stopped.lines.map((l) => ({ ...l, reason: l.reason && refusalWithoutAmounts(withoutAmounts(l.reason)) })) } }
  })
  app.get('/advertising/ads-settings/older-limit', (request, reply) => answer(reply, OLDER, request.query, async (q) => ({ look: await olderLimitLook(q.market, { min: q.min, max: q.max }), mayRaise: mayRaise(request) })))
  app.post('/advertising/ads-settings/older-limit/drop', async (request, reply) => {
    const b = DROP.safeParse(request.body)
    if (!b.success) return reply.code(400).send({ error: 'Name the market.' })
    if (!rightsOf(request).adSpend) return reply.code(403).send({ error: 'You need the permission to see money to change a limit.' })
    const out = await dropOlderLimit(b.data.market, { understood: b.data.understood, mayRaise: mayRaise(request) }, personOf(request) ?? 'user:anonymous')
    return reply.code(out.status).send('went' in out ? { ok: true, went: out.went } : { error: out.error })
  })
  app.post('/advertising/ads-settings/older-limit/back', async (request, reply) => {
    const b = DROP.pick({ market: true }).safeParse(request.body)
    if (!b.success) return reply.code(400).send({ error: 'Name the market.' })
    if (!rightsOf(request).adSpend) return reply.code(403).send({ error: 'You need the permission to see money to change a limit.' })
    const out = await putBackOlderLimit(b.data.market, personOf(request) ?? 'user:anonymous')
    return reply.code(out.status).send('error' in out ? { error: out.error } : { ok: true })
  })
  app.get('/advertising/ads-settings/connections', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readConnections() })
  app.get('/advertising/ads-settings/trust', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readTrust() })
  app.post('/advertising/ads-settings/compare', async () => startCompare(async (runId) => { const { runStructuralReconcileCron } = await import('../jobs/ads-structural-reconcile.job.js'); await runStructuralReconcileCron({ byHand: true, runId }) }))
  app.post('/advertising/ads-settings/take', async (request, reply) => { const b = TAKE.safeParse(request.body); return b.success ? takeTheirs(b.data.items as Array<{ id: string; seen: string | null }>, personOf(request)) : reply.code(400).send({ error: 'Send the lines to take, 500 at most.' }) })
  app.post('/advertising/ads-settings/take-back', async (request, reply) => { const b = BACK.safeParse(request.body); return b.success ? takeBack(b.data.ids, personOf(request)) : reply.code(400).send({ error: 'Send the lines to take back, 500 at most.' }) })
}
export default advertisingSettingsRoutes
