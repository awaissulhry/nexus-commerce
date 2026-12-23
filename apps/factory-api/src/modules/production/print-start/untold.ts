import { can } from '@nexus/factory-domain/core/permissions'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { untoldProblems } from '@nexus/factory-domain/production/print-start/untold'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { actorOf, type OfficeContext } from '../../../core/context'
import type { Reader } from '../scans/store'
import { drawingProblems } from './drawing'
import { leathersOfOrder } from './leathers'
import { designAnswerOf, type PrintLine, type PrintOrder } from './store'

/** What the print's window would have said of these lines, for a press that has none: the design, the leather, whose measures. */
export async function untoldOf(tx: Reader, context: OfficeContext, order: Pick<PrintOrder, 'id' | 'companyId' | 'partyId'>, lines: readonly PrintLine[]): Promise<ExtraProblem[]> {
  if (lines.length === 0) return []
  const design = await designAnswerOf(tx, order.id, lines.map((line) => line.id))
  const leathers = (await leathersOfOrder(tx, lines)).map((row) => ({ name: { en: row.nameI18n?.en ?? row.name, it: row.nameI18n?.it ?? row.name }, cut: row.cut, lines: row.lines }))
  const units = await tx.salesOrderLine.findMany({ where: { id: { in: lines.map((line) => line.id) }, kind: 'MADE_TO_MEASURE', measurementProfileId: { not: null } }, select: { seq: true, measurementProfileId: true }, orderBy: { seq: 'asc' } })
  // Whose measures they are is personal data: named only to who may see measures.
  const named = units.length > 0 && can(actorOf(context), SALES_MEASUREMENTS_VIEW, { companyId: order.companyId, partyId: order.partyId })
  const riders = new Map(named ? (await tx.measurementProfile.findMany({ where: { id: { in: units.flatMap((unit) => unit.measurementProfileId ?? []) } }, select: { id: true, riderName: true } })).map((row) => [row.id, row.riderName]) : [])
  return [...untoldProblems({ design, leathers, riders: units.map((unit) => ({ line: unit.seq, name: riders.get(unit.measurementProfileId!) ?? null })) }), ...(await drawingProblems(tx, order.id, lines))]
}
