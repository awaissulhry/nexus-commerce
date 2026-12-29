/**
 * The page Products over HTTP (services/advertising/products/).
 *
 *   GET /advertising/products/board    AdsProductBoard: stage, one piece, stock by size and colour, stars, next step; whatever places are chosen
 *
 *   GET /advertising/products/costs?product=   AdsProductCosts: the sizes without a cost, and what their sisters cost
 *   GET /advertising/products/plan?id=          AdsProductPlan: its stage in each market, what leads on, what each stage does, the lights
 *   GET /advertising/products/money?id=         AdsProductMoney: one piece in each shop and market, without the tax and as the engines count
 *   GET /advertising/products/stock?id=         AdsProductStock · /sizes?id=  AdsProductSizes
 *   GET /advertising/products/words?id=&market=            AdsProductWords: what buyers search, our part of it, what our ads did
 *   GET /advertising/products/history?id=&from=&to=        AdsProductHistory: ads, price, stock, photos, stage on one line
 *   GET /advertising/products/why?id=          AdsProductWhy: why it sells more or less than before, in pieces
 *
 * Reads only. The sales and the cost of the ads follow the chosen places: GET /advertising/manager/lines?level=products. What a piece
 * costs, and so what is left of it, needs the right to see margins; the target of a stage the right to see the money of the ads.
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { AdsProductBoard, AdsProductFacts, AdsProductMoney, AdsProductPlan, AdsProductWords } from '@nexus/shared/ads-products'
import { productBoard } from '../services/advertising/products/board.js'
import { missingCosts } from '../services/advertising/products/costs.js'
import { productHistory } from '../services/advertising/products/history.js'
import { productMoney } from '../services/advertising/products/money.js'
import { productPlan } from '../services/advertising/products/plan.js'
import { productSizes, productStock } from '../services/advertising/products/stock.js'
import { productWhy } from '../services/advertising/products/why.js'
import { productWords } from '../services/advertising/products/words.js'
import { answer, rightsOf } from './advertising-manager.routes.js'

const NOTHING = { costCents: null, feeCents: null, shippingCents: null, returnsCents: null, leftCents: null, ofNetPct: null, ofPricePct: null, todayPct: null, withoutTaxPct: null } as const
/** Pure. */
export function boardFor(b: AdsProductBoard, may: { margins: boolean; adSpend: boolean }): AdsProductBoard {
  return may.margins && may.adSpend ? b : { ...b, products: b.products.map((p): AdsProductFacts => ({ ...p, ...(may.margins ? {} : { piece: { ...p.piece, ...NOTHING, missing: [] } }), ...(may.adSpend ? {} : { stages: p.stages.map((s) => ({ ...s, targetAcosPct: null })) }) })) }
}
interface May { margins: boolean; adSpend: boolean }
/** Pure. */
export const planFor = (p: AdsProductPlan, may: May): AdsProductPlan => (may.adSpend ? p : { ...p, markets: p.markets.map((m) => ({ ...m, targetAcosPct: null, next: m.next.map((n) => ({ ...n, lines: n.lines.map((l) => (l.metric === 'acosToTargetPct' ? { ...l, now: null } : l)) })), does: m.does.map((d) => ({ ...d, targetAcosPct: null })) })) })
/** Pure. */
export const moneyFor = (m: AdsProductMoney, may: May): AdsProductMoney => (may.margins ? m : { ...m, places: m.places.map((p) => ({ ...p, todayPct: null, withoutTaxPct: null, piece: { ...p.piece, costCents: null, feeCents: null, shippingCents: null, returnsCents: null, leftCents: null, ofNetPct: null, ofPricePct: null, missing: [] } })) })
/** Pure. */
export const wordsFor = (w: AdsProductWords, may: May): AdsProductWords => (may.adSpend ? w : { ...w, words: w.words.map((x) => ({ ...x, spendCents: null, salesCents: null })) })

const GONE = { error: 'This product is not in Nexus any more.' }, orGone = <T>(reply: FastifyReply, x: T | null, show: (x: T) => T = (y) => y) => (x === null ? reply.code(404).send(GONE) : show(x))
const ONE = z.object({ id: z.string().trim().min(1).max(64) }), MARKET = ONE.extend({ market: z.string().trim().regex(/^[A-Za-z]{2}$/).transform((m) => m.toUpperCase()) }), DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const DAYS = ONE.extend({ from: DAY, to: DAY }).refine((q) => q.from <= q.to && Date.parse(q.to) - Date.parse(q.from) <= 366 * 86_400_000, 'at most a year')
const COSTS = z.object({ product: z.string().trim().min(1).max(64).optional() })
const advertisingProductsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/advertising/products/board', async (request, reply) => { reply.header('Cache-Control', 'no-store'); return boardFor(await productBoard(), rightsOf(request)) })
  app.get('/advertising/products/costs', (request, reply) => answer(reply, COSTS, request.query, async (q) => { const c = await missingCosts(q.product ?? null); return rightsOf(request).margins ? c : { ...c, lines: c.lines.map((l) => ({ ...l, nearCents: null })) } }))
  app.get('/advertising/products/plan', (request, reply) => answer(reply, ONE, request.query, async (q) => orGone(reply, await productPlan(q.id), (p) => planFor(p, rightsOf(request)))))
  app.get('/advertising/products/money', (request, reply) => answer(reply, ONE, request.query, async (q) => orGone(reply, await productMoney(q.id), (m) => moneyFor(m, rightsOf(request)))))
  app.get('/advertising/products/stock', (request, reply) => answer(reply, ONE, request.query, async (q) => orGone(reply, await productStock(q.id))))
  app.get('/advertising/products/why', (request, reply) => answer(reply, ONE, request.query, async (q) => orGone(reply, await productWhy(q.id))))
  app.get('/advertising/products/sizes', (request, reply) => answer(reply, ONE, request.query, async (q) => orGone(reply, await productSizes(q.id))))
  app.get('/advertising/products/words', (request, reply) => answer(reply, MARKET, request.query, async (q) => orGone(reply, await productWords(q.id, q.market), (w) => wordsFor(w, rightsOf(request)))))
  app.get('/advertising/products/history', (request, reply) => answer(reply, DAYS, request.query, async (q) => orGone(reply, await productHistory(q.id, new Date(`${q.from}T00:00:00Z`), new Date(`${q.to}T23:59:59.999Z`), !rightsOf(request).adSpend))))
}

export default advertisingProductsRoutes
