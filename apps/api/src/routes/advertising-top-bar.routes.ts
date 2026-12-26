/**
 * The one read of the bar on top of every advertising page (services/advertising/top-bar/):
 *   GET /advertising/top-bar   ads.view (permissions-manifest.ts: every advertising read), `Cache-Control: no-store`
 * The answer is AdsTopBar of @nexus/shared/ads-top-bar. No money in it; the words of a stop, which can name an amount, go only to
 * who may see the ad spend.
 */
import type { FastifyPluginAsync } from 'fastify'
import { adsTopBar } from '../services/advertising/top-bar/top-bar.service.js'
import { seesAdSpend } from './advertising-places.routes.js'

const advertisingTopBarRoutes: FastifyPluginAsync = async (app) => {
  app.get('/advertising/top-bar', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return adsTopBar({ money: seesAdSpend(request) })
  })
}

export default advertisingTopBarRoutes
