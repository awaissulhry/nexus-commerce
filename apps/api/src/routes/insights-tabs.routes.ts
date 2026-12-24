/**
 * Insights, the four tabs: Overview, Sales, Profit, Tax. Each route reads one set of numbers (services/numbers) and asks no
 * channel. Who may not see money gets sales, orders and pieces; profit and tax are closed to them
 * (lib/auth/financial-fields.ts).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { addNote, hideNote, readNotes } from '../services/insights/day-notes.js'
import { LANGUAGES, readDayText, writeDayText, type Language } from '../services/insights/day-text.js'
import { overviewFile, profitFile, salesFile, taxFile, type TabFile } from '../services/insights/tab-files.js'
import { asked, forgetNumbers, overviewTab, profitTab, SALES_GROUPS, salesTab, sizesTab, TAX_FILES, taxTab, withoutCosts, type SalesGroup, type TabQuery, type TaxFile } from '../services/insights/tabs.js'
import { dropVatPercent, setVatPercent } from '../services/insights/vat-rates.js'
import { PeriodError } from '../services/numbers/period.js'
import { readSizeMap } from '../services/numbers/sizes.js'

type Ask = { Querystring: TabQuery & { by?: string; language?: string; tab?: string } }

/** The person may see all money: the same switch as the filter of the answers (lib/auth/field-filter.ts). */
function seesMoney(request: FastifyRequest): boolean {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return true
  const rights = request.__rbacResolved
  return !!rights && (rights.isOwner || rights.permissions.has(FIELDS.financialsView))
}
const who = (request: FastifyRequest) => request.authUser?.id ?? null
const languageOf = (value: string | undefined): Language => LANGUAGES.find((l) => l === value) ?? 'en'
const groupOf = (value: string | undefined): SalesGroup => {
  const by = SALES_GROUPS.find((g) => g === (value ?? 'product'))
  if (!by) throw new PeriodError(`Group by: ${SALES_GROUPS.join(', ')}.`)
  return by
}

export default async function insightsTabsRoutes(app: FastifyInstance) {
  /** A question that cannot be answered says why (400); anything else is logged and named without its inside (500). */
  const answer = async (request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      const body = await work()
      reply.header('Cache-Control', 'private, no-store')
      return body
    } catch (error) {
      if (error instanceof PeriodError) return reply.code(400).send({ error: error.message })
      request.log.error({ err: error }, 'insights: the numbers could not be read')
      return reply.code(500).send({ error: 'The numbers could not be read.' })
    }
  }
  const file = (reply: FastifyReply, { name, body }: TabFile) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${name}"`)
    return body
  }

  app.get<Ask>('/insights/tabs/overview', (request, reply) => answer(request, reply, async () => overviewTab(await asked(request.query), seesMoney(request))))
  app.get<Ask>('/insights/tabs/sales', (request, reply) => answer(request, reply, async () => {
    const sales = await salesTab(await asked(request.query), groupOf(request.query.by))
    return seesMoney(request) ? sales : withoutCosts(sales)
  }))
  app.get<Ask>('/insights/tabs/sizes', (request, reply) => answer(request, reply, async () => sizesTab(await asked(request.query), seesMoney(request))))
  app.get<Ask>('/insights/tabs/profit', (request, reply) => answer(request, reply, async () => profitTab(await asked(request.query))))
  app.get<Ask>('/insights/tabs/tax', (request, reply) => answer(request, reply, async () => taxTab(await asked({ period: 'last_quarter', ...request.query }))))

  // Files. The page fetches them and saves the answer: a plain link does not say which business it is for.
  app.get<Ask>('/insights/tabs/export', (request, reply) => answer(request, reply, async () => {
    const ask = await asked(request.query)
    if (request.query.tab === 'overview') return file(reply, await overviewFile(ask, seesMoney(request)))
    if (request.query.tab === 'sales') return file(reply, await salesFile(ask, groupOf(request.query.by)))
    throw new PeriodError('Export: overview or sales here; profit and tax have their own address.')
  }))
  app.get<Ask>('/insights/tabs/profit/export', (request, reply) => answer(request, reply, async () => file(reply, await profitFile(await asked(request.query)))))
  app.get<Ask & { Params: { file: string } }>('/insights/tabs/tax/export/:file', (request, reply) => answer(request, reply, async () => {
    const wanted = TAX_FILES.find((f) => f === request.params.file) as TaxFile | undefined
    if (!wanted) throw new PeriodError(`Files: ${TAX_FILES.join(', ')}.`)
    return file(reply, await taxFile(await asked({ period: 'last_quarter', ...request.query }), wanted))
  }))

  // VAT rates a person sets.
  app.put<{ Body: { country?: unknown; area?: unknown; percent?: unknown; fromDay?: unknown } }>('/insights/tabs/tax/rate', (request, reply) => answer(request, reply, async () => {
    const rate = await setVatPercent(request.body ?? {}, who(request))
    forgetNumbers()
    return rate
  }))
  app.delete<{ Querystring: { country?: string; area?: string; fromDay?: string } }>('/insights/tabs/tax/rate', (request, reply) => answer(request, reply, async () => {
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
