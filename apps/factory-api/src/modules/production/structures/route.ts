import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { RouteLevelStep, StructureRouteFacts } from '@nexus/factory-domain/product/routing/route-of-line'
import type { WorkCentreKind } from '@nexus/factory-domain/product/routing/operations'
import { structureOf } from '@nexus/factory-domain/production/structures/rules'
import type { CommandTx } from '../../../core/command'
import { KEPT_STANDS, madeLinesOf, openOverridesOf, rulesOfCompany, type OverrideRecord } from './facts'

/**
 * An order structure's own route (owr-s3-4 step 4; research R6 B6; design rules.js "1 · The route": As the product says · a
 * ready-made route · Its own route · Build the route…). OrderStructure.routeKind says where its steps come from:
 *
 *   PRODUCT    "As the product says": no steps of its own (the line keeps its product / model / customer route) — the default
 *   TEMPLATE   a ready-made route (RouteTemplate, its steps)
 *   OWN        its own steps (OrderStructureStep: a department and its minutes, in order)
 *
 * `structureRouteFactsOf(db, salesOrderId)` gives each made line of the order the route of the structure it takes — the facts the
 * STRUCTURE (chosen by hand) and RULE (given by a rule) levels of factory-domain routeOfLine() read (product/line-routes
 * `lineRouteFacts` passes them in). Before the first print a line takes its structure now (structures/rules structureOf: by hand,
 * else the first rule that fits); after it, the route the line KEPT at the print (OrderLineStructureKept.snapshot.route, written by
 * ./keep.ts), so a later change of the structure, its rule or its ready-made route never moves a printed line. A step names its
 * department; it is worked with that department's default operation (as a line's exception step). Office scope; reads only.
 */

type Client = FactoryClient | CommandTx

export const STRUCTURE_ROUTE_KINDS = ['PRODUCT', 'TEMPLATE', 'OWN'] as const
export type StructureRouteKind = (typeof STRUCTURE_ROUTE_KINDS)[number]

/** One step of a structure's route as stored: its place, its department, minutes per piece (a plain decimal string, or none). */
export interface StoredRouteStep {
  readonly seq: number
  readonly departmentId: string
  readonly minutes: string | null
}

/** A structure's route as stored (the list's "1 · The route" and the print's snapshot). */
export interface StructureRoute {
  readonly kind: StructureRouteKind
  readonly templateId: string | null
  readonly templateName: string | null
  /** The ready-made route was closed since it was named (it stays named; the screen flags it). */
  readonly templateClosed: boolean
  /** The steps the route has now: the ready-made route's (TEMPLATE), its own (OWN), none (PRODUCT). */
  readonly steps: readonly StoredRouteStep[]
}

const minutesText = (value: Prisma.Decimal | null): string | null => (value === null ? null : value.toString())

/** The routes of these structures, keyed by id (an id this session cannot read is left out). */
export async function structureRoutes(db: Client, ids: readonly (string | null)[]): Promise<Map<string, StructureRoute & { readonly name: string }>> {
  const wanted = [...new Set(ids.filter((value): value is string => value !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await db.orderStructure.findMany({
    where: { id: { in: wanted } },
    select: {
      id: true,
      name: true,
      routeKind: true,
      routeTemplateId: true,
      routeTemplate: { select: { name: true, status: true, steps: { select: { seq: true, departmentId: true, minutes: true }, orderBy: { seq: 'asc' } } } },
      steps: { select: { seq: true, departmentId: true, minutes: true }, orderBy: { seq: 'asc' } },
    },
  })
  return new Map(
    rows.map((row) => {
      const kind = row.routeKind as StructureRouteKind
      const own = row.steps.map((step) => ({ seq: step.seq, departmentId: step.departmentId, minutes: minutesText(step.minutes) }))
      const template = (row.routeTemplate?.steps ?? []).map((step) => ({ seq: step.seq, departmentId: step.departmentId, minutes: minutesText(step.minutes) }))
      return [
        row.id,
        {
          name: row.name,
          kind,
          templateId: row.routeTemplateId,
          templateName: row.routeTemplate?.name ?? null,
          templateClosed: row.routeTemplate ? row.routeTemplate.status !== 'OPEN' : false,
          steps: kind === 'OWN' ? own : kind === 'TEMPLATE' ? template : [],
        },
      ]
    }),
  )
}

/** What the first print keeps of a structure's route (OrderLineStructureKept.snapshot.route); null: "As the product says". */
export const routeSnapshotOf = (route: StructureRoute | undefined): { kind: StructureRouteKind; templateId: string | null; steps: StoredRouteStep[] } | null =>
  route && route.kind !== 'PRODUCT' ? { kind: route.kind, templateId: route.templateId, steps: route.steps.map((step) => ({ ...step })) } : null

/** The kept route of a snapshot (written by ./keep.ts since owr-s3-4; an older snapshot has none). */
function keptStepsOf(snapshot: Prisma.JsonValue): { name: string | null; steps: StoredRouteStep[] } | null {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
  const value = snapshot as Record<string, unknown>
  const route = value.route
  if (route === null || typeof route !== 'object' || Array.isArray(route)) return null
  const steps = (route as Record<string, unknown>).steps
  if (!Array.isArray(steps)) return null
  return {
    name: typeof value.name === 'string' ? value.name : null,
    steps: steps.flatMap((entry) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return []
      const step = entry as Record<string, unknown>
      return typeof step.departmentId === 'string' && typeof step.seq === 'number' ? [{ seq: step.seq, departmentId: step.departmentId, minutes: typeof step.minutes === 'string' ? step.minutes : null }] : []
    }),
  }
}

/** Steps of departments as routeOfLine reads them: each with its department's default operation (none: the step is left out). */
async function levelStepsOf(db: Client, routes: ReadonlyMap<string, readonly StoredRouteStep[]>): Promise<Map<string, RouteLevelStep[]>> {
  const departments = [...new Set([...routes.values()].flatMap((steps) => steps.map((step) => step.departmentId)))]
  const operations = departments.length === 0 ? [] : await db.operation.findMany({ where: { departmentId: { in: departments }, departmentDefault: true }, select: { id: true, code: true, name: true, workCentreKind: true, departmentId: true } })
  const defaultOf = new Map(operations.flatMap((operation) => (operation.departmentId ? [[operation.departmentId, operation] as const] : [])))
  return new Map(
    [...routes].map(([key, steps]) => [
      key,
      [...steps]
        .sort((a, b) => a.seq - b.seq)
        .flatMap((step, index): RouteLevelStep[] => {
          const operation = defaultOf.get(step.departmentId)
          return operation ? [{ id: null, seq: (index + 1) * 10, departmentId: step.departmentId, operationId: operation.id, code: operation.code, name: operation.name, workCentreKind: operation.workCentreKind as WorkCentreKind, minutes: step.minutes }] : []
        }),
    ]),
  )
}

/** The structure route of each made line of the order (see the module's head); a line with none is absent. */
export async function structureRouteFactsOf(db: Client, salesOrderId: string): Promise<Map<string, StructureRouteFacts>> {
  return (await structureRouteFactsOfOrders(db, [salesOrderId])).get(salesOrderId) ?? new Map()
}

/**
 * gh-s4 (speed sweep S3): `structureRouteFactsOf` of several orders, by order: each kind of row read once for all of them (the
 * orders, their made lines, the kept structures, each company's rules, the open overrides, the structures' routes, the
 * departments' default operations), then each order's lines answered as for one order, in line order.
 */
export async function structureRouteFactsOfOrders(db: Client, salesOrderIds: readonly string[]): Promise<Map<string, Map<string, StructureRouteFacts>>> {
  const ids = [...new Set(salesOrderIds)]
  const out = new Map<string, Map<string, StructureRouteFacts>>(ids.map((id) => [id, new Map()]))
  const orders = ids.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, partyId: true } })
  if (orders.length === 0) return out
  const orderOf = new Map(orders.map((order) => [order.id, order]))
  const lines = await madeLinesOf(db, orders.map((order) => order.id))
  if (lines.length === 0) return out
  const kept = await db.orderLineStructureKept.findMany({ where: { salesOrderId: { in: [...new Set(lines.map((line) => line.orderId))] }, ...KEPT_STANDS }, select: { salesOrderLineId: true, structureId: true, keptFrom: true, snapshot: true } })
  const keptOf = new Map(kept.map((row) => [row.salesOrderLineId, row]))
  const live = lines.filter((line) => !keptOf.has(line.id))
  const liveOrders = [...new Set(live.map((line) => line.orderId))]
  const rulesOf = new Map<string, Awaited<ReturnType<typeof rulesOfCompany>>>()
  for (const companyId of new Set(liveOrders.map((orderId) => orderOf.get(orderId)!.companyId))) rulesOf.set(companyId, await rulesOfCompany(db, companyId))
  const overrides = liveOrders.length > 0 ? await openOverridesOf(db, liveOrders) : new Map<string, OverrideRecord>()
  const taken = new Map(
    live.map((line) => {
      const order = orderOf.get(line.orderId)!
      return [line.id, structureOf({ partyId: order.partyId, category: line.category }, rulesOf.get(order.companyId) ?? [], overrides.get(order.id) ?? null)]
    }),
  )
  const routeById = await structureRoutes(db, [...taken.values()].map((entry) => entry.structureId))

  // Each line's structure, where it came from and its stored steps.
  const raw = new Map<string, { id: string; name: string; from: 'ORDER' | 'RULE'; steps: readonly StoredRouteStep[] }>()
  for (const line of lines) {
    const row = keptOf.get(line.id)
    if (row) {
      const keptRoute = keptStepsOf(row.snapshot)
      if (row.structureId && (row.keptFrom === 'ORDER' || row.keptFrom === 'RULE') && keptRoute && keptRoute.steps.length > 0) raw.set(line.id, { id: row.structureId, name: keptRoute.name ?? '', from: row.keptFrom, steps: keptRoute.steps })
      continue
    }
    const at = taken.get(line.id)
    const route = at?.structureId ? routeById.get(at.structureId) : undefined
    if (at && route && (at.from === 'ORDER' || at.from === 'RULE') && route.steps.length > 0) raw.set(line.id, { id: at.structureId!, name: route.name, from: at.from, steps: route.steps })
  }
  const steps = await levelStepsOf(db, new Map([...raw].map(([lineId, entry]) => [lineId, entry.steps])))
  for (const line of lines) {
    const entry = raw.get(line.id)
    if (entry) out.get(line.orderId)?.set(line.id, { id: entry.id, name: entry.name, from: entry.from, steps: steps.get(line.id) ?? [] })
  }
  return out
}
