import { COMPONENTS, computeComposition, labelFibres, type Component, type LacksOnMaterial, type LineFacts } from '@nexus/factory-domain/compliance/textile-rules/composition'
import { animalOriginText, type CompositionPart } from '@nexus/factory-domain/compliance/labels/rules'
import { labelQrOf } from '@nexus/factory-domain/compliance/label-rules/marking'
import { LABELS_MANAGE } from '@nexus/factory-domain/compliance/labels/permissions'
import { renderLabel, type CellCertificate, type Identification, type LabelValues, type RenderedLabel } from '@nexus/factory-domain/compliance/labels/render'
import type { PersonMeasures } from '@nexus/factory-domain/compliance/labels/person'
import { hundredthsOf, mmText, type LabelQrTarget } from '@nexus/factory-domain/compliance/labels/rules'
import { garmentLabelZpl } from '@nexus/factory-domain/compliance/labels/zpl'
import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { BodyMeasures } from '@nexus/factory-domain/product/sizes/rules'
import { waitsForALook } from '@nexus/factory-domain/product/sizes/usual'
import { sizesToMake, TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { processEmail } from '../../../platform/email-out/service'
import { queueModuleLabel } from '../../../platform/print/jobs'
import { labelMeasuresOf, type GateAnswer } from '../certificates/gate'
import { certificateOfCell } from '../certificates/of-cell'
import { classLabelHoldFor } from '../type-changes/reviews'
import { renderGarmentLabelPdf } from './pdf'
import { factsOf, findStyle, labelStyleOf, officeOf, readTemplate, readVisibleStyle, TEMPLATE_SELECT, type Reader, type StyleRow, type TemplateRow, labelDay } from './store'
import { usualNumberOf } from './usual-number'
// B-W2b-GF2 (G032): the origin claim's words come from the phrase library.
import { approvedTexts } from '../phrases/store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The garment label of one cell (B-W1-19; PRD-331; design 02 `lb-builder`, `lb-test`): a template rendered for a style
 * (or one of its revisions), a colourway and a size, with the certificate gate's answer for the cell on the day
 * (certificates/of-cell, the same question the work-order release and the floor ask), each value with its
 * source (factory-domain compliance/labels/render).
 *
 *   preview     GET …/preview: the rendered label (a SAMPLE: placeholders for the batch or serial and the date of
 *               manufacture, a banner), with its ZPL at the asked resolution; GET …/preview/pdf: the same as a PDF
 *   test print  POST …/test-print: the SAMPLE label queued on a label printer through the print service (print.labels on
 *               the printer, PrintJob of record LabelTemplate, label kind GARMENT, id SAMPLE)
 *   B-W1-44     `garmentLabelFor(client, question)` renders the real label at the final operation: the work order's batch
 *               number or the garment's serial, its release day, no banner; `printable` false names every reason
 *               (the gate, the template's status, a language the buyer's market needs…). It checks no permission.
 */

/** Which cell to render. Left out: the label's own style, its first active colourway, its base size. */
export interface CellQuery {
  readonly styleRevisionId?: string | undefined
  readonly styleId?: string | undefined
  readonly colourwayId?: string | undefined
  readonly size?: string | undefined
  /** "de,it": the languages the buyer's market needs. */
  readonly languages?: string | undefined
  readonly date?: BusinessDate | undefined
}

interface Cell {
  readonly style: StyleRow
  readonly revision: { readonly id: string; readonly revision: number } | null
  readonly colourway: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly size: LabelValues['size']
  readonly certificate: CellCertificate | null
  readonly date: BusinessDate
}

const invalid = (path: string, message: string, it?: string) => new ValidationError('The label cannot be rendered for this cell.', [{ path, ...(it === undefined ? { message } : inWords(message, it)) }], 'L’etichetta non si può disegnare per questo colore e taglia.')

/** The style revision asked for, or the newest one naming the template, else the released one, else the newest. */
async function revisionFor(client: Reader, styleId: string, templateId: string, askedId: string | null): Promise<{ id: string; revision: number } | null> {
  if (askedId !== null) return client.styleRevision.findFirst({ where: { id: askedId, styleId }, select: { id: true, revision: true } })
  const revisions = await client.styleRevision.findMany({ where: { styleId }, select: { id: true, revision: true, status: true, labelTemplateId: true }, orderBy: { revision: 'desc' } })
  const chosen = revisions.find((entry) => entry.labelTemplateId === templateId) ?? revisions.find((entry) => entry.status === 'RELEASED') ?? revisions[0]
  return chosen ? { id: chosen.id, revision: chosen.revision } : null
}

/** The cell's records, read with this client (a request's, or a command's transaction). The style is given, already checked. */
async function readCell(client: Reader, style: StyleRow, templateId: string, ask: { revisionId: string | null; colourwayId?: string | undefined; size?: string | undefined; /** The garment is made to measure: whose measures; empty: nobody's are named. */ person?: readonly PersonMeasures[] | undefined; /** The certificate's answer, where it was asked before. */ covered?: GateAnswer | undefined; /** The garment is made already: its size may be off the style's list since. */ made?: boolean; date: BusinessDate }): Promise<Cell> {
  const revision = await revisionFor(client, style.id, templateId, ask.revisionId)
  const colourway = ask.colourwayId
    ? await client.colourway.findFirst({ where: { id: ask.colourwayId, styleId: style.id }, select: { id: true, code: true, name: true } })
    : ((await client.colourway.findFirst({ where: { styleId: style.id, status: 'ACTIVE' }, select: { id: true, code: true, name: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })) ??
      (await client.colourway.findFirst({ where: { styleId: style.id }, select: { id: true, code: true, name: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })))
  if (ask.colourwayId && !colourway) throw invalid('querystring/colourwayId', `Not a colourway of style ${style.code}.`, `Non è un colore del modello ${style.code}.`)
  const sizeCode = ask.size ?? style.baseSize ?? sizesToMake(style)[0] ?? null
  let size: LabelValues['size'] = null
  if (sizeCode !== null && (ask.person !== undefined || (sizeCode === TO_MEASURE_SIZE && !style.sizes.includes(sizeCode)))) {
    // Cut to one person's measures, also where its pattern started from a size: that size says nothing of the body it is made for, so the label
    // says that it is made to measure (factory-domain compliance/labels/person).
    const scale = await client.sizeScale.findUnique({ where: { id: style.sizeScaleId }, select: { id: true, code: true } })
    size = { code: sizeCode, label: null, scaleId: style.sizeScaleId, scaleCode: scale?.code ?? '', bodyMeasures: null, toMeasure: true, person: ask.person ?? [] }
  } else if (sizeCode !== null) {
    if (!ask.made && !style.sizes.includes(sizeCode)) throw invalid('querystring/size', `Size ${sizeShown(sizeCode)} is not in the size range of style ${style.code} (${sizeShown(style.sizes.join(', ')) || 'none'}).`, `La taglia ${sizeShown(sizeCode)} non è tra quelle del modello ${style.code} (${sizeShown(style.sizes.join(', ')) || 'nessuna'}).`)
    const row = await client.size.findFirst({ where: { scaleId: style.sizeScaleId, code: sizeCode }, select: { code: true, label: true, bodyMeasures: true } })
    const scale = await client.sizeScale.findUnique({ where: { id: style.sizeScaleId }, select: { id: true, code: true, usualMeasures: true } })
    if (!scale || (!row && !ask.made)) throw invalid('querystring/size', `Size ${sizeShown(sizeCode)} is not in the size scale of style ${style.code}.`, `La taglia ${sizeShown(sizeCode)} non è nella scala taglie del modello ${style.code}.`)
    // A garment that is made and whose size is on no list any more: the label waits for the size's body measures, in words, and no page breaks.
    if (!row) size = { code: sizeCode, label: null, scaleId: scale.id, scaleCode: scale.code, bodyMeasures: null }
    else size = { code: row.code, label: row.label, scaleId: scale.id, scaleCode: scale.code, bodyMeasures: labelMeasuresOf(row.bodyMeasures), waitsForALook: waitsForALook(scale, { code: row.code, bodyMeasures: labelMeasuresOf(row.bodyMeasures) as BodyMeasures | null }) }
  }
  let certificate: CellCertificate | null = null
  if (colourway && size) {
    const answer = ask.covered ?? (await certificateOfCell(client, { styleId: style.id, colourwayId: colourway.id, size: size.code, madeToMeasure: ask.person !== undefined || size.code === TO_MEASURE_SIZE, measurementProfileId: ask.person?.[0]?.profileId ?? null }, ask.date))
    // B-W2a-66 (PRD-285, Annex V 7.2): a change to the approved type holds the class label until the notified body's answer.
    const held = answer.outcome === 'covered' && answer.certificate ? await classLabelHoldFor(client, revision?.id ?? null, answer.certificate.id) : null
    certificate = {
      outcome: held ? 'refused' : answer.outcome,
      certificate: answer.certificate ? { id: answer.certificate.id, number: answer.certificate.number, standard: answer.certificate.standard, ppeClass: answer.certificate.ppeClass, validTo: answer.certificate.validTo } : null,
      reasons: held ? [held] : answer.reasons.map((reason) => reason.message),
      ...(held ? { held: true } : {}),
      date: ask.date,
    }
  }
  return { style, revision, colourway, size, certificate, date: ask.date }
}

/**
 * Where the label's QR points (B-W2b-253, PRD-349): the public DoC page of the batch (the work order the label is printed
 * for; none in a preview) or of the style, on the factory web's origin (B-W2b-166). Null without a QR.
 */
const qrFor = (row: TemplateRow, style: StyleRow, workOrder: { readonly id: string; readonly reference: string | null } | null) =>
  row.qrTarget === 'NONE' ? null : labelQrOf(row.qrTarget as LabelQrTarget, style, workOrder, processEmail().webOrigin)

const identificationOf = (style: StyleRow): Identification => ({ kind: style.garmentTracking === 'SERIAL' ? 'SERIAL' : 'BATCH', value: null, recordType: null, recordId: null, reference: null })
const languagesOf = (value: string | undefined): string[] => (value ? [...new Set(value.split(',').map((language) => language.trim()).filter((language) => language !== ''))] : [])

/**
 * The label as the contract answers it (fresh arrays). A garment made to measure says its person's own measures on the paper that is sewn into
 * it, and on no screen: they are body data, and whoever prints labels needs none of them.
 */
export function labelView(label: RenderedLabel) {
  return {
    ...label,
    template: { ...label.template },
    banner: [...label.banner],
    languages: [...label.languages],
    blocks: label.blocks.map((block) => (block.field === 'bodyMeasures' && block.source.kind === 'MEASUREMENTS' ? { ...block, value: null, lines: [{ text: '---', language: null }], placeholder: true } : block)).map((block) => ({
      ...block,
      lines: block.lines.map((line) => ({ ...line })),
      graphic: block.graphic === null ? null : block.graphic.kind === 'CARE' ? { kind: 'CARE' as const, symbols: block.graphic.symbols.map((symbol) => ({ ...symbol })) } : { ...block.graphic },
      source: { ...block.source },
    })),
    fit: label.fit ? { ...label.fit } : null,
    problems: label.problems.map((issue) => ({ ...issue })),
    warnings: label.warnings.map((issue) => ({ ...issue })),
  }
}

/** The style a preview is for: the revision's, the asked one, or the label's own (a shared label needs one named). */
async function styleFor(client: Reader, context: RequestContext, template: TemplateRow, query: CellQuery): Promise<{ style: StyleRow; revisionId: string | null }> {
  let styleId = query.styleId ?? null
  let revisionId: string | null = null
  if (query.styleRevisionId) {
    const revision = isUuid(query.styleRevisionId) ? await client.styleRevision.findUnique({ where: { id: query.styleRevisionId }, select: { id: true, styleId: true } }) : null
    if (!revision) throw invalid('querystring/styleRevisionId', 'No such style version.', 'Questa versione del modello non esiste.')
    if (styleId !== null && styleId !== revision.styleId) throw invalid('querystring/styleId', "The style version is another style's.", 'La versione è di un altro modello.')
    styleId = revision.styleId
    revisionId = revision.id
  }
  styleId ??= template.styleId
  if (styleId === null) throw invalid('querystring/styleId', 'A shared label is previewed on a style: name the style or one of its versions.', 'Un’etichetta comune si guarda su un modello: indica il modello o una sua versione.')
  return { style: await readVisibleStyle(client, context, styleId), revisionId }
}

interface Preview {
  readonly label: RenderedLabel
  /** What the cell was rendered with (a SAMPLE's values), for the browser's own render of a draft being typed. */
  readonly values: Omit<LabelValues, 'identification' | 'manufactured' | 'sample'> & { readonly identification: { readonly kind: Identification['kind'] } }
  readonly cell: {
    styleId: string
    styleCode: string
    styleRevisionId: string | null
    revision: number | null
    colourwayId: string | null
    size: string | null
    date: BusinessDate
    certificate: { outcome: CellCertificate['outcome']; number: string | null; reasons: string[] } | null
  }
}

async function render(caller: CommandCaller, templateId: string, query: CellQuery): Promise<Preview & { readonly row: TemplateRow }> {
  const context = officeOf(caller)
  const row = await readTemplate(caller, templateId)
  return caller.withClient(async (client) => {
    const date = query.date ?? (await labelDay(client, row.companyId))
    const { style, revisionId } = await styleFor(client, context, row, query)
    const cell = await readCell(client, style, row.id, { revisionId, colourwayId: query.colourwayId, size: query.size, date })
    const values: LabelValues = {
      style: labelStyleOf(style, await usualNumberOf(client, style, row.companyId)),
      colourway: cell.colourway,
      size: cell.size,
      certificate: cell.certificate,
      identification: identificationOf(style),
      manufactured: null,
      date,
      sample: true,
      marketLanguages: languagesOf(query.languages),
      qr: qrFor(row, style, null),
      // B-W2b-GF2 (G032): the origin claim's approved words in the label's languages.
      originClaim: await originClaimOf(client, row),
    }
    const label = renderLabel(factsOf(row), values)
    return {
      row,
      label,
      values: {
        style: { ...values.style },
        colourway: values.colourway ? { ...values.colourway } : null,
        size: values.size ? { code: values.size.code, label: values.size.label, scaleId: values.size.scaleId, scaleCode: values.size.scaleCode, bodyMeasures: values.size.bodyMeasures ? structuredClone(values.size.bodyMeasures) : null, ...(values.size.toMeasure ? { toMeasure: true } : {}) } : null,
        certificate: values.certificate
          ? { ...values.certificate, certificate: values.certificate.certificate ? { ...values.certificate.certificate } : null, reasons: [...values.certificate.reasons] }
          : null,
        identification: { kind: values.identification.kind },
        date,
        marketLanguages: [...values.marketLanguages],
      },
      cell: {
        styleId: style.id,
        styleCode: style.code,
        styleRevisionId: cell.revision?.id ?? null,
        revision: cell.revision?.revision ?? null,
        colourwayId: cell.colourway?.id ?? null,
        size: cell.size?.code ?? null,
        date,
        certificate: cell.certificate ? { outcome: cell.certificate.outcome, number: cell.certificate.certificate?.number ?? null, reasons: [...cell.certificate.reasons] } : null,
      },
    }
  })
}

/** GET /compliance/labels/:templateId/preview: the rendered SAMPLE label with its sources and problems, and its ZPL. */
export async function previewLabel(caller: CommandCaller, templateId: string, query: CellQuery & { readonly dpi: number }) {
  const { label, cell, values } = await render(caller, templateId, query)
  let zpl: { dpi: number; text: string } | null = null
  try {
    zpl = { dpi: query.dpi, text: garmentLabelZpl(label, query.dpi) }
  } catch (error) {
    // A label whose size is not readable has no ZPL (its problems say why).
    if (!(error instanceof RangeError)) throw error
  }
  return {
    label: labelView(label),
    cell,
    values: { ...values, marketLanguages: [...values.marketLanguages], certificate: values.certificate ? { ...values.certificate, reasons: [...values.certificate.reasons] } : null },
    zpl,
  }
}

/** GET /compliance/labels/:templateId/preview/pdf: the same SAMPLE label as a PDF of its size, stored nowhere. */
export async function previewPdf(caller: CommandCaller, templateId: string, query: CellQuery): Promise<{ pdf: Buffer; fileName: string }> {
  const { label, row } = await render(caller, templateId, query)
  if (!label.fit) throw invalid('querystring', `Label ${row.code} r${row.revision} has no readable size: fix its width and height first.`, `L’etichetta ${row.code} r${row.revision} non ha una misura leggibile: prima correggi larghezza e altezza.`)
  return { pdf: await renderGarmentLabelPdf(label), fileName: `${row.code}-r${row.revision}-sample.pdf` }
}

/**
 * POST /compliance/labels/:templateId/test-print: the SAMPLE label on a label printer (design 02 `lb-test`), with
 * compliance.labels.manage over the label's company; print.labels over the printer's company and site is the print
 * service's check. The printer's stock must hold the label.
 */
export async function testPrint(caller: CommandCaller, templateId: string, body: CellQuery & { readonly printerId: string; readonly copies: number }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const { label, row } = await render(caller, templateId, body)
  if (!can(actorOf(context), LABELS_MANAGE, { companyId: row.companyId })) throw new ForbiddenError()
  const width = label.fit ? hundredthsOf(label.fit.widthMm) : null
  const height = label.fit ? hundredthsOf(label.fit.heightMm) : null
  if (width === null || height === null) throw invalid('body', `Label ${row.code} r${row.revision} has no readable size: fix its width and height first.`, `L’etichetta ${row.code} r${row.revision} non ha una misura leggibile: prima correggi larghezza e altezza.`)
  const job = await queueModuleLabel(
    caller,
    {
      printerId: body.printerId,
      recordType: 'LabelTemplate',
      recordId: row.id,
      copies: body.copies,
      labelKind: 'GARMENT',
      scanId: 'SAMPLE',
      zplFor: (stock) => {
        if (stock.widthMm * 100 < width || stock.heightMm * 100 < height) {
          throw invalid('body/printerId', `This printer holds ${stock.widthMm} × ${stock.heightMm} mm labels; label ${row.code} is ${mmText(width)} × ${mmText(height)} mm.`, `Questa stampante ha etichette ${stock.widthMm} × ${stock.heightMm} mm; l’etichetta ${row.code} è ${mmText(width)} × ${mmText(height)} mm.`)
        }
        return garmentLabelZpl(label, stock.dpi, body.copies)
      },
    },
    idempotencyKey,
  )
  return { job, label: labelView(label) }
}

// ---- for the final operation (B-W1-44) ---------------------------------------------------------------------------------------

export interface GarmentLabelQuestion {
  readonly labelTemplateId: string
  readonly styleId: string
  /** The style revision the work order was released with (its frozen spec). */
  readonly styleRevisionId: string | null
  readonly colourwayId: string
  readonly size: string
  /** A garment made to measure: whose measures it is cut to (./cell personsOnLabels), empty where nobody's are named. Left out: made in a size. */
  readonly person?: readonly PersonMeasures[] | undefined
  /** What the certificate says of it (certificates/of-cell), where the caller asked before: this client may not read a person's measures. */
  readonly covered?: GateAnswer | undefined
  /** The work order's batch number, or the garment's serial. */
  readonly identification: Identification
  /** The work order's release day (the batch's date of manufacture). */
  readonly manufactured: LabelValues['manufactured']
  /** The day of the print (the certificate gate's day). */
  readonly date: BusinessDate
  /** The languages the buyer's market needs (the order's party, the market). */
  readonly marketLanguages: readonly string[]
  /** What the garment is made of (its version's materials, in its colour): the parts the label does not name are read from them. */
  readonly fibres?: GarmentFibres | undefined
}

/** What the labels of a work order lack in any of its colours, and nobody said yes to; each once. */
export function lackingIn(typed: readonly CompositionPart[], colours: GarmentFibres['colours'], said: ReadonlySet<string> = new Set()): LacksOnMaterial[] {
  return [...new Map(colours.flatMap((lines) => labelFibres(typed, lines).materials).filter((material) => !said.has(material.key)).map((material) => [material.key, material])).values()]
}
export const partsOf = (lacks: readonly Pick<LacksOnMaterial, 'part'>[]): Component[] => COMPONENTS.filter((part) => lacks.some((one) => one.part === part))

export interface GarmentFibres {
  readonly lines: readonly LineFacts[]
  /** The same of every colour of the work order: "Print without them" is said for all its garments, so all that is missing is named. */
  readonly colours: readonly (readonly LineFacts[])[]
  /** What somebody said yes to, with a reason, for each label (its id): it prints without the fibres of these (LacksOnMaterial `key`). */
  readonly without: ReadonlyMap<string, ReadonlySet<string>>
  /** The reader may know the materials by name. */
  readonly named: boolean
}

/**
 * The real garment label of a cell, rendered with this client inside the caller's own command (B-W1-44 at the final
 * operation): no permission is checked here. `printable` false: the label must not be printed; `problems` say why.
 */
export async function garmentLabelFor(client: Reader, question: GarmentLabelQuestion): Promise<RenderedLabel> {
  const row = await client.labelTemplate.findUnique({ where: { id: question.labelTemplateId }, select: TEMPLATE_SELECT })
  if (!row) throw new NotFoundError('Label not found.', 'Etichetta non trovata.')
  const style = await findStyle(client, question.styleId)
  if (!style) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  const cell = await readCell(client, style, row.id, { revisionId: question.styleRevisionId, colourwayId: question.colourwayId, size: question.size, person: question.person, covered: question.covered, made: true, date: question.date })
  const typed = factsOf(row)
  const said = question.fibres ? labelFibres(typed.composition, question.fibres.lines) : null
  const yes = question.fibres?.without.get(row.id) ?? new Set<string>()
  const open = question.fibres ? lackingIn(typed.composition, question.fibres.colours, yes) : []
  // Fibres beside leather ask for the phrase of the parts of animal origin, where the label has its words.
  const animal = said !== null && said.composition.length > 0 && computeComposition(question.fibres!.lines).animalParts.length > 0 && typed.languages.every((language) => animalOriginText(typed.layout, language) !== null)
  const facts = said ? { ...typed, composition: [...said.composition], animalOriginPhrase: typed.animalOriginPhrase || animal } : typed
  return renderLabel(facts, {
    style: labelStyleOf(style),
    colourway: cell.colourway,
    size: cell.size,
    certificate: cell.certificate,
    identification: question.identification,
    lacksFibres: said && said.missing.length > 0 ? { parts: partsOf(open), materials: question.fibres!.named ? open : [], without: said.materials.every((material) => yes.has(material.key)) } : null,
    manufactured: question.manufactured,
    date: question.date,
    sample: false,
    marketLanguages: question.marketLanguages,
    // The batch's public DoC page: the work order the batch was released by (B-W1-44 passes it as `manufactured`).
    qr: qrFor(row, style, question.manufactured?.recordType === 'WorkOrder' ? { id: question.manufactured.recordId, reference: question.manufactured.reference } : null),
    // B-W2b-GF2 (G032): the origin claim's approved words in the label's languages.
    originClaim: await originClaimOf(client, row),
  })
}

/**
 * B-W2b-GF2 (G032): the words of a template's origin claim in each of its languages, as the phrase library approves them
 * (compliance/phrases approvedTexts: the source words, or the approved translation of the current words; null when
 * missing). Null when the template makes no claim, or the phrase is not in the library (the renderer says so).
 */
async function originClaimOf(client: Reader, row: Pick<TemplateRow, 'originClaimKey' | 'languages'>): Promise<LabelValues['originClaim']> {
  const key = row.originClaimKey
  if (!key) return null
  const texts = await approvedTexts(client, [key], row.languages)
  const known = await client.phrase.findFirst({ where: { key, status: 'ACTIVE' }, select: { id: true } })
  return known ? { key, texts: texts.map((entry) => ({ language: entry.language, text: entry.text })) } : null
}
