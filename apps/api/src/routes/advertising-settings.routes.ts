/**
 * The page Ads settings over HTTP (services/advertising/settings/). Every setting is saved where it always was: a limit by the ads strategy
 * (/advertising/automation/strategy), a raise limit by /advertising/spend-ceilings, the brakes by /advertising/automation/thresholds, a
 * market by /advertising/connection/…; here is what the page reads beside them.
 *
 *   GET  /advertising/ads-settings/limits     the limits of every market in one table, what is used of them, and what they stopped in 7 days
 *   GET  /advertising/ads-settings/connections  every market of Amazon and eBay: read, open for changes, campaigns let in, last read, last change
 *   GET  /advertising/ads-settings/trust      what is not the same in Nexus and at Amazon, by name; what was put right in 7 days
 *   POST /advertising/ads-settings/compare    compare all values now, in the background; it changes nothing at Amazon and repairs nothing
 *   POST /advertising/ads-settings/take       { items: [{ id, seen }] }  Nexus takes the value of the shop; only the copy in Nexus changes
 *   POST /advertising/ads-settings/take-back  { ids }                    puts back what Nexus had
 *
 * Reads: ads.view; money only with the right to see it. Writes: ads.campaigns.manage.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { z } from 'zod'
import { financialFilterHookWith } from '../lib/auth/field-filter.js'
import { readConnections } from '../services/advertising/settings/connections.js'
import { readLimits } from '../services/advertising/settings/limits.js'
import { readTrust, startCompare, takeBack, takeTheirs } from '../services/advertising/settings/trust.js'

const TAKE = z.object({ items: z.array(z.object({ id: z.string().min(1).max(64), seen: z.string().max(400).nullable() })).min(1).max(500) }), BACK = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(500) })
const personOf = (request: FastifyRequest): string | undefined => { const id = (request as { authUser?: { id?: string } }).authUser?.id; return id ? `user:${id}` : undefined }
const SPEND = ['spentCents', 'capCents', 'usedCents', 'minBidCents', 'maxBidCents', 'targetAcosPct', 'nexusCents', 'shopCents']
export const ADS_SETTINGS_MONEY: Readonly<Record<string, string>> = Object.fromEntries(SPEND.map((k) => [k, FIELDS.financialsAdspendView]))

const advertisingSettingsRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(ADS_SETTINGS_MONEY))
  app.get('/advertising/ads-settings/limits', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readLimits() })
  app.get('/advertising/ads-settings/connections', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readConnections() })
  app.get('/advertising/ads-settings/trust', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readTrust() })
  app.post('/advertising/ads-settings/compare', async () => startCompare(async () => { const { runStructuralReconcileCron } = await import('../jobs/ads-structural-reconcile.job.js'); await runStructuralReconcileCron({ byHand: true }) }))
  app.post('/advertising/ads-settings/take', async (request, reply) => { const b = TAKE.safeParse(request.body); return b.success ? takeTheirs(b.data.items as Array<{ id: string; seen: string | null }>, personOf(request)) : reply.code(400).send({ error: 'Send the lines to take, 500 at most.' }) })
  app.post('/advertising/ads-settings/take-back', async (request, reply) => { const b = BACK.safeParse(request.body); return b.success ? takeBack(b.data.ids, personOf(request)) : reply.code(400).send({ error: 'Send the lines to take back, 500 at most.' }) })
}
export default advertisingSettingsRoutes
