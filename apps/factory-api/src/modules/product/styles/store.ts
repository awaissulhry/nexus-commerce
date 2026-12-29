import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { saidOf, inWords, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { CUSTOMER_ROLES } from '@nexus/factory-domain/parties/rules'
import { can, reachesEveryParty, scopeWhere, type Actor, type Permission, type ScopeColumns, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { LocalisedNames } from '@nexus/factory-domain/product/materials/rules'
import { scaleOrder, type BodyMeasures, type MasterStatus } from '@nexus/factory-domain/product/sizes/rules'
import type { ColourwayView, MatrixView, RevisionView, SkuView, StyleView } from '@nexus/factory-domain/product/styles/contracts'
import { isOffered, missingCells, type MatrixOffer } from '@nexus/factory-domain/product/styles/matrix'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { revisionState, type RevisionSummary } from '@nexus/factory-domain/product/styles/revisions'
import { garmentTracking, styleWarnings, type StyleFields } from '@nexus/factory-domain/product/styles/rules'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { contextOf, mayWrite } from '../materials/store'
import { routeSummaryOf } from './route-summary' // owb-pd1 1.2: "How it is made"

/**
 * The style library's rows (factory-db `Style`, `Colourway`, `Variant`, `StyleRevision`, and the `SizeScale` and `Size`
 * they pick from): the columns every read names, how a row becomes the domain's StyleFields and the contracts' views,
 * who may see and write which style, and the row locks the writes take.
 *
 * Lock order, so two writes never wait on each other in a circle: the style row first (`lockStyle`, or command()'s
 * record guard on the style), then its colourways, then its SKUs; a scale row before its sizes (`lockScale`), and a
 * style before its scale. A colourway, SKU or size change takes the parent's lock first and then compares and sets its
 * own version (`bumpVersion`), never command()'s record guard, which would lock the child first.
 */

export { contextOf }

// B-PR-10 (the brand wall; Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand"): a
// private-label style is its customer's (`brandPartyId`): a person limited to other customers neither lists nor finds it; a
// style of our own collection names no customer and stays everyone's (the column is nullable).
export const STYLE_SCOPE: ScopeColumns = { company: { field: 'companyId', nullable: true }, party: { field: 'brandPartyId', nullable: true } }
/** B-PR-10: a style's scope for can(): its company and its brand (none for our own collection). */
export const styleScope = (row: { readonly companyId: string | null; readonly brandPartyId: string | null }): ScopedRecord => ({ companyId: row.companyId, partyId: row.brandPartyId })
/** B-PR-10: the styles `permission` reaches by brand alone (our own collection and the brands its grants reach), for a relation filter. */
export const styleBrandWhere = (actor: Actor, permission: Permission): Prisma.StyleWhereInput => scopeWhere(actor, permission, { party: { field: 'brandPartyId', nullable: true } }) as Prisma.StyleWhereInput
// ── fix-pr-8 (the B-PR-10 sweep of every office route) ─────────────────────────────────────────────────────────────────────
/**
 * The rows of a model with an OPTIONAL `style` relation (a claim, a label template, a piece-rate table, a safety report) that
 * `permission` reaches: no style, or a style of our own collection or of a customer the person reaches. The production unit
 * is not filtered (`{}`).
 */
export function optionalStyleWall(actor: Actor, permission: Permission): Record<string, unknown> {
  const brand = styleBrandWhere(actor, permission)
  return Object.keys(brand).length === 0 ? {} : { OR: [{ styleId: null }, { style: { is: brand } }] }
}

/**
 * The items `permission` reaches by brand: a FINISHED item made for a SKU of a customer's private-label style is that
 * customer's; every other item (a material, our own collection's garment) is everyone's.
 */
export function itemBrandWhere(actor: Actor, permission: Permission): Prisma.ItemWhereInput {
  const brand = styleBrandWhere(actor, permission)
  return Object.keys(brand).length === 0 ? {} : { OR: [{ variantId: null }, { variant: { is: { colourway: { is: { style: { is: brand } } } } } }] }
}

/**
 * PR-1d (next round 2026-12-18, cross-brand records): the same wall for ONE record about a style (a service case, a repair): whether
 * `permission` reaches the style's brand — none (our own collection, or no style) is everyone's. The pages' lists use optionalStyleWall.
 */
export async function reachesStyleBrand(db: Pick<FactoryClient, 'style'>, actor: Actor, permission: Permission, styleId: string | null | undefined): Promise<boolean> {
  if (!styleId || !isUuid(styleId)) return true
  const style = await db.style.findUnique({ where: { id: styleId }, select: { brandPartyId: true } })
  return !style?.brandPartyId || can(actor, permission, { partyId: style.brandPartyId })
}

/**
 * FR-1 (review B1): the same wall over EVERY style a record names: the one typed or stored, and the one its serial or batch really
 * is (also when the garment's facts are hidden from the person). One of another customer's label the person does not reach stops it.
 */
export async function reachesStyleBrands(db: Pick<FactoryClient, 'style'>, actor: Actor, permission: Permission, styleIds: readonly (string | null | undefined)[]): Promise<boolean> {
  for (const styleId of new Set(styleIds)) if (!(await reachesStyleBrand(db, actor, permission, styleId))) return false
  return true
}
// ── end fix-pr-8 ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export const SCALE_SCOPE: ScopeColumns = { company: { field: 'companyId', nullable: true } }

const FIELD_COLUMNS = {
  code: true,
  name: true,
  nameI18n: true,
  description: true,
  productType: true,
  season: true,
  brandPartyId: true,
  sizeScaleId: true,
  sizes: true,
  baseSize: true,
  ppeCategory: true,
  protectionSaid: true,
  ppeStandard: true,
  ppeClass: true,
  mtmAllowed: true,
  measurementTemplateId: true,
  hsCode: true,
  originCountry: true,
  netMassKg: true,
  gender: true,
} as const satisfies Prisma.StyleSelect

/**
 * The style's own columns. Its brand, scale and template are read by `withRefs`, one query each: a select of several
 * relations makes Prisma send its queries at once on a transaction's one connection.
 */
export const STYLE_COLUMNS = {
  id: true,
  companyId: true,
  ...FIELD_COLUMNS,
  garmentTracking: true,
  copiedFromStyleId: true,
  copiedFromRevisionId: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
  _count: { select: { colourways: { where: { status: 'ACTIVE' } } } },
} as const satisfies Prisma.StyleSelect
type StyleBaseRow = Prisma.StyleGetPayload<{ select: typeof STYLE_COLUMNS }>

interface Ref {
  readonly id: string
  readonly code: string
  readonly name: string
}

/** A style row with its brand, size scale and measurement template, and (W2b) the style and revision it was copied from. */
export type StyleRowData = StyleBaseRow & {
  readonly brandParty: { readonly id: string; readonly code: string; readonly legalName: string; readonly tradeName: string | null } | null
  readonly sizeScale: Ref
  readonly measurementTemplate: Ref | null
  readonly copiedFrom: { readonly style: Ref & { readonly companyId: string | null; readonly brandPartyId: string | null }; readonly revision: { readonly id: string; readonly revision: number } | null } | null
}

/** The rows with their brand, scale, template and source (one query per kind, one after another). */
export async function withRefs(client: FactoryClient | CommandTx, rows: readonly StyleBaseRow[]): Promise<StyleRowData[]> {
  const ids = (pick: (row: StyleBaseRow) => string | null) => [...new Set(rows.map(pick).filter((id): id is string => id !== null))]
  const parties = await client.party.findMany({ where: { id: { in: ids((row) => row.brandPartyId) } }, select: { id: true, code: true, legalName: true, tradeName: true } })
  const scales = await client.sizeScale.findMany({ where: { id: { in: ids((row) => row.sizeScaleId) } }, select: { id: true, code: true, name: true } })
  const templates = await client.measurementTemplate.findMany({ where: { id: { in: ids((row) => row.measurementTemplateId) } }, select: { id: true, code: true, name: true } })
  // W2b (B-W2b-25): the sources of copies. A copy is of its source's company (B-W2a-09), but the source may be another customer's: who may
  // not see that one reads no name of it (seenBy).
  const sourceIds = ids((row) => row.copiedFromStyleId)
  const sources = sourceIds.length === 0 ? [] : await client.style.findMany({ where: { id: { in: sourceIds } }, select: { id: true, code: true, name: true, companyId: true, brandPartyId: true } })
  const revisionIds = ids((row) => row.copiedFromRevisionId)
  const sourceRevisions = revisionIds.length === 0 ? [] : await client.styleRevision.findMany({ where: { id: { in: revisionIds } }, select: { id: true, revision: true } })
  const byId = <Row extends { id: string }>(list: readonly Row[]) => new Map(list.map((entry) => [entry.id, entry]))
  const party = byId(parties)
  const scale = byId(scales)
  const template = byId(templates)
  const source = byId(sources)
  const sourceRevision = byId(sourceRevisions)
  return rows.map((row) => {
    const from = row.copiedFromStyleId === null ? undefined : source.get(row.copiedFromStyleId)
    const fromRevision = row.copiedFromRevisionId === null ? undefined : sourceRevision.get(row.copiedFromRevisionId)
    return {
      ...row,
      brandParty: row.brandPartyId === null ? null : (party.get(row.brandPartyId) ?? null),
      sizeScale: scale.get(row.sizeScaleId) ?? { id: row.sizeScaleId, code: '', name: '' },
      measurementTemplate: row.measurementTemplateId === null ? null : (template.get(row.measurementTemplateId) ?? null),
      copiedFrom: from ? { style: { ...from }, revision: fromRevision ? { ...fromRevision } : null } : null,
    }
  })
}

/** A product is one customer's own, and another one made like it is not for that customer: nothing written on that one names it. */
export const otherCustomers = (source: { readonly brandPartyId: string | null }, brandPartyId: string | null): boolean => source.brandPartyId !== null && source.brandPartyId !== brandPartyId
/** Whether the person reaches the product another one was made like. */
export const maySeeSource = (actor: Actor, source: { readonly companyId: string | null; readonly brandPartyId: string | null }): boolean => can(actor, PRODUCT_STYLES_VIEW, styleScope(source))
/** The style as this person reads it: another customer's product it was made like is no word of theirs. */
export const seenBy = (actor: Actor, row: StyleRowData): StyleRowData => (row.copiedFrom && !maySeeSource(actor, row.copiedFrom.style) ? { ...row, copiedFrom: null } : row)

/** One style row with its references, or null. */
export async function findStyleRow(client: FactoryClient | CommandTx, styleId: string): Promise<StyleRowData | null> {
  const row = await client.style.findUnique({ where: { id: styleId }, select: STYLE_COLUMNS })
  return row ? ((await withRefs(client, [row]))[0] ?? null) : null
}

export const COLOURWAY_COLUMNS = {
  id: true,
  styleId: true,
  code: true,
  name: true,
  colourId: true,
  description: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  colour: { select: { id: true, code: true, name: true, hex: true } },
} as const satisfies Prisma.ColourwaySelect
export type ColourwayRowData = Prisma.ColourwayGetPayload<{ select: typeof COLOURWAY_COLUMNS }>

export const VARIANT_COLUMNS = {
  id: true,
  styleId: true,
  colourwayId: true,
  size: true,
  sku: true,
  gtin: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.VariantSelect
export type VariantRowData = Prisma.VariantGetPayload<{ select: typeof VARIANT_COLUMNS }>

export const REVISION_COLUMNS = {
  id: true,
  styleId: true,
  revision: true,
  status: true,
  changeNote: true,
  labelTemplateId: true,
  releasedAt: true,
  releasedById: true,
  version: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
} as const satisfies Prisma.StyleRevisionSelect
export type RevisionRowData = Prisma.StyleRevisionGetPayload<{ select: typeof REVISION_COLUMNS }>

export const SIZE_COLUMNS = { id: true, scaleId: true, code: true, label: true, seq: true, bodyMeasures: true, fitCode: true, status: true, version: true } as const satisfies Prisma.SizeSelect
export type SizeRowData = Prisma.SizeGetPayload<{ select: typeof SIZE_COLUMNS }>

export const SCALE_COLUMNS = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  // B-W2b-224 (PRD-049): one dimension or two (size and fit).
  dimensions: true,
  usualMeasures: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
} as const satisfies Prisma.SizeScaleSelect
export type ScaleRowData = Prisma.SizeScaleGetPayload<{ select: typeof SCALE_COLUMNS }>

/** A style row as the domain's fields. */
export function fieldsOf(row: Prisma.StyleGetPayload<{ select: typeof FIELD_COLUMNS }>): StyleFields {
  return {
    code: row.code,
    name: row.name,
    nameI18n: (row.nameI18n as LocalisedNames | null) ?? null,
    description: row.description,
    productType: row.productType,
    season: row.season,
    brandPartyId: row.brandPartyId,
    sizeScaleId: row.sizeScaleId,
    sizes: [...row.sizes],
    baseSize: row.baseSize,
    ppeCategory: row.ppeCategory,
    protectionSaid: row.protectionSaid,
    ppeStandard: row.ppeStandard,
    ppeClass: row.ppeClass,
    mtmAllowed: row.mtmAllowed,
    measurementTemplateId: row.measurementTemplateId,
    hsCode: row.hsCode,
    originCountry: row.originCountry,
    netMassKg: row.netMassKg === null ? null : decimalText(row.netMassKg.toString()),
    gender: row.gender,
  }
}

/** A JSON column set to the database's NULL (factory-db exports Prisma's types, not its runtime DbNull). */
export async function clearStyleNames(tx: CommandTx, styleId: string): Promise<void> {
  await tx.$executeRaw`UPDATE "Style" SET "nameI18n" = NULL WHERE "id" = ${styleId}::uuid`
}
export async function clearBodyMeasures(tx: CommandTx, sizeId: string): Promise<void> {
  await tx.$executeRaw`UPDATE "Size" SET "bodyMeasures" = NULL WHERE "id" = ${sizeId}::uuid`
}

// ---- views --------------------------------------------------------------------------------------------------------------

const brandOf = (row: StyleRowData) => (row.brandParty ? { id: row.brandParty.id, code: row.brandParty.code, name: row.brandParty.tradeName ?? row.brandParty.legalName } : null)

/** What the list shows besides the row: the style's SKUs ON and its revisions. */
export interface RowFacts {
  readonly skuCount: number
  readonly revisions: readonly RevisionSummary[]
}

/** What a list row and the record share (the summary of SCR-040 and SCR-041); the list row adds `rowExtras` (./row-extras). */
export function styleSummaryView(row: StyleRowData, facts: RowFacts) {
  const state = revisionState(facts.revisions)
  const colourwayCount = row._count.colourways
  return {
    id: row.id,
    companyId: row.companyId,
    code: row.code,
    name: row.name,
    nameI18n: (row.nameI18n as LocalisedNames | null) ?? null,
    productType: row.productType,
    season: row.season,
    brand: brandOf(row),
    sizeScale: { ...row.sizeScale },
    sizes: [...row.sizes],
    baseSize: row.baseSize,
    ppeCategory: row.ppeCategory,
    protectionSaid: row.protectionSaid,
    ppeStandard: row.ppeStandard,
    ppeClass: row.ppeClass,
    mtmAllowed: row.mtmAllowed,
    hsCode: row.hsCode,
    originCountry: row.originCountry,
    netMassKg: row.netMassKg === null ? null : decimalText(row.netMassKg.toString()),
    gender: row.gender,
    status: row.status,
    version: row.version,
    updatedAt: toUtcIso(row.updatedAt),
    colourwayCount,
    skuCount: facts.skuCount,
    revisionState: state,
    releasedRevision: facts.revisions.find((entry) => entry.status === 'RELEASED')?.revision ?? null,
    draftRevision: facts.revisions.find((entry) => entry.status === 'DRAFT')?.revision ?? null,
    completeness: {
      colourways: colourwayCount > 0,
      sizeRange: row.sizes.length > 0,
      baseSize: row.baseSize !== null,
      skus: facts.skuCount > 0,
      releasedRevision: state === 'RELEASED',
    },
  } satisfies Omit<StyleView, StyleOnly>
}
/** The fields the record has and a list row has not. */
type StyleOnly = 'copiedFrom' | 'description' | 'measurementTemplate' | 'tracking' | 'garmentTracking' | 'range' | 'colourways' | 'matrix' | 'skus' | 'revisions' | 'warnings' | 'createdAt' | 'createdById' | 'routeSummary' | 'typeName'

/** Everything the style record shows besides the style row. */
export interface StyleParts {
  readonly scaleSizes: readonly SizeRowData[]
  readonly colourways: readonly ColourwayRowData[]
  readonly variants: readonly VariantRowData[]
  readonly revisions: readonly RevisionRowData[]
  /** Colourways something names (SKUs, BOM colours, order lines, coverage). */
  readonly colourwaysInUse: ReadonlySet<string>
  /** owb-pd1 1.2: "How it is made" — the departments of the current revision's route (./route-summary). */
  readonly routeSummary: StyleView['routeSummary']
  /** owr-s4-15b (C4): its product type profile's name; null or left out: none (the screens say the kind's word). */
  readonly typeName?: string | null
}

export const offerOf = (sizes: readonly string[], colourways: readonly Pick<ColourwayRowData, 'id' | 'code' | 'status'>[]): MatrixOffer => ({
  colourways: colourways.map((colourway) => ({ id: colourway.id, code: colourway.code, status: colourway.status })),
  sizes: [...sizes],
})

export function revisionViewOf(row: RevisionRowData): RevisionView {
  return {
    id: row.id,
    revision: row.revision,
    status: row.status,
    changeNote: row.changeNote,
    labelTemplateId: row.labelTemplateId,
    releasedAt: row.releasedAt ? toUtcIso(row.releasedAt) : null,
    releasedById: row.releasedById,
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    createdById: row.createdById,
    updatedAt: toUtcIso(row.updatedAt),
  }
}

/** The style record (SCR-041): identity, range, colourways, the colour x size grid, every SKU and the revisions. */
export function styleViewOf(row: StyleRowData, parts: StyleParts): StyleView {
  const fields = fieldsOf(row)
  const offer = offerOf(fields.sizes, parts.colourways)
  const sizeByCode = new Map(parts.scaleSizes.map((size) => [size.code, size]))
  const order = new Map(scaleOrder(parts.scaleSizes).map((code, index) => [code, index]))
  const colourwayOrder = new Map(parts.colourways.map((colourway, index) => [colourway.id, index]))
  const variantOf = new Map(parts.variants.map((variant) => [`${variant.colourwayId}\u0000${variant.size}`, variant]))
  const codeOf = new Map(parts.colourways.map((colourway) => [colourway.id, colourway.code]))
  const active = parts.variants.filter((variant) => variant.status === 'ACTIVE')

  const colourways: ColourwayView[] = parts.colourways.map((colourway) => ({
    id: colourway.id,
    code: colourway.code,
    name: colourway.name,
    colour: colourway.colour ? { ...colourway.colour } : null,
    description: colourway.description,
    status: colourway.status,
    version: colourway.version,
    offeredSizes: fields.sizes.filter((size) => variantOf.get(`${colourway.id}\u0000${size}`)?.status === 'ACTIVE'),
    inUse: parts.colourwaysInUse.has(colourway.id),
    createdAt: toUtcIso(colourway.createdAt),
    updatedAt: toUtcIso(colourway.updatedAt),
  }))

  const matrix: MatrixView = {
    sizes: fields.sizes.map((code) => ({ code, label: sizeByCode.get(code)?.label ?? code })),
    rows: parts.colourways.map((colourway) => ({
      colourwayId: colourway.id,
      code: colourway.code,
      name: colourway.name,
      status: colourway.status,
      cells: fields.sizes.map((size) => {
        const variant = variantOf.get(`${colourway.id}\u0000${size}`)
        return {
          size,
          offered: colourway.status === 'ACTIVE',
          sku: variant ? { id: variant.id, sku: variant.sku, gtin: variant.gtin, status: variant.status, version: variant.version } : null,
        }
      }),
    })),
    generated: parts.variants.length > 0,
    missing: missingCells(offer, parts.variants).length,
  }

  const skus: SkuView[] = [...parts.variants]
    .sort((a, b) => (colourwayOrder.get(a.colourwayId) ?? 0) - (colourwayOrder.get(b.colourwayId) ?? 0) || (order.get(a.size) ?? 0) - (order.get(b.size) ?? 0))
    .map((variant) => ({
      id: variant.id,
      colourwayId: variant.colourwayId,
      colourwayCode: codeOf.get(variant.colourwayId) ?? '',
      size: variant.size,
      sku: variant.sku,
      gtin: variant.gtin,
      status: variant.status,
      version: variant.version,
      offered: isOffered(offer, variant),
      createdAt: toUtcIso(variant.createdAt),
      updatedAt: toUtcIso(variant.updatedAt),
    }))

  const revisions = [...parts.revisions].sort((a, b) => b.revision - a.revision)
  return {
    ...styleSummaryView(row, { skuCount: active.length, revisions }),
    copiedFrom: row.copiedFrom
      ? { styleId: row.copiedFrom.style.id, code: row.copiedFrom.style.code, name: row.copiedFrom.style.name, revisionId: row.copiedFrom.revision?.id ?? null, revision: row.copiedFrom.revision?.revision ?? null }
      : null,
    description: row.description,
    measurementTemplate: row.measurementTemplate ? { ...row.measurementTemplate } : null,
    tracking: garmentTracking(fields),
    garmentTracking: row.garmentTracking,
    range: fields.sizes.map((code) => {
      const size = sizeByCode.get(code)
      return { code, label: size?.label ?? null, status: (size?.status ?? 'ARCHIVED') as MasterStatus, bodyMeasures: (size?.bodyMeasures as BodyMeasures | null | undefined) ?? null }
    }),
    colourways,
    matrix,
    skus,
    revisions: revisions.map(revisionViewOf),
    warnings: styleWarnings(fields, { activeColourways: parts.colourways.filter((colourway) => colourway.status === 'ACTIVE').length, missingCells: matrix.missing }),
    createdAt: toUtcIso(row.createdAt),
    createdById: row.createdById,
    routeSummary: parts.routeSummary.map((step) => ({ ...step })), // owb-pd1 1.2
    typeName: parts.typeName ?? null, // owr-s4-15b (C4)
  }
}

// ---- reads --------------------------------------------------------------------------------------------------------------

/** The colourways something names: SKUs, BOM lines and colour cells, quote and order lines, certificate coverage. */
export async function colourwaysInUse(client: FactoryClient | CommandTx, styleId: string): Promise<Set<string>> {
  // One after another: a transaction client runs one query at a time anyway.
  const variants = await client.variant.findMany({ where: { styleId }, select: { colourwayId: true }, distinct: ['colourwayId'] })
  const lines = await client.bomLine.findMany({ where: { styleId, colourwayId: { not: null } }, select: { colourwayId: true }, distinct: ['colourwayId'] })
  const cells = await client.bomLineColour.findMany({ where: { styleId }, select: { colourwayId: true }, distinct: ['colourwayId'] })
  const quoteLines = await client.quoteLine.findMany({ where: { styleId }, select: { colourwayId: true }, distinct: ['colourwayId'] })
  const orderLines = await client.salesOrderLine.findMany({ where: { styleId }, select: { colourwayId: true }, distinct: ['colourwayId'] })
  const coverage = await client.certificateCoverage.findMany({ where: { styleId }, select: { colourwayIds: true } })
  const used = new Set<string>()
  for (const row of [...variants, ...lines, ...cells, ...quoteLines, ...orderLines]) if (row.colourwayId) used.add(row.colourwayId)
  for (const row of coverage) for (const id of row.colourwayIds) used.add(id)
  return used
}

/** The style's parts, read with one client (a request's, or a command's transaction for its answer). `colours`: only these colourways, with their SKUs. */
export async function readParts(client: FactoryClient | CommandTx, row: Pick<StyleRowData, 'id' | 'sizeScaleId'>, colours?: Prisma.ColourwayWhereInput): Promise<StyleParts> {
  const scaleSizes = await client.size.findMany({ where: { scaleId: row.sizeScaleId }, select: SIZE_COLUMNS })
  const colourways = await client.colourway.findMany({ where: { ...colours, styleId: row.id }, select: COLOURWAY_COLUMNS, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })
  const variants = await client.variant.findMany({ where: { styleId: row.id, ...(colours ? { colourway: { is: colours } } : {}) }, select: VARIANT_COLUMNS })
  const revisions = await client.styleRevision.findMany({ where: { styleId: row.id }, select: REVISION_COLUMNS, orderBy: { revision: 'desc' } })
  const inUse = await colourwaysInUse(client, row.id)
  return { scaleSizes, colourways, variants, revisions, colourwaysInUse: inUse, routeSummary: await routeSummaryOf(client, row.id), typeName: await typeNameOf(client, row.id) }
}

/** owr-s4-15b (look C4): the style's product type profile's name (the list row's `typeName`, row-extras kindsOf); null: none. */
export async function typeNameOf(client: FactoryClient | CommandTx, styleId: string): Promise<string | null> {
  const style = await client.style.findUnique({ where: { id: styleId }, select: { productTypeProfileId: true } })
  if (!style?.productTypeProfileId) return null
  return (await client.productTypeProfile.findUnique({ where: { id: style.productTypeProfileId }, select: { name: true } }))?.name ?? null
}

/** The style as the caller may see it; another company's (outside the caller's grants) or another tenant's is not found. */
export async function readStyle(caller: CommandCaller, styleId: string): Promise<StyleRowData> {
  const context = contextOf(caller)
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  const row = await caller.withClient((client) => findStyleRow(client, styleId))
  if (!row || !can(actorOf(context), PRODUCT_STYLES_VIEW, styleScope(row))) throw new NotFoundError('Style not found.', 'Il modello non si trova.') // B-PR-10
  return seenBy(actorOf(context), row)
}

/** The style and its parts as the command left them (its answer), as the person who sent it reads it. */
export async function styleViewInTx({ tx, context }: Pick<CommandTools, 'tx' | 'context'>, styleId: string): Promise<StyleView> {
  const row = await findStyleRow(tx, styleId)
  if (!row) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  return styleViewOf(seenBy(actorOf(context), row), await readParts(tx, row))
}

/** The scale as the caller may see it. */
export async function readScale(caller: CommandCaller, scaleId: string): Promise<ScaleRowData> {
  const context = contextOf(caller)
  if (!isUuid(scaleId)) throw new NotFoundError('Size scale not found.', 'La scala taglie non si trova.')
  const row = await caller.withClient((client) => client.sizeScale.findUnique({ where: { id: scaleId }, select: SCALE_COLUMNS }))
  if (!row || !can(actorOf(context), PRODUCT_STYLES_VIEW, { companyId: row.companyId })) throw new NotFoundError('Size scale not found.', 'La scala taglie non si trova.')
  return row
}

// ---- who may write ------------------------------------------------------------------------------------------------------

export function assertMayWrite(context: RequestContext, permission: Permission, companyId: string | null, what: 'style' | 'size scale' = 'style'): void {
  if (!mayWrite(actorOf(context), permission, companyId)) {
    throw new ForbiddenError(companyId === null ? `A ${what} for every company is changed only by a role over every company.` : undefined, companyId === null ? 'Ciò che vale per tutte le società lo cambia solo chi lavora per tutte.' : undefined)
  }
}

// ---- locks and versions -------------------------------------------------------------------------------------------------

/** Locks the style row for the rest of the transaction (matrix changes wait for each other); answers its status. */
export async function lockStyle(tx: CommandTx, styleId: string): Promise<{ status: StyleRowData['status']; code: string; companyId: string | null }> {
  const rows = await tx.$queryRaw<{ status: StyleRowData['status']; code: string; companyId: string | null }[]>`
    SELECT "status"::text AS "status", "code", "companyId"::text AS "companyId" FROM "Style" WHERE "id" = ${styleId}::uuid FOR UPDATE`
  const row = rows[0]
  if (!row) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  return row
}

/** Locks the scale row: FOR UPDATE before its sizes change, FOR SHARE while a style picks sizes of it. */
export async function lockScale(tx: CommandTx, scaleId: string, mode: 'update' | 'share'): Promise<{ status: ScaleRowData['status']; code: string; companyId: string | null } | null> {
  const rows =
    mode === 'update'
      ? await tx.$queryRaw<{ status: ScaleRowData['status']; code: string; companyId: string | null }[]>`
          SELECT "status"::text AS "status", "code", "companyId"::text AS "companyId" FROM "SizeScale" WHERE "id" = ${scaleId}::uuid FOR UPDATE`
      : await tx.$queryRaw<{ status: ScaleRowData['status']; code: string; companyId: string | null }[]>`
          SELECT "status"::text AS "status", "code", "companyId"::text AS "companyId" FROM "SizeScale" WHERE "id" = ${scaleId}::uuid FOR SHARE`
  return rows[0] ?? null
}

type Versioned = 'colourway' | 'variant' | 'size'
const TYPE_NAME: Readonly<Record<Versioned, string>> = { colourway: 'Colourway', variant: 'Variant', size: 'Size' }

/** Compare-and-set of a child row's version, after its parent's lock (COL-078): a stale version is a 409. */
export async function bumpVersion(tx: CommandTx, model: Versioned, id: string, expected: number): Promise<number> {
  const where = { id, version: expected }
  const data = { version: expected + 1 }
  const { count } =
    model === 'colourway' ? await tx.colourway.updateMany({ where, data }) : model === 'variant' ? await tx.variant.updateMany({ where, data }) : await tx.size.updateMany({ where, data })
  if (count === 1) return expected + 1
  const current =
    model === 'colourway'
      ? await tx.colourway.findUnique({ where: { id }, select: { version: true } })
      : model === 'variant'
        ? await tx.variant.findUnique({ where: { id }, select: { version: true } })
        : await tx.size.findUnique({ where: { id }, select: { version: true } })
  if (!current) throw new NotFoundError(`${TYPE_NAME[model]} not found.`, 'Non si trova: rileggi la pagina.')
  throw new StaleVersionError(TYPE_NAME[model], id, current.version, expected)
}

// ---- checks against other records ---------------------------------------------------------------------------------------

const fits = (rowCompany: string | null, companyId: string | null): boolean => rowCompany === null || rowCompany === companyId

/** The style's scale: of the tenant, of the style's company or every company, ACTIVE when newly chosen. */
export async function scaleProblems(tx: CommandTx, scaleId: string, companyId: string | null, newlyChosen: boolean): Promise<Issue[]> {
  const scale = await lockScale(tx, scaleId, 'share')
  const at = 'body/sizeScaleId'
  if (!scale) return [{ path: at, ...inWords('No such size scale.', 'Questa scala taglie non c’è.') }]
  if (newlyChosen && scale.status !== 'ACTIVE') return [{ path: at, ...inWords('This size scale is archived.', 'Questa scala taglie è archiviata.') }]
  if (!fits(scale.companyId, companyId)) return [{ path: at, ...inWords("This size scale belongs to another company than the style's.", 'Questa scala taglie è di un’altra società rispetto al modello.') }]
  return []
}

/**
 * The brand a style is made for: a party with the BRAND role, not blocked or archived, of the style's company or every company.
 * s2-lines-tabs (D3): `ownCustomer` — a product a Confirm makes for the order's own customer (sales/other-products/make.ts) is that
 * customer's alone, whichever customer role it holds (CUSTOMER or BRAND): the office picked no brand, the order named the customer.
 */
export async function brandProblems(client: FactoryClient | CommandTx, brandPartyId: string | null, companyId: string | null, options: { readonly ownCustomer?: boolean } = {}): Promise<Issue[]> {
  if (brandPartyId === null) return []
  const party = await client.party.findUnique({ where: { id: brandPartyId }, select: { roles: true, status: true, companyId: true } })
  const at = 'body/brandPartyId'
  if (!party) return [{ path: at, ...inWords('No such brand.', 'Questo marchio non c’è.') }]
  if (options.ownCustomer === true) {
    if (!party.roles.some((role) => (CUSTOMER_ROLES as readonly string[]).includes(role))) return [{ path: at, ...inWords('This party is not a customer.', 'Questo non è un cliente.') }]
  } else if (!party.roles.includes('BRAND')) return [{ path: at, ...inWords('This party is not a brand (give it the BRAND role first).', 'Questo non è un marchio: prima dagli il ruolo di marchio.') }]
  if (party.status === 'BLOCKED' || party.status === 'ARCHIVED') return [{ path: at, ...inWords(`This brand is ${party.status.toLowerCase()}.`, `Questo marchio è ${party.status === 'BLOCKED' ? 'bloccato' : party.status === 'ARCHIVED' ? 'archiviato' : 'non attivo'}.`) }]
  if (!fits(party.companyId, companyId)) return [{ path: at, ...inWords("This brand belongs to another company than the style's.", 'Questo marchio è di un’altra società rispetto al modello.') }]
  return []
}

/**
 * gh-s4 (glitch hunt ST-1; B-PR-10 on the writes): the brand a product is GIVEN (made for, changed to, or copied to) is one the
 * person reaches with product.styles.view, as `readStyle` reads it: else a person limited to brand A could make brand B's product,
 * or give brand A's product (its BOM, routing, pictures, tech pack) to brand B, whose portal then serves it. Refused in the words of
 * an unknown brand, so a brand the person does not reach stays unknown. A product that LEAVES its brand (`fromBrand`: an update or a
 * copy of a branded product, to no brand) is then seen by every customer's people: that needs a grant over every customer.
 */
export function brandReachProblems(context: RequestContext, companyId: string | null, brandPartyId: string | null, fromBrand: boolean): Issue[] {
  const actor = actorOf(context)
  const at = 'body/brandPartyId'
  if (brandPartyId !== null) return can(actor, PRODUCT_STYLES_VIEW, { companyId, partyId: brandPartyId }) ? [] : [{ path: at, ...inWords('No such brand.', 'Questo marchio non c’è.') }]
  if (fromBrand && !reachesEveryParty(actor, PRODUCT_STYLES_VIEW, { companyId })) return [{ path: at, ...inWords("A product without a brand is seen by every customer's people: only a role over every customer takes a product out of its brand.", 'Un prodotto senza marchio lo vedono le persone di ogni cliente: a un prodotto toglie il marchio solo chi segue tutti i clienti.') }]
  return []
}

/** A made-to-measure template: active, of the style's product type, of its company or every company. */
export async function templateProblems(client: FactoryClient | CommandTx, templateId: string | null, style: Pick<StyleFields, 'productType'>, companyId: string | null): Promise<Issue[]> {
  if (templateId === null) return []
  const template = await client.measurementTemplate.findUnique({ where: { id: templateId }, select: { status: true, productType: true, companyId: true } })
  const at = 'body/measurementTemplateId'
  if (!template) return [{ path: at, ...inWords('No such measurement template.', 'Questo modello di misure non c’è.') }]
  if (template.status !== 'ACTIVE') return [{ path: at, ...inWords('This measurement template is archived.', 'Questo modello di misure è archiviato.') }]
  if (template.productType !== style.productType) return [{ path: at, ...inWords(`This measurement template is for ${template.productType.toLowerCase()}, not ${style.productType.toLowerCase()}.`, 'Questo modello di misure è per un altro tipo di prodotto.') }]
  if (!fits(template.companyId, companyId)) return [{ path: at, ...inWords("This measurement template belongs to another company than the style's.", 'Questo modello di misure è di un’altra società rispetto al modello.') }]
  return []
}

/** A colourway's library colour: active, of the style's company or every company. */
export async function colourProblems(client: FactoryClient | CommandTx, colourId: string | null | undefined, companyId: string | null, at: string): Promise<Issue[]> {
  if (colourId === null || colourId === undefined) return []
  const colour = await client.colour.findUnique({ where: { id: colourId }, select: { status: true, companyId: true } })
  if (!colour) return [{ path: at, ...inWords('No such library colour.', 'Questo colore non è nella libreria.') }]
  if (colour.status !== 'ACTIVE') return [{ path: at, ...inWords('This library colour is archived.', 'Questo colore della libreria è archiviato.') }]
  if (!fits(colour.companyId, companyId)) return [{ path: at, ...inWords("This library colour belongs to another company than the style's.", 'Questo colore della libreria è di un’altra società rispetto al modello.') }]
  return []
}

export const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

export const prefixed = (issues: readonly Issue[], at = 'body'): Issue[] => issues.map((issue) => ({ path: `${at}/${issue.path}`, ...saidOf(issue) }))
export const invalid = (issues: readonly Issue[], what = 'style'): ValidationError => new ValidationError(`The ${what} is not valid.`, issues, 'Così non si può salvare: controlla ciò che hai scritto.')
