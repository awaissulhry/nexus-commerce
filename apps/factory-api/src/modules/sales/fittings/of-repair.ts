import { can } from '@nexus/factory-domain/core/permissions'
import { ConflictError, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { alterationSheet, sheetIsEmpty } from '@nexus/factory-domain/sales/fittings/alteration-sheet'
import { alterationWords, type PointChange } from '@nexus/factory-domain/sales/fittings/rules'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import type { FactoryClient } from '@nexus/factory-db'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { renderEightD } from '../../quality/capa/report-pdf'

const LONGEST = 4000
type Db = FactoryClient | CommandTx

/** The fitting that asked for this alteration, as people who may read measures of its customer see it. */
export interface FittingOfRepair {
  readonly profileId: string
  readonly fittedAt: string
  /** All the fitter wrote, in one text; null: the reader may not read measures of this customer. */
  readonly words: string | null
  /** The points to change, without the fitter's notes ("Chest", "+2.0 cm"). */
  readonly points: { readonly name: string; readonly change: string }[]
  /** What the fitter noted: of a point or of all. */
  readonly notes: string | null
}

/**
 * What the fitting found that asked for this alteration: the changes to the body and the fitter's notes, read from the fitting itself. They are
 * personal data, as the measures: only for people who may read measures of this customer (`words` null for others). Null: no fitting asked for it.
 */
export async function fittingOfRepair(db: Db, context: OfficeContext, repairId: string): Promise<FittingOfRepair | null> {
  const row = await db.fittingResult.findFirst({ where: { alterationRepairId: repairId }, select: { companyId: true, partyId: true, measurementProfileId: true, fittedAt: true, pointChanges: true, notes: true } })
  if (!row) return null
  const answer = { profileId: row.measurementProfileId, fittedAt: toUtcIso(row.fittedAt) }
  if (!can(actorOf(context), SALES_MEASUREMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId })) return { ...answer, words: null, points: [], notes: null }
  const profile = await db.measurementProfile.findUnique({ where: { id: row.measurementProfileId }, select: { garmentType: true } })
  const template = profile ? await db.measurementTemplate.findFirst({ where: { code: profile.garmentType }, select: { id: true } }) : null
  const points = template ? await db.measurementPoint.findMany({ where: { templateId: template.id }, select: { code: true, name: true } }) : []
  const names = Object.fromEntries(points.map((point) => [point.code, point.name]))
  const changes = (row.pointChanges ?? {}) as unknown as Readonly<Record<string, PointChange>>
  const named = Object.entries(changes).map(([code, change]) => ({ name: names[code] ?? code, change: `${change.change} ${change.unit}`, note: change.note?.trim() || null }))
  const notes = [...named.flatMap((point) => (point.note ? [`${point.name}: ${point.note}`] : [])), ...(row.notes?.trim() ? [row.notes.trim()] : [])]
  return { ...answer, words: alterationWords(changes, names, row.notes, LONGEST), points: named.map(({ name, change }) => ({ name, change })), notes: notes.length > 0 ? notes.join('\n') : null }
}

/**
 * POST /sales/repairs/:repairId/alteration-sheet {language?, words?}: the sheet for whoever sews (factory-domain fittings/alteration-sheet), for
 * people who may read measures of the customer. It is kept nowhere; that it was printed, by whom and when, stands in the repair's history.
 */
export async function printAlterationSheet(
  caller: CommandCaller,
  context: OfficeContext,
  repair: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly number: string; readonly serial: string | null; readonly size: string | null; readonly styleId: string | null; readonly colourwayId: string | null },
  body: { readonly language?: DocumentLanguage | undefined; readonly words?: string | undefined },
  idempotencyKey?: string,
): Promise<{ pdf: Buffer; fileName: string }> {
  const now = serverClock.now()
  const language = body.language ?? 'it'
  const words = body.words?.trim() || null
  const facts = await caller.withClient(async (db) => {
    const fitting = await fittingOfRepair(db, context, repair.id)
    if (!fitting) throw new ConflictError(`No fitting asked for ${repair.number}: there is nothing to print.`)
    if (fitting.words === null) throw new ForbiddenError('The sheet shows the changes to a body: printing it needs the right to read measures.')
    const style = repair.styleId ? await db.style.findUnique({ where: { id: repair.styleId }, select: { code: true, name: true } }) : null
    const colour = repair.colourwayId ? await db.colourway.findUnique({ where: { id: repair.colourwayId }, select: { name: true } }) : null
    const company = await db.company.findUniqueOrThrow({ where: { id: repair.companyId }, select: { legalName: true, tradeName: true } })
    return { fitting, style, colour, company }
  })
  if (sheetIsEmpty({ points: facts.fitting.points, words })) throw new ConflictError('The fitting names no point to change: write what to do.')
  await command(caller, { name: 'repairs.printAlterationSheet', idempotencyKey, input: { repairId: repair.id, language, words } }, async (tools) => {
    tools.audit({ action: 'repairs.printAlterationSheet', recordType: 'RepairOrder', recordId: repair.id, companyId: repair.companyId, siteId: repair.siteId, after: { sheetPrinted: true, language, points: facts.fitting.points.length, withWords: words !== null } })
    return { printed: true }
  })
  const report = alterationSheet({
    language,
    date: businessDate(now),
    company: facts.company.tradeName ?? facts.company.legalName,
    number: repair.number,
    garment: { serial: repair.serial, style: facts.style ? `${facts.style.code} ${facts.style.name}` : null, colour: facts.colour?.name ?? null, size: repair.size },
    fittedOn: businessDate(new Date(facts.fitting.fittedAt)),
    points: facts.fitting.points,
    words,
  })
  return { pdf: await renderEightD(report), fileName: report.fileName }
}
