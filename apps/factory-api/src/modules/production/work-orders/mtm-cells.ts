import { bothOf, inWords, ConflictError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { toMeasureSize } from '@nexus/factory-domain/product/styles/to-measure'
import type { ReleaseCheck } from '@nexus/factory-domain/production/work-orders/release'
import { styleRefusal } from '../../sales/fittings/store'
import type { CellRow, Header, LineRow, Reader } from './store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * A made-to-measure unit on a W1 work order (B-W2b-368, XF1:01; MES-003; W1 refused it with MADE_TO_MEASURE_LATER). A unit is
 * ONE garment for ONE rider, made to the measurement profile revision its order line names:
 *
 *   unitSizes        readOrderLines: a unit's order line has no size rows (the database's size guard); it reads as one piece of
 *                    its base size (the size its pattern is graded from), so W1's open sizes, cell checks and "every size still
 *                    open" make exactly one cell of one piece, once (a second work order finds nothing open)
 *   unitOfRequest    createWorkOrder: a unit is made on its own work order — kind MADE_TO_MEASURE, its one cell naming the line's
 *                    profile revision (the …_production_guards triggers: one cell of one piece with the profile at the release) —
 *                    never beside size-grid lines or another unit, never as a sample; a unit without a base size has no size to
 *                    make
 *   unitRefusal      the unit's style still made to measure and its template's made-to-measure rules on (GATE-MTM, B-W2b-358's
 *                    words): refused in words (409) while off
 *   assertUnitCells  setCells: a MADE_TO_MEASURE draft's cell does not change; a size run or sample takes no unit
 *   readUnitCells,   the release check (THE check: the record's checklist and the release's refusal): the cell's revision is
 *   unitCellsCheck   CONFIRMED by the factory review (SAL-292) and made-to-measure is still on for its template; both are
 *                    problems of W1's CELLS check (paths cells/<id>/measures and cells/<id>/mtm), so no new check code
 *
 * owr-print-override (the Owner, 2026-12-04: "There could be instances where we completely avoid it or don't use a measurement sheet,
 * so I should be able to print anyway … everything should be able to be overridden"): "Print and start the work" makes the unit's
 * draft whatever unitRefusal says (work-orders draftPlanOf, right PRINT); the unit's own CELLS problems (these paths) are the
 * MEASUREMENTS stop a person passes with a reason (owr-ov-b1: factory-domain work-orders/release-overrides, the override kit — the print
 * and the release, by hand too). The database's own rules stay: one cell of one piece naming the line's profile revision (the
 * …_production_guards triggers), a made-to-measure order line always names its profile.
 */

/** A unit's order line as one piece: of the size its pattern starts from, else "to measure" (its product has no sizes); any other line: its own size rows. */
export function unitSizes(line: { readonly kind: string; readonly baseSize: string | null }): { size: string; quantity: number }[] {
  return line.kind === 'MADE_TO_MEASURE' ? [{ size: toMeasureSize(line.baseSize), quantity: 1 }] : []
}

const lineWords = (line: Pick<LineRow, 'orderNumber' | 'seq'>): string => `${line.orderNumber} line ${line.seq}`

/**
 * The unit a create names, or null when it names only size-grid lines. 400 in words when a unit is named beside other lines or
 * on a sample work order (a unit is one garment: its own work order).
 */
export function unitOfRequest(lines: ReadonlyMap<string, LineRow>, lineIds: readonly string[], sample: boolean, /** owr-ov-bmig (B4): the print */ noProfile = false): LineRow | null {
  const units = lineIds.map((id, index) => ({ line: lines.get(id)!, index })).filter((entry) => entry.line.kind === 'MADE_TO_MEASURE')
  if (units.length === 0) return null
  const problems: Issue[] = []
  if (sample) for (const { line, index } of units) problems.push({ path: `body/lines/${index}/salesOrderLineId`, ...inWords(`${lineWords(line)} is a made-to-measure unit: a sample work order makes size-grid lines only.`, `${lineWords(line).replace(' line ', ' riga ')} è un capo su misura: un ordine di lavoro di campioni fa solo righe con le taglie.`) })
  else if (lineIds.length > 1) {
    for (const { line, index } of units) problems.push({ path: `body/lines/${index}/salesOrderLineId`, ...inWords(`${lineWords(line)} is a made-to-measure unit: it is made on its own work order (one garment for one rider). Name it alone.`, `${lineWords(line).replace(' line ', ' riga ')} è un capo su misura: si fa con il suo ordine di lavoro (un capo per un pilota). Indicalo da solo.`) })
  }
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'A made-to-measure unit is made on its own work order.', problems, problems.length === 1 ? undefined : 'Un capo su misura si fa con il suo ordine di lavoro.')
  const unit = units[0]!.line
  // owr-ov-bmig (BLOCKS B4): the print makes a unit with no profile all the same (its measures in the order's files): its release
  // check names it, a MEASUREMENTS warning passed with a reason (the cell and release guards read the same code).
  if (!unit.measurementProfileId && !noProfile) throw new ValidationError(`${lineWords(unit)} names no measurement profile version.`, [{ path: 'body/lines/0/salesOrderLineId', ...inWords(`${lineWords(unit)} names no measurement profile version.`, `${lineWords(unit).replace(' line ', ' riga ')} non indica una versione del profilo di misura.`) }])
  return unit
}

/** Why the unit cannot be made now (GATE-MTM: the style flagged, its template, its rules on; B-W2b-358's words), or null. */
export async function unitRefusal(db: Reader, unit: Pick<LineRow, 'styleId' | 'measurementProfileId'>): Promise<string | null> {
  const profile = unit.measurementProfileId ? await db.measurementProfile.findUnique({ where: { id: unit.measurementProfileId }, select: { garmentType: true } }) : null
  return styleRefusal(db, unit.styleId, profile?.garmentType ?? null)
}

/** 409 in words while made-to-measure is off for the unit (see unitRefusal). */
export async function assertUnitStarted(db: Reader, unit: Pick<LineRow, 'styleId' | 'measurementProfileId' | 'orderNumber' | 'seq'>): Promise<void> {
  const refusal = await unitRefusal(db, unit)
  if (refusal) throw new ConflictError(`${lineWords(unit)}: ${refusal}`)
}

/** The cell's profile column: a unit's revision, else none (a size-grid cell names no profile). */
export const unitCellProfile = (line: Pick<LineRow, 'kind' | 'measurementProfileId'>): { measurementProfileId: string | null } => ({ measurementProfileId: line.kind === 'MADE_TO_MEASURE' ? line.measurementProfileId : null })

/** setCells: a unit's draft keeps its one cell; a size run or a sample takes no unit (400 at the cell, 409 for the unit's draft). */
export function assertUnitCells(workOrder: Pick<Header, 'number' | 'kind'>, lines: ReadonlyMap<string, LineRow>, cells: readonly { readonly salesOrderLineId: string }[]): void {
  if (workOrder.kind === 'MADE_TO_MEASURE') {
    throw new InvalidStateError(`Work order ${workOrder.number} makes one made-to-measure unit: its cell does not change (another unit is its own work order; cancel this one to make the unit again).`, `L’ordine di lavoro ${workOrder.number} fa un solo capo su misura: la sua cella non cambia (un altro capo ha il suo ordine di lavoro; per rifare questo, annulla l’ordine di lavoro).`)
  }
  const problems: Issue[] = []
  cells.forEach((cell, index) => {
    const line = lines.get(cell.salesOrderLineId)
    if (line?.kind === 'MADE_TO_MEASURE') problems.push({ path: `body/cells/${index}`, ...inWords(`${lineWords(line)} is a made-to-measure unit: it is made on its own work order (New work order with that line alone).`, `${lineWords(line).replace(' line ', ' riga ')} è un capo su misura: si fa con il suo ordine di lavoro (Nuovo ordine di lavoro con solo quella riga).`) })
  })
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
}

// ---- the release check ---------------------------------------------------------------------------------------------------

/** A unit's cell as the release check reads it: the revision it is made to, the factory review, made-to-measure on. */
export interface UnitCell {
  readonly cellId: string
  /** "BLK 52". */
  readonly label: string
  readonly riderName: string
  readonly garmentType: string
  readonly revision: number
  readonly review: string
  /** GATE-MTM's words while made-to-measure is off for its template (else null). */
  readonly refusal: string | null
  /** owr-ov-bmig (BLOCKS B4): the unit names no measurement profile (made by the print with a reason). */
  readonly noProfile?: boolean
}

/** The cells of a MADE_TO_MEASURE work order with their revisions; null for any other kind (nothing to check). */
export async function readUnitCells(db: Reader, workOrder: Pick<Header, 'kind' | 'styleId'>, cells: readonly CellRow[]): Promise<UnitCell[] | null> {
  if (workOrder.kind !== 'MADE_TO_MEASURE' || cells.length === 0) return null
  const rows = await db.workOrderSize.findMany({ where: { id: { in: cells.map((cell) => cell.id) } }, select: { id: true, measurementProfileId: true } })
  const profileIds = [...new Set(rows.flatMap((row) => (row.measurementProfileId ? [row.measurementProfileId] : [])))]
  const profiles = new Map((await db.measurementProfile.findMany({ where: { id: { in: profileIds } }, select: { id: true, riderName: true, garmentType: true, revision: true, reviewStatus: true } })).map((row) => [row.id, row]))
  const out: UnitCell[] = []
  for (const cell of cells) {
    const profile = profiles.get(rows.find((row) => row.id === cell.id)?.measurementProfileId ?? '')
    // owr-ov-bmig (BLOCKS B4): a unit with no profile is named (the release's MEASUREMENTS warning).
    if (!profile) {
      out.push({ cellId: cell.id, label: `${cell.colourwayCode} ${sizeShown(cell.size)}`, riderName: '', garmentType: '', revision: 0, review: 'CONFIRMED', refusal: null, noProfile: true })
      continue
    }
    out.push({ cellId: cell.id, label: `${cell.colourwayCode} ${sizeShown(cell.size)}`, riderName: profile.riderName, garmentType: profile.garmentType, revision: profile.revision, review: profile.reviewStatus, refusal: await styleRefusal(db, workOrder.styleId, profile.garmentType) })
  }
  return out
}

/** W1's CELLS check with the units' own problems (made-to-measure off; measures not confirmed); a size run's check as it is. */
export function unitCellsCheck(base: ReleaseCheck, units: readonly UnitCell[] | null): ReleaseCheck {
  if (!units || units.length === 0) return base
  const problems: Issue[] = []
  for (const unit of units) {
    if (unit.noProfile) {
      problems.push({ path: `cells/${unit.cellId}/profile`, ...inWords(`${unit.label}: the made-to-measure unit names no measurement profile; its measures are not in Nexus (attach them to the order's files).`, `${unit.label}: il capo su misura non indica un profilo di misura; le sue misure non sono in Nexus (allegale ai file dell’ordine).`) })
      continue
    }
    if (unit.refusal) problems.push({ path: `cells/${unit.cellId}/mtm`, ...inWords(`${unit.label} (made to measure for ${unit.riderName}): ${unit.refusal}`, `${unit.label} (su misura per ${unit.riderName}): ${bothOf(unit.refusal)?.it ?? unit.refusal}`) })
    if (unit.review !== 'CONFIRMED') {
      problems.push({ path: `cells/${unit.cellId}/measures`, ...inWords(`${unit.label}: ${unit.riderName}'s ${unit.garmentType} measures (version ${unit.revision}) wait for the factory review; the unit is released once they are confirmed (Sales › Made-to-measure).`, `${unit.label}: le misure di ${unit.riderName} (versione ${unit.revision}) aspettano il controllo della fabbrica; il capo si rilascia quando sono confermate (Vendite › Su misura).`) })
    }
  }
  if (problems.length === 0) {
    if (base.state !== 'OK') return base
    const made = units.map((unit) => `${unit.label} for ${unit.riderName}, ${unit.garmentType} version ${unit.revision}`).join('; ')
    return { ...base, message: `${base.message} Made to measure (${made}), the measures confirmed by the factory review.` }
  }
  const message = base.state === 'BLOCKED' ? `${base.message} ${problems.map((problem) => problem.message).join(' ')}` : problems.map((problem) => problem.message).join(' ')
  return { code: 'CELLS', state: 'BLOCKED', message, problems: [...(base.state === 'BLOCKED' ? base.problems : []), ...problems] }
}
