/**
 * Insights, the four tabs: Overview, Sales, Profit, Tax. Each route reads one set of numbers (services/numbers) and asks no
 * channel. Who may not see money gets sales, orders and pieces; profit and tax are closed to them (lib/auth/sees-money.ts).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { assertRequestPermission } from '../lib/auth/request-permission.js'
import { moneyOnly, seesMoney } from '../lib/auth/sees-money.js'
import { addNote, hideNote, readNotes } from '../services/insights/day-notes.js'
import { LANGUAGES, readDayText, writeDayText, type Language } from '../services/insights/day-text.js'
import { overviewFile, profitFile, salesFile, takingsWorkbook, taxFile, type TabFile } from '../services/insights/tab-files.js'
import { PaperRuleRefused, paperRuleLook, setPaperRule } from '../services/insights/paper-rule-switch.js'
import { asked, choicesTab, forgetNumbers, overviewTab, profitTab, SALES_GROUPS, salesTab, sizesTab, TAX_FILES, taxTab, withoutCosts, type SalesGroup, type TabQuery, type TaxFile } from '../services/insights/tabs.js'
import { takingsByDay } from '../services/insights/takings.js'
import { mailState, sendTaxPack, taxPack } from '../services/insights/tax-pack.js'
import { dropVatPercent, setVatPercent } from '../services/insights/vat-rates.js'
import { wrongPapers } from '../services/insights/wrong-papers.js'
import { PeriodError } from '../services/numbers/period.js'
import { readSizeMap } from '../services/numbers/sizes.js'

type Ask = { Querystring: TabQuery & { by?: string; language?: string; tab?: string } }

const who = (request: FastifyRequest) => request.authUser?.id ?? null
const languageOf = (value: string | undefined): Language => LANGUAGES.find((l) => l === value) ?? 'en'
const groupOf = (value: string | undefined): SalesGroup => {
  const by = SALES_GROUPS.find((g) => g === (value ?? 'product'))
  if (!by) throw new PeriodError(`Group by: ${SALES_GROUPS.join(', ')}.`)
  return by
}

/** A tax office wants whole quarters: that is where the tab starts. */
const askedTax = (query: TabQuery) => asked({ ...query, period: query.period || 'last_quarter' })

export default async function insightsTabsRoutes(app: FastifyInstance) {
  /** A question that cannot be answered says why (400); anything else is logged and named without its inside (500). */
  const answer = async (request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      const body = await work()
      reply.header('Cache-Control', 'private, no-store')
      return body
    } catch (error) {
      if (error instanceof PeriodError) return reply.code(400).send({ error: error.message })
      if (error instanceof PaperRuleRefused) return reply.code(409).send({ error: error.message })
      request.log.error({ err: error }, 'insights: the numbers could not be read')
      return reply.code(500).send({ error: 'The numbers could not be read.' })
    }
  }
  const money = { preHandler: moneyOnly }
  const file = (reply: FastifyReply, { name, body }: TabFile) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${name}"`)
    return body
  }

  app.get('/insights/tabs/choices', (request, reply) => answer(request, reply, () => choicesTab()))
  app.get<Ask>('/insights/tabs/overview', (request, reply) => answer(request, reply, async () => overviewTab(await asked(request.query), seesMoney(request))))
  app.get<Ask>('/insights/tabs/sales', (request, reply) => answer(request, reply, async () => {
    const sales = await salesTab(await asked(request.query), groupOf(request.query.by))
    return seesMoney(request) ? sales : withoutCosts(sales)
  }))
  app.get<Ask>('/insights/tabs/sizes', (request, reply) => answer(request, reply, async () => sizesTab(await asked(request.query), seesMoney(request))))
  app.get<Ask>('/insights/tabs/profit', money, (request, reply) => answer(request, reply, async () => profitTab(await asked(request.query))))
  app.get<Ask>('/insights/tabs/tax', money, (request, reply) => answer(request, reply, async () => ({ ...(await taxTab(await askedTax(request.query))), mail: await mailState() })))

  // Papers of any day that Nexus counted wrong, and apart from them the ones that say the goods only, for the accountant.
  app.get('/insights/tabs/tax/wrong-papers', money, (request, reply) => answer(request, reply, () => wrongPapers()))

  app.get<Ask>('/insights/tabs/tax/takings', money, (request, reply) => answer(request, reply, async () => takingsByDay((await askedTax(request.query)).period)))

  // Files. The page fetches them and saves the answer: a plain link does not say which business it is for.
  app.get<Ask>('/insights/tabs/export', (request, reply) => answer(request, reply, async () => {
    const ask = await asked(request.query)
    if (request.query.tab === 'overview') return file(reply, await overviewFile(ask, seesMoney(request)))
    if (request.query.tab === 'sales') return file(reply, await salesFile(ask, groupOf(request.query.by)))
    throw new PeriodError('Export: overview or sales here; profit and tax have their own address.')
  }))
  app.get<Ask>('/insights/tabs/profit/export', money, (request, reply) => answer(request, reply, async () => file(reply, await profitFile(await asked(request.query)))))
  app.get<Ask & { Params: { file: string } }>('/insights/tabs/tax/export/:file', money, (request, reply) => answer(request, reply, async () => {
    const wanted = TAX_FILES.find((f) => f === request.params.file) as TaxFile | undefined
    if (!wanted) throw new PeriodError(`Files: ${TAX_FILES.join(', ')}.`)
    return file(reply, await taxFile(await askedTax(request.query), wanted))
  }))

  // The takings by day as an Excel file, a sheet for each month; the CSV of the same list stands above (export/takings).
  app.get<Ask>('/insights/tabs/tax/export/takings.xlsx', money, (request, reply) => answer(request, reply, async () => {
    const { name, body } = await takingsWorkbook(await askedTax(request.query))
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('Content-Disposition', `attachment; filename="${name}"`)
    return body
  }))

  app.get<Ask>('/insights/tabs/tax/export/zip', money, (request, reply) => answer(request, reply, async () => {
    const pack = await taxPack(await askedTax(request.query))
    reply.header('Content-Type', 'application/zip').header('Content-Disposition', `attachment; filename="${pack.name}"`)
    return pack.content
  }))
  // The mail goes only when a person presses "Send now"; the switch for it is off by default (tax-pack.ts).
  app.post<Ask & { Body: { to?: unknown; message?: unknown } }>('/insights/tabs/tax/export/send', money, (request, reply) => answer(request, reply, async () => sendTaxPack(await askedTax(request.query), request.body ?? {}, who(request))))

  // "New invoices and takings count shipping and discounts" (services/paper-rule.ts): the look, then one press by a person who
  // may see all money and change the settings of the business. Never an API key, never Claude.
  const mayChange = (request: FastifyRequest) => assertRequestPermission(request, F.settingsWorkspaceEdit).then(() => true, () => false)
  app.get('/insights/tabs/tax/paper-rule', money, (request, reply) => answer(request, reply, async () => ({ ...(await paperRuleLook()), canChange: await mayChange(request) })))
  app.put<{ Body: { on?: unknown; nextDay?: unknown } }>('/insights/tabs/tax/paper-rule', money, async (request, reply) => {
    const { on, nextDay } = request.body ?? {}
    if (typeof on !== 'boolean' || typeof nextDay !== 'string') return reply.code(400).send({ error: 'Look at the change first, then say on or off.' })
    if (!(await mayChange(request))) return reply.code(403).send({ error: 'You need the right to change the settings of the business for this.', code: 'forbidden' })
    return answer(request, reply, async () => { const done = await setPaperRule({ on, nextDay }); forgetNumbers(); return done })
  })

  // VAT rates a person sets.
  app.put<{ Body: { country?: unknown; area?: unknown; percent?: unknown; fromDay?: unknown } }>('/insights/tabs/tax/rate', money, (request, reply) => answer(request, reply, async () => {
    const rate = await setVatPercent(request.body ?? {}, who(request))
    forgetNumbers()
    return rate
  }))
  app.delete<{ Querystring: { country?: string; area?: string; fromDay?: string } }>('/insights/tabs/tax/rate', money, (request, reply) => answer(request, reply, async () => {
    const removed = await dropVatPercent(request.query)
    forgetNumbers()
    return { removed }
  }))

  // Notes on the days.
  app.get<Ask>('/insights/tabs/notes', (request, reply) => answer(request, reply, async () => {
    const { period } = await asked(request.query)
    const first = period.compare ?? period
    return { notes: await readNotes({ from: first.from, to: period.to, firstDay: first.firstDay, lastDay: period.lastDay }, await readSizeMap()) }
  }))
  app.post<{ Body: { day?: unknown; text?: unknown } }>('/insights/tabs/notes', (request, reply) => answer(request, reply, async () => ({ note: await addNote(request.body ?? {}, who(request)) })))
  const hide = (hidden: boolean) => (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => answer(request, reply, async () => ((await hideNote(request.params.id, hidden)) ? { ok: true } : reply.code(404).send({ error: 'This note is gone.' })))
  app.delete<{ Params: { id: string } }>('/insights/tabs/notes/:id', hide(true))
  app.post<{ Params: { id: string } }>('/insights/tabs/notes/:id/restore', hide(false))

  // The day in short. Reading never asks the AI; writing does, once for a day and a language.
  app.get<Ask>('/insights/tabs/day-text', (request, reply) => answer(request, reply, () => readDayText(languageOf(request.query.language), seesMoney(request))))
  app.post<{ Body: { language?: string; again?: boolean } }>('/insights/tabs/day-text', (request, reply) => answer(request, reply, () =>
    seesMoney(request) ? writeDayText(languageOf(request.body?.language), { again: request.body?.again === true, who: who(request) }) : readDayText(languageOf(request.body?.language), false)))
}
