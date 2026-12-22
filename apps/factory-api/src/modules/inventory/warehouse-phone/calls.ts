import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { ISSUABLE_STATUSES } from '@nexus/factory-domain/inventory/issue/rules'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { placeFor, placeNamesOf, placeShown, readerLocaleOf } from '@nexus/factory-domain/production/calls/place'
import type { FloorContext } from '../../../core/context'
import { basketNameOfCode } from '../../production/baskets/name'
import { departmentLooks } from '../../production/baskets/store'
import { placeLocalesOf } from '../../production/calls/store'
import type { Reader } from '../issue/store'

/**
 * The workers' open calls for material, on the warehouse's phone: only read. "Material came" or "I am coming" is an answer to the call, and a
 * right the people of the warehouse do not have; what they do is give the material, and the row then says when it went. Who called is not said.
 */

const MOST = 20

export async function materialCalls(db: Reader, context: FloorContext, now: Date) {
  const rows = await db.helpCall.findMany({
    where: { siteId: context.siteId, status: { in: ['SENT', 'SEEN', 'ON_THE_WAY'] }, lapsedAt: null, type: { kind: 'MATERIAL' } },
    select: {
      id: true, note: true, reasonCode: true, requestedQuantity: true, sentAt: true, status: true, workOrderId: true, standsElsewhere: true, place: true,
      station: { select: { name: true, companyId: true, workCentre: { select: { kind: true } } } },
      bundle: { select: { code: true, workOrderId: true } },
      workOrder: { select: { status: true } },
    },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    take: MOST,
  })
  if (rows.length === 0) return []
  const departments = await departmentLooks(db)
  const reader = await db.worker.findUnique({ where: { id: context.actorId }, select: { locale: true } })
  const companyLocale = await placeLocalesOf(db, rows.map((row) => row.station.companyId))
  const works = [...new Set(rows.flatMap((row) => (row.workOrderId ? [row.workOrderId] : [])))]
  const given = works.length === 0 ? [] : await db.stockMove.findMany({ where: { siteId: context.siteId, workOrderId: { in: works }, reason: 'ISSUE', reversals: { none: {} }, createdAt: { gte: rows[0]!.sentAt } }, select: { workOrderId: true, createdAt: true }, orderBy: { createdAt: 'desc' } })
  return rows.map((row) => {
    const locale = readerLocaleOf(reader?.locale, companyLocale(row.station.companyId))
    const here = departments.filter((department) => department.workCentreKind === row.station.workCentre.kind)
    const basket = row.bundle ? basketNameOfCode(row.bundle.code) : null
    // The department by its look, so the phone says it in its own language: the one named, else the only one of that kind of work.
    const named = departments.filter((department) => placeNamesOf(department).includes(row.standsElsewhere ? (row.place ?? '') : row.station.name))
    const from = named.length === 1 ? named[0]! : !row.standsElsewhere && here.length === 1 ? here[0]! : null
    const said = row.place === null ? null : placeFor(row.place, departments, locale)
    return {
      id: row.id,
      place: row.standsElsewhere ? placeShown(said, locale, basket).code : row.station.name,
      department: from,
      reason: row.reasonCode,
      words: row.note,
      quantity: row.requestedQuantity === null ? null : quantityText(row.requestedQuantity.toString()),
      sentAt: toUtcIso(row.sentAt),
      minutes: Math.max(0, Math.floor((now.getTime() - row.sentAt.getTime()) / 60_000)),
      coming: row.status === 'ON_THE_WAY',
      basket,
      workOrderId: row.workOrderId !== null && row.workOrder !== null && (ISSUABLE_STATUSES as readonly string[]).includes(row.workOrder.status) ? row.workOrderId : null,
      givenAt: ((move) => (move ? toUtcIso(move.createdAt) : null))(given.find((move) => move.workOrderId === row.workOrderId && move.createdAt >= row.sentAt)),
    }
  })
}
