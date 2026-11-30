import type { FactoryClient } from '@nexus/factory-db'
import type { WorkCentreKind } from '@nexus/factory-domain/product/routing/operations'
import { routeOfLine, type RouteLevelStep, type StyleRouteFacts } from '@nexus/factory-domain/product/routing/route-of-line'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { readDepartments } from '../../product/routing/read'
import { readRoutes } from '../../product/routes/store'
import type { PortalReader } from './access'
import type { OrderDepartment } from './departments'

/**
 * owr-s2-1 P8 (R5 P8; prototype ui.js deptBar `before`: every card in work draws the bar, grey before production): the department
 * bar of the customer's Draft and Sent orders (PortalOrderRequest) — a true "not started": every department `TO_COME`.
 *
 *   the route   of each line that names a product, by factory-domain `routeOfLine()` (S4's ONE rule) over the facts a line of an
 *               order would have before a sales person touches it: the product's RELEASED version (a request line fixes none), its
 *               routing steps, and the customer's own route on that version (CUSTOMER, its first by place); no line exception and
 *               no picked model exist yet. The departments in route order, each once, outside work left out.
 *   null        no line names a product, or no product of the request has a released version with a step: never an invented route.
 *
 * Walls: read in the tenant's scope as the person (portalReader.inTenant) for THIS party's requests only (every row filtered by the
 * party; the partner read listed them), a style of the customer's own label or of our collection only (the brand wall); numbers
 * only — the web names, tones and draws them (lib/department); never a worker, a team or a basket.
 * The facts are read here from S4's public readers (readRoutes, readDepartments) and the domain rule, as product/line-routes/facts.ts
 * reads them for an order line (that function takes a sales order: a request has none). A shared-ask asks S4 whether a style-level
 * export there should replace these reads (LF2/shared-asks.md 2026-11-30).
 */

type Client = FactoryClient

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

/** The department numbers of the route of each of these requests (see the file's head): every one TO_COME; null: no route. */
export async function requestDepartmentsIn(client: Client, partyId: string, requestIds: readonly string[]): Promise<Map<string, OrderDepartment[] | null>> {
  const out = new Map<string, OrderDepartment[] | null>()
  const ids = unique(requestIds)
  if (ids.length === 0) return out
  const lines = await client.portalOrderRequestLine.findMany({
    where: { requestId: { in: ids }, partyId, removedAt: null, styleId: { not: null } },
    select: { requestId: true, styleId: true },
    orderBy: [{ requestId: 'asc' }, { seq: 'asc' }],
  })
  const styleIds = unique(lines.flatMap((line) => (line.styleId ? [line.styleId] : [])))
  const allowed = styleIds.length > 0 ? new Set((await client.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: partyId }] }, select: { id: true } })).map((style) => style.id)) : new Set<string>()
  const released = allowed.size > 0 ? await client.styleRevision.findMany({ where: { styleId: { in: [...allowed] }, status: 'RELEASED' }, select: { id: true, styleId: true } }) : []
  const revisionOf = new Map(released.map((revision) => [revision.styleId, revision.id]))
  const revisionIds = unique(released.map((revision) => revision.id))
  const steps = revisionIds.length > 0
    ? await client.routingOperation.findMany({ where: { revisionId: { in: revisionIds } }, select: { id: true, revisionId: true, seq: true, operationId: true, code: true, name: true, workCentreKind: true, departmentId: true, parallelGroup: true, standardMinutes: true } })
    : []
  const customerRoutes = revisionIds.length > 0 ? await readRoutes(client, { revisionId: { in: revisionIds }, kind: 'CUSTOMER', partyId }) : []
  const operationIds = unique(customerRoutes.flatMap((route) => route.steps.map((step) => step.operationId)))
  const operations = operationIds.length > 0 ? await client.operation.findMany({ where: { id: { in: operationIds } }, select: { id: true, code: true, name: true, workCentreKind: true } }) : []
  const operationOf = new Map(operations.map((operation) => [operation.id, operation]))
  const departments = steps.length > 0 || customerRoutes.length > 0 ? await readDepartments(client) : []

  /** The department numbers of one style's route, in route order (outside work left out). */
  const routeNumbers = new Map<string, number[]>()
  const numbersOf = (styleId: string): number[] => {
    const known = routeNumbers.get(styleId)
    if (known) return known
    const revisionId = revisionOf.get(styleId) ?? null
    let numbers: number[] = []
    if (revisionId !== null) {
      const own = customerRoutes.find((route) => route.revisionId === revisionId)
      const customer: StyleRouteFacts | null = own
        ? {
            id: own.id,
            name: own.name,
            kind: 'CUSTOMER',
            steps: own.steps.flatMap((step): RouteLevelStep[] => {
              const operation = operationOf.get(step.operationId)
              return operation ? [{ id: step.id, seq: step.seq, departmentId: step.departmentId, operationId: operation.id, code: operation.code, name: operation.name, workCentreKind: operation.workCentreKind as WorkCentreKind, minutes: step.minutes === null ? null : decimalText(step.minutes.toString()) }] : []
            }),
          }
        : null
      const route = routeOfLine({
        steps: steps
          .filter((step) => step.revisionId === revisionId)
          .map((step) => ({ id: step.id, seq: step.seq, operationId: step.operationId, code: step.code, name: step.name, workCentreKind: step.workCentreKind as WorkCentreKind, departmentId: step.departmentId, parallelGroup: step.parallelGroup, standardMinutes: decimalText(step.standardMinutes.toString()) })),
        departments,
        exception: null,
        picked: null,
        customer,
      })
      numbers = unique(route.steps.flatMap((step) => (step.departmentNo !== null ? [step.departmentNo] : [])))
    }
    routeNumbers.set(styleId, numbers)
    return numbers
  }

  for (const requestId of ids) {
    const mine = lines.filter((line) => line.requestId === requestId && line.styleId !== null && allowed.has(line.styleId))
    if (mine.length === 0) {
      out.set(requestId, null)
      continue
    }
    const route = unique(mine.flatMap((line) => numbersOf(line.styleId!)))
    out.set(requestId, route.length > 0 ? route.map((no) => ({ no, state: 'TO_COME' as const })) : null)
  }
  return out
}

/** The bar of each of these Draft and Sent orders of the reader's party (absent: none asked), read in the tenant's scope. */
export async function requestDepartmentsOf(reader: PortalReader, requestIds: readonly string[]): Promise<Map<string, OrderDepartment[] | null>> {
  if (requestIds.length === 0) return new Map()
  return reader.inTenant((client) => requestDepartmentsIn(client, reader.session.partyId, requestIds))
}
