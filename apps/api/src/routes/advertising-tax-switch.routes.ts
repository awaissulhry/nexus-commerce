/**
 * The switches "take the sales tax out of what a sale leaves for ads" (services/advertising/tax-switch.service.ts).
 *
 *   GET  /advertising/automation/tax-out              both: on or off, since when, by whom, the last press, which markets keep the number of today;
 *                                                     `rates`: a currency of these markets whose exchange rate is missing or old (ads-core/cost-money.ts)
 *   GET  /advertising/automation/tax-out/:shop/look   ?to=on|off  what changes at the first look, which right the person misses for the press, and who has it
 *   POST /advertising/automation/tax-out/:shop        { on: true, seen } or { on: false, seen, understood: true }. 409 with the new look when `seen` is not
 *                                                     what stands now, or when "off" was not ticked
 *
 * Reads: ads.view, the money only with its own right. The press: ads.automation.manage and the right to see margins, because a person
 * switches only what they saw. "Off" lets ads cost more: it also needs settings.security.manage, as every raise of a limit.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { ADS_TAX_SHOPS, taxNeedsSays, type AdsTaxLookAnswer, type AdsTaxShop, type AdsTaxSwitches } from '@nexus/shared/ads-tax-switch'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { z } from 'zod'
import { financialFilterHookWith, type MoneyKeys } from '../lib/auth/field-filter.js'
import { hasPermission } from '../lib/auth/rbac.js'
import { ratesSay } from '../services/ads-core/cost-money.js'
import { lookBefore, pressTaxSwitch, readTaxSwitch, whoHolds } from '../services/advertising/tax-switch.service.js'

const SHOP = z.object({ shop: z.string().transform((s) => s.toUpperCase()).pipe(z.enum(ADS_TAX_SHOPS)) })
const TO = z.object({ to: z.enum(['on', 'off']).default('on') })
const PRESS = z.object({ on: z.boolean(), seen: z.string().max(64).nullish(), understood: z.boolean().default(false) })
/** What a sale leaves is a margin; a rate is what the ads cost. */
export const TAX_SWITCH_MONEY: MoneyKeys = { limitTax: FIELDS.financialsMarginsView, losses: FIELDS.financialsMarginsView, ratePct: FIELDS.financialsAdspendView, firstRatePct: FIELDS.financialsAdspendView, fromPct: FIELDS.financialsAdspendView, toPct: FIELDS.financialsAdspendView }

const personOf = (request: FastifyRequest): string => { const id = (request as { authUser?: { id?: string } }).authUser?.id; return `user:${id ?? 'anonymous'}` }
/** Rights hold where they are switched on, as for the money (rightsOf, advertising-manager.routes.ts). */
const unguarded = () => process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1'
const NEEDED: ReadonlyArray<readonly [NonNullable<AdsTaxLookAnswer['needs']>, readonly string[]]> = [
  ['automation', [FEATURES.adsAutomationManage]], ['money', [FIELDS.financialsMarginsView, FIELDS.financialsAdspendView]], ['raise', [FEATURES.settingsSecurityManage]],
]
async function rightFor(request: FastifyRequest, to: 'on' | 'off'): Promise<Pick<AdsTaxLookAnswer, 'needs' | 'who'>> {
  const asked = NEEDED.filter(([need]) => need !== 'raise' || to === 'off'), mine = request.__rbacResolved
  const missing = unguarded() ? undefined : asked.find(([, rights]) => !mine || !rights.every((r) => hasPermission(mine, r)))
  return missing ? { needs: missing[0], who: await whoHolds(asked.flatMap(([, rights]) => rights)) } : { needs: null, who: [] }
}

const advertisingTaxSwitchRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(TAX_SWITCH_MONEY))
  app.get('/advertising/automation/tax-out', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const shops = await Promise.all(ADS_TAX_SHOPS.map((shop) => readTaxSwitch(shop))), markets = shops.flatMap((s) => s.markets.map((m) => ({ shop: s.shop, market: m.market })))
    const rates = await ratesSay(markets, new Date().toISOString().slice(0, 10))
    return { shops, ...(rates.length ? { rates } : {}) } satisfies AdsTaxSwitches
  })
  app.get('/advertising/automation/tax-out/:shop/look', async (request, reply) => {
    const shop = SHOP.safeParse(request.params), to = TO.safeParse(request.query)
    if (!shop.success || !to.success) return reply.code(400).send({ error: 'Ask for amazon or ebay, and to=on or to=off.' })
    reply.header('Cache-Control', 'no-store')
    const [look, right] = await Promise.all([lookBefore(shop.data.shop as AdsTaxShop, to.data.to), rightFor(request, to.data.to)])
    return { look, ...right } satisfies AdsTaxLookAnswer
  })
  app.post('/advertising/automation/tax-out/:shop', async (request, reply) => {
    const shop = SHOP.safeParse(request.params), press = PRESS.safeParse(request.body)
    if (!shop.success || !press.success) return reply.code(400).send({ error: 'Send on: true or on: false, with what you saw.' })
    const right = await rightFor(request, press.data.on ? 'on' : 'off')
    if (right.needs) return reply.code(403).send({ error: taxNeedsSays(right) })
    const out = await pressTaxSwitch(shop.data.shop as AdsTaxShop, press.data as { on: boolean; seen?: string | null; understood?: boolean }, personOf(request))
    return out.ok ? out : reply.code(409).send(out)
  })
}
export default advertisingTaxSwitchRoutes
