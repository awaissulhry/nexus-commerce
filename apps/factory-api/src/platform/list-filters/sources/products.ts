import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { PRODUCT_CHANGES_VIEW } from '@nexus/factory-domain/product/changes/permissions'
import { PRODUCT_MATERIALS_VIEW } from '@nexus/factory-domain/product/materials/permissions'
import { PRODUCT_ROUTING_VIEW } from '@nexus/factory-domain/product/routing/permissions'
import { SALES_SAMPLES_VIEW } from '@nexus/factory-domain/sales/samples/permissions'
import { BRANDING_SET_FILTERS, CHANGE_FILTERS, COLOUR_FILTERS, GRADE_RULE_FILTERS, MATERIAL_FILTERS, OPERATION_FILTERS, OPTION_FILTERS, POM_FILTERS, PROJECT_FILTERS, RELEASED_FILTERS, SAMPLE_FILTERS, SIZE_SCALE_FILTERS, SMV_WAITING_FILTERS, STYLE_FILTERS, TEMPLATE_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { changeCustomers, changedStyles, releasedProducts } from '../../../modules/product/changes/bar'
import { officeOf as productDoor } from '../../../modules/product/changes/store'
import { setsWhere } from '../../../modules/product/branding-sets/store'
import { colourWall } from '../../../modules/product/colours/library'
import { gradedScales } from '../../../modules/product/grading/library'
import { materialWall } from '../../../modules/product/materials/materials'
import { smvOperations } from '../../../modules/product/minutes/store'
import { operationWall } from '../../../modules/product/operations/operations'
import { offeringStyles } from '../../../modules/product/options/groups'
import { officeOf as projectsDoor, readableWhere } from '../../../modules/product/projects/store'
import { styleWall } from '../../../modules/product/styles/styles'
import { roundWall } from '../../../modules/sales/samples/rounds'
import { officeOf as samplesDoor } from '../../../modules/sales/samples/store'
import { companyChoices, filterSource, libraryOperationChoices, materialColourChoices, partyChoices, peopleOf, plainChoices, productTypeChoices, sizeScaleChoices, styleChoices, userChoices, type FilterSource } from '../source'

/** N33 — the choices of the filter bars of the product pages, each through the list's own door and wall. */
export const PRODUCTS_FILTERS: readonly FilterSource[] = [
  // Products: every reader of the list reads "Made for <customer>" on its rows.
  filterSource(STYLE_FILTERS, productDoor, PRODUCT_STYLES_VIEW, {
    customer: partyChoices((actor) => ({ brandStyles: { some: styleWall(actor) } }), 'shown'),
    type: productTypeChoices((actor) => ({ styles: { some: styleWall(actor) } })),
    season: plainChoices(async ({ db, actor }) => (await db.style.findMany({ where: styleWall(actor), distinct: ['season'], select: { season: true } })).map((row) => row.season)),
    sizeScale: sizeScaleChoices((actor) => ({ styles: { some: styleWall(actor) } })),
    company: companyChoices((actor) => ({ styles: { some: styleWall(actor) } })),
  }),
  // Materials: a supplier is named on the rows to every reader.
  filterSource(MATERIAL_FILTERS, productDoor, PRODUCT_MATERIALS_VIEW, {
    supplier: partyChoices((actor) => ({ suppliedItems: { some: materialWall(actor) } }), 'shown'),
    colour: materialColourChoices((actor) => ({ item: materialWall(actor) })),
  }),
  filterSource(SAMPLE_FILTERS, samplesDoor, SALES_SAMPLES_VIEW, {
    customer: partyChoices((actor) => ({ sampleRounds: { some: roundWall(actor) } }), 'shown'),
    product: styleChoices((actor) => ({ sampleRounds: { some: roundWall(actor) } })),
  }),
  filterSource(CHANGE_FILTERS, productDoor, PRODUCT_CHANGES_VIEW, { product: styleChoices(changedStyles), customer: partyChoices(changeCustomers) }),
  filterSource(RELEASED_FILTERS, productDoor, PRODUCT_CHANGES_VIEW, { product: styleChoices(releasedProducts), customer: partyChoices((actor) => ({ brandStyles: { some: releasedProducts(actor) } })) }),
  // Projects: the outside company and the lead are named on the rows to everybody who reads the project.
  filterSource(PROJECT_FILTERS, projectsDoor, THREADS_READ, {
    customer: partyChoices((actor) => ({ projects: { some: readableWhere(actor) } }), 'shown'),
    lead: userChoices((actor) => ({ ledProjects: { some: readableWhere(actor) } })),
    season: plainChoices(async ({ db, actor }) => (await db.project.findMany({ where: readableWhere(actor), distinct: ['seasonCode'], select: { seasonCode: true } })).map((row) => row.seasonCode)),
  }),
  filterSource(OPERATION_FILTERS, productDoor, PRODUCT_ROUTING_VIEW, {
    machine: plainChoices(async ({ db, actor }) => (await db.operation.findMany({ where: operationWall(actor), distinct: ['machineType'], select: { machineType: true } })).map((row) => row.machineType)),
    skill: plainChoices(async ({ db, actor }) => (await db.operation.findMany({ where: operationWall(actor), distinct: ['skill'], select: { skill: true } })).map((row) => row.skill)),
  }),
  // The SMV changes waiting (the same page): the operations that have one, and who proposed them, as the rows name them.
  filterSource(SMV_WAITING_FILTERS, productDoor, PRODUCT_ROUTING_VIEW, {
    operation: (caller, ask) => libraryOperationChoices((actor) => ({ AND: [smvOperations(actor, caller.companyId), { timeVersions: { some: { status: 'PROPOSED' } } }] }))(caller, ask),
    askedBy: peopleOf(async ({ db, actor, companyId }) => (await db.operationTimeVersion.findMany({ where: { status: 'PROPOSED', operation: smvOperations(actor, companyId) }, distinct: ['proposedById'], select: { proposedById: true } })).map((row) => row.proposedById)),
  }),
  filterSource(COLOUR_FILTERS, productDoor, PRODUCT_STYLES_VIEW, {
    family: plainChoices(async ({ db, actor }) => (await db.colour.findMany({ where: colourWall(actor), distinct: ['family'], select: { family: true } })).map((row) => row.family)),
  }),
  filterSource(BRANDING_SET_FILTERS, productDoor, PRODUCT_STYLES_VIEW, { customer: partyChoices((actor) => ({ brandingSets: { some: setsWhere(actor) } }), 'shown') }),
  filterSource(OPTION_FILTERS, productDoor, PRODUCT_STYLES_VIEW, { product: styleChoices(offeringStyles) }),
  // Sizes & measurements: the four views read through the styles library's door.
  filterSource(SIZE_SCALE_FILTERS, productDoor, PRODUCT_STYLES_VIEW, {}),
  filterSource(POM_FILTERS, productDoor, PRODUCT_STYLES_VIEW, {}),
  filterSource(GRADE_RULE_FILTERS, productDoor, PRODUCT_STYLES_VIEW, { sizeScale: sizeScaleChoices(gradedScales) }),
  filterSource(TEMPLATE_FILTERS, productDoor, PRODUCT_STYLES_VIEW, {}),
]
