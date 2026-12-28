/**
 * Open-to-buy — the budget of each month, typed by a person (table BuyingBudget). It tells, it stops nothing: no order reads it.
 *
 * A save names for each month what the person saw (`was`) and what they want (`amountCents`; null = no budget). When somebody else saved
 * another number since, nothing at all is saved and the answer says which month (409). The same numbers sent twice are saved once.
 */
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { auditLogService } from '../../audit-log.service.js'

export class BudgetError extends Error {
  constructor(readonly status: 400 | 409, readonly code: 'VALIDATION' | 'STALE_BUDGET', message: string, readonly now: Record<string, number | null> = {}) { super(message) }
}
export interface BudgetChange { month: string; amountCents: number | null; was: number | null }
/** 20 million euro: more fits in no month, and a number with two zeros too many is caught. */
export const MOST_CENTS = 2_000_000_000

const isAmount = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MOST_CENTS)
/** The body of a save, checked. */
export function budgetChanges(body: unknown): BudgetChange[] {
  const list = (body as { months?: unknown } | null)?.months
  if (!Array.isArray(list) || !list.length || list.length > 24) throw new BudgetError(400, 'VALIDATION', 'Send 1 to 24 months.')
  const seen = new Set<string>()
  return list.map((raw) => {
    const m = (raw ?? {}) as Partial<BudgetChange>
    if (typeof m.month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(m.month)) throw new BudgetError(400, 'VALIDATION', 'A month looks like 2027-03.')
    if (seen.has(m.month)) throw new BudgetError(400, 'VALIDATION', `${m.month} is there twice.`)
    seen.add(m.month)
    if (!isAmount(m.amountCents) || !isAmount(m.was)) throw new BudgetError(400, 'VALIDATION', 'A budget is whole cents from 0 to 20,000,000 euro, or nothing.')
    return { month: m.month, amountCents: m.amountCents, was: m.was }
  })
}

const monthWords = (month: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00Z`))

export async function saveBudgets(changes: readonly BudgetChange[], actor: string | null): Promise<{ saved: number }> {
  const workspaceId = workspaceIdForQuery(), months = changes.map((c) => c.month)
  const done = await prisma.$transaction(async (tx) => {
    // One save of the budgets of a business at a time: two people see each other's numbers.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`buying-budget:${workspaceId}`}, 0))`
    const now = new Map((await tx.buyingBudget.findMany({ where: { month: { in: months } }, select: { month: true, amountCents: true } })).map((b) => [b.month, b.amountCents]))
    const open = changes.filter((c) => (now.get(c.month) ?? null) !== c.amountCents)
    const stale = open.filter((c) => (now.get(c.month) ?? null) !== c.was)
    if (stale.length) {
      throw new BudgetError(409, 'STALE_BUDGET', `Someone changed the budget of ${stale.map((c) => monthWords(c.month)).join(' and ')} since you opened this. Nothing was saved. Look at the new numbers and save again.`, Object.fromEntries(stale.map((c) => [c.month, now.get(c.month) ?? null])))
    }
    for (const c of open) {
      if (c.amountCents === null) await tx.buyingBudget.deleteMany({ where: { month: c.month } })
      else if (now.has(c.month)) await tx.buyingBudget.updateMany({ where: { month: c.month }, data: { amountCents: c.amountCents, updatedBy: actor } })
      else await tx.buyingBudget.create({ data: { month: c.month, amountCents: c.amountCents, updatedBy: actor } })
    }
    return open.map((c) => ({ month: c.month, from: now.get(c.month) ?? null, to: c.amountCents }))
  })
  if (done.length) {
    // `totalCostCents`: a name that every answer keeps back from a person who may not see costs.
    await auditLogService.write({
      userId: actor, entityType: 'BuyingBudget', entityId: months[0], action: 'update',
      before: Object.fromEntries(done.map((d) => [d.month, { totalCostCents: d.from }])), after: Object.fromEntries(done.map((d) => [d.month, { totalCostCents: d.to }])), metadata: { via: 'open-to-buy' },
    })
  }
  return { saved: done.length }
}
