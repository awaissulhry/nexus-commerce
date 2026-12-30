import { inWords, type Issue } from '../../core/errors'
import type { StepData } from '../../product/routing/rules'
import type { WorkCentreKind } from '../../product/routing/operations'
import type { ReleaseCheck, ReleaseCheckCode } from './release'
import { planOperations, type PlannedOperation, type SiteWorkCentre } from './spec'
import { sizeShown } from '../../product/sizes/shown'

/**
 * A repair work order (B-W2a-12; MES-019 "Repair work order from a return"; design sales.returns "Repair order" › Work ›
 * "Make repair work order"), pure. A repair order (wave 2: a repair or an alteration of ONE customer garment) gets a work
 * order of kind REPAIR at its site, made by the office:
 *
 *   the garment  one cell of one garment: the sold sales order line and size it names — asked, else its RMA line's, else
 *                the cell its serial was made in (a serial read from the label of one of our garments); the line is the
 *                repair's customer's, of its company, its style and colourway when the repair names them; a size-grid
 *                line's size is one it sold, a made-to-measure unit keeps its line's profile (one unit).
 *   the steps    the routing steps of the revision the repair needs (not the whole routing), at least one, each at an
 *                ACTIVE work centre of its kind on the site (factory-db: a REPAIR is released with at least one
 *                operation). They are stored on the DRAFT and frozen by the release as they are.
 *   the release  THE release check with a repair's own answers: revision, label template, the steps' work centres,
 *                the cell's size and the batch series as for any work order; no certificate (a repair puts no new
 *                garment on the market: the repair order's safety check confirms the certificate still covers it), no
 *                BOM and no material plan (what a repair uses is issued to it by hand), no deposit (no new sale).
 *   the stage    a repair order still before its repair is done: AWAITING_GOODS, RECEIVED, ESTIMATED, APPROVED or
 *                IN_REPAIR, without a live (not CANCELLED) repair work order already.
 * A repair work order is not production of the sold line: it never counts against what is open on the line, and its
 * garment never goes into finished goods (modules/production/completion refuses it).
 */

export const REPAIRABLE_STAGES = ['AWAITING_GOODS', 'RECEIVED', 'ESTIMATED', 'APPROVED', 'IN_REPAIR'] as const

/** At most this many steps on one repair. */
export const MAX_REPAIR_STEPS = 50

export function repairStageProblem(number: string, stage: string): string | null {
  if ((REPAIRABLE_STAGES as readonly string[]).includes(stage)) return null
  if (stage === 'REPAIRED') return `Repair ${number} is REPAIRED: its work is done (back to IN_REPAIR first if it needs more).`
  return `Repair ${number} is ${stage}: it gets no repair work order any more.`
}

/**
 * `reworkRound` (B-W2b-16): the repair went back into repair after it was repaired (sales/repairs `reworkRoundOf`): a
 * DONE (COMPLETED or CLOSED) work order then no longer stops a new one, which becomes the repair's work order.
 */
export function liveWorkOrderProblem(number: string, workOrder: { readonly number: string; readonly status: string } | null, reworkRound = false): string | null {
  if (!workOrder || workOrder.status === 'CANCELLED') return null
  if (reworkRound && (workOrder.status === 'COMPLETED' || workOrder.status === 'CLOSED')) return null
  return `Repair ${number} already has repair work order ${workOrder.number} (${workOrder.status}); cancel it first to make another.`
}

// ---- the garment -----------------------------------------------------------------------------------------------------

export type GarmentSource = 'ASKED' | 'RETURN_LINE' | 'SERIAL'

export interface GarmentRef {
  readonly salesOrderLineId: string
  readonly size: string | null
}

export interface RepairGarment extends GarmentRef {
  readonly from: GarmentSource
}

/** Where the repair's garment was sold: asked, else the RMA line's, else the serial's cell; null when none says it. */
export function repairGarmentOf(input: { readonly asked: GarmentRef | null; readonly returnLine: GarmentRef | null; readonly serialCell: GarmentRef | null }): RepairGarment | null {
  if (input.asked) return { ...input.asked, from: 'ASKED' }
  if (input.returnLine) return { ...input.returnLine, from: 'RETURN_LINE' }
  if (input.serialCell) return { ...input.serialCell, from: 'SERIAL' }
  return null
}

export const NO_GARMENT_WORDS =
  'The repair names no RMA line and no serial of one of our garments: name the sales order line (and size) the garment was sold on.'

/**
 * FR-1d (the brand wall, Owner rule 2026-11-16): the line the repair's own records lead to (its RMA line's, or the cell its serial
 * was made in) is of a customer, or a brand's style, the person does not reach. These words name no order, line, size, style or
 * customer; the line's facts, its revision and its routing are not shown, and the person cannot make the work order from it.
 * FR-1e (review R2): neutral words — the cause may be another customer, the style's brand or a company of the group the person
 * does not work for; the words do not say which (nor that another customer exists).
 */
export const HIDDEN_LINE_WORDS: Readonly<{ en: string; it: string }> = Object.freeze({
  en: "The garment's first order is not shown to you.",
  it: 'Il primo ordine del capo non ti viene mostrato.',
})

export interface SoldLineFacts {
  readonly id: string
  readonly seq: number
  readonly orderNumber: string
  readonly companyId: string
  readonly partyId: string
  readonly styleId: string
  readonly colourwayId: string
  readonly kind: string
  readonly measurementProfileId: string | null
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
}

export interface RepairFacts {
  readonly number: string
  readonly companyId: string
  readonly partyId: string
  readonly styleId: string | null
  readonly colourwayId: string | null
  /** The size the repair order names (as read from the label). */
  readonly size: string | null
}

/** The size the cell repairs: the garment's, else the repair's, else a made-to-measure line's only one. */
export function repairSizeOf(garment: GarmentRef, repair: RepairFacts, line: SoldLineFacts): string | null {
  const size = garment.size ?? repair.size
  if (size) return size
  return line.kind === 'MADE_TO_MEASURE' && line.sizes.length === 1 ? line.sizes[0]!.size : null
}

/** The sold line against the repair (400 issues at `path`). */
export function repairLineProblems(repair: RepairFacts, line: SoldLineFacts, size: string | null, path: string): Issue[] {
  const problems: Issue[] = []
  const what = `${line.orderNumber} line ${line.seq}`
  if (line.companyId !== repair.companyId) problems.push({ path, ...inWords(`${what} is another company's than repair ${repair.number}.`, `${what.replace(' line ', ' riga ')} è di un’altra azienda rispetto alla riparazione ${repair.number}.`) })
  if (line.partyId !== repair.partyId) problems.push({ path, ...inWords(`${what} was sold to another customer than repair ${repair.number}'s.`, `${what.replace(' line ', ' riga ')} è stata venduta a un altro cliente rispetto alla riparazione ${repair.number}.`) })
  if (repair.styleId && repair.styleId !== line.styleId) problems.push({ path, ...inWords(`${what} is another style than repair ${repair.number} names.`, `${what.replace(' line ', ' riga ')} è di un altro modello rispetto alla riparazione ${repair.number}.`) })
  if (repair.colourwayId && repair.colourwayId !== line.colourwayId) problems.push({ path, ...inWords(`${what} is another colourway than repair ${repair.number} names.`, `${what.replace(' line ', ' riga ')} è di un’altra variante rispetto alla riparazione ${repair.number}.`) })
  if (!size) problems.push({ path: `${path}/size`, ...inWords(`Name the garment's size (${what}).`, `Indica la taglia del capo (${what.replace(' line ', ' riga ')}).`) })
  else if (line.kind !== 'MADE_TO_MEASURE' && !line.sizes.some((entry) => entry.size === size && entry.quantity > 0)) {
    problems.push({ path: `${path}/size`, ...inWords(`${what} sold no size ${sizeShown(size)}.`, `${what.replace(' line ', ' riga ')} non ha venduto la taglia ${sizeShown(size)}.`) })
  }
  return problems
}

// ---- the steps -------------------------------------------------------------------------------------------------------

/** The routing steps the repair needs, at the site's work centres (400 issues at `path/<i>`). */
export function repairStepPlan(steps: readonly StepData[], seqs: readonly number[], centres: readonly SiteWorkCentre[], revision: number, path: string): { readonly operations: PlannedOperation[]; readonly problems: Issue[] } {
  const problems: Issue[] = []
  if (seqs.length === 0) problems.push({ path, ...inWords('Choose at least one routing step the repair needs.', 'Scegli almeno una fase del ciclo che serve alla riparazione.') })
  if (seqs.length > MAX_REPAIR_STEPS) problems.push({ path, ...inWords(`At most ${MAX_REPAIR_STEPS} steps.`, `Al massimo ${MAX_REPAIR_STEPS} fasi.`) })
  const bySeq = new Map(steps.map((step) => [step.seq, step]))
  const chosen: StepData[] = []
  const seen = new Set<number>()
  seqs.forEach((seq, index) => {
    const step = bySeq.get(seq)
    if (seen.has(seq)) problems.push({ path: `${path}/${index}`, ...inWords('Name each step once.', 'Indica ogni fase una volta sola.') })
    else if (!step) problems.push({ path: `${path}/${index}`, ...inWords(`Version ${revision}'s routing has no step ${seq}.`, `Il ciclo della versione ${revision} non ha la fase ${seq}.`) })
    else chosen.push(step)
    seen.add(seq)
  })
  const { operations, missing } = planOperations(chosen, centres)
  for (const gap of missing) {
    for (const step of gap.steps) {
      const index = seqs.indexOf(step.seq)
      problems.push({ path: `${path}/${index}`, ...inWords(`Step ${step.seq} ${step.code} (${step.name}) needs an active ${gap.kind} work centre on the site; it has none.`, `La fase ${step.seq} ${step.code} (${step.name}) ha bisogno di un centro di lavoro attivo del suo tipo in questo stabilimento: non c’è.`) })
    }
  }
  return { operations, problems }
}

// ---- the release ------------------------------------------------------------------------------------------------------

/** What a repair does not check, in words (design 02 "Release check": every line says why). */
export const REPAIR_NOT_REQUIRED: Readonly<Partial<Record<ReleaseCheckCode, string>>> = Object.freeze({
  CERTIFICATE: "A repair puts no new garment on the market: the repair order's safety check confirms the certificate still covers it.",
  BOM: 'A repair plans no BOM material: what it uses is issued to it by hand.',
  MATERIAL: 'A repair plans no material.',
})

export function repairNotRequired(code: 'CERTIFICATE' | 'BOM' | 'MATERIAL'): ReleaseCheck {
  return { code, state: 'NOT_REQUIRED', message: REPAIR_NOT_REQUIRED[code]!, problems: [] }
}

/** A stored step of a repair DRAFT with its work centre as it is now. */
export interface RepairStep {
  readonly seq: number
  readonly code: string
  readonly name: string
  readonly workCentreKind: WorkCentreKind
  readonly workCentreCode: string | null
  readonly workCentreStatus: string | null
}

/** The repair's steps: at least one, each at an ACTIVE work centre of the site. */
export function repairWorkCentreCheck(siteCode: string, steps: readonly RepairStep[]): ReleaseCheck {
  if (steps.length === 0) {
    const message = 'The repair names no step: choose the routing steps it needs.'
    return { code: 'WORK_CENTRES', state: 'BLOCKED', message, problems: [{ path: 'checks/WORK_CENTRES', message }] }
  }
  const idle = steps.filter((step) => step.workCentreStatus !== 'ACTIVE')
  if (idle.length > 0) {
    return {
      code: 'WORK_CENTRES',
      state: 'BLOCKED',
      ...inWords(`${idle.length} step(s) of the repair run at a work centre of site ${siteCode} that is not active: choose the steps again.`, `${idle.length === 1 ? '1 fase' : `${idle.length} fasi`} della riparazione ${idle.length === 1 ? 'è' : 'sono'} in un centro di lavoro dello stabilimento ${siteCode} che non è attivo: scegli di nuovo le fasi.`),
      problems: idle.map((step) => ({ path: `checks/WORK_CENTRES/${step.seq}`, ...inWords(`Step ${step.seq} ${step.code} (${step.name}): work centre ${step.workCentreCode ?? '?'} is not active.`, `Fase ${step.seq} ${step.code} (${step.name}): il centro di lavoro ${step.workCentreCode ?? '?'} non è attivo.`) })),
    }
  }
  return { code: 'WORK_CENTRES', state: 'OK', ...inWords(`The repair's ${steps.length} step(s) run at active work centres of site ${siteCode}.`, `${steps.length === 1 ? 'La fase' : `Le ${steps.length} fasi`} della riparazione ${steps.length === 1 ? 'è' : 'sono'} in centri di lavoro attivi dello stabilimento ${siteCode}.`), problems: [] }
}
