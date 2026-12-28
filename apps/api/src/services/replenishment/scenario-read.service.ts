/**
 * The what-if scenarios of Replenishment, read: the list (each with its latest run), one with its runs, and one run with
 * its result. Moved out of routes/fulfillment.routes.ts (Claude tools for fulfilment, PR 3) so the page and Claude's
 * replenishment-setup read the same. Editing: scenario-edit.service.ts; running: scenario-planner.service.ts.
 */
import prisma from '../../db.js'
import { brandKey } from '../scenario-planner.service.js'
import { brandOf } from '../stock/variant-words.js'

const RUN_FACTS = { id: true, status: true, recsAffected: true, totalUnitsDelta: true, totalCostDeltaCents: true, startedAt: true, durationMs: true, inputs: true } as const
const RUN_LIST = { ...RUN_FACTS, scenarioId: true, finishedAt: true, errorMessage: true } as const

/** `costNotKnown`: how many SKUs of the run have no cost and are missing in its sum; a run of before says nothing about it (0). */
function facts<T extends { inputs: unknown }>({ inputs, ...run }: T): Omit<T, 'inputs'> & { costNotKnown: number } {
  return { ...run, costNotKnown: Number((inputs as { costNotKnown?: unknown } | null)?.costNotKnown) || 0 }
}

export async function listScenarios(args: { savedOnly?: boolean; kind?: string } = {}) {
  const scenarios = await prisma.scenario.findMany({
    where: { ...(args.savedOnly ? { isSaved: true } : {}), ...(args.kind ? { kind: args.kind } : {}) },
    orderBy: { updatedAt: 'desc' },
    include: { runs: { select: RUN_FACTS, orderBy: { startedAt: 'desc' }, take: 1 } },
  })
  return scenarios.map((scenario) => ({ ...scenario, runs: scenario.runs.map(facts) }))
}

/** One scenario with its 20 latest runs; null when there is none. */
export async function readScenario(id: string) {
  const scenario = await prisma.scenario.findUnique({ where: { id }, include: { runs: { select: RUN_LIST, orderBy: { startedAt: 'desc' }, take: 20 } } })
  return scenario && { ...scenario, runs: scenario.runs.map(facts) }
}

export async function listScenarioRuns(scenarioId: string, limit = 20) {
  return (await prisma.scenarioRun.findMany({ where: { scenarioId }, orderBy: { startedAt: 'desc' }, take: limit, select: RUN_LIST })).map(facts)
}

/** One run with its result (`output`); null when the scenario has no such run. */
export async function readScenarioRun(scenarioId: string, runId: string) {
  return prisma.scenarioRun.findFirst({ where: { id: runId, scenarioId } })
}

/** The brands a what-if can be made for, with how many SKUs each has; '' = the SKUs without a brand, last. One brand written in two ways is one. */
export async function scenarioBrands(): Promise<Array<{ name: string; skus: number }>> {
  const rows = await prisma.product.findMany({ where: { isParent: false, deletedAt: null }, select: { brand: true, parent: { select: { brand: true } } }, orderBy: { sku: 'asc' } })
  const found = new Map<string, { name: string; skus: number }>()
  for (const r of rows) {
    const name = brandOf(r, r.parent) ?? '', key = brandKey(name), had = found.get(key)
    if (had) had.skus++
    else found.set(key, { name, skus: 1 })
  }
  return [...found.values()].sort((a, b) => Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name))
}
