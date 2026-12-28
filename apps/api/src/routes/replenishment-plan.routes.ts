/**
 * Replenishment › Plan (28 December 2026), beside the what-ifs and the cash flow of routes/fulfillment.routes.ts.
 *
 *   GET  …/replenishment/year-plan?scenarioId=     the 12-month buy plan, with the budgets and the orders of each month (year-plan.service.ts)
 *   PUT  …/replenishment/buying-budget             the budget of some months; 409 when somebody changed one since (buying-budget.service.ts)
 *   GET  …/replenishment/scenario-brands           the brands a what-if can be made for (scenario-read.service.ts)
 *   GET  …/replenishment/scenarios/:id/ask         was it sent already, and to whom would it go (scenario-ask.service.ts)
 *   POST …/replenishment/scenarios/:id/ask         a notice in the bell of the people who may order; twice = once
 *
 * Rights (permissions-manifest.ts): reads "View replenishment", the budget "Run replenishment" as every setting here, and for the budget the
 * right to see costs too. To ask needs no more than to look: it is made for people who may only look.
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { seesPart } from '../lib/auth/sees-money.js'
import { logger } from '../utils/logger.js'
import { BudgetError, budgetChanges, saveBudgets } from '../services/replenishment/plan/buying-budget.service.js'
import { AskError, askAboutScenario, readAsk } from '../services/replenishment/plan/scenario-ask.service.js'
import { scenarioBrands } from '../services/replenishment/scenario-read.service.js'
import { readYearPlan } from '../services/replenishment/plan/year-plan.service.js'

export default async function replenishmentPlanRoutes(app: FastifyInstance) {
  const failed = (reply: FastifyReply, err: unknown, what: string) => {
    if (err instanceof BudgetError) return reply.code(err.status).send({ code: err.code, error: err.message, now: Object.entries(err.now).map(([month, amountCents]) => ({ month, amountCents })) })
    if (err instanceof AskError) return reply.code(err.status).send({ code: err.code, error: err.message })
    logger.error(`[replenishment plan] ${what}`, { error: err instanceof Error ? err.message : String(err) })
    return reply.code(500).send({ code: 'replenishment_plan_failed', error: `${what} Nothing was changed.` })
  }

  app.get<{ Querystring: { scenarioId?: string } }>('/fulfillment/replenishment/year-plan', async (req, reply) => {
    try {
      return await readYearPlan({ scenarioId: req.query.scenarioId || null, money: seesPart(req, FIELDS.financialsCostsView) })
    } catch (err) { return failed(reply, err, 'The 12-month plan could not be read.') }
  })

  app.put('/fulfillment/replenishment/buying-budget', async (req, reply) => {
    if (!seesPart(req, FIELDS.financialsCostsView)) return reply.code(403).send({ code: 'forbidden', error: 'A budget needs the right to see what things cost.' })
    try {
      return await saveBudgets(budgetChanges(req.body), req.authUser?.id ?? null)
    } catch (err) { return failed(reply, err, 'The budget was not saved.') }
  })

  app.get('/fulfillment/replenishment/scenario-brands', async (_req, reply) => {
    try {
      return { brands: await scenarioBrands() }
    } catch (err) { return failed(reply, err, 'The brands could not be read.') }
  })

  app.get<{ Params: { id: string } }>('/fulfillment/replenishment/scenarios/:id/ask', async (req, reply) => {
    try {
      return await readAsk(req.params.id, req.authUser?.id ?? '')
    } catch (err) { return failed(reply, err, 'It could not be read whom to ask.') }
  })

  app.post<{ Params: { id: string } }>('/fulfillment/replenishment/scenarios/:id/ask', async (req, reply) => {
    const me = req.authUser?.id
    if (!me) return reply.code(401).send({ code: 'unauthorized', error: 'Sign in first.' })
    try {
      return await askAboutScenario(req.params.id, me)
    } catch (err) { return failed(reply, err, 'It was not sent.') }
  })
}
