/**
 * Pricing: Prices · Sales and offers · Auto-pricing (24 December 2026). Every route asks one service of `services/pricing`
 * and calls no channel. Looking needs the right "see prices", a change "change prices", a rule "manage price rules"
 * (lib/auth/permissions-manifest.ts); costs, margins and worked-out floors need the right to see all money.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { seesMoney } from '../lib/auth/sees-money.js'
import { autoPage, COST_RULE_WHY, isCostRule, waitingCount, wouldWish } from '../services/pricing/auto/auto-read.js'
import { AutoAskError, changeRule, draftRule, kindOfRule, makeRule, noUndone, orderRules, putRuleBack, removeRule, sayNo, setAuto, useSuggestions, type RuleAsk } from '../services/pricing/auto/auto-write.js'
import { askMany, checkPrices, savePrices, sendAgain, undoPrices, QUESTIONS, type PriceAnswer, type PriceAsk, type PriceCheck, type Yes } from '../services/pricing/prices/price-change.js'
import { whyThisPrice } from '../services/pricing/prices/price-why.js'
import { pageOf, priceTable } from '../services/pricing/prices/prices-read.js'
import { pricesFile } from '../services/pricing/prices/prices-file.js'
import { SaleAskError, type SaleAsk, type SalePlan, type SalePlanLine } from '../services/pricing/sales/sale-plan.js'
import { endOther, undoOther } from '../services/pricing/sales/sale-other.js'
import { endLeftovers } from '../services/pricing/sales/leftovers.js'
import { changePlanned, dropPlanned, planPrices, putBackPlanned, type PlannedLine } from '../services/pricing/sales/planned-prices.js'
import { salesList } from '../services/pricing/sales/sales-read.js'
import { askSale, changeSale, checkSale, endSale, makeSale, putBack, undoEnd, type SaleAnswer } from '../services/pricing/sales/sale-write.js'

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
      ...(l.seenCents === null || Number.isFinite(l.seenCents) ? { seenCents: l.seenCents as number | null } : {}), ...(l.own === true ? { own: true as const } : {}),
    }
  })
}
/** `?older=1`: also what is longer ago than the days a page usually shows. */
const wantsOlder = (request: FastifyRequest) => (request.query as { older?: unknown } | null)?.older === '1'
/** The questions the person said yes to. */
const yesOf = (body: unknown): Yes[] => {
  const yes = (body as { yes?: unknown } | null)?.yes
  return Array.isArray(yes) ? QUESTIONS.filter((q) => yes.includes(q)) : []
}
const ids = (body: unknown, name = 'listingIds'): string[] => {
  const value = (body as Record<string, unknown> | null)?.[name]
  if (!Array.isArray(value) || !value.length || value.some((v) => typeof v !== 'string') || value.length > 5000) throw new PricingAskError('No price was given.')
  return value as string[]
}


const UNDER = 'This price does not cover all costs and 15 %.'
/** Who may not see costs reads that a price is too low, never what it leaves. */
const plainLine = <T extends Partial<PriceCheck> | SalePlanLine>(l: T): T => ({
  ...l, ...('keepNow' in l ? { keepNow: null, keepNext: null, marginNow: null, marginNext: null } : { keepCents: null, margin: null }), ...(!l.ask || l.noRate ? {} : l.limitsAsk ? { ask: l.plain ?? l.ask } : { ask: UNDER, useCents: undefined }), ...(l.no === 'FLOOR' ? { words: ('plain' in l && l.plain) || 'It is under the lowest price of this product.', useCents: undefined } : {}),
})
const plainQuestion = (low: readonly PriceCheck[]) => (low.length > 1 ? askMany(low, false) : low[0].ask === UNDER ? `${UNDER} Send it?` : low[0].ask!)
const plainAnswer = <T extends PriceAnswer>(a: T): T => ({ ...a, refused: a.refused.map(plainLine), low: a.low.map(plainLine), ...(a.question?.kind === 'LOW' ? { question: { ...a.question, words: plainQuestion(a.low.map(plainLine)) } } : {}) })
const plainSale = (a: SaleAnswer): SaleAnswer => ({ ...a, left: a.left.map(plainLine), low: a.low.map(plainLine), ...(a.question ? { question: askSale(a.low.map(plainLine), false) } : {}) })
const plainPlan = (p: SalePlan): SalePlan => ({ ...p, lowest: null, lines: p.lines.map(plainLine) })

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v).slice(0, 5000) : [])
function saleOf(body: unknown): SaleAsk {
  const b = (body ?? {}) as Record<string, unknown>
  const own = Object.fromEntries(Object.entries((b.own ?? {}) as Record<string, unknown>).filter((e): e is [string, number] => Number.isInteger(e[1]) && (e[1] as number) > 0))
  return { name: text(b.name), how: text(b.how) as SaleAsk['how'], value: Number(b.value), currency: text(b.currency) || null, endsIn90: b.endsIn90 === true, firstDay: text(b.firstDay), lastDay: text(b.lastDay), productIds: texts(b.productIds), where: texts(b.where), own }
}
const lowToo = (body: unknown) => (body as { yes?: unknown } | null)?.yes === true || yesOf(body).includes('LOW')
const ruleOf = (body: unknown): RuleAsk => (typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as RuleAsk) : {})

export default async function pricingPageRoutes(app: FastifyInstance) {
  const answer = async (request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      const body = await work()
      reply.header('Cache-Control', 'private, no-store')
      return body
    } catch (error) {
      if (error instanceof PricingAskError || error instanceof SaleAskError) return reply.code(400).send({ error: error.message })
      if (error instanceof AutoAskError) return reply.code(error.status).send({ error: error.message })
      request.log.error({ err: error }, 'pricing: the answer could not be made')
      return reply.code(500).send({ error: request.method === 'GET' ? 'Prices could not be read.' : 'This did not work. Nothing more was changed. Read the page again before you try once more.' })
    }
  }
  const notThere = (reply: FastifyReply, words: string) => reply.code(404).send({ error: words })

  // The numbers on the three tabs: prices under their floor, sales that run, suggestions that wait.
  app.get('/pricing/tabs', (request, reply) => answer(request, reply, async () => {
    const [table, sales, suggestions] = await Promise.all([priceTable(), salesList(false), waitingCount()])
    return { prices: seesMoney(request) ? table.counts.needs.UNDER : 0, sales: sales.counts.RUNNING, auto: suggestions }
  }))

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
    return { lines: seesMoney(request) ? lines : lines.map(plainLine) }
  }))
  app.post('/pricing/prices', (request, reply) => answer(request, reply, async () => {
    const saved = await savePrices(linesOf(request.body), { by: who(request), yes: yesOf(request.body) })
    return seesMoney(request) ? saved : plainAnswer(saved)
  }))
  app.post('/pricing/prices/send-again', (request, reply) => answer(request, reply, () => sendAgain(ids(request.body), who(request))))
  // `listingIds`: only these lines of the change (one suggestion of "Use all").
  app.post<{ Params: { id: string } }>('/pricing/changes/:id/undo', (request, reply) => answer(request, reply, async () =>
    (await undoPrices(request.params.id, who(request), new Date(), texts((request.body as { listingIds?: unknown } | null)?.listingIds))) ?? notThere(reply, 'This change is not known.')))

  // ── Sales and offers ──
  const NO_SALE = 'This sale is not there any more.'
  const sold = (request: FastifyRequest, a: SaleAnswer) => (seesMoney(request) ? a : plainSale(a))
  app.get('/pricing/sales', (request, reply) => answer(request, reply, () => salesList(seesMoney(request), new Date(), wantsOlder(request))))
  app.post('/pricing/sales/check', (request, reply) => answer(request, reply, async () => { const id = (request.body as { saleId?: unknown } | null)?.saleId; const plan = await checkSale(saleOf(request.body), new Date(), typeof id === 'string' ? id : undefined); return seesMoney(request) ? plan : plainPlan(plan) }))
  app.post('/pricing/sales', (request, reply) => answer(request, reply, async () => sold(request, await makeSale(saleOf(request.body), { by: who(request), lowToo: lowToo(request.body) }))))
  app.post('/pricing/sales/leftovers/end', (request, reply) => answer(request, reply, () => endLeftovers(ids(request.body, 'ids'), who(request))))
  app.patch<{ Params: { id: string } }>('/pricing/sales/:id', (request, reply) => answer(request, reply, async () => {
    const { seen } = (request.body ?? {}) as { seen?: unknown }
    const changed = await changeSale(request.params.id, saleOf(request.body), { by: who(request), lowToo: lowToo(request.body), ...(typeof seen === 'string' ? { seen } : {}) })
    return changed ? sold(request, changed) : notThere(reply, NO_SALE)
  }))
  // The list holds more than our own sales: `endOther` knows an event, a typed sale, "buy more" and a planned price change.
  app.post<{ Params: { id: string } }>('/pricing/sales/:id/end', (request, reply) => answer(request, reply, async () =>
    (request.params.id.includes(':') ? await endOther(request.params.id, texts((request.body as { listingIds?: unknown } | null)?.listingIds), who(request)) : await endSale(request.params.id, who(request))) ?? notThere(reply, NO_SALE)))
  app.post<{ Params: { id: string } }>('/pricing/sales/:id/undo-end', (request, reply) => answer(request, reply, async () => (request.params.id.includes(':') ? await undoOther(request.params.id, who(request)) : await undoEnd(request.params.id, who(request))) ?? notThere(reply, NO_SALE)))
  app.post<{ Params: { id: string } }>('/pricing/sales/:id/put-back', (request, reply) => answer(request, reply, async () => (await putBack(request.params.id, who(request))) ?? notThere(reply, NO_SALE)))

  // ── A new master price on a later day ──
  app.post('/pricing/planned', (request, reply) => answer(request, reply, () => {
    const body = (request.body ?? {}) as { day?: unknown; lines?: unknown }
    const lines = (Array.isArray(body.lines) ? body.lines : []).flatMap((l: { productId?: unknown; priceCents?: unknown } | null): PlannedLine[] => (typeof l?.productId === 'string' ? [{ productId: l.productId, priceCents: Number(l.priceCents) }] : []))
    return planPrices({ day: text(body.day), lines }, who(request))
  }))
  app.patch('/pricing/planned', (request, reply) => answer(request, reply, () => {
    const body = (request.body ?? {}) as { day?: unknown; priceCents?: unknown }
    return changePlanned(ids(request.body, 'ids'), { ...(body.day === undefined ? {} : { day: text(body.day) }), ...(body.priceCents === undefined ? {} : { priceCents: Number(body.priceCents) }) })
  }))
  app.post('/pricing/planned/end', (request, reply) => answer(request, reply, () => dropPlanned(ids(request.body, 'ids'))))
  app.post('/pricing/planned/undo-end', (request, reply) => answer(request, reply, () => putBackPlanned(ids(request.body, 'ids'))))

  // ── Auto-pricing: it only suggests ──
  app.get('/pricing/auto', (request, reply) => answer(request, reply, () => autoPage(seesMoney(request), new Date(), wantsOlder(request))))
  app.post('/pricing/auto/suggestions/use', (request, reply) => answer(request, reply, async () => {
    const used = await useSuggestions(ids(request.body, 'ids'), { by: who(request), yes: yesOf(request.body) })
    return seesMoney(request) ? used : plainAnswer(used)
  }))
  app.post('/pricing/auto/suggestions/no', (request, reply) => answer(request, reply, () => sayNo(ids(request.body, 'ids'), who(request))))
  app.post('/pricing/auto/suggestions/undo-no', (request, reply) => answer(request, reply, () => noUndone(ids(request.body, 'ids'))))
  app.post('/pricing/auto/state', (request, reply) => answer(request, reply, async () => {
    const state = (request.body as { state?: unknown } | null)?.state
    if (state === 'CHANGES') throw new PricingAskError('Not yet: automatic pricing only suggests.')
    if (state !== 'OFF' && state !== 'SUGGESTS') throw new PricingAskError('Say OFF or SUGGESTS.')
    return setAuto(state, who(request))
  }))
  // A rule that works with the cost: its share and its price together tell the cost, so only a person who may see money tries, makes or changes one.
  const mayUse = (request: FastifyRequest, ...kinds: unknown[]) => { if (!seesMoney(request) && kinds.some(isCostRule)) throw new AutoAskError(COST_RULE_WHY, 403) }
  app.post('/pricing/auto/rules/check', (request, reply) => answer(request, reply, async () => { const ask = ruleOf(request.body); mayUse(request, ask.kind); return wouldWish(draftRule(ask)) }))
  app.post('/pricing/auto/rules', (request, reply) => answer(request, reply, async () => { const ask = ruleOf(request.body); mayUse(request, ask.kind); return makeRule(ask, who(request)) }))
  app.post('/pricing/auto/rules/order', (request, reply) => answer(request, reply, () => orderRules(ids(request.body, 'ids'), who(request))))
  app.patch<{ Params: { id: string } }>('/pricing/auto/rules/:id', (request, reply) => answer(request, reply, async () => {
    const ask = ruleOf(request.body)
    // Its switch and its name stay for everybody who may set prices.
    if (ask.kind !== undefined || ask.params !== undefined) mayUse(request, ask.kind, await kindOfRule(request.params.id))
    const { seen } = (request.body ?? {}) as { seen?: unknown }, changed = await changeRule(request.params.id, ask, who(request), new Date(), typeof seen === 'string' ? seen : undefined)
    // The mark is worked out from the numbers of the rule: only for a person who may read them.
    return seesMoney(request) || !isCostRule(await kindOfRule(changed.id)) ? changed : { id: changed.id }
  }))
  app.post<{ Params: { id: string } }>('/pricing/auto/rules/:id/remove', (request, reply) => answer(request, reply, () => removeRule(request.params.id, who(request))))
  app.post<{ Params: { id: string } }>('/pricing/auto/rules/:id/put-back', (request, reply) => answer(request, reply, () => putRuleBack(request.params.id, who(request))))
}
