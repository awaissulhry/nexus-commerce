/**
 * The page Ads settings over HTTP (services/advertising/settings/). Every setting is saved where it always was: a limit by the ads strategy
 * (/advertising/automation/strategy), a raise limit by /advertising/spend-ceilings, the brakes by /advertising/automation/thresholds, a
 * market by /advertising/connection/…; here is what the page reads beside them.
 *
 *   GET  /advertising/ads-settings/limits     the limits of every market in one table, what is used of them, and what they stopped in 7 days
 *
 * Reads: ads.view; money only with the right to see it.
 */
import type { FastifyPluginAsync } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHookWith } from '../lib/auth/field-filter.js'
import { readLimits } from '../services/advertising/settings/limits.js'

const SPEND = ['spentCents', 'capCents', 'usedCents', 'minBidCents', 'maxBidCents', 'targetAcosPct']
export const ADS_SETTINGS_MONEY: Readonly<Record<string, string>> = Object.fromEntries(SPEND.map((k) => [k, FIELDS.financialsAdspendView]))

const advertisingSettingsRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(ADS_SETTINGS_MONEY))
  app.get('/advertising/ads-settings/limits', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return readLimits() })
}
export default advertisingSettingsRoutes
