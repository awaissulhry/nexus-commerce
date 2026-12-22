import { newId } from '@nexus/factory-domain/core/ids'
import { freePlace, ownWayOf, type OwnWay } from '@nexus/factory-domain/production/baskets/own-way'
import { scannedSteps } from '@nexus/factory-domain/production/baskets/route'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { routeOfLine } from '@nexus/factory-domain/product/routing/route-of-line'
import type { CommandTools, CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { lineRouteFacts } from '../../product/line-routes/facts'
import { departmentLooks, operationsOf, stepDepartmentsOf } from '../baskets/store'
import { centreOf, placeOperationInCommand } from '../extraops/extra'
import type { workOrdersOf } from './store'

/**
 * The way of each line reaches the floor (factory-domain baskets/own-way): when Print makes the baskets of a line whose way is not its product's
 * (chosen for the order, for the customer, for the model, by a rule, or its own), each of these baskets gets that way as its own route. The card,
 * the phone, the board and every count read a basket's route from there, so they all say the same. A line on its product's way: nothing is written.
 */

export interface LineWay {
  readonly lineId: string
  readonly workOrderId: string
  readonly name: string | null
  readonly way: OwnWay
}

type WorkOrders = Awaited<ReturnType<typeof workOrdersOf>>

/** The lines of these work orders that go another way than their product, and what of it cannot be done here. The steps' ids count only once the work orders are released. */
export async function ownWaysOf(tx: CommandTx, orderId: string, workOrders: WorkOrders): Promise<{ readonly ways: LineWay[]; readonly problems: ExtraProblem[] }> {
  const lines = (await lineRouteFacts(tx, orderId)).filter((line) => line.route.source !== 'REVISION')
  if (lines.length === 0 || workOrders.length === 0) return { ways: [], problems: [] }
  const departments = await departmentLooks(tx)
  const nameOf = (id: string): string => departments.find((department) => department.id === id)?.name ?? ''
  const ids = workOrders.map((workOrder) => workOrder.id)
  const operations = await operationsOf(tx, ids)
  const departmentOf = await stepDepartmentsOf(tx, ids, [...operations.values()].flat(), departments)
  const ways: LineWay[] = []
  const problems: ExtraProblem[] = []
  for (const line of lines) {
    const way = line.route.steps.flatMap((step) => (step.departmentId ? [{ departmentId: step.departmentId, operationId: step.operationId }] : []))
    const own = workOrders.filter((workOrder) => workOrder.cells.some((cell) => cell.salesOrderLineId === line.lineId))
    for (const [index, workOrder] of own.entries()) {
      // A work order copies its product's steps at its release; before it (the look, the checks) the product's own say the same.
      const made = scannedSteps(operations.get(workOrder.id) ?? [])
      const steps = made.length > 0 ? made.map((step) => ({ id: step.id, seq: step.seq, departmentId: departmentOf.get(step.id)?.id ?? null })) : routeOfLine({ steps: line.facts.steps, departments: line.facts.departments }).steps.map((step) => ({ id: step.stepId ?? '', seq: step.seq, departmentId: step.departmentId }))
      const planned = ownWayOf(steps, way)
      const kinds = new Map((planned.add.length === 0 ? [] : await tx.operation.findMany({ where: { id: { in: planned.add.map((step) => step.operationId) } }, select: { id: true, workCentreKind: true } })).map((row) => [row.id, row.workCentreKind as string]))
      const add: OwnWay['add'][number][] = []
      for (const step of planned.add) {
        const kind = kinds.get(step.operationId)
        if (kind && (await centreOf(tx, workOrder, kind, operations.get(workOrder.id) ?? []))) add.push(step)
        else if (index === 0) problems.push(problemOf('WAY_NO_PLACE', line.seq, nameOf(step.departmentId)))
      }
      if (index === 0) for (const limit of planned.limits) problems.push(problemOf(limit.code === 'TWICE' ? 'WAY_TWICE' : 'WAY_LAST_STAYS', line.seq, nameOf(limit.departmentId)))
      if (planned.skip.length > 0 || add.length > 0) ways.push({ lineId: line.lineId, workOrderId: workOrder.id, name: line.route.routeName, way: { ...planned, add } })
    }
  }
  return { ways, problems }
}

const WAY_WORDS = Object.freeze({
  WAY_NO_PLACE: 'its way goes through {department}, and this site has no work place for it: this stop is left out.',
  WAY_TWICE: 'its way goes to {department} twice: a basket stops there once.',
  WAY_LAST_STAYS: 'its way does not end at {department}: every basket ends there all the same.',
})
const problemOf = (code: keyof typeof WAY_WORDS, line: number, department: string): ExtraProblem => ({ code, workOrderNumber: null, words: `Line ${line}: ${WAY_WORDS[code].replace('{department}', department)}`, params: { line, department } })

/** Said where the baskets are not made at Print: a way of its own is on no basket there. */
export const wayAtCutting = (lines: readonly number[]): ExtraProblem => ({ code: 'WAY_AT_CUTTING', workOrderNumber: null, words: `Line ${lines.join(', ')} has its own way. This site makes the baskets at cutting: give them this way there.`, params: { lines: lines.join(', ') } })

export interface MadeBasket {
  readonly id: string
  readonly siteId: string
  readonly workOrderId: string
  readonly lineId: string | null
  readonly quantity: number
}

/**
 * Inside the print's command, once the baskets are there: the added steps are made on their work order AT THEIR PLACE (an extra operation, as the
 * floor's "Add a step"; two lines with the same step at the same place share it), then each basket gets its own skips and adds in one act.
 * Answers how many baskets go their own way.
 */
export async function layOwnWaysInCommand(tools: CommandTools, context: OfficeContext, ways: readonly LineWay[], baskets: readonly MadeBasket[]): Promise<number> {
  const mine = ways.map((way) => ({ ...way, baskets: baskets.filter((basket) => basket.workOrderId === way.workOrderId && basket.lineId === way.lineId) })).filter((way) => way.baskets.length > 0)
  if (mine.length === 0) return 0
  const { tx } = tools
  const operations = await operationsOf(tx, [...new Set(mine.map((way) => way.workOrderId))])
  // One extra step for each operation and place of a work order: how many garments go through it.
  const extras: { workOrderId: string; operationId: string; after: number; before: number; garments: number; id: string }[] = []
  for (const way of mine) {
    for (const step of way.way.add) {
      const same = extras.find((extra) => extra.workOrderId === way.workOrderId && extra.operationId === step.operationId && extra.after === step.after && extra.before === step.before)
      const garments = way.baskets.reduce((sum, basket) => sum + basket.quantity, 0)
      if (same) same.garments += garments
      else extras.push({ workOrderId: way.workOrderId, ...step, garments, id: '' })
    }
  }
  const placeOf = new Map<string, number>()
  for (const extra of extras) {
    const taken = new Set([...(operations.get(extra.workOrderId) ?? []).map((operation) => operation.seq), ...extras.filter((other) => other.id !== '' && other.workOrderId === extra.workOrderId).map((other) => placeOf.get(other.id)!)])
    const made = await placeOperationInCommand(tools, context, { workOrderId: extra.workOrderId, operationId: extra.operationId, seq: freePlace(extra.after, extra.before, taken), plannedQuantity: extra.garments, reasonCode: 'MISSING_FROM_ROUTING', note: null })
    extra.id = made.id
    placeOf.set(made.id, made.seq)
  }
  const edits = mine.flatMap((way) => {
    const groupId = newId()
    const note = way.name ? `The way of this order: ${way.name}`.slice(0, 500) : 'The way of this order'
    const steps = [
      ...way.way.skip.map((operationId) => ({ kind: 'SKIP' as const, operationId })),
      ...way.way.add.map((step) => ({ kind: 'ADD' as const, operationId: extras.find((extra) => extra.workOrderId === way.workOrderId && extra.operationId === step.operationId && extra.after === step.after && extra.before === step.before)!.id })),
    ]
    return way.baskets.flatMap((basket) => steps.map((step) => ({ id: newId(), siteId: basket.siteId, workOrderId: way.workOrderId, bundleId: basket.id, ...step, reason: 'OTHER' as const, note, groupId, userId: context.actorId, serverTime: tools.now })))
  })
  for (let start = 0; start < edits.length; start += 1000) await tx.basketRouteEdit.createMany({ data: edits.slice(start, start + 1000) })
  return new Set(edits.map((edit) => edit.bundleId)).size
}
