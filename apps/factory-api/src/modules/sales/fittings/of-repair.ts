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
import { readableZone } from '../../../core/zones'

const LONGEST = 4000
type Db = FactoryClient | CommandTx

/** The fitting that asked for this alteration, as people who may read measures of its customer see it. */
export interface FittingOfRepair {
  readonly profileId: string
  readonly fittedAt: string
  /** All the fitter wrote, in one text; null: the reader may not read measures of this customer. */
  readonly words: string | null
  /** The points to change ("Chest", "+2.0 cm"), and whether the fitter noted something there. */
  readonly points: { readonly name: string; readonly change: string; readonly noted: boolean }[]
  /** What the fitter noted: of a point or of all. */
  readonly notes: string | null
  /** The language its sheet starts with: Italian where the site's floor reads it, else English. */
  readonly sheetLanguage: DocumentLanguage
}

/**
 * What the fitting found that asked for this alteration: the changes to the body and the fitter's notes, read from the fitting itself. They are
 * personal data, as the measures: only for people who may read measures of this customer (`words` null for others). Null: no fitting asked for it.
 */
export async function fittingOfRepair(db: Db, context: OfficeContext, repair: { readonly id: string; readonly siteId: string }): Promise<FittingOfRepair | null> {
  const found = await foundOf(db, context, repair)
  if (!found) return null
  const { points, own, ...fitting } = found
  return { ...fitting, points: points.map(({ name, change, note }) => ({ name, change, noted: note !== null })) }
}

/** The same with what only the sheet needs: each point's code, its name in both languages and its own note, and the note about the whole (`own`). */
async function foundOf(db: Db, context: OfficeContext, repair: { readonly id: string; readonly siteId: string }) {
  const row = await db.fittingResult.findFirst({ where: { alterationRepairId: repair.id }, select: { companyId: true, partyId: true, measurementProfileId: true, fittedAt: true, pointChanges: true, notes: true } })
  if (!row) return null
  const site = await db.site.findUnique({ where: { id: repair.siteId }, select: { floorLocales: true } })
  const sheetLanguage: DocumentLanguage = !site || site.floorLocales.includes('it') ? 'it' : 'en'
  const answer = { profileId: row.measurementProfileId, fittedAt: toUtcIso(row.fittedAt), sheetLanguage }
  if (!can(actorOf(context), SALES_MEASUREMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId })) return { ...answer, words: null, points: [], notes: null, own: null }
  const profile = await db.measurementProfile.findUnique({ where: { id: row.measurementProfileId }, select: { garmentType: true } })
  const template = profile ? await db.measurementTemplate.findFirst({ where: { code: profile.garmentType }, select: { id: true } }) : null
  const listed = new Map((template ? await db.measurementPoint.findMany({ where: { templateId: template.id }, select: { code: true, name: true, nameI18n: true } }) : []).map((point) => [point.code, point]))
  const changes = (row.pointChanges ?? {}) as unknown as Readonly<Record<string, PointChange>>
  const points = Object.entries(changes).map(([code, change]) => ({ code, name: listed.get(code)?.name ?? code, words: listed.get(code)?.nameI18n ?? null, change: `${change.change} ${change.unit}`, note: change.note?.trim() || null }))
  const own = row.notes?.trim() || null
  const notes = [...points.flatMap((point) => (point.note ? [`${point.name}: ${point.note}`] : [])), ...(own ? [own] : [])]
  const names = Object.fromEntries(points.map((point) => [point.code, point.name]))
  return { ...answer, words: alterationWords(changes, names, row.notes, LONGEST), points, notes: notes.length > 0 ? notes.join('\n') : null, own }
}

/** A point's name in the sheet's language, as the template has it. */
const nameIn = (point: { readonly name: string; readonly words: unknown }, language: DocumentLanguage): string => {
  const said = (point.words as Partial<Record<string, unknown>> | null)?.[language]
  return typeof said === 'string' && said.trim() !== '' ? said.trim() : point.name
}

/**
 * POST /sales/repairs/:repairId/alteration-sheet {language?, words?}: the sheet for whoever sews (factory-domain fittings/alteration-sheet), for
 * people who may read measures of the customer. It is kept nowhere; that it was printed, by whom and when, stands in the repair's history.
 */
export async function printAlterationSheet(
  caller: CommandCaller,
  context: OfficeContext,
  repair: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly number: string; readonly serial: string | null; readonly size: string | null; readonly styleId: string | null; readonly colourwayId: string | null; readonly stage: string; readonly safetyCheckRequired: boolean },
  body: { readonly language?: DocumentLanguage | undefined; readonly words?: string | undefined },
  idempotencyKey?: string,
): Promise<{ pdf: Buffer; fileName: string }> {
  const now = serverClock.now()
  const words = body.words?.trim() || null
  if (repair.stage === 'SHIPPED' || repair.stage === 'CANCELLED') throw new ConflictError(`Repair ${repair.number} is over: its sheet is printed no more.`, `La riparazione ${repair.number} è finita: il suo foglio non si stampa più.`)
  const facts = await caller.withClient(async (db) => {
    const fitting = await foundOf(db, context, repair)
    if (!fitting) throw new ConflictError(`No fitting asked for ${repair.number}: there is nothing to print.`, `Nessuna prova ha chiesto ${repair.number}: non c’è niente da stampare.`)
    if (fitting.words === null) throw new ForbiddenError('The sheet shows the changes to a body: printing it needs the right to read measures.', 'Il foglio mostra le modifiche a un corpo: per stamparlo ti serve il permesso di leggere le misure.')
    const style = repair.styleId ? await db.style.findUnique({ where: { id: repair.styleId }, select: { code: true, name: true } }) : null
    const colour = repair.colourwayId ? await db.colourway.findUnique({ where: { id: repair.colourwayId }, select: { name: true } }) : null
    const company = await db.company.findUniqueOrThrow({ where: { id: repair.companyId }, select: { legalName: true, tradeName: true, timezone: true } })
    return { fitting, style, colour, company, zone: readableZone(company.timezone) }
  })
  const { fitting } = facts
  const language = body.language ?? fitting.sheetLanguage
  // Whose note was not taken onto the sheet, whoever sews is told to ask for it.
  const left = (note: string | null): boolean => note !== null && !(words ?? '').includes(note)
  const points = fitting.points.map((point) => ({ code: point.code, name: nameIn(point, language), change: point.change, noted: left(point.note) }))
  if (sheetIsEmpty({ points, words })) throw new ConflictError('The fitting names no point to change: write what to do.', 'La prova non dice nessun punto da cambiare: scrivi che cosa fare.')
  await command(caller, { name: 'repairs.printAlterationSheet', idempotencyKey, input: { repairId: repair.id, language, words } }, async (tools) => {
    tools.audit({ action: 'repairs.printAlterationSheet', recordType: 'RepairOrder', recordId: repair.id, companyId: repair.companyId, siteId: repair.siteId, after: { sheetPrinted: true, language, points: points.length, withWords: words !== null } })
    // On the record of the measures too: who had this person's numbers on paper, and when.
    tools.audit({ action: 'repairs.printAlterationSheet', recordType: 'MeasurementProfile', recordId: fitting.profileId, companyId: repair.companyId, after: { sheetPrinted: true, repairId: repair.id, points: points.length } })
    return { printed: true }
  })
  const report = alterationSheet({
    language,
    date: businessDate(now, facts.zone),
    company: facts.company.tradeName ?? facts.company.legalName,
    number: repair.number,
    garment: { serial: repair.serial, style: facts.style ? `${facts.style.code} ${facts.style.name}` : null, colour: facts.colour?.name ?? null, size: repair.size },
    fittedOn: businessDate(new Date(fitting.fittedAt), facts.zone),
    points,
    words,
    noted: left(fitting.own),
    safetyCheck: repair.safetyCheckRequired,
  })
  return { pdf: await renderEightD(report), fileName: report.fileName }
}
