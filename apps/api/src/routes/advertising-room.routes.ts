/**
 * The Control room over HTTP (services/advertising/room/): everything that may change the ads by itself, in one list for both shops.
 *
 *   GET /advertising/room/helpers        AdsRoom: the switch of each shop, the helpers, the changes of 7 days by job
 *   GET /advertising/room/campaigns      AdsRoomCampaigns: own bid limits and locks, for the list of campaigns
 *   GET /advertising/room/next           AdsRoomNext: what the plans do in 24 hours, and when each helper looks
 *   GET /advertising/room/helper?id=     AdsRoomOne: the window of one helper; 404 when it has none, or is of another business
 *
 * Reads only. Each switch is saved where it always was: /advertising/automation/{autonomy,halt,resume,engine-switch/:key},
 * /advertising/autonomy/rules/:id and its scope, /ebay-ads/automation/{state,rules/:id}, /claude/{trust,pause,resume}. The conditions
 * of a rule name amounts, so who may not see the money of the ads gets a rule without them.
 */
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import type { AdsRoom, AdsRoomNext, AdsRoomOne } from '@nexus/shared/ads-room'
import { roomCampaigns } from '../services/advertising/room/campaigns.js'
import { roomNow } from '../services/advertising/room/helpers.js'
import { roomNext } from '../services/advertising/room/next.js'
import { roomOne } from '../services/advertising/room/one.js'
import { answer, rightsOf } from './advertising-manager.routes.js'

/** Pure. */
export const roomWithoutMoney = (r: AdsRoom): AdsRoom => ({ ...r, helpers: r.helpers.map((h) => (h.rule ? { ...h, rule: { ...h.rule, conditions: null, actions: null } } : h)) })
export const oneWithoutMoney = (o: AdsRoomOne): AdsRoomOne => ({ ...o, says: null, limits: o.limits.map((l) => (l.unit === 'money' ? { ...l, value: null } : l)), runs: o.runs && { ...o.runs, list: o.runs.list.map((x) => ({ ...x, said: null })) } })
/** A budget that is set to an amount is money; a budget that grows by a part is not. */
export const nextWithoutMoney = (n: AdsRoomNext): AdsRoomNext => ({ ...n, lines: n.lines.map((l) => (l.change?.how === 'set' ? { ...l, change: null } : l)) })
const ONE = z.object({ id: z.string().trim().min(3).max(200) })

const advertisingRoomRoutes: FastifyPluginAsync = async (app) => {
  app.get('/advertising/room/helpers', async (request, reply) => { reply.header('Cache-Control', 'no-store'); const r = await roomNow(); return rightsOf(request).adSpend ? r : roomWithoutMoney(r) })
  app.get('/advertising/room/campaigns', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); return roomCampaigns() })
  app.get('/advertising/room/next', async (request, reply) => { reply.header('Cache-Control', 'no-store'); const n = await roomNext(); return rightsOf(request).adSpend ? n : nextWithoutMoney(n) })
  app.get('/advertising/room/helper', (request, reply) => answer(reply, ONE, request.query, async (q) => {
    const o = await roomOne(q.id)
    if (!o) { void reply.code(404); return { error: 'This helper is not there any more.' } }
    return rightsOf(request).adSpend ? o : oneWithoutMoney(o)
  }))
}

export default advertisingRoomRoutes
