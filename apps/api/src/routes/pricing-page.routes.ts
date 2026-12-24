/**
 * Pricing: Prices · Sales and offers · Auto-pricing (24 December 2026). Every route asks one service of `services/pricing`
 * and calls no channel. Looking needs the right "see prices", a change "change prices", a rule "manage price rules"
 * (lib/auth/permissions-manifest.ts); costs, margins and worked-out floors need the right to see all money.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { seesMoney } from '../lib/auth/sees-money.js'
import { checkPrices, savePrices, sendAgain, undoPrices, type PriceAsk } from '../services/pricing/prices/price-change.js'
import { whyThisPrice } from '../services/pricing/prices/price-why.js'
import { pageOf, priceTable } from '../services/pricing/prices/prices-read.js'
import { pricesFile } from '../services/pricing/prices/prices-file.js'

const who = (request: FastifyRequest) => sessionActor(request) ?? null
/** What a person asked for in a way that cannot be answered: 400 with the sentence. */
export class PricingAskError extends Error {}
const list = (value: string | undefined) => value?.split(',').map((v) => v.trim()).filter(Boolean)

interface PricesQuery { search?: string; channel?: string; type?: string; why?: string; need?: string; from?: string; take?: string; fresh?: string }
const askOf = (q: PricesQuery) => ({ search: q.search, channels: list(q.channel), types: list(q.type), why: list(q.why), need: q.need, from: Number(q.from) || 0, take: Number(q.take) || 100 })

/** The lines of a change, read with care: a price that is no whole number of cents is a mistake of the page, not a price. */
function linesOf(body: unknown): PriceAsk[] {
  const lines = (body as { lines?: unknown } | null)?.lines
  if (!Array.isArray(lines) || !lines.length) throw new PricingAskError('No price was given.')
  if (lines.length > 5000) throw new PricingAskError('At most 5000 prices at once.')
  return lines.map((line): PriceAsk => {
    const l = (line ?? {}) as Record<string, unknown>
    if (typeof l.listingId !== 'string' || !l.listingId) throw new PricingAskError('A line names no price.')
    if (l.priceCents !== null && !Number.isFinite(l.priceCents)) throw new PricingAskError('A price is a number of cents, or null for the master price.')
    return {
      listingId: l.listingId, priceCents: l.priceCents as number | null, ...(typeof l.currency === 'string' ? { currency: l.currency } : {}),
      ...(l.seenCents === null || Number.isFinite(l.seenCents) ? { seenCents: l.seenCents as number | null } : {}),
    }
  })
}
const ids = (body: unknown): string[] => {
  const value = (body as { listingIds?: unknown } | null)?.listingIds
  if (!Array.isArray(value) || !value.length || value.some((v) => typeof v !== 'string') || value.length > 5000) throw new PricingAskError('No price was given.')
  return value as string[]
}

export default async function pricingPageRoutes(app: FastifyInstance) {
  const answer = async (request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      const body = await work()
      reply.header('Cache-Control', 'private, no-store')
      return body
    } catch (error) {
      if (error instanceof PricingAskError) return reply.code(400).send({ error: error.message })
      request.log.error({ err: error }, 'pricing: the answer could not be made')
      return reply.code(500).send({ error: request.method === 'GET' ? 'Prices could not be read.' : 'This did not work. Nothing more was changed. Read the page again before you try once more.' })
    }
  }
  const notThere = (reply: FastifyReply, words: string) => reply.code(404).send({ error: words })

  // ── Prices ──
  app.get<{ Querystring: PricesQuery }>('/pricing/prices', (request, reply) => answer(request, reply, async () =>
    pageOf(await priceTable({ fresh: request.query.fresh === '1' }), askOf(request.query), seesMoney(request))))
  app.get<{ Querystring: PricesQuery }>('/pricing/prices/export', (request, reply) => answer(request, reply, async () => {
    const money = seesMoney(request)
    const table = await priceTable({ fresh: true })
    const rows = []
    for (let from = 0; ; from += 500) { const page = pageOf(table, { ...askOf(request.query), from, take: 500 }, money); rows.push(...page.rows); if (from + 500 >= page.found) { reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="prices.csv"'); return pricesFile({ columns: page.columns, rows }, money) } }
  }))
  app.get<{ Querystring: { listingId?: string } }>('/pricing/prices/why', (request, reply) => answer(request, reply, async () => {
    if (!request.query.listingId) throw new PricingAskError('Say which price.')
    return (await whyThisPrice(request.query.listingId, who(request))) ?? notThere(reply, 'This price is not there any more.')
  }))
  app.post('/pricing/prices/check', (request, reply) => answer(request, reply, async () => {
    const lines = await checkPrices(linesOf(request.body))
    return { lines: seesMoney(request) ? lines : lines.map((l) => ({ ...l, keepNow: null, keepNext: null, marginNow: null, marginNext: null })) }
  }))
  app.post('/pricing/prices', (request, reply) => answer(request, reply, () => savePrices(linesOf(request.body), { by: who(request), yes: (request.body as { yes?: unknown }).yes === true })))
  app.post('/pricing/prices/send-again', (request, reply) => answer(request, reply, () => sendAgain(ids(request.body), who(request))))
  app.post<{ Params: { id: string } }>('/pricing/changes/:id/undo', (request, reply) => answer(request, reply, async () => (await undoPrices(request.params.id, who(request))) ?? notThere(reply, 'This change is not known.')))
}
