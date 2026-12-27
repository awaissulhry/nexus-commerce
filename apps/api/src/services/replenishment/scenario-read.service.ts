/**
 * The what-if scenarios of Replenishment, read: the list (each with its latest run), one with its runs, and one run with
 * its result. Moved out of routes/fulfillment.routes.ts (Claude tools for fulfilment, PR 3) so the page and Claude's
 * replenishment-setup read the same. Editing: scenario-edit.service.ts; running: scenario-planner.service.ts.
 */
import prisma from '../../db.js'

const RUN_FACTS = { id: true, status: true, recsAffected: true, totalUnitsDelta: true, totalCostDeltaCents: true, startedAt: true, durationMs: true } as const
const RUN_LIST = { ...RUN_FACTS, scenarioId: true, finishedAt: true, errorMessage: true } as const

export async function listScenarios(args: { savedOnly?: boolean; kind?: string } = {}) {
  return prisma.scenario.findMany({
    where: { ...(args.savedOnly ? { isSaved: true } : {}), ...(args.kind ? { kind: args.kind } : {}) },
    orderBy: { updatedAt: 'desc' },
    include: { runs: { select: RUN_FACTS, orderBy: { startedAt: 'desc' }, take: 1 } },
  })
}

/** One scenario with its 20 latest runs; null when there is none. */
export async function readScenario(id: string) {
  return prisma.scenario.findUnique({ where: { id }, include: { runs: { select: RUN_LIST, orderBy: { startedAt: 'desc' }, take: 20 } } })
}

export async function listScenarioRuns(scenarioId: string, limit = 20) {
  return prisma.scenarioRun.findMany({ where: { scenarioId }, orderBy: { startedAt: 'desc' }, take: limit, select: RUN_LIST })
}

/** One run with its result (`output`); null when the scenario has no such run. */
export async function readScenarioRun(scenarioId: string, runId: string) {
  return prisma.scenarioRun.findFirst({ where: { id: runId, scenarioId } })
}
