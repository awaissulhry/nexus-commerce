import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { costDiffView, costSheetView, type CostDiffView, type CostSheetView } from '@nexus/factory-domain/costing/contracts'
import { bomView, type BomView } from '@nexus/factory-domain/product/bom/contracts'
import { complianceDocumentDetail, styleComplianceView, type ComplianceDocumentDetail, type StyleComplianceView } from '@nexus/factory-domain/product/compliance/contracts'
import { materialRow, materialView, type MaterialRow, type MaterialView } from '@nexus/factory-domain/product/materials/contracts'
import { materialChoice, type MaterialChoice } from '@nexus/factory-domain/product/materials/pick'
import { leathersView, type LeathersView } from '@nexus/factory-domain/product/leathers/contracts'
import { operationRow, routingView, type OperationRow, type RoutingView } from '@nexus/factory-domain/product/routing/contracts'
import { scaleRow, type ScaleRow } from '@nexus/factory-domain/product/sizes/contracts'
import {
  colourRow,
  duplicatedView,
  duplicateOfferView,
  generatedSkus,
  revisionView,
  styleOrdersView,
  styleRow,
  styleView,
  type ColourRow,
  type DuplicatedView,
  type DuplicateOfferView,
  type GeneratedSkus,
  type RevisionView,
  type RouteSummaryStep,
  type StyleOrdersView,
  type StyleRow,
  type StyleView,
} from '@nexus/factory-domain/product/styles/contracts'
import type { CopyablePart } from '@nexus/factory-domain/product/styles/copy'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { presignedSchema, type Presigned } from '../../../record-panels/api'
import { confirmedPaper, takenBack, type WentOut } from '../../../record-panels/add-paper/api'

/**
 * Every call the Styles list and the Style studio make (SCR-040 … SCR-045), each answer checked against the API's own
 * contract (factory-domain): product/styles (styles, colourways, SKUs, revisions, the colour library), product/sizes
 * (scales), product/bom (the BOM, release, copy, abandon), product/routing (the routing and the operation library),
 * costing (the cost sheet and its comparison), product/compliance (the Compliance tab and the DoC / leaflet files),
 * compliance/labels (a draft revision names its garment label). Money fields are optional in those contracts: the API
 * drops them for a person without the grain, and the screens draw "not in your role", never 0.
 *
 * Every write sends the version it was made on (COL-078) and an idempotency key; a 409 reads the record again.
 */

export type { BomView, ColourRow, ComplianceDocumentDetail, CostDiffView, CostSheetView, DuplicatedView, DuplicateOfferView, GeneratedSkus, MaterialRow, MaterialView, OperationRow, RevisionView, RoutingView, ScaleRow, StyleComplianceView, StyleRow, StyleView }
export type BomLine = BomView['lines'][number]
export type RoutingStep = RoutingView['steps'][number]
export type CostCell = CostSheetView['cells'][number]
export type MissingInput = CostSheetView['missing'][number]
export type CoverageCell = StyleComplianceView['coverage']['cells'][number]
export type ComplianceCheck = StyleComplianceView['checks'][number]
export type LanguageStatus = StyleComplianceView['documents']['declarations'][number]
export type ColourwayView = StyleView['colourways'][number]
export type MatrixRow = StyleView['matrix']['rows'][number]

const enc = encodeURIComponent
const stylePath = (styleId: string) => `/product/styles/${enc(styleId)}`
const revisionPath = (styleId: string, revisionId: string) => `${stylePath(styleId)}/revisions/${enc(revisionId)}`
const key = () => ({ idempotencyKey: newIdempotencyKey() })

// ---- the list (SCR-040) -------------------------------------------------------------------------------------------------

export interface StyleQuery {
  q?: string
  status?: 'OPEN' | 'DRAFT' | 'ACTIVE' | 'ARCHIVED' | 'ALL'
  draftRevision?: boolean
  /** owr-s4-14b (look SP-2): only drafts — true: would release now ("Ready for release"); false: with things before release ("Drafts"). */
  ready?: boolean
  /** "New from orders": only the drafts that an order or the portal made and nobody filled yet. */
  fromOrders?: boolean
  /** owr-s4-f1 (finish row 1): only the products of this product type of the factory's own. */
  productTypeProfileId?: string
  ppeCategory?: string
  /** owb-pd4 (step 4.1): the family "Made for ⟨customer⟩" (the customer's party id). */
  brandPartyId?: string
  /** owb-pd5 (step 5.0; pd4s s.1): our range, or made for a customer. */
  family?: 'OUR_RANGE' | 'FOR_CUSTOMER'
  /** N33: the filter bar's term. */
  f?: string | undefined
  limit?: number
  cursor?: string | null
}

// ---- owb-pd4 (step 4.1; S4 settle 1): the Products list's row — pd1 (#2054) put its extras in the contract (typeName, family,
// orders (owr-s5-f5a: was openOrders), agreedRange: price grain, marginPct + marginFrom: margin grain); the list reads them under the product's name.
export type ProductRow = StyleRow
// ---- end owb-pd4

const stylePage = z.object({ styles: z.array(styleRow), nextCursor: z.string().nullable(), count: z.number().int() })
export type StylePage = z.infer<typeof stylePage>

export function listStyles(api: ApiClient, query: StyleQuery): Promise<StylePage> {
  return api.get('/product/styles', {
    query: {
      q: query.q?.trim() || undefined,
      status: query.status ?? 'OPEN',
      draftRevision: query.draftRevision === undefined ? undefined : String(query.draftRevision),
      ready: query.ready === undefined ? undefined : String(query.ready),
      fromOrders: query.fromOrders === undefined ? undefined : String(query.fromOrders),
      productTypeProfileId: query.productTypeProfileId || undefined,
      ppeCategory: query.ppeCategory || undefined,
      brandPartyId: query.brandPartyId || undefined,
      family: query.family || undefined,
      f: query.f || undefined,
      limit: query.limit ?? 50,
      cursor: query.cursor ?? undefined,
    },
    schema: stylePage,
  })
}

/** How many styles a saved filter holds (the tile's number is the list's total under that filter). */
export async function countStyles(api: ApiClient, query: StyleQuery): Promise<number> {
  return (await listStyles(api, { ...query, limit: 1, cursor: null })).count
}

const oneStyle = z.object({ style: styleView })

// ---- owb-pd4 (step 4.3): "How it is made" — pd1 puts the route summary on every style answer (no minutes, product.styles.view).
export type { RouteSummaryStep }
export type ProductView = StyleView
// ---- end owb-pd4

export function getStyle(api: ApiClient, styleId: string): Promise<ProductView> {
  return api.get(stylePath(styleId), { schema: oneStyle }).then((answer) => answer.style)
}

// ---- owb-pd4 (steps 4.3, 4.4; pd1's contract styleOrdersView): the open order lines of a product — Where it is used, the riders'
// measurement sheets. orders.view (or orders.view.own: only the orders the person is on); never a price.
export const styleOrdersAnswer = styleOrdersView
export type StyleOrders = StyleOrdersView
export type StyleOrderLine = StyleOrders['lines'][number]
/** owr-s5-f5a (PRODUCTS row 7): Where it is used — every order but a cancelled or withdrawn one (the read's `used`). */
export type StyleUsed = StyleOrders['used']

export function listStyleOrders(api: ApiClient, styleId: string, signal?: AbortSignal): Promise<StyleOrders> {
  return api.get(`${stylePath(styleId)}/orders`, { schema: styleOrdersAnswer, signal })
}

/** The product's own list row (its agreed price range and margin come with the list's extras, not with the record). */
export async function productRowOf(api: ApiClient, style: Pick<StyleView, 'id' | 'code'>, signal?: AbortSignal): Promise<ProductRow | null> {
  const page = await api.get('/product/styles', { query: { q: style.code, status: 'ALL', limit: 20 }, schema: stylePage, signal })
  return page.styles.find((row) => row.id === style.id) ?? null
}
// ---- end owb-pd4

// ---- B-TH-261: the request a style draft was made from (Make style draft, B-TH-026), for the band's "Made from INQ-… — Open" ----
const styleSourceSchema = z.object({ inquiry: z.object({ id: z.string(), number: z.string() }).nullable() })

/** GET /sales/inquiries/source?styleId= (sales.inquiries.view; the style read as the style's own read): null — made without a request. */
export function styleSource(api: ApiClient, styleId: string, signal?: AbortSignal): Promise<{ inquiryId: string; number: string } | null> {
  return api.get('/sales/inquiries/source', { query: { styleId }, schema: styleSourceSchema, signal }).then((answer) => (answer.inquiry ? { inquiryId: answer.inquiry.id, number: answer.inquiry.number } : null))
}
// ---- end B-TH-261

export interface NewStyleInput {
  companyId: string | null
  code: string
  name: string
  productType: StyleView['productType']
  /** owr-s4-f1: the factory's own product type (its kind is `productType`); null: none. */
  productTypeProfileId: string | null
  /** Made for the customer whose order or quote asks for it: any customer then, also a plain one. */
  ownCustomer?: true
  season: string | null
  brandPartyId: string | null
  sizeScaleId: string
  sizes: string[]
  baseSize: string | null
  /** Left out: nobody says it yet (or the factory's own kind does). */
  ppeCategory?: StyleView['ppeCategory']
  /** false: the question stays open for who may answer it, whatever its kind says. */
  protectionSaid?: false
  /** Riding clothing made as "not protective": the reason of who keeps the declarations. */
  override?: OverrideInput
  /** Left out: what the factory's own kind says with the category. */
  ppeStandard?: string | null
  ppeClass?: string | null
  mtmAllowed: boolean
  /** Its colours, made with it. */
  colourways?: { code: string; name: string }[]
}

export function createStyle(api: ApiClient, input: NewStyleInput): Promise<StyleView> {
  return api.post('/product/styles', { body: input, schema: oneStyle, ...key() }).then((answer) => answer.style)
}

/** owr-s4-eb (the override kit; F10 W4 + BLOCKS.md E12): `override` — "Change anyway" past the frozen sizes or the edit rule. */
export type StylePatch = { override?: OverrideInput } & Partial<Pick<NewStyleInput, 'code' | 'name' | 'productType' | 'season' | 'brandPartyId' | 'sizeScaleId' | 'sizes' | 'baseSize' | 'ppeCategory' | 'ppeStandard' | 'ppeClass' | 'mtmAllowed'>> & {
  description?: string | null
  /** W2a customs (PRD-018): HS 6 / CN 8 / TARIC 10 digits, the ISO country of origin, kg per garment; null clears. */
  hsCode?: string | null
  originCountry?: string | null
  netMassKg?: string | null
}

export function updateStyle(api: ApiClient, style: Pick<StyleView, 'id' | 'version'>, patch: StylePatch): Promise<StyleView> {
  return api.request('PATCH', stylePath(style.id), { body: { ...patch, version: style.version }, schema: oneStyle, ...key() }).then((answer) => answer.style)
}

export function archiveStyle(api: ApiClient, style: Pick<StyleView, 'id' | 'version'> | Pick<StyleRow, 'id' | 'version'>, reason?: string): Promise<StyleView> {
  return api.post(`${stylePath(style.id)}/archive`, { body: { version: style.version, ...(reason ? { reason } : {}) }, schema: oneStyle, ...key() }).then((answer) => answer.style)
}

export function reactivateStyle(api: ApiClient, style: Pick<StyleView, 'id' | 'version'>): Promise<StyleView> {
  return api.post(`${stylePath(style.id)}/reactivate`, { body: { version: style.version }, schema: oneStyle, ...key() }).then((answer) => answer.style)
}

/** How the garments are numbered on their labels (Q31): the batch number, or one serial per garment. */
export function setGarmentTracking(api: ApiClient, style: Pick<StyleView, 'id' | 'version'>, tracking: StyleView['garmentTracking']): Promise<StyleView> {
  return api.request('PUT', `${stylePath(style.id)}/garment-tracking`, { body: { version: style.version, tracking }, schema: oneStyle, ...key() }).then((answer) => answer.style)
}

// ---- copy a style (W2a, PRD-011; design pop:styles.duplicate) ----------------------------------------------------------

const oneOffer = z.object({ offer: duplicateOfferView })

/** What a copy of the style can take (its revision's parts, each available or why not) and what it would leave out. */
export function getDuplicateOffer(api: ApiClient, styleId: string, fromRevisionId?: string | null): Promise<DuplicateOfferView> {
  return api.get(`${stylePath(styleId)}/duplicate`, { query: { fromRevisionId: fromRevisionId ?? undefined }, schema: oneOffer }).then((answer) => answer.offer)
}

export interface DuplicateInput {
  code: string
  name: string
  /** Left out: the source's season. */
  season?: string | null
  parts: CopyablePart[]
  fromRevisionId?: string
  changeNote?: string
  generateSkus?: boolean
}

/** The copy: a new DRAFT style with the parts picked in its revision 1 (the answer's style is the copy). */
export function duplicateStyle(api: ApiClient, styleId: string, input: DuplicateInput): Promise<DuplicatedView> {
  return api.post(`${stylePath(styleId)}/duplicate`, { body: input, schema: duplicatedView, ...key() })
}

// ---- colourways and SKUs (SCR-041) ------------------------------------------------------------------------------------

export interface ColourwayInput {
  code: string
  name: string
  colourId: string | null
  description: string | null
}

export function addColourway(api: ApiClient, styleId: string, input: ColourwayInput): Promise<StyleView> {
  return api.post(`${stylePath(styleId)}/colourways`, { body: input, schema: oneStyle, ...key() }).then((answer) => answer.style)
}

export function updateColourway(
  api: ApiClient,
  styleId: string,
  colourway: Pick<ColourwayView, 'id' | 'version'>,
  patch: Partial<ColourwayInput> & { status?: 'ACTIVE' | 'ARCHIVED' },
): Promise<StyleView> {
  return api
    .request('PATCH', `${stylePath(styleId)}/colourways/${enc(colourway.id)}`, { body: { ...patch, version: colourway.version }, schema: oneStyle, ...key() })
    .then((answer) => answer.style)
}

export function generateSkus(api: ApiClient, styleId: string, dryRun: boolean): Promise<GeneratedSkus> {
  return api.post(`${stylePath(styleId)}/skus/generate`, { body: { dryRun }, schema: generatedSkus, ...key() })
}

export function updateSku(api: ApiClient, styleId: string, sku: { id: string; version: number }, patch: { status?: 'ACTIVE' | 'ARCHIVED'; gtin?: string | null }): Promise<StyleView> {
  return api.request('PATCH', `${stylePath(styleId)}/skus/${enc(sku.id)}`, { body: { ...patch, version: sku.version }, schema: oneStyle, ...key() }).then((answer) => answer.style)
}

// ---- revisions ----------------------------------------------------------------------------------------------------------

const oneRevision = z.object({ revision: revisionView })

/** The first revision of a new style (an empty draft: its BOM, routing and label come next). */
/** owr-s4-eb (BLOCKS.md E12): `override` — "Start anyway" past the edit rule, with a reason. */
export function startRevision(api: ApiClient, styleId: string, changeNote?: string, override?: OverrideInput): Promise<RevisionView> {
  return api.post(`${stylePath(styleId)}/revisions`, { body: { ...(changeNote ? { changeNote } : {}), ...(override ? { override } : {}) }, schema: oneRevision, ...key() }).then((answer) => answer.revision)
}

const oneBom = z.object({ bom: bomView })

/** A frozen revision copied into the style's next revision, a draft (its BOM lines, routing and label with it). */
/** owr-s4-eb (BLOCKS.md E12): `override` — "Copy anyway" past the edit rule, with a reason. */
export function copyRevision(api: ApiClient, styleId: string, fromRevisionId: string, changeNote?: string, override?: OverrideInput): Promise<BomView> {
  return api.post(`${revisionPath(styleId, fromRevisionId)}/copy`, { body: { ...(changeNote ? { changeNote } : {}), ...(override ? { override } : {}) }, schema: oneBom, ...key() }).then((answer) => answer.bom)
}

/** owr-s4-ea (BLOCKS.md E1–E4; the override kit): `override` — "Release as is" past the checks that may be passed, with a reason. */
export function releaseRevision(api: ApiClient, styleId: string, revision: { id: string; version: number }, changeNote?: string, override?: OverrideInput): Promise<BomView> {
  return api
    .post(`${revisionPath(styleId, revision.id)}/release`, { body: { version: revision.version, ...(changeNote ? { changeNote } : {}), ...(override ? { override } : {}) }, schema: oneBom, ...key() })
    .then((answer) => answer.bom)
}

/** A draft abandoned (or a released revision withdrawn while the style is not active). */
export function obsoleteRevision(api: ApiClient, styleId: string, revision: { id: string; version: number }, reason?: string): Promise<BomView> {
  return api
    .post(`${revisionPath(styleId, revision.id)}/obsolete`, { body: { version: revision.version, ...(reason ? { reason } : {}) }, schema: oneBom, ...key() })
    .then((answer) => answer.bom)
}

// ---- libraries ----------------------------------------------------------------------------------------------------------

const scalePage = z.object({ scales: z.array(scaleRow), nextCursor: z.string().nullable(), count: z.number().int() })

export function listScales(api: ApiClient, companyId: string | null): Promise<ScaleRow[]> {
  return api.get('/product/size-scales', { query: { status: 'ACTIVE', limit: 200, companyId: companyId ?? undefined }, schema: scalePage }).then((answer) => answer.scales)
}

const colourList = z.object({ colours: z.array(colourRow) })

export function listColours(api: ApiClient, companyId: string | null): Promise<ColourRow[]> {
  return api.get('/product/colours', { query: { limit: 500, companyId: companyId ?? undefined }, schema: colourList }).then((answer) => answer.colours)
}

/** A brand (a party with the BRAND role), as a private-label style names it. */
const brandRow = z.object({ id: z.string(), code: z.string(), legalName: z.string(), tradeName: z.string().nullable() })
export type BrandRow = z.infer<typeof brandRow>
const brandPage = z.object({ parties: z.array(brandRow) })

export function listBrands(api: ApiClient): Promise<BrandRow[]> {
  return api.get('/parties', { query: { role: 'BRAND', status: 'ACTIVE', limit: 200 }, schema: brandPage }).then((answer) => answer.parties)
}

/** A workshop (a party with the SUBCONTRACTOR role) a routing step may name; its company decides where it may work. */
const workshopRow = z.object({ id: z.string(), companyId: z.string().nullable(), code: z.string(), legalName: z.string(), tradeName: z.string().nullable() })
export type WorkshopRow = z.infer<typeof workshopRow>
const workshopPage = z.object({ parties: z.array(workshopRow) })

export function listWorkshops(api: ApiClient): Promise<WorkshopRow[]> {
  return api.get('/parties', { query: { role: 'SUBCONTRACTOR', status: 'ACTIVE', limit: 200 }, schema: workshopPage }).then((answer) => answer.parties)
}

const materialPage = z.object({ materials: z.array(materialRow), nextCursor: z.string().nullable(), count: z.number().int() })

export function findMaterials(api: ApiClient, q: string, companyId: string | null): Promise<MaterialRow[]> {
  // Picked from the list, the field holds "CODE · Name": the code alone finds it again.
  const words = q.split(' · ')[0]!.trim()
  return api.get('/product/materials', { query: { q: words || undefined, limit: 20, companyId: companyId ?? undefined }, schema: materialPage }).then((answer) => answer.materials)
}

const choices = z.object({ materials: z.array(materialChoice) })

/** A material as "Add a material" finds it. */
export type FoundMaterial = Pick<MaterialRow, 'id' | 'code' | 'name' | 'kind' | 'baseUom' | 'consumptionUom' | 'purchaseUom'> & {
  readonly defaultSupplier?: MaterialRow['defaultSupplier']
  readonly colourCount: number
  /** Its colours came with it: who picks without reading the library asks for no record of its own. */
  readonly colours?: MaterialChoice['colours']
}
/** Which door finds a material for this person: the library, else what may go into this one product (name, code, colours); null: neither. */
export const finderOf = (permissions: readonly string[]): 'library' | 'pick' | null => (permissions.includes('product.materials.view') ? 'library' : permissions.includes('product.materials.pick') ? 'pick' : null)
export async function findToAdd(api: ApiClient, permissions: readonly string[], q: string, style: { readonly id: string; readonly companyId: string | null }): Promise<FoundMaterial[]> {
  if (finderOf(permissions) !== 'pick') return findMaterials(api, q, style.companyId)
  const words = q.split(' · ')[0]!.trim()
  const { materials } = await api.get(`/product/styles/${enc(style.id)}/material-choices`, { query: { q: words || undefined }, schema: choices })
  return materials.map((material) => ({ ...material, purchaseUom: material.consumptionUom, colourCount: material.colours.length }))
}

const oneMaterial = z.object({ material: materialView })

export function getMaterial(api: ApiClient, materialId: string): Promise<MaterialView> {
  return api.get(`/product/materials/${enc(materialId)}`, { schema: oneMaterial }).then((answer) => answer.material)
}

const operationPage = z.object({ operations: z.array(operationRow), nextCursor: z.string().nullable(), count: z.number().int() })

export function findOperations(api: ApiClient, q: string, kind: string | null, companyId: string | null): Promise<OperationRow[]> {
  return api
    .get('/product/operations', { query: { q: q.trim() || undefined, kind: kind ?? undefined, limit: 100, companyId: companyId ?? undefined }, schema: operationPage })
    .then((answer) => answer.operations)
}

// ---- the BOM (SCR-042) --------------------------------------------------------------------------------------------------

export function getBom(api: ApiClient, styleId: string, revisionId: string): Promise<BomView> {
  return api.get(`${revisionPath(styleId, revisionId)}/bom`, { schema: oneBom }).then((answer) => answer.bom)
}

/**
 * owr-s5-f5 (PRODUCTS row 8; prototype mat.js:75 `prodCeOk`): "It is checked" — the CE marks of the draft a person checked
 * (compliance.certificates.manage); the answer says them back (the BOM's `ceChecked`).
 */
export function markCeChecked(api: ApiClient, styleId: string, revisionId: string, marks: readonly string[]): Promise<string[]> {
  return api.request('POST', `${revisionPath(styleId, revisionId)}/ce-checked`, { body: { marks: [...marks] }, schema: z.object({ ceChecked: z.array(z.string()) }), ...key() }).then((answer) => answer.ceChecked)
}

export interface BomLineInput {
  itemId?: string
  placement?: string | null
  uom?: BomLine['uom']
  qty?: string
  wastagePct?: string
  sizeDependent?: boolean
  sizes?: Array<{ size: string; qty: string | null }>
  colourDependent?: boolean
  itemColourId?: string | null
  colours?: Array<{ colourwayId: string; itemColourId: string | null }>
  colourwayId?: string | null
  note?: string | null
  /** B-W2b-88: the routing step that uses the line (its place); null: not tied to one step. */
  routingSeq?: number | null
  /** owb-pd8b (pd3): true moves the main-material mark to this line (one per revision). */
  isMain?: boolean
}

export function addBomLine(api: ApiClient, styleId: string, revision: { id: string; version: number }, input: BomLineInput & { itemId: string }): Promise<BomView> {
  return api.post(`${revisionPath(styleId, revision.id)}/bom/lines`, { body: { ...input, version: revision.version }, schema: oneBom, ...key() }).then((answer) => answer.bom)
}

export function updateBomLine(api: ApiClient, styleId: string, revision: { id: string; version: number }, lineId: string, input: BomLineInput): Promise<BomView> {
  return api
    .request('PATCH', `${revisionPath(styleId, revision.id)}/bom/lines/${enc(lineId)}`, { body: { ...input, version: revision.version }, schema: oneBom, ...key() })
    .then((answer) => answer.bom)
}

export function removeBomLine(api: ApiClient, styleId: string, revision: { id: string; version: number }, lineId: string): Promise<BomView> {
  return api
    .request('DELETE', `${revisionPath(styleId, revision.id)}/bom/lines/${enc(lineId)}`, { query: { version: revision.version }, schema: oneBom, ...key() })
    .then((answer) => answer.bom)
}

export function setBomSizes(api: ApiClient, styleId: string, revision: { id: string; version: number }, lineId: string, sizes: Array<{ size: string; qty: string | null }>): Promise<BomView> {
  return api
    .request('PUT', `${revisionPath(styleId, revision.id)}/bom/lines/${enc(lineId)}/sizes`, { body: { version: revision.version, sizes }, schema: oneBom, ...key() })
    .then((answer) => answer.bom)
}

export function setBomColours(api: ApiClient, styleId: string, revision: { id: string; version: number }, lineId: string, colours: Array<{ colourwayId: string; itemColourId: string | null }>): Promise<BomView> {
  return api
    .request('PUT', `${revisionPath(styleId, revision.id)}/bom/lines/${enc(lineId)}/colours`, { body: { version: revision.version, colours }, schema: oneBom, ...key() })
    .then((answer) => answer.bom)
}

export function updateRevision(api: ApiClient, styleId: string, revision: { id: string; version: number }, patch: { changeNote?: string | null; plannedHideYieldPct?: string | null }): Promise<BomView> {
  return api.request('PATCH', revisionPath(styleId, revision.id), { body: { ...patch, version: revision.version }, schema: oneBom, ...key() }).then((answer) => answer.bom)
}

export type BomExportFormat = 'xlsx' | 'csv' | 'pdf'

/** The BOM as a file (W2a, PRD-090): the import's columns (xlsx / csv, numbers as `numberFormat` writes them) or the PDF sheet. */
export function exportBom(api: ApiClient, styleId: string, revisionId: string, format: BomExportFormat, locale: 'it' | 'en'): Promise<Uint8Array> {
  return api.bytes(`${revisionPath(styleId, revisionId)}/bom/export`, { query: { format, numberFormat: locale, language: locale } })
}

// ---- owr-s4-6 (C9; prototype mat.js:49 "Main material"): the product's leathers (owr-s4-5a) -------------------------------------

export type { LeathersView }

/** `GET /product/styles/:styleId/leathers` — the leathers the customer can pick (the main one first) and the library's choices. */
export function getLeathers(api: ApiClient, styleId: string, signal?: AbortSignal): Promise<LeathersView> {
  return api.get(`/product/styles/${enc(styleId)}/leathers`, { schema: leathersView, signal })
}

/** `PUT /product/styles/:styleId/leathers { version, itemIds }` — the product's leathers, all at once (the draft rule; 409 `refusal/<CODE>`). */
export function putLeathers(api: ApiClient, styleId: string, version: number, itemIds: readonly string[]): Promise<LeathersView> {
  return api.request('PUT', `/product/styles/${enc(styleId)}/leathers`, { body: { version, itemIds }, schema: leathersView, ...key() })
}

/**
 * owr-s4-6 (C4; design prod.js:180): the Product sheet (PDF) — the API's ONE A4 landscape page of the design (owr-s4-5 step 3: name,
 * "CODE · product sheet", front and back, the facts; never a price), of the revision asked, else the newest released, else the newest.
 */
export function productSheetPdf(api: ApiClient, styleId: string, revisionId: string | null): Promise<Uint8Array> {
  return api.bytes(`/product/styles/${enc(styleId)}/sheet.pdf`, { query: revisionId ? { revisionId } : undefined })
}

// ---- the routing (SCR-043) ------------------------------------------------------------------------------------------------

const oneRouting = z.object({ routing: routingView })

export function getRouting(api: ApiClient, styleId: string, revisionId: string): Promise<RoutingView> {
  return api.get(`${revisionPath(styleId, revisionId)}/routing`, { schema: oneRouting }).then((answer) => answer.routing)
}


/** A step's subcontract details (W2a, PRD-120): the workshop, its fee per piece (the cost grain) and the transit days. */
export interface SubcontractPatch {
  supplierId?: string
  /** Sent only by a person with the cost grain (the API refuses it otherwise). */
  pricePerPiece?: string | null
  transitDays?: number | null
}

export interface StepPatch {
  standardMinutes?: string
  scanRequired?: boolean
  instructions?: string | null
  /** B-W2b-88: its parallel group (side by side with the steps of the number); null: back in the sequence. */
  parallelGroup?: number | null
  /** null: the step goes back in-house. */
  subcontract?: SubcontractPatch | null
}

export function updateStep(
  api: ApiClient,
  styleId: string,
  revision: { id: string; version: number },
  stepId: string,
  patch: StepPatch,
): Promise<RoutingView> {
  return api
    .request('PATCH', `${revisionPath(styleId, revision.id)}/routing/steps/${enc(stepId)}`, { body: { ...patch, version: revision.version }, schema: oneRouting, ...key() })
    .then((answer) => answer.routing)
}



// ---- the cost sheet (SCR-044) -------------------------------------------------------------------------------------------

const oneSheet = z.object({ sheet: costSheetView })
const oneDiff = z.object({ diff: costDiffView })

export function getCostSheet(api: ApiClient, styleId: string, revisionId: string, companyId: string | null): Promise<CostSheetView> {
  return api
    .get(`/costing/styles/${enc(styleId)}/revisions/${enc(revisionId)}/cost-sheet`, { query: { companyId: companyId ?? undefined }, schema: oneSheet })
    .then((answer) => answer.sheet)
}

export function compareCost(api: ApiClient, styleId: string, from: string, to: string, companyId: string | null): Promise<CostDiffView> {
  return api.get(`/costing/styles/${enc(styleId)}/cost-sheet/compare`, { query: { from, to, companyId: companyId ?? undefined }, schema: oneDiff }).then((answer) => answer.diff)
}

// ---- compliance (SCR-045) ---------------------------------------------------------------------------------------------

const oneCompliance = z.object({ compliance: styleComplianceView })

export function getCompliance(api: ApiClient, styleId: string, revisionId: string | null): Promise<StyleComplianceView> {
  return api.get(`${stylePath(styleId)}/compliance`, { query: { revisionId: revisionId ?? undefined }, schema: oneCompliance }).then((answer) => answer.compliance)
}

// ---- W2a (B-W2a-66): changes that may need the notified body (PRD-285; Reg. (EU) 2016/425 Annex V 7.2) ----------------------

/** A local copy of the API's contract (apps/factory-api modules/compliance/type-changes contract.ts styleChangesView). */
const typeChangeRevision = z.object({ id: z.string(), revision: z.number().int(), status: z.string() })
export const typeChangeSchema = z.object({ kind: z.enum(['OUTER_LEATHER', 'THICKNESS', 'PROTECTOR', 'SEAMS', 'LINING', 'OTHER']), what: z.string(), before: z.string(), after: z.string(), bomLineId: z.string().nullable() })
export type TypeChange = z.infer<typeof typeChangeSchema>
const styleTypeChanges = z.object({
  styleId: z.string(),
  revision: typeChangeRevision.nullable(),
  certificates: z.array(
    z.object({
      certificate: z.object({ id: z.string(), number: z.string(), standard: z.string(), status: z.string(), notifiedBodyName: z.string(), notifiedBodyNumber: z.string() }),
      comparedRevision: typeChangeRevision.nullable(),
      changes: z.array(typeChangeSchema),
      reviews: z.array(z.object({ id: z.string(), status: z.enum(['OPEN', 'NOTIFIED', 'APPROVED', 'REFUSED', 'NOT_NEEDED']), holdsLabel: z.boolean(), answeredOn: z.string().nullable(), answerReference: z.string().nullable(), notifiedAt: z.string().nullable() })),
      labelHeld: z.boolean(),
    }),
  ),
})
export type StyleTypeChanges = z.infer<typeof styleTypeChanges>

/** `GET /compliance/type-changes/styles/:styleId?revisionId=`: per covering certificate what the revision changes (a draft: now). */
export function getTypeChanges(api: ApiClient, styleId: string, revisionId: string | null): Promise<StyleTypeChanges> {
  return api.get(`/compliance/type-changes/styles/${encodeURIComponent(styleId)}`, { query: { revisionId: revisionId ?? undefined }, schema: z.object({ changes: styleTypeChanges }) }).then((answer) => answer.changes)
}

const announced = z.object({ document: z.object({ id: z.string() }).passthrough(), file: z.object({ id: z.string() }).passthrough(), upload: presignedSchema })

export interface DocumentUpload {
  revisionId: string
  kind: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION'
  language: string
  number: string | null
  originalName: string
  contentType: string
  sizeBytes: number
  sha256: string
  /** Somebody said that this PDF is the declaration and the paper for the user in one. */
  holdsBoth?: boolean
}

/** Announce a signed DoC or a leaflet (the answer carries the presigned upload). */
export function announceDocument(api: ApiClient, styleId: string, input: DocumentUpload): Promise<{ documentId: string; fileId: string; upload: Presigned }> {
  return api
    .post(`${stylePath(styleId)}/compliance/documents`, { body: { ...input, number: input.number || undefined }, schema: announced, ...key() })
    .then((answer) => ({ documentId: answer.document.id, fileId: answer.file.id, upload: answer.upload }))
}

/** The uploaded file confirmed: the document is issued (or gets a new version; then where the version before went out already). */
export const confirmDocument = async (api: ApiClient, styleId: string, documentId: string, fileId: string): Promise<WentOut | null> =>
  (await api.post(`${stylePath(styleId)}/compliance/documents/${enc(documentId)}/files/${enc(fileId)}/complete`, { schema: confirmedPaper, ...key() })).wentOut

/**
 * A wrong signed file is no paper any more (it is kept); `back`: it is one again. The one confirmed before it is in force meanwhile, or none.
 * Answers the shipments that left with a copy of it already, and whether the file is the one in force now (put back, it may be an older version).
 */
export const takeBackDocument = async (api: ApiClient, styleId: string, documentId: string, fileId: string, back = false, idempotencyKey?: string): Promise<{ readonly wentOut: WentOut | null; readonly inForce: boolean }> =>
  api.post(`${stylePath(styleId)}/compliance/documents/${enc(documentId)}/files/${enc(fileId)}/${back ? 'put-back' : 'take-back'}`, { schema: takenBack, ...(idempotencyKey ? { idempotencyKey } : key()) })

const oneDownload = z.object({ download: presignedSchema })

export function documentDownload(api: ApiClient, styleId: string, documentId: string, fileId: string): Promise<Presigned> {
  return api.get(`${stylePath(styleId)}/compliance/documents/${enc(documentId)}/files/${enc(fileId)}/download`, { schema: oneDownload }).then((answer) => answer.download)
}

const oneDocument = z.object({ document: complianceDocumentDetail })

export function getDocument(api: ApiClient, styleId: string, documentId: string): Promise<ComplianceDocumentDetail> {
  return api.get(`${stylePath(styleId)}/compliance/documents/${enc(documentId)}`, { schema: oneDocument }).then((answer) => answer.document)
}

/** An ACTIVE garment label template a draft revision may name (compliance/labels). */
const labelTemplate = z.object({ id: z.string(), code: z.string(), revision: z.number().int(), name: z.string(), styleId: z.string().nullable(), status: z.string(), languages: z.array(z.string()) })
export type LabelTemplateRow = z.infer<typeof labelTemplate>
const templateList = z.object({ templates: z.array(labelTemplate) })

export function listLabelTemplates(api: ApiClient): Promise<LabelTemplateRow[]> {
  return api.get('/compliance/labels', { query: { status: 'ACTIVE' }, schema: templateList }).then((answer) => answer.templates)
}

export function assignLabel(api: ApiClient, styleId: string, revision: { id: string; version: number }, labelTemplateId: string | null): Promise<unknown> {
  return api.request('PUT', `${revisionPath(styleId, revision.id)}/label`, { body: { labelTemplateId, version: revision.version }, ...key() })
}
