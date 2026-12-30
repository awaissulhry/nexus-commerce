import { printerIs } from '@nexus/factory-domain/core/italian-states'
import type { LineFacts } from '@nexus/factory-domain/compliance/textile-rules/composition'
import { PRINT_LABELS } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { PersonMeasures } from '@nexus/factory-domain/compliance/labels/person'
import type { Identification, RenderedLabel } from '@nexus/factory-domain/compliance/labels/render'
import { hundredthsOf, mmText } from '@nexus/factory-domain/compliance/labels/rules'
import { onPrinter } from '@nexus/factory-domain/compliance/labels/zpl'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue, saidOf, said, saidAlways } from '@nexus/factory-domain/core/errors'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { MAX_SHORT_SCAN_REF, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { checkedOperationOf } from '@nexus/factory-domain/production/scans/rules'
import {
  finishedBundles,
  gateRefusal,
  labelState,
  labelsReadyRefusal,
  printedPerCell,
  printerTooSmall,
  serialText,
  type FinishedBundle,
  type GarmentTracking,
  type LabelCell,
  type LabelRefusal,
  type LabelWorkOrder,
} from '@nexus/factory-domain/production/serials/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { systemContext } from '../../../platform/outbox/system'
import { floorReadinessFor } from '../../../platform/privacy/read'
import { readPrinter } from '../../../platform/print/printers'
import { printersCanBeAdded } from '../../../platform/print/service'
import type { GateAnswer } from '../../compliance/certificates/gate'
import { certificateOfCell, certificatesOfCells } from '../../compliance/certificates/of-cell'
import { personsOnLabels } from '../../compliance/labels/cell'
import { revisionLines } from '../../compliance/textile-rules/facts'
import { garmentLabelFor } from '../../compliance/labels/preview'
import { classLabelHoldFor } from '../../compliance/type-changes/reviews'
import { scanProgressOf } from '../scans/progress'
import { readOperations, readWorkOrderBundles, readWorkOrderScans } from '../scans/store'
import { labelledPerCell, readLabelLog, type LabelLogEntry } from './label-log'
import { reachesWorkOrder, type WorkOrderReach } from '../work-orders/scope' // B-PR-05
import { GONE, partsOf, type Left } from './parts'
import { buyerLanguages, liveSerialsPerCell, readCells, readHeader, readLabelPrinters, readStyle, readTemplateSize, type CellRow, type LabelHeader, type LabelPrinterRow, type Reader, type SerialRow, type StyleFacts } from './store'

/**
 * What the garment label step knows about a work order (B-W1-44), read the same way by its commands (inside their
 * transaction, after the cells' label locks) and its screens: who may work on it, its cells' finished, labelled and
 * still-to-label garments, the bundles finished garments came in, the label of a cell rendered with the certificate gate
 * on the day (compliance/labels garmentLabelFor), the label printer, the buyers' languages, and the refusal error. Every
 * read runs as the caller (row-level security keeps a floor device to its own site); only the readiness gate and the
 * buyers' languages are read in the tenant's system context.
 */

export type Worker = FloorContext | OfficeContext

/** A label refused by its rule (factory-domain production/serials/rules): a 409 with `refusal/<CODE>`, the fix, and the other cells' refusals. */
export class LabelRefusedError extends ConflictError {
  override name = 'LabelRefusedError'
  override readonly issues: readonly Issue[]
  constructor(
    readonly refusal: LabelRefusal,
    readonly others: readonly LabelRefusal[] = [],
  ) {
    super(refusal.message, saidOf(refusal).words?.it)
    this.issues = [
      { path: `refusal/${refusal.code}`, ...saidOf(refusal) },
      { path: 'fix', message: refusal.fix },
      ...others.map((other) => ({ path: `cells/${other.cellId ?? 'all'}/${other.code}`, message: other.message })),
    ]
  }
}

export const refuse = (refusal: LabelRefusal, others: readonly LabelRefusal[] = []): never => {
  throw new LabelRefusedError(refusal, others)
}

export function workerOf(caller: Pick<CommandCaller, 'factoryContext'>): Worker {
  const context = caller.factoryContext
  if (!context || (context.audience !== 'floor' && context.audience !== 'office')) throw new ForbiddenError()
  return context
}

export function floorOf(caller: Pick<CommandCaller, 'factoryContext'>): FloorContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'floor') throw new ForbiddenError()
  return context
}

export function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  return context
}

/**
 * May the caller work on this work order with the permission? (A floor device: only at its own site.) B-PR-05 (the brand wall,
 * ../work-orders/scope): and over its one customer: another customer's work order is not found.
 */
export function mayLabel(context: Worker, permission: Permission, workOrder: WorkOrderReach): boolean {
  if (context.audience === 'floor' && context.siteId !== workOrder.siteId) return false
  return reachesWorkOrder(actorOf(context), permission, workOrder)
}

/** The work order the caller labels or reads: one it may reach with the permission (else not found). */
export async function labelWorkOrder(caller: CommandCaller, workOrderId: string, permission: Permission): Promise<LabelHeader> {
  const context = workerOf(caller)
  const workOrder = await caller.withClient((client) => readHeader(client, workOrderId))
  if (!workOrder || !mayLabel(context, permission, workOrder)) throw new NotFoundError('Work order not found.')
  return workOrder
}

/** The request in the tenant's system context: the reads the floor role may not make (readiness, the buyers' languages). */
export function asTenantSystem(caller: CommandCaller): CommandCaller {
  const context = caller.factoryContext
  if (!context || !('tenantId' in context) || !context.tenantId) throw new ForbiddenError()
  const view = Object.create(caller) as CommandCaller & { factoryContext: CommandCaller['factoryContext'] }
  view.factoryContext = systemContext(context.tenantId, context.requestId)
  return view
}

/**
 * The site's floor is ready for real work (B-W1-36, B-W1-37), or a 409 in the gate's words. The gate reads the DPIA and
 * the legal basis, which the floor role may not: it runs in the tenant's system context.
 */
export async function floorReadyRefusal(caller: CommandCaller, siteId: string): Promise<LabelRefusal | null> {
  return labelsReadyRefusal(await asTenantSystem(caller).withClient((client) => floorReadinessFor(client, siteId, serverClock.now())))
}

export async function assertFloorReady(caller: CommandCaller, siteId: string): Promise<void> {
  const refusal = await floorReadyRefusal(caller, siteId)
  if (refusal) refuse(refusal)
}

/** The day of a print (Europe/Rome): the certificate gate's day. */
export const printDay = (now: Date): BusinessDate => businessDate(now)

// ---- the cells' facts ---------------------------------------------------------------------------------------------------------

export interface CellFacts extends LabelCell {
  readonly colourwayId: string
  readonly colourwayName: string
  /** B-W2b-275: null for a SAMPLE cell without an order line. */
  readonly partyId: string | null
  readonly madeToMeasure: boolean
  readonly measurementProfileId: string | null
  /** Labels printed again (reprints), from the label log. */
  readonly reprinted: number
  /** The labels printed here (a SERIAL style: its live serials), as the log says; `labelled`: the garments that have one, also from elsewhere. */
  readonly printedHere: number
  readonly toLabel: number
  readonly overLabelled: number
}

export interface LabelFacts {
  readonly header: LabelHeader
  readonly style: StyleFacts
  readonly workOrder: LabelWorkOrder
  readonly cells: CellFacts[]
  readonly finalOperation: { readonly id: string; readonly seq: number; readonly code: string; readonly name: string } | null
  /** Whole ACTIVE bundles' finished garments (good from the checked operation on), per cell, oldest bundle first. */
  readonly bundles: ReadonlyMap<string, readonly FinishedBundle[]>
  /** The label log of the work order's cells, oldest first. */
  readonly log: readonly LabelLogEntry[]
}

/** Everything the label rules need, read with `db` (a request's client, or a command's transaction after its locks). */
export async function labelFacts(db: Reader, header: LabelHeader): Promise<LabelFacts> {
  const style = await readStyle(db, header.styleId)
  if (!style) throw new NotFoundError('Work order not found.')
  const rows = await readCells(db, header.id)
  const operations = await readOperations(db, header.id)
  // The step whose report finishes a garment for its label: the quality step before packing, or the last one.
  const final = checkedOperationOf(operations)
  const progress = await scanProgressOf(db, header)
  const log = await readLabelLog(db, header.id)
  const printed = printedPerCell(log)
  const having = style.tracking === 'SERIAL' ? new Map<string, number>() : await labelledPerCell(db, rows.map((row) => row.id))
  const live = style.tracking === 'SERIAL' ? await liveSerialsPerCell(db, header.id) : new Map<string, number>()
  const bundles = new Map<string, FinishedBundle[]>()
  if (final) {
    const finished = finishedBundles({ operations, bundles: await readWorkOrderBundles(db, header.id), scans: await readWorkOrderScans(db, header.id) })
    for (const bundle of finished) bundles.set(bundle.cellId, [...(bundles.get(bundle.cellId) ?? []), bundle])
  }
  const cells = rows.map((row): CellFacts => {
    const finished = final ? (progress.get(row.id)?.checked ?? 0) : null
    const labelled = style.tracking === 'SERIAL' ? (live.get(row.id) ?? 0) : (having.get(row.id) ?? 0)
    return {
      cellId: row.id,
      colourwayId: row.colourwayId,
      colourwayCode: row.colourwayCode,
      colourwayName: row.colourwayName,
      size: row.size,
      quantity: row.quantity,
      partyId: row.partyId,
      madeToMeasure: row.madeToMeasure,
      measurementProfileId: row.measurementProfileId,
      finished,
      labelled,
      reprinted: printed.get(row.id)?.reprinted ?? 0,
      printedHere: style.tracking === 'SERIAL' ? labelled : (printed.get(row.id)?.printed ?? 0),
      ...labelState({ finished, labelled }),
    }
  })
  return {
    header,
    style,
    workOrder: {
      number: header.number,
      status: header.status,
      batchNumber: header.batchNumber,
      labelTemplateId: header.labelTemplateId,
      finalOperation: final ? `Op ${final.seq} ${final.code}` : null,
    },
    cells,
    finalOperation: final ? { id: final.id, seq: final.seq, code: final.code, name: final.name } : null,
    bundles,
    log,
  }
}

/** The live (not VOID) serials each bundle holds (GarmentSerial.bundleId). */
export function serialsPerBundle(serials: readonly Pick<SerialRow, 'status' | 'bundleId'>[]): Map<string, number> {
  const held = new Map<string, number>()
  for (const serial of serials) if (serial.status !== 'VOID' && serial.bundleId) held.set(serial.bundleId, (held.get(serial.bundleId) ?? 0) + 1)
  return held
}

// ---- the label of a cell ---------------------------------------------------------------------------------------------------------

export const batchIdentification = (header: Pick<LabelHeader, 'id' | 'number' | 'batchNumber'>): Identification => ({ kind: 'BATCH', value: header.batchNumber, recordType: 'WorkOrder', recordId: header.id, reference: header.number })

export const serialIdentification = (header: Pick<LabelHeader, 'number'>, serial: { readonly id: string; readonly serial: string }): Identification => ({
  kind: 'SERIAL',
  value: serial.serial,
  recordType: 'GarmentSerial',
  recordId: serial.id,
  reference: header.number,
})

/** Before a serial is taken, the cell's label is checked with a serial text as long as the garments get them (the first thousand million of them; each is asked again when it prints). */
export const probeIdentification = (header: Pick<LabelHeader, 'number'>, tenantId: string): Identification => ({
  kind: 'SERIAL',
  value: serialText(tenantTag(tenantId), MAX_SHORT_SCAN_REF),
  recordType: 'GarmentSerial',
  recordId: null,
  reference: header.number,
})

/** owr-ov-b2 (BLOCKS B10): the words of a work order started without a garment label, whose product has none of its own since. */
export const noLabelWords = (number: string): string => said(`Work order ${number} was started without a garment label: its labels print once its product has one.`, `L’ordine di lavoro ${number} è partito senza un’etichetta per i capi: le etichette si stampano quando il prodotto ne ha una.`)

/** The real garment label of a cell on the day, the certificate gate included (B-W1-19's garmentLabelFor; no permission checked there). */
export async function renderCell(db: Reader, header: LabelHeader, cell: Pick<CellFacts, 'colourwayId' | 'size' | 'partyId' | 'madeToMeasure' | 'measurementProfileId'>, identification: Identification, date: BusinessDate, forWhom: ForWhom): Promise<RenderedLabel> {
  // owr-ov-b2 (BLOCKS B10): a work order released without a label template (passed with a reason) prints no garment label, in words.
  if (!header.labelTemplateId) throw new InvalidStateError(noLabelWords(header.number))
  const language = cell.partyId === null ? undefined : forWhom.languages.get(cell.partyId)
  return garmentLabelFor(db, {
    labelTemplateId: header.labelTemplateId,
    styleId: header.styleId,
    styleRevisionId: header.styleRevisionId,
    colourwayId: cell.colourwayId,
    size: cell.size,
    ...(cell.madeToMeasure ? { person: cell.measurementProfileId === null ? [] : (forWhom.persons.get(cell.measurementProfileId) ?? []), covered: forWhom.certificates.get(garmentKey(cell)) } : {}),
    identification,
    manufactured: header.releasedAt ? { date: businessDate(header.releasedAt), recordType: 'WorkOrder', recordId: header.id, reference: header.number } : null,
    date,
    marketLanguages: language ? [language] : [],
    ...(forWhom.fibres ? { fibres: { lines: forWhom.fibres.lines.get(cell.colourwayId) ?? [], colours: [...forWhom.fibres.lines.values()], without: forWhom.fibres.without, named: forWhom.fibres.named } } : {}),
  })
}

/** A garment made to measure, as the certificate is asked about it. */
const garmentKey = (cell: Pick<CellRow, 'colourwayId' | 'size' | 'measurementProfileId'>): string => [cell.colourwayId, cell.size, cell.measurementProfileId ?? ''].join('|')

/** Who the garments are for, as their labels need it. */
export interface ForWhom {
  /** The buyers' languages (partyId → language). */
  readonly languages: ReadonlyMap<string, string>
  /** The measures of the garments made to one person (measurementProfileId → its revisions); of a garment in a size: none. */
  readonly persons: ReadonlyMap<string, readonly PersonMeasures[]>
  /** What the certificate says today of the garments that name a record of measures (by garmentKey): it compares them, and the floor's own role may not read them. */
  readonly certificates: ReadonlyMap<string, GateAnswer>
  /** What the garments are made of, colour by colour, and the labels that print without the fibres nobody knows; null: made to no version. */
  readonly fibres: { readonly lines: ReadonlyMap<string, readonly LineFacts[]>; readonly without: ReadonlyMap<string, ReadonlySet<string>>; readonly named: boolean } | null
  /** What left of these sizes, basket by basket: no label goes on those garments any more. */
  readonly left: Left
}

/** The materials of the version these garments are made to, in each colour, and what was said of their labels ("Print without them"). */
export async function fibresOfWork(client: Reader, header: Pick<LabelHeader, 'id' | 'styleId' | 'styleRevisionId'>, named: boolean): Promise<ForWhom['fibres']> {
  if (header.styleRevisionId === null) return null
  const lines = new Map<string, readonly LineFacts[]>()
  // Every colour of the work order, whatever sizes are asked now.
  for (const id of new Set((await client.workOrderSize.findMany({ where: { workOrderId: header.id }, select: { colourwayId: true }, orderBy: { colourwayId: 'asc' } })).map((cell) => cell.colourwayId))) {
    lines.set(id, (await revisionLines(client, { styleId: header.styleId, revisionId: header.styleRevisionId, size: null, only: [id], workOrderId: header.id })).colourways[0]?.lines ?? [])
  }
  const passes = await client.holdPass.findMany({ where: { workOrderId: header.id, kind: 'LABEL_FIBRES' }, select: { recordId: true, named: true } })
  const without = new Map<string, Set<string>>()
  for (const pass of passes) without.set(pass.recordId, new Set([...(without.get(pass.recordId) ?? []), ...(pass.named ?? [])]))
  return { lines, without, named }
}

/** For whom these cells are made: the office reads it, the floor through the tenant's system context. */
export async function forWhomOf(caller: CommandCaller, header: Pick<LabelHeader, 'id' | 'styleId' | 'styleRevisionId'>, cells: readonly Pick<CellRow, 'id' | 'partyId' | 'colourwayId' | 'size' | 'madeToMeasure' | 'measurementProfileId'>[]): Promise<ForWhom> {
  const context = workerOf(caller)
  const reader = context.audience === 'office' ? caller : asTenantSystem(caller)
  return reader.withClient(async (client) => ({
    languages: await buyerLanguages(client, cells.flatMap((cell) => (cell.partyId === null ? [] : [cell.partyId]))),
    persons: await personsOnLabels(client, cells.flatMap((cell) => cell.measurementProfileId ?? [])),
    certificates: await certificatesOfCells(client, new Map(cells.flatMap((cell) => (cell.measurementProfileId === null ? [] : [[garmentKey(cell), { ...cell, styleId: header.styleId }] as const]))), printDay(serverClock.now())),
    fibres: await fibresOfWork(client, header, context.audience === 'office'),
    left: await partsOf(client, cells.map((cell) => cell.id), GONE),
  }))
}

/**
 * Why the label of this cell could not print now, rendered exactly as the print renders it: a size without body measures, a language of the
 * buyer, something that does not fit, also on the printer it goes to (`dpi`). Asked BEFORE anybody signs, so that no press ends in a refusal the screen never spoke of. null: it prints.
 */
export async function cellLabelRefusal(caller: CommandCaller, header: LabelHeader, cellId: string, tracking: GarmentTracking, forWhom?: ForWhom, dpi: number | null = null): Promise<LabelRefusal | null> {
  const cell = (await caller.withClient((client) => readCells(client, header.id))).find((row) => row.id === cellId)
  if (!cell) return null
  const needed = forWhom ?? (await forWhomOf(caller, header, [cell]))
  if (!header.labelTemplateId) return caller.withClient((client) => typeChangeStop(client, header, cell, needed))
  const identification = tracking === 'BATCH' ? batchIdentification(header) : probeIdentification(header, tenantOf(caller))
  const label = await caller.withClient((client) => renderCell(client, header, cell, identification, printDay(serverClock.now()), needed))
  return gateRefusal({ cellId: cell.id, colourwayCode: cell.colourwayCode, size: cell.size }, onPrinter(label, dpi))
}
const tenantOf = (caller: CommandCaller): string => workerOf(caller).tenantId

/**
 * An order without a label asks the certificate itself: a change to the approved type that waits for its answer holds the garment, with or
 * without a label (the label's own gate says the same, compliance/labels/preview). A certificate that covers nothing is the release's to say.
 */
async function typeChangeStop(db: Reader, header: LabelHeader, cell: CellRow, forWhom: ForWhom): Promise<LabelRefusal | null> {
  const answer = forWhom.certificates.get(garmentKey(cell)) ?? (await certificateOfCell(db, { ...cell, styleId: header.styleId }, printDay(serverClock.now())))
  const words = answer.outcome === 'covered' && answer.certificate ? await classLabelHoldFor(db, header.styleRevisionId, answer.certificate.id) : null
  return words ? { code: 'CERTIFICATE', message: words, fix: said('Tell quality: the change to the approved type waits for its answer.', 'Avvisa la qualità: la modifica al tipo approvato aspetta la sua risposta.'), cellId: cell.id } : null
}

// ---- the label printer ---------------------------------------------------------------------------------------------------------

const NO_PRINTER: LabelRefusal = {
  code: 'NO_PRINTER',
  ...inWords('This site has no active label printer: garment labels print only on a label printer, so that every label is logged.', 'Questo stabilimento non ha una stampante di etichette attiva: le etichette dei capi si stampano solo lì, così ognuna resta registrata.'),
  fix: saidAlways("Ask the office to add or resume the site's label printer.", 'Chiedi all’ufficio di aggiungere o riattivare la stampante di etichette dello stabilimento.'),
  cellId: null,
}

/**
 * No printer, and none can be added here (platform/print/service: until the Owner has a relay for real printers): the labels are made as one PDF,
 * and the browser prints it. They are counted in the label log exactly as on a printer (its entry names none), the certificate is asked the same,
 * and only the person who puts them on says that they are good (./garment-pdf.ts makes the file).
 */
export const AS_PDF = Object.freeze({ id: null, pdf: true as const })
export type LabelTarget = LabelPrinterRow | typeof AS_PDF
export const isPdf = (target: LabelTarget): target is typeof AS_PDF => target.id === null
/** The resolution of the printer a label goes to: its bars and QR are made of its dots; null: a PDF, or no printer. */
export const dpiOf = (printer: LabelTarget | null | undefined): number | null => (printer && !isPdf(printer) ? printer.dpi : null)
const pdfFor = (caller: CommandCaller, header: LabelHeader, printers: readonly LabelPrinterRow[], size: ReturnType<typeof labelSize>): typeof AS_PDF | null => {
  if (printers.length > 0 || size === null || printersCanBeAdded()) return null
  if (!can(actorOf(workerOf(caller)), PRINT_LABELS, { companyId: header.companyId, siteId: header.siteId })) throw new ForbiddenError()
  return AS_PDF
}

/** The label's size in hundredths of a millimetre, or null when it is not readable. */
export function labelSize(template: { readonly widthMm: string; readonly heightMm: string }): { width: number; height: number } | null {
  const width = hundredthsOf(template.widthMm)
  const height = hundredthsOf(template.heightMm)
  return width === null || height === null ? null : { width, height }
}

const sizeText = (size: { width: number; height: number }) => ({ widthMm: mmText(size.width), heightMm: mmText(size.height) })

export const stockHolds = (printer: { readonly labelWidthMm: number | null; readonly labelHeightMm: number | null }, size: { width: number; height: number }): boolean =>
  printer.labelWidthMm !== null && printer.labelHeightMm !== null && printer.labelWidthMm * 100 >= size.width && printer.labelHeightMm * 100 >= size.height

/**
 * Of several printers that hold the label, those whose dots can print its bars and its QR, asked with the label of one of its garments. None can:
 * all of them, and the label itself says what stops it (`cellLabelRefusal`).
 */
async function printersWithDots(caller: CommandCaller, header: LabelHeader, printers: readonly LabelPrinterRow[]): Promise<readonly LabelPrinterRow[]> {
  if (!header.labelTemplateId || new Set(printers.map((printer) => printer.dpi)).size < 2) return printers
  const [cell] = await caller.withClient((client) => readCells(client, header.id))
  if (!cell) return printers
  const tracking = (await caller.withClient((client) => readStyle(client, header.styleId)))?.tracking
  const needed = await forWhomOf(caller, header, [cell])
  const label = await caller.withClient((client) => renderCell(client, header, cell, tracking === 'SERIAL' ? probeIdentification(header, tenantOf(caller)) : batchIdentification(header), printDay(serverClock.now()), needed))
  const able = printers.filter((printer) => onPrinter(label, printer.dpi).problems.length === label.problems.length)
  return able.length > 0 ? able : printers
}

/**
 * The label printer the garment labels go to, checked BEFORE anything is written: the one asked (an ACTIVE label printer
 * of the work order's site whose stock holds the label, where the caller prints labels), or, when none is named, the
 * site's only ACTIVE label printer whose stock holds the label (several: the caller chooses). No printer: 409 NO_PRINTER; one that is
 * there with smaller labels: 409 PRINTER_TOO_SMALL. Where no printer can be added at all: a PDF (AS_PDF), logged as every print.
 */
export async function labelPrinter(caller: CommandCaller, header: LabelHeader, printerId: string | undefined): Promise<LabelTarget> {
  const context = workerOf(caller)
  const template = header.labelTemplateId ? await caller.withClient((client) => readTemplateSize(client, header.labelTemplateId!)) : null
  const size = template ? labelSize(template) : null
  const words = template && size ? `label ${template.code} r${template.revision} is ${mmText(size.width)} × ${mmText(size.height)} mm` : 'the label has no readable size'
  const printers = await caller.withClient((client) => readLabelPrinters(client, header.siteId))
  let printer: LabelPrinterRow | undefined
  if (printerId === undefined) {
    const pdf = pdfFor(caller, header, printers, size)
    if (pdf) return pdf
    if (printers.length === 0) refuse(NO_PRINTER)
    const fitting = size ? await printersWithDots(caller, header, printers.filter((row) => stockHolds(row, size))) : []
    if (fitting.length === 1) printer = fitting[0]
    else if (fitting.length === 0) return refuse(size ? printerTooSmall(printers, sizeText(size)) : NO_PRINTER)
    else throw new ValidationError(`This site has ${fitting.length} label printers that hold the garment label: choose one.`, [{ path: 'body/printerId', ...inWords('Name the label printer.', 'Scegli la stampante di etichette.') }], `Questo stabilimento ha ${fitting.length} stampanti con l’etichetta giusta per il capo: scegline una.`)
  } else {
    printer = printers.find((row) => row.id === printerId)
    if (!printer) {
      const row = await readPrinter(caller, printerId)
      if (row.siteId !== header.siteId || row.kind !== 'LABEL_ZPL') throw new ValidationError('Garment labels print on a label printer of the work order’s site.', [{ path: 'body/printerId', ...inWords('Pick a label printer of this site.', 'Scegli una stampante di etichette di questo stabilimento.') }], 'Le etichette dei capi si stampano su una stampante di etichette dello stabilimento dell’ordine di lavoro.')
      throw new InvalidStateError(`Printer ${row.code} is ${row.status.toLowerCase()}; it takes no labels now. Pick another.`, `La stampante ${row.code} è ${printerIs(row.status)}: adesso non prende etichette. Scegline un’altra.`)
    }
    if (!size || !stockHolds(printer, size)) {
      throw new ValidationError(`Printer ${printer.code} holds ${printer.labelWidthMm} × ${printer.labelHeightMm} mm labels; ${words}.`, [{ path: 'body/printerId', ...inWords('Pick a printer whose label stock holds the garment label.', 'Scegli una stampante con etichette adatte a quella del capo.') }], `La stampante ${printer.code} ha etichette di ${printer.labelWidthMm} × ${printer.labelHeightMm} mm: non vanno bene per l’etichetta di questo capo${size ? ` (${mmText(size.width)} × ${mmText(size.height)} mm)` : ''}.`)
    }
  }
  if (!can(actorOf(context), PRINT_LABELS, { companyId: printer!.companyId, siteId: printer!.siteId })) throw new ForbiddenError()
  return printer!
}

/**
 * The label printer of a press that prints as part of something else (the release of one basket): nobody is asked to choose — the named
 * one; else, of the printers that hold the label and whose dots can print it, the one that printed this site's garment labels last. None: the refusal's words.
 */
export async function pressPrinter(caller: CommandCaller, header: LabelHeader, printerId: string | undefined): Promise<{ readonly printer: LabelTarget; readonly refusal: null } | { readonly printer: null; readonly refusal: LabelRefusal }> {
  if (!header.labelTemplateId) return { printer: null, refusal: { code: 'LABEL_NOT_PRINTABLE', message: noLabelWords(header.number), fix: said("Tell the office: Make the standard label (Quality check), or make the product's label in Compliance › Labels & marking.", 'Avvisa l’ufficio: fa l’etichetta standard (Controllo qualità), o l’etichetta del prodotto in Conformità › Etichette e marcature.'), cellId: null } }
  if (printerId !== undefined) return { printer: await labelPrinter(caller, header, printerId), refusal: null }
  const template = header.labelTemplateId ? await caller.withClient((client) => readTemplateSize(client, header.labelTemplateId!)) : null
  const size = template ? labelSize(template) : null
  const printers = await caller.withClient((client) => readLabelPrinters(client, header.siteId))
  const pdf = pdfFor(caller, header, printers, size)
  if (pdf) return { printer: pdf, refusal: null }
  const fitting = size ? await printersWithDots(caller, header, printers.filter((row) => stockHolds(row, size))) : []
  if (fitting.length === 0) return { printer: null, refusal: size && printers.length > 0 ? printerTooSmall(printers, sizeText(size)) : NO_PRINTER }
  const last = fitting.length === 1 ? null : await caller.withClient((client) => client.garmentLabelPrint.findFirst({ where: { siteId: header.siteId, printerId: { in: fitting.map((row) => row.id) } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { printerId: true } }))
  return { printer: await labelPrinter(caller, header, (fitting.find((row) => row.id === last?.printerId) ?? fitting[0]!).id), refusal: null }
}
