import { can } from '@nexus/factory-domain/core/permissions'
import { ISSUABLE_STATUSES } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_ISSUE } from '@nexus/factory-domain/inventory/permissions'
import { standsFor, STANDING_STATUSES } from '@nexus/factory-domain/inventory/substitutions/rules'
import { giveRows, materialKey, nothingHere, urgentFirst } from '@nexus/factory-domain/inventory/warehouse-phone/give'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { actorOf, type FloorContext } from '../../../core/context'
import { basketPlacesOf } from '../../production/baskets/board-store'
import { basketNameOfCode } from '../../production/baskets/name'
import { departmentLooks, operationsOf, stepDepartmentsOf } from '../../production/baskets/store'
import { mayPick } from '../issue/picking'
import type { Reader } from '../issue/store'
import { lyingAt } from '../stock-now/lying'
import { SUBSTITUTION_COLUMNS, substitutionViews } from '../substitutions/store'

/**
 * "Give" on the warehouse's phone: the open work of the site that still needs material. Nobody makes this list: it is the work's own list
 * of materials less what it got, so it is never empty because somebody forgot to print a pick list. The stock is shared out in the order of
 * the work (the first due first), so what is short is said on the row before anybody walks. What is on hold, at a blocked place or outside
 * the house does not count as here. What the row says is a first look: the walk of the work (../pick-lists) is what is given from.
 */

export const GIVE_MOST = 20
const WORK_READ = 200

export async function giveList(db: Reader, context: FloorContext) {
  const found = await db.workOrder.findMany({
    where: { siteId: context.siteId, status: { in: [...ISSUABLE_STATUSES] }, materials: { some: {} } },
    select: { id: true, number: true, companyId: true, siteId: true, partyId: true, dueDate: true, style: { select: { name: true } }, sizes: { select: { quantity: true } } },
    orderBy: [{ priority: 'desc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }],
    take: WORK_READ,
  })
  const work = found.filter((row) => mayPick(context, INVENTORY_ISSUE, row))
  const ids = work.map((row) => row.id)
  const needs = await needsOf(db, context.siteId, ids)
  const itemIds = [...new Set([...needs.values()].flatMap((rows) => rows.filter((row) => row.planned.gt(row.given)).map((row) => row.itemId)))]
  const stock = new Map<string, Decimal>()
  const free = new Set<string>()
  const waiting = new Set<string>()
  for (const part of itemIds.length === 0 ? [] : await lyingAt(db, context.siteId, { itemId: { in: itemIds } })) {
    // It came and nobody may take it yet: said, or who put it there himself does not believe the list.
    if (part.hold && ['TEST_WAITS', 'CHECK', 'HOLD'].includes(part.hold.why) && !part.place.away) waiting.add(materialKey(part.balance.itemId, part.balance.itemColourId, part.lot?.ownerPartyId ?? null))
    if (part.hold !== null || part.place.away || part.place.blocked) continue
    const key = materialKey(part.balance.itemId, part.balance.itemColourId, part.lot?.ownerPartyId ?? null)
    stock.set(key, (stock.get(key) ?? ZERO).plus(part.balance.onHand))
    for (const id of [part.balance.lotId, part.balance.hideId]) if (id) free.add(id)
  }
  const reserved = await reservedFor(db, context.siteId, itemIds, free)
  // What is reserved for something that is not on this list (an order, work of another day) is here, and not for these.
  for (const row of reserved) {
    if (row.workOrderId !== null && needs.has(row.workOrderId)) continue
    const key = materialKey(row.itemId, row.itemColourId)
    stock.set(key, Dec.max(ZERO, (stock.get(key) ?? ZERO).minus(row.open)))
  }
  const reservedOf = (workOrderId: string, need: Need) => quantityText(reserved.filter((row) => row.workOrderId === workOrderId && row.itemId === need.itemId && row.itemColourId === need.itemColourId).reduce((sum, row) => sum.plus(row.open), ZERO))
  const rows = urgentFirst(
    giveRows(
      work.map((row) => ({
        workOrderId: row.id,
        needs: (needs.get(row.id) ?? []).map((need) => ({ key: materialKey(need.itemId, need.itemColourId), ownKey: row.partyId ? materialKey(need.itemId, need.itemColourId, row.partyId) : null, planned: quantityText(need.planned), given: quantityText(need.given), reserved: reservedOf(row.id, need) })),
      })),
      new Map([...stock].map(([key, quantity]) => [key, quantityText(quantity)])),
    ),
  )
  const shown = rows.slice(0, GIVE_MOST)
  const items = new Map((await db.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, name: true, baseUom: true } })).map((row) => [row.id, row]))
  const colourIds = [...needs.values()].flatMap((list) => list.flatMap((need) => (need.itemColourId ? [need.itemColourId] : [])))
  const colours = new Map((await db.itemColour.findMany({ where: { id: { in: [...new Set(colourIds)] } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  const where = await placesOfWork(db, shown.map((row) => row.workOrderId))
  const workOf = new Map(work.map((row) => [row.id, row]))
  return {
    rows: shown.map((row) => {
      const order = workOf.get(row.workOrderId)!
      const own = needs.get(row.workOrderId)!
      return {
        workOrderId: order.id,
        number: order.number,
        product: order.style.name,
        pieces: order.sizes.reduce((sum, size) => sum + size.quantity, 0),
        basket: where.get(order.id)?.basket ?? null,
        to: where.get(order.id)?.to ?? null,
        due: order.dueDate ? order.dueDate.toISOString().slice(0, 10) : null,
        things: row.things,
        missing: row.short.map((part) => {
          const need = own.find((entry) => materialKey(entry.itemId, entry.itemColourId) === part.key)!
          return { itemId: need.itemId, name: items.get(need.itemId)?.name ?? '', colour: need.itemColourId ? (colours.get(need.itemColourId) ?? null) : null, quantity: part.missing, uom: items.get(need.itemId)?.baseUom ?? '', waitsForQuality: waiting.has(part.key) }
        }),
        nothingHere: nothingHere(row),
      }
    }),
    more: rows.length - shown.length,
  }
}

interface Need {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly planned: Decimal
  readonly given: Decimal
}

/** What is reserved and not given yet; a lot or a hide that nobody can take now (on hold, away) reserves nothing of what is here. */
async function reservedFor(db: Reader, siteId: string, itemIds: readonly string[], free: ReadonlySet<string>) {
  if (itemIds.length === 0) return []
  const rows = await db.reservation.findMany({ where: { siteId, itemId: { in: [...itemIds] }, status: 'ACTIVE' }, select: { workOrderId: true, itemId: true, itemColourId: true, lotId: true, hideId: true, quantity: true, issuedQuantity: true } })
  return rows.flatMap((row) => {
    const named = row.hideId ?? row.lotId
    const open = new Dec(row.quantity.toString()).minus(row.issuedQuantity.toString())
    return open.gt(0) && (named === null || free.has(named)) ? [{ workOrderId: row.workOrderId, itemId: row.itemId, itemColourId: row.itemColourId, open }] : []
  })
}

/** What each work needs and got, material by material; what an approved substitute stands for is needed no more. */
export async function needsOf(db: Reader, siteId: string, ids: readonly string[]): Promise<Map<string, Need[]>> {
  if (ids.length === 0) return new Map()
  const among = { workOrderId: { in: [...ids] } }
  const planned = await db.workOrderMaterial.groupBy({ by: ['workOrderId', 'itemId', 'itemColourId'], where: among, _sum: { baseQuantity: true } })
  const by = ['workOrderId', 'itemId', 'itemColourId'] as const
  const out = await db.stockMove.groupBy({ by: [...by], where: { ...among, siteId, fromLocationId: { not: null }, toLocationId: null }, _sum: { baseQuantity: true } })
  const back = await db.stockMove.groupBy({ by: [...by], where: { ...among, siteId, fromLocationId: null, toLocationId: { not: null } }, _sum: { baseQuantity: true } })
  const given = new Map<string, Decimal>()
  const add = (row: (typeof out)[number], sign: 1 | -1) => {
    const key = `${row.workOrderId}|${materialKey(row.itemId, row.itemColourId)}`
    given.set(key, (given.get(key) ?? ZERO).plus(new Dec(row._sum.baseQuantity?.toString() ?? '0').times(sign)))
  }
  for (const row of out) add(row, 1)
  for (const row of back) add(row, -1)
  const instead = new Map<string, Decimal>()
  /** Approved and not brought yet: the substitute itself is a thing to give. */
  const substitute: (Need & { readonly workOrderId: string })[] = []
  const substitutes = await db.materialSubstitution.findMany({ where: { ...among, status: { in: STANDING_STATUSES.filter((status) => status !== 'WAITING') } }, select: SUBSTITUTION_COLUMNS })
  if (substitutes.length > 0) {
    const lines = new Map((await db.workOrderMaterial.findMany({ where: { ...among, bomLineId: { in: substitutes.map((row) => row.bomLineId) } }, select: { workOrderId: true, bomLineId: true, itemId: true, itemColourId: true } })).map((row) => [`${row.workOrderId}|${row.bomLineId}`, row]))
    for (const view of await substitutionViews(db, substitutes, { requests: false })) {
      const row = substitutes.find((entry) => entry.id === view.id)
      const line = row ? lines.get(`${row.workOrderId}|${row.bomLineId}`) : undefined
      if (row && row.status === 'APPROVED') substitute.push({ workOrderId: row.workOrderId, itemId: row.toItemId, itemColourId: row.toItemColourId, planned: new Dec(view.left), given: ZERO })
      if (!line || !view.replaces) continue
      const key = `${line.workOrderId}|${materialKey(line.itemId, line.itemColourId)}`
      // Another lot of the line's own material is in what was given already, so only what is left of it is taken off.
      const ownInLineColour = view.kind === 'OWN_MATERIAL' && (view.substitute.colour?.id ?? null) === line.itemColourId
      instead.set(key, (instead.get(key) ?? ZERO).plus(standsFor({ replaces: view.replaces.quantity, left: view.left, ownInLineColour })))
    }
  }
  const result = new Map<string, Need[]>()
  for (const row of planned) {
    const key = `${row.workOrderId}|${materialKey(row.itemId, row.itemColourId)}`
    const need: Need = { itemId: row.itemId, itemColourId: row.itemColourId, planned: new Dec(row._sum.baseQuantity?.toString() ?? '0').minus(instead.get(key) ?? ZERO), given: given.get(key) ?? ZERO }
    result.set(row.workOrderId, [...(result.get(row.workOrderId) ?? []), need])
  }
  for (const { workOrderId, ...need } of substitute) result.set(workOrderId, [...(result.get(workOrderId) ?? []), need])
  return result
}

/** Where the baskets of each work are: the earliest step any of them stands at, as its department. */
export async function placesOfWork(db: Reader, ids: readonly string[]) {
  const result = new Map<string, { readonly basket: string | null; readonly to: Awaited<ReturnType<typeof departmentLooks>>[number] | null }>()
  if (ids.length === 0) return result
  const bundles = await db.bundle.findMany({ where: { workOrderId: { in: [...ids] } }, select: { id: true, code: true, workOrderId: true } })
  const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
  const operations = await operationsOf(db, ids)
  const departments = await departmentLooks(db)
  const departmentOf = await stepDepartmentsOf(db, ids, [...operations.values()].flat(), departments)
  for (const id of ids) {
    const own = bundles.filter((bundle) => bundle.workOrderId === id)
    const steps = operations.get(id) ?? []
    const at = own.map((bundle) => places.get(bundle.id)?.operationId ?? null)
    const first = steps.find((step) => at.includes(step.id)) ?? null
    const look = first ? (departmentOf.get(first.id) ?? null) : null
    result.set(id, { basket: own.length === 1 ? basketNameOfCode(own[0]!.code) : null, to: look })
  }
  return result
}

export const mayGive = (context: FloorContext, companyId: string): boolean => can(actorOf(context), INVENTORY_ISSUE, { companyId, siteId: context.siteId })
