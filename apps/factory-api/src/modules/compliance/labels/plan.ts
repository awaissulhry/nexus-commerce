import type { Prisma } from '@nexus/factory-db'
import { LABELS_VIEW } from '@nexus/factory-domain/compliance/labels/permissions'
import { activationProblems, hasWholeRange } from '@nexus/factory-domain/compliance/labels/render'
import { compositionOf, DEFAULT_LAYOUT, hundredthsOf, type CompositionPart } from '@nexus/factory-domain/compliance/labels/rules'
import { STANDARD_LABEL_HEIGHTS, standardLanguages, standardSize, type StandardLanguages } from '@nexus/factory-domain/compliance/labels/standard'
import { computeComposition, type Component, type LacksOnMaterial } from '@nexus/factory-domain/compliance/textile-rules/composition'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { DOCUMENT_KINDS, documentStatus, type DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import { personOf } from '@nexus/factory-domain/product/commerce-import/size-lists'
import type { BodyMeasures } from '@nexus/factory-domain/product/sizes/rules'
import { usualMeasuresOf, waitsForALook } from '@nexus/factory-domain/product/sizes/usual'
import { printerTooSmall, type LabelWhy } from '@nexus/factory-domain/production/serials/rules'
import { OPEN_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { chosenRevision, readDocuments, readMaker, REVISION_SELECT, styleCompliance } from '../../product/compliance/read'
import { stockHolds } from '../../production/serials/facts'
import { readLabelPrinters } from '../../production/serials/store'
import { printersCanBeAdded } from '../../../platform/print/service'
import { labelMeasuresOf } from '../certificates/gate'
import { countryOf } from '../gates/facts'
import { fibresLacking, revisionLines } from '../textile-rules/facts'
import { ownLabelOf } from './own-label'
import { assertMayManage, factsOf, labelStyleOf, officeOf, readVisibleStyle, TEMPLATE_SELECT, type Reader, type StyleRow, type TemplateRow, labelDay } from './store'
import { usualNumberOf } from './usual-number'

/**
 * GET /compliance/labels/standard — what "Make the standard label" makes and what its print will ask, said BEFORE the press and all at
 * once: the languages it prints and why these; what the label itself cannot go without (`missing`); and what the print, the check and the
 * release of its garments ask beside it (`asks`), so that nobody solves one thing and then meets the next:
 *
 *   MEASURES            sizes that do not say which body they are for (`usual`: the usual ones can be written into the list in one press)
 *   MEASURES_TO_CHECK   sizes that still say the usual ones for men: no label prints before somebody of the maker says that they are right
 *   PAPER               the declaration or the leaflet is not on file in a language the label prints
 *   FIBRES              textile parts whose materials name no fibres: the label prints without them only after somebody said so with a reason
 *   CERTIFICATE         no certificate covers every colour and size
 *   NO_PRINTER          the site that makes the garments has no label printer; PRINTER_TOO_SMALL: it has one with smaller labels
 *
 * And the other products of the order that have no label: the same press makes theirs.
 */

export interface LabelQuestion {
  readonly styleId: string
  /** The company the work is made for: the maker of a product that names no company and no brand. */
  readonly companyId?: string | undefined
  /** The sales order whose garments wait for the label: where they go, and its other products. */
  readonly orderId?: string | undefined
}

export type LabelAsk =
  | { readonly kind: 'MEASURES'; readonly scaleId: string; readonly sizes: string[]; readonly usual: boolean }
  | { readonly kind: 'MEASURES_TO_CHECK'; readonly scaleId: string; readonly sizes: string[] }
  | { readonly kind: 'PAPER'; readonly paper: DocumentKind; readonly languages: string[] }
  | { readonly kind: 'FIBRES'; readonly parts: Component[]; readonly materials: Omit<LacksOnMaterial, 'key'>[] }
  | { readonly kind: 'CERTIFICATE' }
  | { readonly kind: 'NO_PRINTER'; readonly siteId: string; readonly site: string }
  | { readonly kind: 'PRINTER_TOO_SMALL'; readonly siteId: string; readonly site: string; readonly printer: NonNullable<LabelWhy['printer']>; readonly label: { readonly widthMm: string; readonly heightMm: string } }

/**
 * The versions the garments are made to, whose materials the label names: those the open work of this product stands on, else the released
 * one, else the newest. Never a version somebody only started to write while another one is made.
 */
async function madeTo(client: Reader, styleId: string): Promise<string[]> {
  const work = await client.workOrder.findMany({ where: { styleId, status: { in: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'] }, styleRevisionId: { not: null } }, select: { styleRevisionId: true }, distinct: ['styleRevisionId'], orderBy: { styleRevisionId: 'asc' } })
  const inWork = work.flatMap((row) => row.styleRevisionId ?? [])
  if (inWork.length > 0) return inWork
  const chosen = chosenRevision(await client.styleRevision.findMany({ where: { styleId }, select: REVISION_SELECT, orderBy: { revision: 'asc' } }), undefined)
  return chosen ? [chosen.id] : []
}

/** The path of a label whose fibres are not the same in every colour (or in two versions that are made now): one label cannot say them. */
export const COLOURS_DIFFER = 'composition/colours'

/**
 * The fibres of each part that can be told from the materials, and whether the garment has parts of animal origin beside fabric.
 * `coloursDiffer`: another colour is made of something else, so no label made from one of them is true for the other.
 */
async function compositionOfStyle(client: Reader, styleId: string): Promise<{ readonly composition: CompositionPart[]; readonly animalOriginPhrase: boolean; readonly coloursDiffer: boolean }> {
  const colourways: Awaited<ReturnType<typeof revisionLines>>['colourways'][number][] = []
  for (const revisionId of await madeTo(client, styleId)) colourways.push(...(await revisionLines(client, { styleId, revisionId, size: null })).colourways)
  const said = colourways.map(({ lines }) => {
    const computed = computeComposition(lines)
    const composition = computed.parts.flatMap((part) => (part.fibres && part.fibres.length > 0 ? [{ part: part.part, fibres: part.fibres.map(({ fibre, percent }) => ({ fibre, percent })) }] : []))
    return { composition, animalOriginPhrase: composition.length > 0 && computed.animalParts.length > 0 }
  })
  const first = said[0] ?? { composition: [], animalOriginPhrase: false }
  return { ...first, coloursDiffer: said.some((one) => JSON.stringify(one) !== JSON.stringify(first)) }
}

/** The label's content from the product's own facts. A product of the whole factory names no company: the maker is the one the work is for. */
export async function standardContent(client: Reader, style: StyleRow, companyId: string | null, languages: readonly string[]) {
  const owner = style.companyId ?? companyId
  const maker = await readMaker(client, { brandPartyId: style.brandPartyId, companyId: owner }, null)
  const { coloursDiffer, ...composition } = await compositionOfStyle(client, style.id)
  const content = {
    name: `${style.name} garment label`.slice(0, 120),
    languages: [...languages],
    makerPartyId: maker?.makerPartyId ?? null,
    makerName: maker?.makerName ?? '',
    makerAddress: maker?.makerAddress ?? '',
    ...composition,
    care: [],
    layout: DEFAULT_LAYOUT as unknown as Prisma.InputJsonValue,
  }
  const facts = { id: style.id, code: style.code, revision: 1, status: 'DRAFT' as const, styleId: style.id, companyId: style.companyId, storedProblems: [], importerName: null, importerAddress: null, ...content, layout: DEFAULT_LAYOUT }
  const labelStyle = labelStyleOf(style, await usualNumberOf(client, style, owner))
  const day = await labelDay(client, owner)
  const size = standardSize((tried) => activationProblems({ ...facts, ...tried }, labelStyle, day))
  return { content: { ...content, ...size }, coloursDiffer, problems: activationProblems({ ...facts, ...size }, labelStyle, day) }
}

/**
 * The next version of a label the product has already: its own content, and its own height or a taller one where each language needs the room.
 * `problems`: what keeps it from being taken into use, asked before the press.
 */
export async function nextVersion(client: Reader, style: StyleRow, own: TemplateRow, companyId: string | null) {
  const owner = own.companyId ?? style.companyId ?? companyId
  const facts = { ...factsOf(own), status: 'DRAFT' as const }
  const labelStyle = labelStyleOf(style, await usualNumberOf(client, style, owner))
  const day = await labelDay(client, owner)
  const height = own.heightMm.toFixed(2)
  const asked = (heightMm: string) => activationProblems({ ...facts, heightMm }, labelStyle, day)
  const short = (heightMm: string) => asked(heightMm).some(({ path }) => path === 'heightMm')
  const heightMm = short(height) ? (STANDARD_LABEL_HEIGHTS.find((taller) => Number(taller) > Number(height) && !short(taller)) ?? height) : height
  return { widthMm: own.widthMm.toFixed(2), heightMm, problems: asked(heightMm) }
}

/** The languages the declaration and the leaflet of this revision are on file in: those of both, else those of one. */
async function paperLanguages(client: Reader, styleId: string, revision: number | null): Promise<string[]> {
  if (revision === null) return []
  const { facts } = await readDocuments(client, styleId)
  const [declaration, leaflet] = DOCUMENT_KINDS.map((kind) => {
    const spoken = [...new Set(facts.filter((document) => document.kind === kind).map((document) => document.language))].sort()
    return spoken.filter((language) => documentStatus(kind, language, revision, facts).state === 'CURRENT')
  }) as [string[], string[]]
  const both = declaration.filter((language) => leaflet.includes(language))
  return both.length > 0 ? both : [...new Set([...declaration, ...leaflet])].sort()
}

/** Where the garments go: the order's address, or those of every open order of the product this person reaches. */
async function destinationsOf(client: Reader, context: OfficeContext, styleId: string, orderId: string | undefined) {
  const reach = scopeWhere(actorOf(context), LABELS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput
  const lines = await client.salesOrderLine.findMany({
    where: { styleId, takenOut: false, closedShortAt: null, order: { AND: [reach, orderId ? { id: orderId } : { status: { in: [...OPEN_STATUSES] } }] } },
    select: { partyId: true, shipTo: true, order: { select: { shipTo: true } } },
    orderBy: { id: 'desc' },
    take: 200,
  })
  const parties = await client.party.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.partyId))] } }, select: { id: true, language: true } })
  const language = new Map(parties.map((party) => [party.id, party.language]))
  return lines.map((line) => ({ country: countryOf(line.shipTo) ?? countryOf(line.order.shipTo), language: language.get(line.partyId) ?? null }))
}

/** The product's garment label that its garments use now; null: this press makes one. */
export async function labelInUse(client: Reader, styleId: string) {
  const released = await client.styleRevision.findFirst({ where: { styleId, status: 'RELEASED', labelTemplateId: null, releasedAt: { not: null } }, orderBy: { revision: 'desc' }, select: { releasedAt: true } })
  const own = await client.labelTemplate.findFirst({ where: { styleId, status: 'ACTIVE', kind: 'PPE_GARMENT' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: TEMPLATE_SELECT })
  return { own, inUse: own && (!released || own.createdAt > released.releasedAt!) ? own : null }
}

/** The other products of the order whose garments have no label to print. */
async function othersOf(client: Reader, context: OfficeContext, question: LabelQuestion) {
  if (!question.orderId) return []
  const reach = scopeWhere(actorOf(context), LABELS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput
  const lines = await client.salesOrderLine.findMany({ where: { orderId: question.orderId, takenOut: false, closedShortAt: null, styleId: { not: question.styleId }, order: reach }, select: { styleId: true }, distinct: ['styleId'], take: 60 })
  const styles = await client.style.findMany({ where: { id: { in: lines.map((line) => line.styleId) }, status: { not: 'ARCHIVED' } }, select: { id: true, code: true, name: true, companyId: true, brandPartyId: true }, orderBy: { code: 'asc' } })
  const out: { styleId: string; code: string; name: string }[] = []
  for (const style of styles) {
    if (!can(actorOf(context), LABELS_VIEW, { companyId: style.companyId }) || !can(actorOf(context), LABELS_VIEW, { partyId: style.brandPartyId })) continue
    const revision = chosenRevision(await client.styleRevision.findMany({ where: { styleId: style.id }, select: REVISION_SELECT, orderBy: { revision: 'asc' } }), undefined)
    if (revision && !revision.labelTemplateId && !(await ownLabelOf(client, style.id, revision.id))) out.push({ styleId: style.id, code: style.code, name: style.name })
  }
  return out
}

async function measureAsks(client: Reader, style: StyleRow): Promise<LabelAsk[]> {
  const scale = await client.sizeScale.findUnique({ where: { id: style.sizeScaleId }, select: { id: true, name: true, usualMeasures: true } })
  const sizes = await client.size.findMany({ where: { scaleId: style.sizeScaleId, code: { in: style.sizes } }, select: { code: true, bodyMeasures: true }, orderBy: { seq: 'asc' } })
  const bare = sizes.filter((size) => !hasWholeRange(labelMeasuresOf(size.bodyMeasures)))
  const waiting = sizes.filter((size) => waitsForALook({ usualMeasures: scale?.usualMeasures ?? false }, { code: size.code, bodyMeasures: labelMeasuresOf(size.bodyMeasures) as BodyMeasures | null }))
  if (bare.length > 0) return [{ kind: 'MEASURES', scaleId: style.sizeScaleId, sizes: bare.map((size) => size.code), usual: ['', 'MAN'].includes(personOf(scale?.name ?? '')) && bare.every((size) => size.bodyMeasures === null && usualMeasuresOf(size.code) !== null) }]
  return waiting.length > 0 ? [{ kind: 'MEASURES_TO_CHECK', scaleId: style.sizeScaleId, sizes: waiting.map((size) => size.code) }] : []
}

/** The label printers of the sites that make the product (its work, else the plants of the company), against the label's size. */
async function printerAsks(client: Reader, style: StyleRow, question: LabelQuestion, label: { readonly widthMm: string; readonly heightMm: string }): Promise<LabelAsk[]> {
  const work = await client.workOrder.findMany({
    where: { styleId: style.id, status: { in: ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'COMPLETED'] }, ...(question.orderId ? { sizes: { some: { salesOrderLine: { orderId: question.orderId } } } } : {}) },
    select: { siteId: true },
    distinct: ['siteId'],
    take: 5,
  })
  const companyId = style.companyId ?? question.companyId ?? null
  const sites = await client.site.findMany({ where: work.length > 0 ? { id: { in: work.map((row) => row.siteId) } } : { kind: 'PLANT', status: 'ACTIVE', ...(companyId ? { companyId } : {}) }, select: { id: true, name: true }, orderBy: { code: 'asc' }, take: 5 })
  const size = { width: hundredthsOf(label.widthMm)!, height: hundredthsOf(label.heightMm)! }
  const asks: LabelAsk[] = []
  for (const site of sites) {
    const printers = await readLabelPrinters(client, site.id)
    // Where no printer can be added, every label is a PDF: nobody is sent to look for a printer.
    if (printers.some((printer) => stockHolds(printer, size)) || (printers.length === 0 && !printersCanBeAdded())) continue
    const why = printers.length > 0 ? printerTooSmall(printers, label).why : undefined
    asks.push(why?.printer && why.label ? { kind: 'PRINTER_TOO_SMALL', siteId: site.id, site: site.name, printer: { ...why.printer }, label: { ...why.label } } : { kind: 'NO_PRINTER', siteId: site.id, site: site.name })
  }
  return asks
}

export async function planStandardLabel(caller: CommandCaller, question: LabelQuestion) {
  const context = officeOf(caller)
  const read = await caller.withClient(async (client) => {
    const style = await readVisibleStyle(client, context, question.styleId)
    assertMayManage(context, style.companyId)
    const revision = chosenRevision(await client.styleRevision.findMany({ where: { styleId: style.id }, select: REVISION_SELECT, orderBy: { revision: 'asc' } }), undefined)
    const { own, inUse } = await labelInUse(client, style.id)
    const companyId = style.companyId ?? question.companyId ?? null
    const company = companyId ? await client.company.findUnique({ where: { id: companyId }, select: { country: true } }) : null
    const plan: StandardLanguages = standardLanguages({ papers: await paperLanguages(client, style.id, revision?.revision ?? null), destinations: await destinationsOf(client, context, style.id, question.orderId), companyCountry: company?.country ?? null })
    // A label somebody typed keeps its languages, also in its next revision.
    const languages = [...(own?.languages ?? plan.languages)]
    const isPpe = style.ppeCategory !== 'NOT_PPE'
    const asks: LabelAsk[] = []
    if (isPpe) {
      asks.push(...(await measureAsks(client, style)))
      const { facts } = await readDocuments(client, style.id)
      for (const paper of DOCUMENT_KINDS) {
        const open = languages.filter((language) => documentStatus(paper, language, revision?.revision ?? null, facts).state !== 'CURRENT')
        if (open.length > 0) asks.push({ kind: 'PAPER', paper, languages: open })
      }
    }
    const fibres = await fibresLacking(client, { styleId: style.id, revisionIds: await madeTo(client, style.id) }, inUse ? compositionOf(inUse.composition).composition : [])
    if (fibres) asks.push({ kind: 'FIBRES', ...fibres })
    const fromFacts = own ? null : await standardContent(client, style, question.companyId ?? null, languages)
    const next = own && !inUse ? await nextVersion(client, style, own, question.companyId ?? null) : null
    asks.push(...(await printerAsks(client, style, question, inUse ? { widthMm: inUse.widthMm.toFixed(2), heightMm: inUse.heightMm.toFixed(2) } : (next ?? fromFacts!.content))))
    let missing: string[] = []
    let maker: { readonly kind: 'COMPANY' | 'PARTY'; readonly id: string } | null = null
    if (next) missing = next.problems.map((problem) => problem.path)
    if (fromFacts) missing = [...(fromFacts.coloursDiffer ? [COLOURS_DIFFER] : []), ...fromFacts.problems.map((problem) => problem.path)]
    if (missing.some((path) => path === 'makerName' || path === 'makerAddress')) maker = style.brandPartyId ? { kind: 'PARTY', id: style.brandPartyId } : companyId ? { kind: 'COMPANY', id: companyId } : null
    return { style, inUse, plan, languages, asks, missing, maker, others: await othersOf(client, context, question) }
  })
  // One question of the compliance step, asked as its reader reads it; only whether a certificate is missing goes on.
  const { blockers } = await styleCompliance(caller, read.style.id, {})
  if (blockers.some((blocker) => blocker.code === 'CERTIFICATE')) read.asks.push({ kind: 'CERTIFICATE' })
  return {
    label: read.inUse ? { id: read.inUse.id, code: read.inUse.code, revision: read.inUse.revision } : null,
    languages: { print: read.languages, from: read.plan.from, added: read.plan.added.map((one) => ({ ...one })), law: read.plan.law.filter((one) => !read.languages.includes(one.language)).map((one) => ({ ...one })) },
    missing: read.missing,
    maker: read.maker,
    asks: read.asks,
    others: read.others,
  }
}
export type StandardLabelPlan = Awaited<ReturnType<typeof planStandardLabel>>
/** What the press answers of it: the label is made, so its maker lacks nothing. */
export type StandardLabelSaid = Omit<StandardLabelPlan, 'maker'>
