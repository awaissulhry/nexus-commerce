/**
 * GET …/replenishment/year-plan — the 12-month plan (What-if) and Open-to-buy (Cash flow): one answer, so the two pages never disagree.
 *
 *   planned   what the plan still orders in the month (year-plan.ts)
 *   ordered   orders to suppliers made in this month (the day they were made, where the business is), what was cancelled taken off
 *   drafts    the same, but nobody sent them yet
 *   budget    what a person typed for the month; left = budget − ordered − drafts − planned
 *
 * All in euro cents without VAT. An order in a currency without a stored rate is counted in `notConverted`, never as euros. Budget, ordered,
 * drafts and left are read only for a person who may see costs (`money`): the word "over the budget" says something about them too.
 */
import prisma from '../../../db.js'
import { storedFxRate } from '../../fx-rate.service.js'
import { addMonths, startOf } from '../../numbers/period.js'
import { planOfScenario } from '../../scenario-planner.service.js'
import { PLAN_MONTHS, yearPlan, type PlanLine, type PlanMonth } from './year-plan.js'
import { loadPlanFacts, type PlanFacts } from './plan-facts.service.js'

/** The lines of a month the page shows; the rest is a number. */
export const LINES_SHOWN = 200
const DRAFTS = new Set(['DRAFT', 'REVIEW'])

export interface MonthMoney { valueCents: number; orders: number }
export interface Reason { kind: 'LEAD_TIME' | 'CLOSED' | 'BUDGET'; skus: number; words: string }
export interface YearPlanMonth {
  month: string
  made: PlanMonth['made']
  toOrder: { units: number; skus: number; totalCostCents: number; costNotKnown: number }
  state: 'NOTHING' | 'ACHIEVABLE' | 'AT_RISK'
  reasons: Reason[]
  lines: PlanLine[]
  moreLines: number
  budget?: { amountCents: number } | null
  ordered?: MonthMoney
  drafts?: MonthMoney
  left?: { cents: number } | null
}
export interface YearPlanAnswer {
  today: string
  /** Which what-if is in it; null: the plan of today. `gone`: the one asked for is not there any more; `why`: it cannot be counted. */
  scenario: { id: string; name: string } | null
  gone: boolean
  why: string | null
  forecastUntil: string | null
  trend: PlanFacts['trend']
  noYear: number
  skus: number
  months: YearPlanMonth[]
  /** Orders of this month in a currency without a stored rate: they are in no sum. */
  notConverted: number
}

const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`
const dayWords = (day: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(`${day}T00:00:00Z`))

/** Orders made in a month: the value of their lines without the cancelled pieces, in euro. */
async function ordersOf(month: string, timeZone: string): Promise<{ ordered: MonthMoney; drafts: MonthMoney; notConverted: number }> {
  const first = `${month}-01`
  const rows = await prisma.purchaseOrder.findMany({
    where: { deletedAt: null, status: { not: 'CANCELLED' }, createdAt: { gte: startOf(first, timeZone), lt: startOf(addMonths(first, 1), timeZone) } },
    select: { status: true, currencyCode: true, items: { select: { quantityOrdered: true, quantityCancelled: true, unitCostCents: true } } },
  })
  const rates = new Map<string, number | null>(), code = (c: string | null) => (c || 'EUR').toUpperCase()
  for (const c of new Set(rows.map((r) => code(r.currencyCode)))) rates.set(c, await storedFxRate(prisma, 'EUR', c))
  const out = { ordered: { valueCents: 0, orders: 0 }, drafts: { valueCents: 0, orders: 0 }, notConverted: 0 }
  for (const r of rows) {
    const cents = r.items.reduce((sum, i) => sum + Math.max(0, i.quantityOrdered - (i.quantityCancelled ?? 0)) * (i.unitCostCents ?? 0), 0), rate = rates.get(code(r.currencyCode))
    if (!rate || rate <= 0) { out.notConverted++; continue }
    const to = DRAFTS.has(r.status) ? out.drafts : out.ordered
    to.valueCents += Math.round(cents / rate); to.orders++
  }
  return out
}

function reasonsOf(lines: readonly PlanLine[]): Reason[] {
  const late = lines.filter((l) => l.risks.includes('LEAD_TIME')), closed = lines.filter((l) => l.risks.includes('CLOSED'))
  const out: Reason[] = []
  if (late.length) out.push({ kind: 'LEAD_TIME', skus: late.length, words: `Lead time too short: ${many(late.length, 'SKU is', 'SKUs are')} sold out before the goods can come.` })
  const days = closed[0]?.closed
  if (days) out.push({ kind: 'CLOSED', skus: closed.length, words: `Supplier closed: ${days.feast}, about ${dayWords(days.from)} to ${dayWords(days.until)}, while the goods of ${many(closed.length, 'SKU', 'SKUs')} are made. They can come about 2 weeks later.` })
  return out
}

export async function readYearPlan(input: { scenarioId?: string | null; money: boolean; now?: Date }): Promise<YearPlanAnswer> {
  const now = input.now ?? new Date()
  const [facts, scenario] = await Promise.all([loadPlanFacts(null, now), input.scenarioId ? prisma.scenario.findUnique({ where: { id: input.scenarioId } }) : null])
  const counted = scenario ? await planOfScenario(scenario, now).catch((err: unknown) => (err instanceof Error ? err.message : String(err))) : null
  const why = typeof counted === 'string' ? counted.slice(0, 200) : null, whatIf = typeof counted === 'string' ? null : counted
  const plan = yearPlan(facts, whatIf && { change: whatIf.change, rows: whatIf.output.recommendations })
  const names = plan.months.map((m) => m.month)
  const [budgets, made] = input.money
    ? await Promise.all([prisma.buyingBudget.findMany({ where: { month: { in: names } }, select: { month: true, amountCents: true } }), ordersOf(names[0], facts.timeZone)])
    : [[], null]
  const budgetOf = new Map(budgets.map((b) => [b.month, b.amountCents])), none = (): MonthMoney => ({ valueCents: 0, orders: 0 })

  return {
    today: facts.today, scenario: whatIf && scenario ? { id: scenario.id, name: scenario.name } : null, why, gone: !!input.scenarioId && !scenario,
    forecastUntil: facts.forecastUntil, trend: facts.trend, noYear: plan.noYear, skus: plan.skus, notConverted: made?.notConverted ?? 0,
    months: plan.months.slice(0, PLAN_MONTHS).map((m, i): YearPlanMonth => {
      const known = m.lines.filter((l) => l.totalCostCents !== null)
      const toOrder = { units: m.lines.reduce((n, l) => n + l.units, 0), skus: m.lines.length, totalCostCents: known.reduce((n, l) => n + (l.totalCostCents ?? 0), 0), costNotKnown: m.lines.length - known.length }
      const reasons = reasonsOf(m.lines), shown = { month: m.month, made: m.made, toOrder, lines: m.lines.slice(0, LINES_SHOWN), moreLines: Math.max(0, m.lines.length - LINES_SHOWN) }
      const state = (over: boolean) => (reasons.length || over ? 'AT_RISK' as const : m.lines.length ? 'ACHIEVABLE' as const : 'NOTHING' as const)
      if (!made) return { ...shown, reasons, state: state(false) }
      const ordered = i === 0 ? made.ordered : none(), drafts = i === 0 ? made.drafts : none(), amount = budgetOf.get(m.month)
      const left = amount === undefined ? null : { cents: amount - ordered.valueCents - drafts.valueCents - toOrder.totalCostCents }
      if (left && left.cents < 0) reasons.push({ kind: 'BUDGET', skus: m.lines.length, words: 'Over the budget of this month: ordered, on drafts and planned together.' })
      return { ...shown, reasons, state: state(!!left && left.cents < 0), budget: amount === undefined ? null : { amountCents: amount }, ordered, drafts, left }
    }),
  }
}
