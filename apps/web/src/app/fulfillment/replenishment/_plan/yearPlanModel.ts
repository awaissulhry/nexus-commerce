/**
 * The 12-month plan (What-if) and Open-to-buy (Cash flow), pure. One read for both: GET …/replenishment/year-plan (apps/api
 * …/replenishment/plan/year-plan.service.ts). A month is the month the orders are MADE in. No budget key: this person may not see costs.
 */
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { csvLines, dayWords, euros, plural } from './planWords'
import type { Made } from './weeksModel'

export type DemandFrom = 'forecast' | 'last-year' | 'today'
export interface PlanLine {
  productId: string; sku: string; supplierName: string | null; units: number; orderOn: string; comesOn: string
  unitCostCents?: number | null; totalCostCents?: number | null; risks: Array<'LEAD_TIME' | 'CLOSED'>; daysOut: number
}
export interface MonthMoney { valueCents?: number; orders: number }
export interface PlanMonth {
  month: string
  made: Record<DemandFrom, number>
  toOrder: { units: number; skus: number; totalCostCents?: number; costNotKnown: number }
  state: 'NOTHING' | 'ACHIEVABLE' | 'AT_RISK'
  reasons: Array<{ kind: 'LEAD_TIME' | 'CLOSED' | 'BUDGET'; skus: number; words: string }>
  lines: PlanLine[]
  moreLines: number
  budget?: { amountCents?: number } | null
  ordered?: MonthMoney
  drafts?: MonthMoney
  left?: { cents?: number } | null
}
export interface YearPlan extends Made { today: string; scenario: { id: string; name: string } | null; gone: boolean; why?: string | null; skus: number; months: PlanMonth[]; notConverted: number }

export const isYearPlan = (x: unknown): x is YearPlan => !!x && typeof x === 'object' && Array.isArray((x as YearPlan).months)
export const STATE_WORDS: Record<PlanMonth['state'], string> = { NOTHING: 'Nothing to order', ACHIEVABLE: 'Achievable', AT_RISK: 'At risk' }
export const STATE_TONE: Record<PlanMonth['state'], 'neutral' | 'success' | 'warning'> = { NOTHING: 'neutral', ACHIEVABLE: 'success', AT_RISK: 'warning' }

/** "March 2027", or "Mar 2027" where there is little room. */
export const monthWords = (month: string, short = false): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: short ? 'short' : 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00Z`))

/** Where the sales of a month come from: "Forecast", "Forecast and last year", "Last year, 12 % at today's speed". */
export function madeFrom(m: PlanMonth['made']): string {
  const parts = [...(m.forecast ? ['forecast'] : []), ...(m['last-year'] ? ['last year'] : [])]
  if (!parts.length) return m.today ? "Today's speed" : '—'
  const words = parts.join(' and ')
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}${m.today ? `, ${m.today} % at today's speed` : ''}`
}

/** What a month costs: "€12,400", "Not known"; and what is missing in it: "3 SKUs without a cost". */
export function costWords(o: PlanMonth['toOrder']): string {
  if (isHidden(o.totalCostCents)) return HIDDEN_WORD
  if (!o.skus) return '—'
  return o.costNotKnown === o.skus ? 'Not known' : euros(o.totalCostCents)
}
export const costMissing = (o: PlanMonth['toOrder']): string | null =>
  (isHidden(o.totalCostCents) || !o.costNotKnown || o.costNotKnown === o.skus ? null : `without ${plural(o.costNotKnown, 'SKU', 'SKUs')} of no known cost`)
export const lineCost = (l: PlanLine): string => (isHidden(l.totalCostCents) ? HIDDEN_WORD : l.totalCostCents === null ? 'Not known' : euros(l.totalCostCents))
export function lineRisk(l: PlanLine): string {
  return [...(l.risks.includes('LEAD_TIME') ? [`Sold out for ${plural(l.daysOut, 'day', 'days')} before the goods come`] : []), ...(l.risks.includes('CLOSED') ? ['Supplier closed while they are made'] : [])].join('. ')
}
/** "4 months are at risk: December, January …" for the head of the card. */
export function planVerdict(p: YearPlan): string {
  const risk = p.months.filter(m => m.state === 'AT_RISK'), units = p.months.reduce((n, m) => n + m.toOrder.units, 0)
  if (!units) return 'Nothing to order in the next 12 months.'
  return risk.length ? `${plural(risk.length, 'month is', 'months are')} at risk: ${risk.slice(0, 4).map(m => monthWords(m.month, true)).join(', ')}${risk.length > 4 ? ` and ${risk.length - 4} more` : ''}.` : 'Every month is achievable.'
}

const cents = (n: number | null | undefined) => (n === undefined ? HIDDEN_WORD : n === null ? 'Not known' : Math.round(n / 100))
export function yearCsv(p: YearPlan): string {
  return csvLines([
    ['Month', 'State', 'Pieces to order', 'SKUs', 'Cost without VAT (EUR)', 'SKUs without a cost', 'Sales made from', 'Why'],
    ...p.months.map(m => [m.month, STATE_WORDS[m.state], m.toOrder.units, m.toOrder.skus, cents(m.toOrder.totalCostCents), m.toOrder.costNotKnown, madeFrom(m.made), m.reasons.map(r => r.words).join(' ')]),
  ])
}
export function monthCsv(m: PlanMonth): string {
  return csvLines([
    ['SKU', 'Supplier', 'Pieces', 'Order on', 'Comes on', 'Cost without VAT (EUR)', 'What can go wrong'],
    ...m.lines.map(l => [l.sku, l.supplierName ?? '', l.units, l.orderOn, l.comesOn, cents(l.totalCostCents), lineRisk(l)]),
  ])
}

// ── Open-to-buy ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type BudgetState = 'none' | 'ok' | 'over'
export const BUDGET_WORDS: Record<BudgetState, string> = { none: 'No budget', ok: 'In the budget', over: 'Over the budget' }
export const BUDGET_TONE: Record<BudgetState, 'neutral' | 'success' | 'warning'> = { none: 'neutral', ok: 'success', over: 'warning' }
export interface BudgetRow { month: string; budgetCents: number | null; orderedCents: number; orders: number; draftCents: number; drafts: number; plannedCents: number; plannedNotKnown: number; leftCents: number | null; state: BudgetState }

/** One row for each month; null: the server kept the budgets back. */
export function budgetRows(p: YearPlan): BudgetRow[] | null {
  if (p.months.some(m => m.budget === undefined || isHidden(m.toOrder.totalCostCents))) return null
  return p.months.map(m => {
    const leftCents = m.left?.cents ?? null
    return {
      month: m.month, budgetCents: m.budget?.amountCents ?? null, orderedCents: m.ordered?.valueCents ?? 0, orders: m.ordered?.orders ?? 0, draftCents: m.drafts?.valueCents ?? 0, drafts: m.drafts?.orders ?? 0,
      plannedCents: m.toOrder.totalCostCents ?? 0, plannedNotKnown: m.toOrder.costNotKnown, leftCents, state: leftCents === null ? 'none' : leftCents < 0 ? 'over' : 'ok',
    }
  })
}
/** "€3,200 left", "€1,100 over", "—" without a budget. */
export const leftWords = (r: BudgetRow): string => (r.leftCents === null ? '—' : r.leftCents < 0 ? `${euros(-r.leftCents)} over` : `${euros(r.leftCents)} left`)
export function budgetVerdict(rows: readonly BudgetRow[]): string {
  if (rows.every(r => r.state === 'none')) return 'No budget yet. Set one for a month and Nexus tells you when it is over. It stops no order.'
  const over = rows.filter(r => r.state === 'over')
  return over.length ? `Over the budget: ${over.slice(0, 4).map(r => monthWords(r.month, true)).join(', ')}${over.length > 4 ? ` and ${over.length - 4} more` : ''}. Orders still go out.` : 'Every month with a budget keeps in it.'
}
/** The words for the two sums that miss something: orders without a rate, SKUs without a cost. */
export function budgetMissing(p: YearPlan, rows: readonly BudgetRow[]): string | null {
  const noCost = rows.reduce((n, r) => Math.max(n, r.plannedNotKnown), 0)
  const parts = [...(p.notConverted ? [`${plural(p.notConverted, 'order', 'orders')} of this month in a currency without a rate`] : []), ...(noCost ? [`up to ${plural(noCost, 'SKU', 'SKUs')} a month without a cost`] : [])]
  return parts.length ? `Not in these sums: ${parts.join(', and ')}.` : null
}
export function budgetCsv(rows: readonly BudgetRow[]): string {
  return csvLines([
    ['Month', 'Budget (EUR)', 'Ordered (EUR)', 'On drafts (EUR)', 'Planned (EUR)', 'Left (EUR)', 'State'],
    ...rows.map(r => [r.month, r.budgetCents === null ? '' : cents(r.budgetCents), cents(r.orderedCents), cents(r.draftCents), cents(r.plannedCents), r.leftCents === null ? '' : cents(r.leftCents), BUDGET_WORDS[r.state]]),
  ])
}

/** The form: one field for each month, as typed. */
export type BudgetForm = Record<string, string>
const text = (c: number | null) => (c === null ? '' : Math.round(c / 100).toLocaleString('en-GB'))
export const budgetForm = (rows: readonly BudgetRow[]): BudgetForm => Object.fromEntries(rows.map(r => [r.month, text(r.budgetCents)]))
const MOST_EUROS = 20_000_000
/** "20,000", "20.000", "€ 20 000" → cents; empty → null, no budget. Whole euros. */
export function parseBudget(typed: string): { cents: number | null; error: string | null } {
  const t = typed.replace(/[€\s]/g, '')
  if (!t) return { cents: null, error: null }
  if (!/^\d{1,3}([.,]\d{3})*$|^\d+$/.test(t)) return { cents: null, error: 'Whole euros, like 20,000.' }
  const n = Number(t.replace(/[.,]/g, ''))
  return n > MOST_EUROS ? { cents: null, error: 'At most 20,000,000.' } : { cents: n * 100, error: null }
}
export const budgetErrors = (form: BudgetForm): Record<string, string> => Object.fromEntries(Object.entries(form).flatMap(([m, t]) => { const { error } = parseBudget(t); return error ? [[m, error]] : [] }))
/** What a save sends: only the months the person changed, each with the number they started from. */
export function budgetBody(form: BudgetForm, rows: readonly BudgetRow[]): { months: Array<{ month: string; amountCents: number | null; was: number | null }> } {
  return { months: rows.flatMap(r => { const { cents: next } = parseBudget(form[r.month] ?? ''); return next === r.budgetCents ? [] : [{ month: r.month, amountCents: next, was: r.budgetCents }] }) }
}
/** "Same for all": the number of the first month into every month after it. */
export const sameForAll = (form: BudgetForm, rows: readonly BudgetRow[]): BudgetForm => Object.fromEntries(rows.map(r => [r.month, form[rows[0].month] ?? '']))
export const orderDay = (day: string) => dayWords(day)
