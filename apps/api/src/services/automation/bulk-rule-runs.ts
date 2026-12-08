/**
 * BO-AUTO (AUTO-1) — every bulk-operations rule's runs on one list (Automation › Runs), newest first, paged by a cursor
 * (the last row's id). Each row carries its rule's name; a deleted rule takes its runs with it (cascade).
 */
import prisma from '../../db.js'

/** Statuses the engine records on a rule's run (automation-rule.service.ts `EvaluateRuleResult`). */
export const RULE_RUN_STATUSES = ['SUCCESS', 'PARTIAL', 'FAILED', 'DRY_RUN', 'NO_MATCH', 'CAP_EXCEEDED', 'YIELDED'] as const
const RUNS_PAGE_DEFAULT = 50
const RUNS_PAGE_MAX = 200

export async function listBulkRuleRuns(q: { status?: string; ruleId?: string; limit?: number; cursor?: string }) {
  const take = q.limit != null && Number.isFinite(q.limit) && q.limit >= 1 ? Math.min(Math.floor(q.limit), RUNS_PAGE_MAX) : RUNS_PAGE_DEFAULT
  const rows = await prisma.automationRuleExecution.findMany({
    where: {
      rule: { domain: 'bulk-operations' },
      ...(q.status ? { status: q.status } : {}),
      ...(q.ruleId ? { ruleId: q.ruleId } : {}),
    },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    include: { rule: { select: { name: true } } },
  })
  const page = rows.slice(0, take)
  return {
    executions: page.map(({ rule, ...x }) => ({ ...x, ruleName: rule.name })),
    nextCursor: rows.length > take ? page[page.length - 1].id : null,
  }
}
