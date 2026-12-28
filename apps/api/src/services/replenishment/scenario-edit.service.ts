/**
 * ISR v2 RP-4d — edit a what-if scenario (board R11 "Edit"), with typed params instead of a raw JSON field.
 *
 * PATCH /api/fulfillment/replenishment/scenarios/:id takes the scenario's own fields and a `params` object. Each
 * params key is checked against the scenario's kind and its type; an unknown key (or one of another kind) is refused
 * with 400. `params` merges into the stored params; a key sent as null removes it. The kind never changes (make a new
 * scenario). An optional `expectedUpdatedAt` refuses a write over a newer save (409 STALE_SCENARIO).
 *
 * Only the Scenario row changes. Running a scenario never touches real suggestions (scenario-planner.service.ts).
 */
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import type { ScenarioKind, ScenarioParams } from '../scenario-planner.service.js'

export class ScenarioEditError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: 'VALIDATION' | 'NOT_FOUND' | 'STALE_SCENARIO',
    message: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

function invalid(message: string): never {
  throw new ScenarioEditError(400, 'VALIDATION', message)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const COMMON_PARAM_KEYS = ['fromDate', 'toDate', 'skuFilter', 'brandFilter'] as const
/** The params each kind reads (scenario-planner.service.ts). */
export const PARAM_KEYS_BY_KIND: Record<ScenarioKind, readonly string[]> = {
  PROMOTIONAL_UPLIFT: [...COMMON_PARAM_KEYS, 'upliftPct'],
  LEAD_TIME_DISRUPTION: [...COMMON_PARAM_KEYS, 'extraDays', 'supplierId'],
  SUPPLIER_SWAP: [...COMMON_PARAM_KEYS, 'targetSupplierId'],
}
const TOP_KEYS = ['name', 'description', 'horizonDays', 'isSaved', 'params', 'expectedUpdatedAt'] as const

function day(value: unknown, field: string): string {
  if (typeof value !== 'string' || !DAY.test(value)) invalid(`params.${field} must be a date YYYY-MM-DD`)
  const d = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) invalid(`params.${field} is not a real date`)
  return value
}

function id(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) invalid(`params.${field} must be an id`)
  return value.trim()
}

/** One params value, typed. Returns the value to store. */
function paramValue(key: string, value: unknown): unknown {
  switch (key) {
    case 'fromDate':
    case 'toDate':
      return day(value, key)
    case 'skuFilter': {
      if (!Array.isArray(value)) invalid('params.skuFilter must be a list of SKUs (a trailing * matches a prefix)')
      if (value.length > 500) invalid('params.skuFilter holds at most 500 SKUs')
      const skus = value.map((v) => {
        if (typeof v !== 'string' || !v.trim() || v.length > 200) invalid('params.skuFilter must hold SKUs as text')
        return v.trim()
      })
      return skus
    }
    case 'brandFilter': {
      if (!Array.isArray(value)) invalid('params.brandFilter must be a list of brands')
      if (value.length > 100) invalid('params.brandFilter holds at most 100 brands')
      const brands = value.map((v) => {
        if (typeof v !== 'string' || v.length > 200) invalid('params.brandFilter must hold brands as text')
        return v.trim()
      })
      return [...new Set(brands)]
    }
    case 'upliftPct':
      // Demand change in %: −50 = half the sales, 200 = three times. Below −100 would be negative demand.
      if (typeof value !== 'number' || !Number.isFinite(value) || value < -100 || value > 10000) {
        invalid('params.upliftPct must be a number from -100 to 10000')
      }
      return value
    case 'extraDays':
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 365) {
        invalid('params.extraDays must be a whole number of days from 0 to 365')
      }
      return value
    case 'supplierId':
    case 'targetSupplierId':
      return id(value, key)
    default:
      return invalid(`params.${key} is not a known field`)
  }
}

export interface ScenarioPatch {
  name?: string
  description?: string | null
  horizonDays?: number
  isSaved?: boolean
  params?: Record<string, unknown>
  expectedUpdatedAt?: Date
}

/** Typed top-level fields; params are checked against the kind once the scenario is loaded. */
export function parseScenarioPatch(body: unknown): ScenarioPatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('The body must be an object')
  const raw = body as Record<string, unknown>
  const unknown = Object.keys(raw).filter((k) => !(TOP_KEYS as readonly string[]).includes(k))
  if (unknown.length) invalid(`Unknown field${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`)
  const out: ScenarioPatch = {}
  if ('name' in raw) {
    if (typeof raw.name !== 'string' || !raw.name.trim()) invalid('name must not be empty')
    if (raw.name.trim().length > 200) invalid('name is longer than 200 characters')
    out.name = raw.name.trim()
  }
  if ('description' in raw) {
    if (raw.description !== null && typeof raw.description !== 'string') invalid('description must be text or null')
    const t = typeof raw.description === 'string' ? raw.description.trim() : ''
    if (t.length > 2000) invalid('description is longer than 2000 characters')
    out.description = t === '' ? null : t
  }
  if ('horizonDays' in raw) {
    const v = raw.horizonDays
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 730) invalid('horizonDays must be a whole number from 1 to 730')
    out.horizonDays = v
  }
  if ('isSaved' in raw) {
    if (typeof raw.isSaved !== 'boolean') invalid('isSaved must be true or false')
    out.isSaved = raw.isSaved
  }
  if ('params' in raw) {
    if (!raw.params || typeof raw.params !== 'object' || Array.isArray(raw.params)) invalid('params must be an object')
    out.params = raw.params as Record<string, unknown>
  }
  if ('expectedUpdatedAt' in raw) {
    const e = raw.expectedUpdatedAt
    if (typeof e !== 'string' || Number.isNaN(new Date(e).getTime())) invalid('expectedUpdatedAt must be a date-time')
    out.expectedUpdatedAt = new Date(e)
  }
  return out
}

/** Merge typed params into the stored ones for this kind. Null removes a key. */
export function mergeScenarioParams(kind: string, stored: unknown, patch: Record<string, unknown>): ScenarioParams {
  const allowed = PARAM_KEYS_BY_KIND[kind as ScenarioKind]
  if (!allowed) invalid(`This scenario has an unknown kind (${kind}); it cannot be edited`)
  const unknown = Object.keys(patch).filter((k) => !allowed.includes(k))
  if (unknown.length) invalid(`Unknown param${unknown.length > 1 ? 's' : ''} for ${kind}: ${unknown.join(', ')}`)
  const merged: Record<string, unknown> = stored && typeof stored === 'object' && !Array.isArray(stored) ? { ...(stored as object) } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key]
    else merged[key] = paramValue(key, value)
  }
  if (typeof merged.fromDate === 'string' && typeof merged.toDate === 'string' && merged.toDate < merged.fromDate) {
    invalid('params.toDate must be on or after params.fromDate')
  }
  return merged as ScenarioParams
}

/** Makes a scenario (moved out of routes/fulfillment.routes.ts: the page and Claude's run-supply-scenario make the same). */
export async function createScenario(input: { name?: string; description?: string | null; kind?: string; params?: unknown; horizonDays?: number; isSaved?: boolean; createdBy?: string }) {
  if (!input.name || !input.kind) invalid('name + kind required')
  const kinds = Object.keys(PARAM_KEYS_BY_KIND)
  if (!kinds.includes(input.kind)) invalid(`kind must be one of ${kinds.join(', ')}`)
  return prisma.scenario.create({
    data: {
      name: input.name,
      description: input.description ?? null,
      kind: input.kind,
      params: (input.params ?? {}) as object,
      horizonDays: input.horizonDays ?? 90,
      isSaved: input.isSaved ?? false,
      createdBy: input.createdBy ?? null,
    },
  })
}

export async function updateScenario(scenarioId: string, body: unknown, actor: string | undefined) {
  const patch = parseScenarioPatch(body)
  const current = await prisma.scenario.findUnique({ where: { id: scenarioId } })
  if (!current) throw new ScenarioEditError(404, 'NOT_FOUND', 'Scenario not found')
  const params = patch.params ? mergeScenarioParams(current.kind, current.params, patch.params) : undefined

  const { expectedUpdatedAt, params: _p, ...fields } = patch
  const written = await prisma.scenario.updateMany({
    where: { id: scenarioId, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
    data: { ...fields, ...(params ? { params: params as object } : {}) },
  })
  const after = await prisma.scenario.findUnique({ where: { id: scenarioId } })
  if (!after) throw new ScenarioEditError(404, 'NOT_FOUND', 'Scenario not found')
  if (written.count !== 1) {
    throw new ScenarioEditError(409, 'STALE_SCENARIO', 'Someone changed this scenario since you opened it. Reload it and try again.', {
      currentUpdatedAt: after.updatedAt.toISOString(),
    })
  }
  await auditLogService.write({
    userId: actor ?? null, entityType: 'Scenario', entityId: scenarioId, action: 'update',
    before: { name: current.name, description: current.description, horizonDays: current.horizonDays, isSaved: current.isSaved, params: current.params },
    after: { name: after.name, description: after.description, horizonDays: after.horizonDays, isSaved: after.isSaved, params: after.params },
    metadata: { via: 'replenishment-scenarios' },
  })
  return { scenario: after }
}
