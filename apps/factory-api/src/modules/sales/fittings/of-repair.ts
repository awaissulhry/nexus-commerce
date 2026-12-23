import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { alterationWords } from '@nexus/factory-domain/sales/fittings/rules'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'

const LONGEST = 4000

/**
 * What the fitting found that asked for this alteration: the changes to the body and the fitter's notes, read from the fitting itself. They are
 * personal data, as the measures: only for people who may read measures of this customer (`words` null for others). Null: no fitting asked for it.
 */
export async function fittingOfRepair(db: FactoryClient | CommandTx, context: OfficeContext, repairId: string): Promise<{ profileId: string; fittedAt: string; words: string | null } | null> {
  const row = await db.fittingResult.findFirst({ where: { alterationRepairId: repairId }, select: { companyId: true, partyId: true, measurementProfileId: true, fittedAt: true, pointChanges: true, notes: true } })
  if (!row) return null
  const answer = { profileId: row.measurementProfileId, fittedAt: toUtcIso(row.fittedAt) }
  if (!can(actorOf(context), SALES_MEASUREMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId })) return { ...answer, words: null }
  const profile = await db.measurementProfile.findUnique({ where: { id: row.measurementProfileId }, select: { garmentType: true } })
  const template = profile ? await db.measurementTemplate.findFirst({ where: { code: profile.garmentType }, select: { id: true } }) : null
  const points = template ? await db.measurementPoint.findMany({ where: { templateId: template.id }, select: { code: true, name: true } }) : []
  const names = Object.fromEntries(points.map((point) => [point.code, point.name]))
  return { ...answer, words: alterationWords((row.pointChanges ?? {}) as unknown as Parameters<typeof alterationWords>[0], names, row.notes, LONGEST) }
}
