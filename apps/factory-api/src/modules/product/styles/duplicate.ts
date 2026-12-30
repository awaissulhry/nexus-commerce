import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { LABELS_MANAGE } from '@nexus/factory-domain/compliance/labels/permissions'
import { DomainError, ForbiddenError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_BOM_MANAGE, PRODUCT_BOM_VIEW } from '@nexus/factory-domain/product/bom/permissions'
import { PRODUCT_ROUTING_MANAGE, PRODUCT_ROUTING_VIEW } from '@nexus/factory-domain/product/routing/permissions'
import { declaredNo } from '@nexus/factory-domain/product/styles/protection'
import type { DuplicatedView, DuplicateOfferView, DuplicateStyleBody } from '@nexus/factory-domain/product/styles/contracts'
import {
  copiedFields,
  copiedRange,
  copyBomLines,
  copyNote,
  copyNoteWords,
  copyRoutingSteps,
  COPY_PARTS,
  leftOutNote,
  needsRevision,
  offerReason,
  offerReasonWords,
  PART_NAME,
  PART_NOT_YET,
  sourceRevisionOf,
  type CopyablePart,
  type CopyNote,
  type CopyPart,
  type OfferReason,
} from '@nexus/factory-domain/product/styles/copy'
import { generatePlan } from '@nexus/factory-domain/product/styles/matrix'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { newStyle, type ProductType, type StyleInput } from '@nexus/factory-domain/product/styles/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { readLines } from '../bom/store'
import { mayWrite } from '../materials/store'
import { readSubcontracts, readSteps } from '../routing/read'
import { insertSteps } from '../routing/store'
import { copyPiecesInCommand, lineMapBySeq } from '../pieces/copy'
// B-W2b-223: B-W2b-211's columns, alternates, output and option offers travel with the copy.
import { copyOffersInCommand, copyStructureInCommand, emptyCopy } from '../bom-structure/copy'
import { applyMatrixPlan, emitSkus } from './skus'
import {
  assertMayWrite,
  brandProblems,
  brandReachProblems,
  colourProblems,
  COLOURWAY_COLUMNS,
  contextOf,
  fieldsOf,
  findStyleRow,
  invalid,
  isUniqueViolation,
  lockStyle,
  offerOf,
  prefixed,
  readStyle,
  REVISION_COLUMNS,
  revisionViewOf,
  scaleProblems,
  styleViewInTx,
  templateProblems,
  type StyleRowData,
  typeNameOf,
} from './store'
import { codeConflict, codeTaken, columnsOf, readScaleSizes } from './styles'
// B-W2b-236 (SY3:01): Duplicate copies the pictures, once the copy is made.
import { copyPicturesOfCopy } from './duplicate-pictures'

/**
 * Copy a style (feature PRD-011; design products.styles pop:styles.duplicate; factory-domain product/styles/copy):
 *
 *   GET  /product/styles/:styleId/duplicate   what the Duplicate dialog offers: each part, whether it can be picked and
 *                                             why not, from which revision, and the sizes a copy would leave out
 *   POST /product/styles/:styleId/duplicate   the copy: product.styles.manage over the style's company, plus the part's
 *                                             own write permission (BOM product.bom.manage, routing
 *                                             product.routing.manage, label compliance.labels.manage)
 *
 * The copy is a new DRAFT style of the source's company with its own code and name, the source's identity, its ACTIVE
 * colourways and the parts picked; the BOM, routing and label land in the copy's revision 1, a DRAFT (never released).
 * It is linked to its source by Style.copiedFromStyleId and copiedFromRevisionId (W2b, B-W2b-25: written with the copy,
 * the revision its parts came from; the style record's "Copied from"), the audit rows, the `style.duplicated` event and
 * its first revision's change note. W2b (B-W2b-25): every reason of the offer and every note of the copy is also a code
 * with its facts (factory-domain product/styles/copy OFFER_REASONS, COPY_NOTES), beside the English words.
 *
 * One command: the source style row FOR UPDATE (its draft's parts hold still while they are read), the code free, the
 * scale FOR SHARE, the new style, its colourways, revision 1 with the BOM lines, size quantities, colour cells and routing
 * steps (with their subcontract details), and the SKUs when asked. A material or operation archived since is copied as
 * it is: the copy's release check shows it, as for a copied revision.
 */

const PART_PERMISSION: Readonly<Partial<Record<CopyablePart, Permission>>> = { BOM: PRODUCT_BOM_MANAGE, ROUTING: PRODUCT_ROUTING_MANAGE, LABELS: LABELS_MANAGE }

type Client = FactoryClient | CommandTx
type SourceRevision = Prisma.StyleRevisionGetPayload<{ select: typeof SOURCE_REVISION_COLUMNS }>
const SOURCE_REVISION_COLUMNS = { id: true, revision: true, status: true, plannedHideYieldPct: true, labelTemplateId: true } as const satisfies Prisma.StyleRevisionSelect

interface PartOffer {
  readonly part: CopyPart
  readonly available: boolean
  readonly count: number | null
  readonly reason: string | null
  readonly reasonCode: OfferReason['code'] | null
  readonly reasonFacts: Omit<OfferReason, 'code'> | null
}

/** Each part, whether this person can copy it from this revision now, and why not (the dialog and the copy's check). */
export async function partOffers(client: Client, actor: Actor, source: StyleRowData, revision: SourceRevision | null, asDraft = false): Promise<PartOffer[]> {
  const offers: PartOffer[] = []
  const why = (code: OfferReason['code'], facts: Parameters<typeof offerReason>[2] = {}): OfferReason => offerReason(code, source.code, facts)
  const may = (part: CopyablePart): OfferReason | null => {
    const permission = PART_PERMISSION[part]
    return permission === undefined || asDraft || mayWrite(actor, permission, source.companyId) ? null : why('NEEDS_PERMISSION', { permission, everyCompany: source.companyId === null })
  }
  const offer = (part: CopyPart, reason: OfferReason | null, count: number | null = null): PartOffer => {
    const { code, ...facts } = reason ?? { code: null }
    return { part, available: reason === null, count, reason: reason ? offerReasonWords(part, reason) : null, reasonCode: code, reasonFacts: reason ? (facts as Omit<OfferReason, 'code'>) : null }
  }
  for (const part of COPY_PARTS) {
    if (PART_NOT_YET[part] !== undefined) {
      offers.push(offer(part, why('NOT_YET')))
      continue
    }
    const copyable = part as CopyablePart
    if (part === 'MEASUREMENTS') {
      offers.push(offer(part, source.mtmAllowed ? null : why('NOT_MADE_TO_MEASURE')))
      continue
    }
    // B-W2b-236 (SY3:01): the pictures need no revision (the style's own, its colourways' and the source revision's).
    if (part === 'PICTURES') {
      const count = await client.styleImage.count({ where: { styleId: source.id } })
      offers.push(offer(part, count === 0 ? why('NO_PICTURES') : null, count))
      continue
    }
    if (revision === null) {
      offers.push(offer(part, why('NO_REVISION')))
      continue
    }
    const at = { revision: revision.revision }
    if (part === 'BOM' || part === 'ROUTING') {
      const visible = can(actor, part === 'BOM' ? PRODUCT_BOM_VIEW : PRODUCT_ROUTING_VIEW, { companyId: source.companyId })
      const count = part === 'BOM' ? await client.bomLine.count({ where: { revisionId: revision.id } }) : await client.routingOperation.count({ where: { revisionId: revision.id } })
      const reason = count === 0 ? why(part === 'BOM' ? 'NO_BOM_LINES' : 'NO_ROUTING_STEPS', at) : may(copyable)
      offers.push(offer(part, reason, visible ? count : null))
      continue
    }
    // LABELS: the revision's label, when it is a shared one that is not retired.
    let reason: OfferReason | null
    if (revision.labelTemplateId === null) reason = why('NO_LABEL', at)
    else {
      const label = await client.labelTemplate.findUnique({ where: { id: revision.labelTemplateId }, select: { code: true, revision: true, styleId: true, status: true } })
      const named = label ? { ...at, label: label.code, labelRevision: label.revision } : at
      if (!label) reason = why('NO_LABEL', at)
      else if (label.styleId !== null) reason = why('OWN_LABEL', named)
      else if (label.status === 'RETIRED') reason = why('LABEL_RETIRED', named)
      else reason = may(copyable)
    }
    offers.push(offer(part, reason))
  }
  return offers
}

export async function revisionsOf(client: Client, styleId: string): Promise<SourceRevision[]> {
  return client.styleRevision.findMany({ where: { styleId }, select: SOURCE_REVISION_COLUMNS, orderBy: { revision: 'desc' } })
}

export function chosenRevision(revisions: readonly SourceRevision[], fromRevisionId: string | undefined): SourceRevision | null {
  const revision = sourceRevisionOf(revisions, fromRevisionId)
  if (fromRevisionId !== undefined && revision === null) throw new NotFoundError('Version not found.', 'La versione non si trova.')
  return revision
}

/** What the Duplicate dialog offers for this style (product.styles.view). */
export async function duplicateOffer(caller: CommandCaller, styleId: string, fromRevisionId: string | undefined): Promise<DuplicateOfferView> {
  const context = contextOf(caller)
  const source = await readStyle(caller, styleId)
  return caller.withClient(async (client) => {
    const revision = chosenRevision(await revisionsOf(client, styleId), fromRevisionId)
    const parts = await partOffers(client, actorOf(context), source, revision)
    const colourways = await client.colourway.count({ where: { styleId, status: 'ACTIVE', brandPartyId: null } })
    const customerColourways = await client.colourway.count({ where: { styleId, status: 'ACTIVE', brandPartyId: { not: null } } })
    const { dropped } = copiedRange(fieldsOf(source), await readScaleSizes(client, source.sizeScaleId))
    return {
      source: { id: source.id, code: source.code, name: source.name, status: source.status },
      revision: revision ? { id: revision.id, revision: revision.revision, status: revision.status } : null,
      parts,
      colourways,
      customerColourways,
      droppedSizes: dropped,
    }
  })
}

/** product.styles.duplicate: the copy, with the parts picked. */
export async function duplicateStyle(caller: CommandCaller, styleId: string, body: DuplicateStyleBody, idempotencyKey?: string): Promise<DuplicatedView> {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const seen = await readStyle(caller, styleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId)
  const parts = [...new Set(body.parts)] as CopyablePart[]
  for (const part of parts) {
    const permission = PART_PERMISSION[part]
    if (permission !== undefined && !mayWrite(actor, permission, seen.companyId)) throw new ForbiddenError(`Copying ${PART_NAME[part]} needs the right to edit ${PART_NAME[part]}${seen.companyId === null ? ' over every company' : ''}.`, `Per copiare questa parte ti serve il permesso di cambiarla${seen.companyId === null ? ' per tutte le società' : ''}.`)
  }
  const companyId = seen.companyId

  const { result } = await command(caller, { name: 'product.styles.duplicate', idempotencyKey, input: { styleId, ...body } }, (tools) => duplicateInCommand(tools, context, styleId, body)).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw codeConflict(body.code)
    throw error
  })
  // B-W2b-236 (SY3:01): the pictures, after the copy's command (each file is copied in the store first); what stays behind is a note.
  if (parts.includes('PICTURES')) {
    const pictures = await copyPicturesOfCopy(
      caller,
      { sourceStyleId: styleId, copyStyleId: result.style.id, copyCode: result.style.code, companyId, sourceRevisionId: result.copied.from.revisionId, copyRevisionId: result.revision?.id ?? null },
      idempotencyKey,
    )
    const left = pictures.left > 0 ? [leftOutNote('PICTURES_LEFT_OUT', { count: pictures.left })] : []
    return { ...result, copied: { ...result.copied, pictures: pictures.copied }, notes: [...result.notes, ...left.map(copyNoteWords)], noteCodes: [...result.noteCodes, ...left.map((note) => ({ ...note, sizes: [...note.sizes] }))] }
  }
  return result
}

/**
 * The copy, inside a command that is open already (the caller checked who may: duplicateStyle above, or ../new-product/make.ts, which releases
 * the copy in the same press). The pictures are copied after the command (copyPicturesOfCopy): their files move in the store first.
 */
export async function duplicateInCommand(tools: CommandTools, context: ReturnType<typeof contextOf>, styleId: string, body: DuplicateStyleBody, options: {
    /** Whoever may write a DRAFT may copy the parts into one (../new-product); the Duplicate dialog asks each part's own right. */
    readonly asDraft?: boolean
    /** Another kind of the factory's own than the source's (active, checked by the caller). */
    readonly kind?: { readonly id: string; readonly name: string; readonly productType: ProductType } | undefined
    /** false: the source's colours stay behind, and with them the materials of one colour only. */
    readonly colours?: boolean
    /** For the customer whose order or quote asks for it: any customer then, also a plain one. */
    readonly ownCustomer?: boolean
  } = {}) {
  const actor = actorOf(context)
  const parts = [...new Set(body.parts)] as CopyablePart[]
  const { tx, now } = tools
  await lockStyle(tx, styleId)
  const source = await findStyleRow(tx, styleId)
  if (!source) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  const revision = chosenRevision(await revisionsOf(tx, styleId), body.fromRevisionId)
  const companyId = source.companyId
  const offers = await partOffers(tx, actor, source, revision, options.asDraft ?? false)
  const refused: Issue[] = parts.flatMap((part, index) => {
    const offer = offers.find((entry) => entry.part === part)
    return offer && !offer.available ? [{ path: `body/parts/${index}`, message: offer.reason ?? `${PART_NAME[part]} cannot be copied.` }] : []
  })
  if (refused.length > 0) throw new DomainError('invalid_state', `${refused.length} part(s) cannot be copied from ${source.code}.`, refused, { en: `${refused.length} part(s) cannot be copied from ${source.code}.`, it: `${refused.length} parti non si possono copiare da ${source.code}.` })
  if (await codeTaken(tx, body.code)) throw codeConflict(body.code)

  const scale = await scaleProblems(tx, source.sizeScaleId, companyId, true)
  if (scale.length > 0) throw invalid(scale)
  const scaleSizes = await readScaleSizes(tx, source.sizeScaleId)
  const range = copiedRange(fieldsOf(source), scaleSizes)
  const typed = { code: body.code, name: body.name, season: body.season, brandPartyId: body.brandPartyId }
  // "It does not protect" is declared for one product, for its own materials: what usually protects gets its own answer when it is copied, whether
  // its kind says so, its new name or the name it is copied from. A "yes" with its standard comes along, and so does the "no" of harmless goods.
  const productType = options.kind?.productType ?? source.productType
  const kind = options.kind?.name ?? (await typeNameOf(tx, styleId))
  const unsaid = [body.name, source.name].some((name) => declaredNo({ productType, name, description: source.description, nameI18n: source.nameI18n }, source.ppeCategory, kind) !== null)
  const outcome = newStyle({ ...copiedFields(fieldsOf(source), typed, parts, range), ...(options.kind ? { productType: options.kind.productType } : {}), ...(unsaid ? { protectionSaid: false } : {}) } as StyleInput, scaleSizes)
  if (!outcome.ok) throw invalid(prefixed(outcome.issues))
  const style = outcome.style
  // gh-s4 (ST-1, B-PR-10 on the writes): the copy's brand is one the person reaches (asked first: a brand out of reach stays unknown).
  const reach = brandReachProblems(context, companyId, style.brandPartyId, source.brandPartyId !== null)
  // D1 = A (next round PR-12, C1): a copy that stays with its source's own customer (a plain customer's design: a shop, a club,
  // a person) is that customer's as its source is — any customer role then, as at its making; another brand still needs BRAND.
  const sameCustomer = style.brandPartyId !== null && style.brandPartyId === source.brandPartyId
  // The source is one customer's own, and the copy is not for that customer.
  const fromOther = source.brandPartyId !== null && !sameCustomer
  const problems: Issue[] = [...(reach.length > 0 ? reach : await brandProblems(tx, style.brandPartyId, companyId, { ownCustomer: sameCustomer || options.ownCustomer === true })), ...(await templateProblems(tx, style.measurementTemplateId, style, companyId))]
  if (problems.length > 0) throw invalid(problems)

  // B-W2b-221 (PRD-008): the copy keeps its source's product type while that type is active (an archived one is not newly given).
  const sourceTypeId = (await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { productTypeProfileId: true } })).productTypeProfileId
  const keptType = options.kind ? { id: options.kind.id } : sourceTypeId === null ? null : await tx.productTypeProfile.findFirst({ where: { id: sourceTypeId, status: 'ACTIVE', productType: style.productType }, select: { id: true } })
  const notes: CopyNote[] = []
  if (range.dropped.length > 0) notes.push(leftOutNote('SIZES_ARCHIVED', { sizes: range.dropped }))
  const id = newId()
  const createdById = context.audience === 'office' ? context.actorId : null
  const stamp = { createdAt: now, updatedAt: now, createdById }
  // W2b (B-W2b-25): the copy names its source and the revision its parts came from (the database sets them once).
  await tx.style.create({
    data: { ...(columnsOf(style) as Prisma.StyleUncheckedCreateInput), id, companyId, garmentTracking: source.garmentTracking, copiedFromStyleId: styleId, copiedFromRevisionId: revision?.id ?? null, productTypeProfileId: keptType?.id ?? null, ...stamp },
    select: { id: true },
  })
  tools.emit({ type: 'style.created', subject: id, companyId, payload: { styleId: id, code: style.code } })

  // The ACTIVE colourways, each under a new id (the BOM's colourway lines and cells follow them). s2-lines-tabs (the brand wall, D7): a
  // colour made for one customer comes along only in that customer's own copy; its pictures and material lines stay behind with it.
  const colourways = options.colours === false ? [] : (await tx.colourway.findMany({ where: { styleId, OR: [{ brandPartyId: null }, ...(style.brandPartyId ? [{ brandPartyId: style.brandPartyId }] : [])] }, select: COLOURWAY_COLUMNS, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })).filter((entry) => entry.status === 'ACTIVE')
  const archived = await tx.colourway.count({ where: { styleId, status: 'ARCHIVED' } })
  if (archived > 0) notes.push(leftOutNote('COLOURWAYS_ARCHIVED', { count: archived }))
  const ofCustomers = await tx.colourway.count({ where: { styleId, status: 'ACTIVE', brandPartyId: { not: null }, ...(style.brandPartyId ? { NOT: { brandPartyId: style.brandPartyId } } : {}) } })
  if (ofCustomers > 0) notes.push(leftOutNote('COLOURWAYS_CUSTOMER', { count: ofCustomers }))
  const colourwayMap = new Map<string, string>()
  const copiedColourways = []
  for (const [index, colourway] of colourways.entries()) {
    const keepColour = colourway.colourId !== null && (await colourProblems(tx, colourway.colourId, companyId, `colourways/${index}/colourId`)).length === 0
    if (colourway.colourId !== null && !keepColour) notes.push(leftOutNote('COLOUR_LEFT_OUT', { colourway: colourway.code }))
    const copyId = newId()
    colourwayMap.set(colourway.id, copyId)
    copiedColourways.push({ id: copyId, styleId: id, code: colourway.code, name: colourway.name, colourId: keepColour ? colourway.colourId : null, description: colourway.description, ...stamp })
  }
  if (copiedColourways.length > 0) await tx.colourway.createMany({ data: copiedColourways })

  let revisionRow: Prisma.StyleRevisionGetPayload<{ select: typeof REVISION_COLUMNS }> | null = null
  let bomLines = 0
  let routingSteps = 0
  let pieces: PartsCopied['pieces'] = null
  const label = parts.includes('LABELS')
  if (needsRevision(parts)) {
    const revisionId = newId()
    revisionRow = await tx.styleRevision.create({
      data: {
        id: revisionId,
        styleId: id,
        revision: 1,
        status: 'DRAFT',
        changeNote: copyNote(fromOther ? { code: 'another product' } : source, fromOther ? null : revision, body.changeNote),
        plannedHideYieldPct: parts.includes('BOM') ? (revision?.plannedHideYieldPct ?? null) : null,
        labelTemplateId: label ? (revision?.labelTemplateId ?? null) : null,
        ...stamp,
      },
      select: REVISION_COLUMNS,
    })
    tools.emit({ type: 'style.revision_created', subject: id, companyId, payload: { styleId: id, code: style.code, revisionId, revision: 1 } })
    ;({ bomLines, routingSteps, pieces } = await copyPartsInCommand(tools, { sourceStyleId: styleId, revision, parts, target: { styleId: id, revisionId, companyId }, colourwayMap, sizes: range.sizes, notes, stamp }))
  }

  let skus = 0
  if (body.generateSkus) {
    const rows = await tx.colourway.findMany({ where: { styleId: id }, select: COLOURWAY_COLUMNS, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })
    const target = { id, code: style.code, companyId }
    const applied = await applyMatrixPlan(tools, target, generatePlan(style.code, offerOf(style.sizes, rows), []))
    skus = applied.created.length
    emitSkus(tools, target, applied)
  }

  const from = { styleId, code: source.code, revisionId: revision?.id ?? null, revision: revision?.revision ?? null }
  // What is written down is read by who sees the copy: another customer's product has no name there, and the copy none in that one's history.
  const written = fromOther ? { styleId, revisionId: from.revisionId } : from
  const copied = { from, parts, colourways: copiedColourways.length, bomLines, routingSteps, label, skus }
  tools.audit({
    recordType: 'Style',
    recordId: id,
    companyId,
    after: { ...style, status: 'DRAFT', garmentTracking: source.garmentTracking, colourways: copiedColourways.map((entry) => ({ code: entry.code, name: entry.name, colourId: entry.colourId, description: entry.description })), copiedFrom: written, parts },
  })
  tools.audit({ recordType: 'Style', recordId: styleId, companyId, after: { copiedTo: { styleId: id, ...(style.brandPartyId !== null && style.brandPartyId !== source.brandPartyId ? {} : { code: style.code }), parts } } })
  if (revisionRow) {
    tools.audit({ recordType: 'StyleRevision', recordId: revisionRow.id, companyId, after: { styleId: id, revision: 1, status: 'DRAFT', changeNote: revisionRow.changeNote, copiedFrom: written, lines: bomLines, routingSteps, ...(pieces ? { pieces } : {}), labelTemplateId: revisionRow.labelTemplateId } })
  }
  tools.emit({ type: 'style.duplicated', subject: id, companyId, payload: { styleId: id, code: style.code, sourceStyleId: styleId, sourceCode: source.code, sourceRevisionId: from.revisionId, parts } })
  return { style: await styleViewInTx(tools, id), revision: revisionRow ? revisionViewOf(revisionRow) : null, copied, notes: notes.map(copyNoteWords), noteCodes: notes.map((note) => ({ ...note, sizes: [...note.sizes] })) }
}

/** What the parts of a source revision put into a draft revision. */
export interface PartsCopied {
  readonly bomLines: number
  readonly routingSteps: number
  /** The pattern pieces that came with the BOM (what was left out or cleared goes in the revision's audit row). */
  readonly pieces: Awaited<ReturnType<typeof copyPiecesInCommand>> | null
}

/**
 * The BOM and the routing of a revision, copied into a DRAFT revision that has neither: a copy's new one (duplicateInCommand), or the one of a
 * draft product that an order made (../new-product/fill.ts). `colourwayMap`: the source's colourway → the draft's; `sizes`: the draft's range (a
 * quantity of a size outside it is left out). What is left out is added to `notes`.
 */
export async function copyPartsInCommand(
  tools: CommandTools,
  input: {
    readonly sourceStyleId: string
    readonly revision: Pick<SourceRevision, 'id'> | null
    readonly parts: readonly CopyablePart[]
    readonly target: { readonly styleId: string; readonly revisionId: string; readonly companyId: string | null }
    readonly colourwayMap: ReadonlyMap<string, string>
    readonly sizes: readonly string[]
    readonly notes: CopyNote[]
    readonly stamp: { readonly createdAt: Date; readonly updatedAt: Date; readonly createdById: string | null }
  },
): Promise<PartsCopied> {
  const { tx } = tools
  const { sourceStyleId, revision, parts, colourwayMap, notes, stamp } = input
  const { styleId: id, revisionId, companyId } = input.target
  let bomLines = 0
  let routingSteps = 0
  let pieces: PartsCopied['pieces'] = null
  // B-W2b-223: the source's active option offers first: the routing's steps and the BOM's lines name their values.
  const offers = (parts.includes('ROUTING') || parts.includes('BOM')) && revision ? await copyOffersInCommand(tools, sourceStyleId, id) : 0
  if (offers > 0) tools.audit({ recordType: 'Style', recordId: id, companyId, after: { optionOffersCopied: offers } })
  // B-W2b-88: the routing BEFORE the BOM: a line names its step by place (BomLine.routingSeq's key).
  if (parts.includes('ROUTING') && revision) {
    const steps = copyRoutingSteps(await readSteps(tx, revision.id), await readSubcontracts(tx, revision.id), newId)
    routingSteps = steps.length
    await insertSteps(
      tools,
      { styleId: id, revisionId },
      steps.map((entry) => entry.step),
      new Map(steps.flatMap((entry) => (entry.subcontract ? [[entry.step.id, entry.subcontract] as const] : []))),
    )
  }
  if (parts.includes('BOM') && revision) {
    const sourceLines = await readLines(tx, revision.id)
    const copied = copyBomLines(sourceLines, colourwayMap, input.sizes, newId)
    if (copied.dropped > 0) notes.push(leftOutNote('BOM_LINES_LEFT_OUT', { count: copied.dropped }))
    const lines = copied.lines
    bomLines = lines.length
    if (lines.length > 0) {
      await tx.bomLine.createMany({
        data: lines.map((line) => ({
          id: line.id,
          styleId: id,
          revisionId,
          seq: line.seq,
          itemId: line.itemId,
          placement: line.placement,
          qty: line.qty,
          uom: line.uom,
          wastagePct: line.wastagePct,
          sizeDependent: line.sizeDependent,
          colourDependent: line.colourDependent,
          itemColourId: line.itemColourId,
          colourwayId: line.colourwayId,
          supplierId: line.supplierId,
          note: line.note,
          // B-W2b-88: the step that uses it, by place (the copied routing keeps every place); none without the routing.
          routingSeq: parts.includes('ROUTING') ? (line.routingSeq ?? null) : null,
          ...stamp,
        })),
      })
      const sizes = lines.flatMap((line) => line.sizes.map((row) => ({ id: newId(), revisionId, bomLineId: line.id, size: row.size, qty: row.qty, ...stamp })))
      if (sizes.length > 0) await tx.bomLineSize.createMany({ data: sizes })
      const cells = lines.flatMap((line) => line.colours.map((cell) => ({ id: newId(), styleId: id, revisionId, bomLineId: line.id, itemId: line.itemId, colourwayId: cell.colourwayId, itemColourId: cell.itemColourId, ...stamp })))
      if (cells.length > 0) await tx.bomLineColour.createMany({ data: cells })
    }
    // B-W2b-223: the lines' structure, alternates and the output, AFTER the lines (said in their own audit row).
    const structure = await copyStructureInCommand(tools, { revisionId: revision.id }, { styleId: id, revisionId }, lineMapBySeq(sourceLines, lines))
    if (!emptyCopy(structure)) tools.audit({ recordType: 'StyleRevision', recordId: revisionId, companyId, after: { styleId: id, structure } })
    // B-W2b-95: the pieces AFTER the lines they name (a line left out leaves its pieces without a line); the copy's range.
    const copyRange = (await tx.style.findUniqueOrThrow({ where: { id }, select: { sizes: true } })).sizes
    pieces = await copyPiecesInCommand(tools, { revisionId: revision.id }, { styleId: id, revisionId }, lineMapBySeq(sourceLines, lines), copyRange)
  }
  return { bomLines, routingSteps, pieces }
}
