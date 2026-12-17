import type { Prisma } from '@nexus/factory-db'
import { DECLARATIONS_VIEW } from '@nexus/factory-domain/compliance/declarations/permissions'
import { TECHFILES_VIEW } from '@nexus/factory-domain/compliance/techfiles/permissions'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { QUALITY_LOTS_VIEW } from '@nexus/factory-domain/quality/lab/permissions'
import { DECLARATION_FILTERS, LOT_TEST_FILTERS, TECHNICAL_FILE_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import { officeOf as declarationsDoor } from '../../../modules/compliance/declarations/common'
import { declarationWall } from '../../../modules/compliance/declarations/read'
import { officeOf as techfilesDoor } from '../../../modules/compliance/techfiles/common'
import { fileReach } from '../../../modules/compliance/techfiles/store'
import { labLotWall } from '../../../modules/quality/lab/lots'
import { officeOf as labDoor } from '../../../modules/quality/lab/store'
import { choicesOf, filterSource, materialChoices, namedCodes, partyChoices, peopleOf, siteChoices, styleChoices, type ChoicesRead, type FilterSource } from '../source'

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

/**
 * N33 — the choices of the filter bars of the compliance pages, each through the list's own door and wall. The certificates, the
 * labels and the language coverage are read whole by their page, so they say their own choices (no source here).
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
]
