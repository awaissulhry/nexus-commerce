/**
 * The switches "take the sales tax out of what a sale leaves for ads" (services/advertising/tax-switch.service.ts).
 *
 *   GET  /advertising/automation/tax-out              both: on or off, since when, by whom, the last press, which markets keep the number of today
 *   GET  /advertising/automation/tax-out/:shop/look   ?to=on|off  what changes at the first look, or what "off again" does and does not
 *   POST /advertising/automation/tax-out/:shop        { on: true, seen } or { on: false }. 409 with the new look when `seen` is not what stands now
 *
 * Reads: ads.view, the money only with its own right. The press: ads.automation.manage.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { ADS_TAX_SHOPS, type AdsTaxShop } from '@nexus/shared/ads-tax-switch'
import { FIELDS } from '@nexus/shared/permissions'
import { z } from 'zod'
import { financialFilterHookWith, type MoneyKeys } from '../lib/auth/field-filter.js'
import { pressTaxSwitch, readTaxSwitch, taxLook } from '../services/advertising/tax-switch.service.js'

const SHOP = z.object({ shop: z.string().transform((s) => s.toUpperCase()).pipe(z.enum(ADS_TAX_SHOPS)) })
const TO = z.object({ to: z.enum(['on', 'off']).default('on') })
const PRESS = z.discriminatedUnion('on', [z.object({ on: z.literal(true), seen: z.string().max(64).nullish() }), z.object({ on: z.literal(false) })])
/** What a sale leaves is a margin; a rate is what the ads cost. */
export const TAX_SWITCH_MONEY: MoneyKeys = { limitTax: FIELDS.financialsMarginsView, ratePct: FIELDS.financialsAdspendView, firstRatePct: FIELDS.financialsAdspendView, fromPct: FIELDS.financialsAdspendView, toPct: FIELDS.financialsAdspendView }

const personOf = (request: FastifyRequest): string => { const id = (request as { authUser?: { id?: string } }).authUser?.id; return `user:${id ?? 'anonymous'}` }

const advertisingTaxSwitchRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preSerialization', financialFilterHookWith(TAX_SWITCH_MONEY))
  app.get('/advertising/automation/tax-out', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return { shops: await Promise.all(ADS_TAX_SHOPS.map((shop) => readTaxSwitch(shop))) }
  })
  app.get('/advertising/automation/tax-out/:shop/look', async (request, reply) => {
    const shop = SHOP.safeParse(request.params), to = TO.safeParse(request.query)
    if (!shop.success || !to.success) return reply.code(400).send({ error: 'Ask for amazon or ebay, and to=on or to=off.' })
    reply.header('Cache-Control', 'no-store')
    return taxLook(shop.data.shop as AdsTaxShop, to.data.to)
  })
  app.post('/advertising/automation/tax-out/:shop', async (request, reply) => {
    const shop = SHOP.safeParse(request.params), press = PRESS.safeParse(request.body)
    if (!shop.success || !press.success) return reply.code(400).send({ error: 'Send on: true with what you saw, or on: false.' })
    const out = await pressTaxSwitch(shop.data.shop as AdsTaxShop, press.data as { on: boolean; seen?: string | null }, personOf(request))
    return out.ok ? out : reply.code(409).send(out)
  })
}
export default advertisingTaxSwitchRoutes
