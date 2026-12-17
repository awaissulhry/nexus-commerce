import type { Prisma } from '@nexus/factory-db'
import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import { CLAIMS_VIEW } from '@nexus/factory-domain/compliance/claims/permissions'
import { DECLARATIONS_VIEW } from '@nexus/factory-domain/compliance/declarations/permissions'
import { TECHFILES_VIEW } from '@nexus/factory-domain/compliance/techfiles/permissions'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { SUPPLIER_DECLARATIONS_VIEW } from '@nexus/factory-domain/compliance/declarations-asked/permissions'
import { REGISTER_VIEW } from '@nexus/factory-domain/compliance/register/permissions'
import { SUBSTANCES_VIEW } from '@nexus/factory-domain/compliance/substances/permissions'
import { QUALITY_LOTS_VIEW } from '@nexus/factory-domain/quality/lab/permissions'
import { SALES_SAFETY_VIEW } from '@nexus/factory-domain/sales/safety-reports/permissions'
import { ACCIDENT_LOG_FILTERS, ASKED_DECLARATION_FILTERS, DECLARATION_FILTERS, GATE_FEED_FILTERS, LOT_TEST_FILTERS, MATERIAL_PROFILE_FILTERS, REGISTER_FILTERS, SAFETY_REPORT_FILTERS, STATUS_BOARD_FILTERS, SUSTAINABILITY_CLAIM_FILTERS, TECHNICAL_FILE_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import { claimWall } from '../../../modules/compliance/claims/reads'
import { officeOf as claimsDoor } from '../../../modules/compliance/claims/store'
import { officeOf as declarationsDoor } from '../../../modules/compliance/declarations/common'
import { declarationWall } from '../../../modules/compliance/declarations/read'
import { requestWall } from '../../../modules/compliance/declarations-asked/read'
import { profileWall } from '../../../modules/compliance/material-profiles/profiles'
import { readMarkets } from '../../../modules/compliance/gates/facts'
import { boardWall } from '../../../modules/compliance/status/board'
import { registerWall } from '../../../modules/compliance/register/register'
import { officeOf as rulesDoor } from '../../../modules/compliance/register-of-rules/common'
import { officeOf as techfilesDoor } from '../../../modules/compliance/techfiles/common'
import { fileReach } from '../../../modules/compliance/techfiles/store'
import { labLotWall } from '../../../modules/quality/lab/lots'
import { officeOf as safetyDoor } from '../../../modules/sales/safety-reports/access'
import { reportWall } from '../../../modules/sales/safety-reports/office'
import { officeOf as labDoor } from '../../../modules/quality/lab/store'
import { choicesOf, filterSource, materialChoices, namedCodes, partyChoices, peopleOf, rowChoices, siteChoices, styleChoices, type ChoicesRead, type FilterSource } from '../source'

/** The certificates the list's rows name, by their number. */
const certificateChoices =
  (wall: (actor: Actor) => Prisma.CertificateWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.certificate.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ number: { contains: search, mode: 'insensitive' } }, { standard: { contains: search, mode: 'insensitive' } }] } : {}] }, orderBy: [{ number: 'asc' }, { id: 'asc' }], take, select: { id: true, number: true, standard: true } }),
      (row) => `${row.number} · ${row.standard}`,
    )

/** The markets of Rules & markets, as the board's columns name them; the ones not switched on can be asked too. */
const marketChoices: ChoicesRead = rowChoices(async ({ db }) => [...(await readMarkets(db)).values()].map((market) => ({ value: market.code, label: `${market.code} · ${market.name}` })))

/**
 * N33 — the choices of the filter bars of the compliance pages, each through the list's own door and wall. The certificates, the
 * labels, the language coverage, the substances, their rules and the test plan rules are read whole by their page, so they say their own choices (no source here).
 */
export const COMPLIANCE_FILTERS: readonly FilterSource[] = [
  filterSource(TECHNICAL_FILE_FILTERS, techfilesDoor, TECHFILES_VIEW, {
    product: styleChoices((actor) => ({ technicalFiles: { some: fileReach(actor) } })),
    certificate: certificateChoices((actor) => ({ technicalFiles: { some: fileReach(actor) } })),
    keeper: peopleOf(async ({ db, actor }) => (await db.technicalFile.findMany({ where: fileReach(actor), distinct: ['keeperId'], select: { keeperId: true } })).map((row) => row.keeperId)),
  }),
  filterSource(DECLARATION_FILTERS, declarationsDoor, DECLARATIONS_VIEW, {
    product: styleChoices((actor) => ({ complianceDocuments: { some: declarationWall(actor) } })),
    language: namedCodes('language', async ({ db, actor }) => (await db.complianceDocument.findMany({ where: declarationWall(actor), distinct: ['language'], select: { language: true } })).map((row) => row.language)),
    certificate: certificateChoices((actor) => ({ complianceDocuments: { some: declarationWall(actor) } })),
  }),
  filterSource(LOT_TEST_FILTERS, labDoor, QUALITY_LOTS_VIEW, {
    material: materialChoices((actor) => ({ lots: { some: labLotWall(actor) } })),
    supplier: partyChoices((actor) => ({ lots: { some: labLotWall(actor) } })),
    site: siteChoices((actor) => ({ lots: { some: labLotWall(actor) } })),
  }),
  filterSource(ASKED_DECLARATION_FILTERS, rulesDoor, SUPPLIER_DECLARATIONS_VIEW, {
    supplier: partyChoices((actor) => ({ supplierDeclarationRequests: { some: requestWall(actor) } })),
    material: materialChoices((actor) => ({ supplierDeclarationLines: { some: { request: requestWall(actor) } } })),
  }),
  filterSource(REGISTER_FILTERS, rulesDoor, REGISTER_VIEW, { product: styleChoices((actor) => ({ ppeRegisterEntries: { some: registerWall(actor) } })) }),
  // The board says a style's brand by name to everybody who reads it.
  filterSource(STATUS_BOARD_FILTERS, rulesDoor, CERTIFICATES_VIEW, { market: marketChoices, brand: partyChoices((actor) => ({ brandStyles: { some: boardWall(actor) } }), 'shown'), product: styleChoices(boardWall) }),
  filterSource(GATE_FEED_FILTERS, rulesDoor, CERTIFICATES_VIEW, { product: styleChoices((actor) => ({ AND: [boardWall(actor), { gateEvents: { some: {} } }] })), market: marketChoices }),
  filterSource(SUSTAINABILITY_CLAIM_FILTERS, claimsDoor, CLAIMS_VIEW, {
    product: (caller, ask) => styleChoices((actor) => ({ sustainabilityClaims: { some: claimWall(actor, caller.companyId) } }))(caller, ask),
    material: (caller, ask) => materialChoices((actor) => ({ sustainabilityClaims: { some: claimWall(actor, caller.companyId) } }))(caller, ask),
  }),
  // The list says the customer's name to everybody who reads it.
  filterSource(SAFETY_REPORT_FILTERS, safetyDoor, SALES_SAFETY_VIEW, {
    customer: partyChoices((actor) => ({ productSafetyReports: { some: reportWall(actor) } }), 'shown'),
    product: styleChoices((actor) => ({ productSafetyReports: { some: reportWall(actor) } })),
    owner: peopleOf(async ({ db, actor }) => (await db.productSafetyReport.findMany({ where: { AND: [reportWall(actor), { ownerId: { not: null } }] }, distinct: ['ownerId'], select: { ownerId: true } })).map((row) => row.ownerId)),
  }),
  filterSource(ACCIDENT_LOG_FILTERS, safetyDoor, SALES_SAFETY_VIEW, { product: styleChoices((actor) => ({ productSafetyReports: { some: { AND: [reportWall(actor), { accidentLog: { some: {} } }] } } })) }),
  filterSource(MATERIAL_PROFILE_FILTERS, rulesDoor, SUBSTANCES_VIEW, {
    supplier: partyChoices((actor) => ({ suppliedItems: { some: profileWall(actor) } })),
    country: namedCodes('region', async ({ db, actor }) => (await db.materialComplianceProfile.findMany({ where: { originCountry: { not: null }, item: profileWall(actor) }, distinct: ['originCountry'], select: { originCountry: true } })).flatMap((row) => row.originCountry ?? [])),
  }),
]
