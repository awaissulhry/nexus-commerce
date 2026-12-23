import type { FastifyRequest } from 'fastify'
import type { Words } from '@nexus/factory-domain/portal/tasks/kinds'
import { systemCallerOf } from '../../../platform/files/files'
import { linePictureKey, portalLinePictureFiles, smallAddresses, type LinePictureFile } from '../../product/images/small-pictures'
import { lineRouteFacts } from '../../product/line-routes/facts'
import type { PortalReader } from '../../sales/portal-orders/access'
import { mergedRoute } from '../../sales/portal-orders/departments'
import type { PortalLine } from '../../sales/portal-orders/store'
import { asCustomerSees, basketFacts, departmentsOf, type BasketFact, type BoardDepartment } from '../baskets/board-store'

/**
 * owr-s2-where-tiles (the Owner's picture of "Where your order is", 2026-12-02; prototype ui.js:70 deptStrip, rec.js:99-100 placeWords /
 * the tiles `o.life === 'production' && lvl >= 1`) — the customer's order in production, department by department: the departments of
 * THIS order's routes in route order (the portal sheet's ONE rule, ../../sales/portal-orders/departments.ts: its baskets' routes, else
 * its lines' route), each with the PIECES of the order's baskets there now (a basket ready to ship is in none) and up to four small
 * pictures of those baskets — each basket's LINE picture as the portal's order read already shows it (portalLinePictureFiles: the
 * party's own or the generic product, past the content wall; the system presigns, as the order read), never a priced file — and the
 * department of the basket least far on (`stage`: the customer's "In production · Patch & print"). Read in the tenant's scope for the
 * order the partner read found, its OWN customer's work only (`workOrder.partyId`); a department's look (number, words, tone, icon) —
 * never a worker, a team, a basket's code, a site, a work order or an office note. The caller reads it at the share level Progress or
 * higher only.
 */

export const DEPARTMENT_PICTURES_MAX = 4

/** A department in the customer's words: its long and its short name in Italian and English (the department's own, else its name). */
export interface DepartmentWords {
  readonly no: number
  readonly name: Words
  readonly shortName: Words
  readonly tone: string
  readonly icon: string
}

export interface DepartmentTile extends DepartmentWords {
  readonly pieces: number
  readonly pictures: { readonly small: { readonly url: string; readonly expiresAt: string } }[]
}

export interface OrderDepartments {
  readonly departments: DepartmentTile[]
  /** The department of the basket least far on its route; null: no basket in a department. */
  readonly stage: DepartmentWords | null
}

/**
 * The words of a department as the web's lib/department reads them (departmentOfAnswer): the long name in a language is its own
 * (`nameI18n`), else the name; the short name in English is the one the factory keeps (`shortName`), in Italian the Italian name,
 * else the short name. The web puts its catalogue's short name on the fixed nine nobody renamed (as every other door does).
 */
export function wordsOf(row: Pick<BoardDepartment, 'number' | 'name' | 'shortName' | 'nameI18n' | 'tone' | 'icon'>): DepartmentWords {
  const en = row.nameI18n.en?.trim() || row.name
  const it = row.nameI18n.it?.trim() || row.name
  const short = row.shortName?.trim() || ''
  return { no: row.number, name: { it, en }, shortName: { it: row.nameI18n.it?.trim() || short || it, en: short || en }, tone: row.tone, icon: row.icon }
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

export async function orderDepartments(request: FastifyRequest, reader: PortalReader, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, lines: readonly PortalLine[], now: Date): Promise<OrderDepartments> {
  const goods = lines.filter((line) => line.kind !== 'FEE')
  const read = await reader.inTenant(async (client) => {
    // Its OWN customer's live baskets of this order only (the portal sheet's where): never a mixed or another customer's work order.
    const { facts, departments } = await basketFacts(client, { workOrder: { partyId: order.partyId, kind: { not: 'REPAIR' } }, workOrderSize: { salesOrderLine: { orderId: order.id, takenOut: false /* s2-lines-tabs (R6) */ } } }, now)
    const baskets = facts.filter((basket) => basket.salesOrderId === order.id && basket.partyId === order.partyId).map((basket) => asCustomerSees(basket, departments))
    const byId = new Map(departments.map((row) => [row.id, row] as const))
    for (const basket of baskets) if (basket.department) byId.set(basket.department.id, basket.department)
    let route: BoardDepartment[]
    if (baskets.length > 0) {
      route = mergedRoute(baskets.map((basket) => basket.routeDepartmentIds)).flatMap((id) => {
        const row = byId.get(id)
        return row ? [row] : []
      })
    } else {
      // No basket yet (not printed) or none left: its lines' route by department number (outside work left out), every one empty.
      const numbers = [...new Set((await lineRouteFacts(client, order.id)).flatMap((line) => line.route.steps.flatMap((step) => (step.departmentNo !== null ? [step.departmentNo] : []))))]
      const rows = numbers.length > 0 ? await departmentsOf(client, [order.companyId]) : []
      route = numbers.flatMap((no) => {
        const row = rows.find((entry) => entry.number === no)
        return row ? [row] : []
      })
    }
    const here = (department: BoardDepartment): BasketFact[] => baskets.filter((basket) => !basket.ready && basket.garments > 0 && basket.department?.id === department.id)
    const shown = route.flatMap((department) => here(department).slice(0, DEPARTMENT_PICTURES_MAX).map((basket) => basket.bundleId))
    const lineOf = new Map(
      shown.length > 0 ? (await client.bundle.findMany({ where: { id: { in: shown } }, select: { id: true, workOrderSize: { select: { salesOrderLineId: true } } } })).map((row) => [row.id, row.workOrderSize.salesOrderLineId] as const) : [],
    )
    const files: Map<string, LinePictureFile> = shown.length > 0 ? await portalLinePictureFiles(client, order.partyId, goods) : new Map()
    // Never a priced file (a picture flagged with a price on it stays out of every tile).
    const priced = files.size > 0 ? new Set((await client.storedFile.findMany({ where: { id: { in: [...files.values()].map((file) => file.id) }, priced: true }, select: { id: true } })).map((row) => row.id)) : new Set<string>()
    return { route, here, lineOf, files: new Map([...files].filter(([, file]) => !priced.has(file.id))), baskets }
  })
  const addresses = read.files.size > 0 ? await smallAddresses(systemCallerOf(request)(reader.session.tenantId), [...read.files.values()]) : new Map<string, { url: string; expiresAt: string }>()
  const lineById = new Map(goods.map((line) => [line.id, line] as const))
  const pictureOf = (bundleId: string) => {
    const lineId = read.lineOf.get(bundleId)
    const line = lineId ? lineById.get(lineId) : undefined
    const file = line ? read.files.get(linePictureKey(line)) : undefined
    const small = file ? addresses.get(file.id) : undefined
    return small ? [{ small: { url: small.url, expiresAt: small.expiresAt } }] : []
  }
  const departments = read.route.map((department): DepartmentTile => {
    const baskets = read.here(department)
    return { ...wordsOf(department), pieces: sum(baskets.map((basket) => basket.garments)), pictures: baskets.slice(0, DEPARTMENT_PICTURES_MAX).flatMap((basket) => pictureOf(basket.bundleId)) }
  })
  // The basket least far on: the first department of the route that holds one (the design's `whereOf(o).stage`, its lead basket).
  const lead = read.route.find((department) => read.here(department).length > 0) ?? null
  return { departments, stage: lead ? wordsOf(lead) : null }
}
