import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { KIND_ZONES, PROTECTOR_POCKETS } from '@nexus/factory-domain/product/protectors/rules'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { systemCallerOf } from '../../../platform/files/files'
import { appClock } from '../../../platform/portal/tasks/clock'
import { portalReader } from '../../sales/portal-orders/access'
import { readCatalogue } from '../../sales/portal-ordering/catalogue'
import { REVISION_COLUMNS, STYLE_COLUMNS } from '../bom/store'
import { mainPictures } from '../images/main-picture'
import { smallAddresses, type PresignFile } from '../images/small-pictures'
import { loadSpec, specViewOf } from '../measures/store'
import { materialsOf, portalOwnDesignSheetOf, portalSheetOf, type SheetRead } from '../sheet/sheet'
import { ownDesignsOf } from '../../sales/portal-ordering/own-designs' // owr-s4-f4b: the catalogue's own wall for the customer's own designs
import type { CatalogueSizesView } from './contract'
import { can } from '@nexus/factory-domain/core/permissions' // owr-s4-f4
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions' // owr-s4-f4
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers' // owr-s4-f4
import { measurementOf } from '../styles/orders' // owr-s4-f4: the office's ONE rule of a rider's sheet (FILE · TYPED · MISSING)
import { OPEN_ORDER } from '../styles/order-reach' // owr-s4-f4: the office's open orders (Where it is used, Riders' sheets)
import { portalDay } from '../../../platform/portal/clock'

/**
 * owb-pd4s s.3 (S4 products; design order-workflow-2026-11-25 § 5q "Customer": "the size table of the range, its own measurement
 * sheets, how to measure, the protectors. Nothing to type"): `GET /portal/catalogue/:styleId/sizes`, the customer's portal session
 * (portal.catalogue.view, its party). Read in the tenant's scope as the person, only for a style this customer's catalogue offers
 * today — the catalogue's OWN check (modules/sales/portal-ordering/catalogue readCatalogue, as GET /portal/catalogue/:styleId and the
 * fibres read use it; never copied): another customer's design, a draft or archived style and an unknown id are one and the same 404.
 *
 *   sizes      the style's range and base size; mode MADE_TO_MEASURE for a made-to-measure style with no range, else SIZES
 *   points     the live measurement spec (DRAFT or APPROVED) of the style's newest RELEASED revision (the catalogue's revisionNow):
 *              each point's code, its name in the person's language, how to measure it, and its value per size in millimetres
 *              (a point typed in centimetres × 10); no revision named → no point. A DRAFT revision's numbers never leave.
 *   protectors that revision's protector placement: each pocket with its highest level, plus the usual zones of the product's kind
 *              (a jacket: shoulders, elbows, back; a suit: shoulders, elbows, back, hips, knees; trousers: hips, knees) at NONE when
 *              nothing is placed there; in the pockets' order. No released revision → none.
 *   materials  owr-s4-14b (item 10; design prod.js:81 portal "Materials"): that revision's material names as the customer's product
 *              sheet PDF prints them (product/sheet materialsOf: the leathers, the main one first, else the main line's material);
 *              no released revision → none. Names only: never a code, a supplier, a cost or a price.
 *   picture    the style's main picture past the content wall (platform/files/content-wall: a picture whose content names another
 *              customer never leaves), as its SMALL preview presigned for 60 seconds as the tenant's system after the read (the
 *              partner role holds no store account); none without a small preview.
 *   sheet      owr-s4-20c (look round 4 SP-5 / W67 d; design prod.js:142-143 ONE paper): the facts and the Front / Back files of the
 *              customer's sheet PDF — the PDF's own read (product/sheet portalSheetOf), so the product page's sheet IS the PDF: its
 *              name, TYPE, both picture slots and its foot. Without its code, its revision numbers and any customer's name.
 * Never a cost, a price, a revision number, a route, a worker or a tolerance.
 */

/** owr-s4-20c: the customer's sheet PDF's facts as the Sizes read sends them (never the code, the revisions or a customer's name). */
export function sheetAnswerOf(read: SheetRead): CatalogueSizesView['sheet'] {
  const { facts } = read
  return {
    name: facts.name,
    productType: facts.productType,
    typeName: facts.typeName,
    yours: facts.customerName !== null,
    sizes: [...facts.sizes],
    madeToMeasure: facts.madeToMeasure,
    materials: [...facts.materials],
    ppeCategory: facts.ppeCategory,
    ppeStandard: facts.ppeStandard,
    ppeClass: facts.ppeClass,
    companyName: facts.companyName,
    front: read.front,
    back: read.back,
  }
}

// owr-s4-6 (C7): the usual protector zones of a kind live in the domain now (KIND_ZONES), read by this page and the office's Sizes tab.

export interface PortalSizesInput {
  readonly companyId: string
  readonly partyId: string
  readonly day: BusinessDate
  readonly styleId: string
  /** The person's language (it, en …); a point's name in it when the library has one. */
  readonly locale: string | null
  /** owr-s4-f4 (row 5): the person may read the customer's orders (portal.salesOrders.view): its measurement sheets come too. */
  readonly readsOrders?: boolean
}

/** The answer without its picture's address, and the picture's file to presign (null: none). */
export interface PortalSizesRead {
  readonly answer: Omit<CatalogueSizesView, 'picture'>
  readonly pictureFile: PresignFile | null
}

/** A spec value in millimetres: centimetres × 10, to two places; null when not a number. */
export function millimetres(nominal: string, uom: string): number | null {
  const value = Number(nominal)
  if (!Number.isFinite(value)) return null
  return Math.round((uom === 'CM' ? value * 10 : value) * 100) / 100
}

/** Each placed pocket with its highest level, and the usual zones of the kind at NONE; in the pockets' order. */
export function protectorZones(productType: string, placements: readonly { readonly pocket: string; readonly level: string }[]): CatalogueSizesView['protectors'] {
  const highest = new Map<string, string>()
  for (const placement of placements) if ((highest.get(placement.pocket) ?? '') < placement.level) highest.set(placement.pocket, placement.level)
  const usual = KIND_ZONES[productType] ?? []
  return PROTECTOR_POCKETS.filter((pocket) => usual.includes(pocket) || highest.has(pocket)).map((zone): CatalogueSizesView['protectors'][number] => {
    const level = highest.get(zone)
    return { zone, level: level === '2' ? 'LEVEL_2' : level === '1' ? 'LEVEL_1' : 'NONE' }
  })
}

/** The style's main picture, as the presign needs it, when this customer may see it (the content wall); else null. */
async function pictureFileOf(db: FactoryClient, partyId: string, styleId: string): Promise<PresignFile | null> {
  const main = (await mainPictures(db, [styleId], partyId)).get(styleId)
  if (!main) return null
  const file = await db.storedFile.findUnique({ where: { id: main.fileId }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } })
  if (!file) return null
  const walled = await contentWalledFor(db, partyId, [file.id])
  return walled.has(file.id) ? null : file
}

/**
 * owr-s4-f4 (PRODUCTS row 5; prototype prod.js:205 `os.filter((o) => !portal || o.cust === …)`, :211): the customer's OWN open order
 * lines of a made-to-measure style and whether each rider's sheet is here. WALL: this read runs in the tenant's scope, so every query
 * names the session's party itself (the line's and its order's) — another customer's line never comes back. The state is the office's
 * ONE rule (product/styles/orders measurementOf: a MEASUREMENTS file on the line, else a typed profile, else missing).
 */
export async function measurementSheetsOf(db: FactoryClient, input: { readonly partyId: string; readonly styleId: string; readonly locale: string | null | undefined }): Promise<NonNullable<CatalogueSizesView['sheets']>> {
  const lines = await db.salesOrderLine.findMany({
    where: { takenOut: false, partyId: input.partyId, styleId: input.styleId, kind: 'MADE_TO_MEASURE', order: { is: { AND: [{ partyId: input.partyId }, OPEN_ORDER] } } },
    select: { id: true, orderId: true, kind: true, measurementProfileId: true, order: { select: { customerSeq: true } } },
    orderBy: [{ order: { orderDate: 'desc' } }, { orderId: 'asc' }, { seq: 'asc' }],
    take: 100,
  })
  if (lines.length === 0) return []
  const orderIds = [...new Set(lines.map((line) => line.orderId))]
  // The piece number: the line's place among its order's goods lines (the Prices sheet's "Piece n", never the stored 10, 20 …).
  const siblings = await db.salesOrderLine.findMany({ where: { takenOut: false, partyId: input.partyId, orderId: { in: orderIds }, kind: { not: 'FEE' } }, select: { id: true, orderId: true }, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }] })
  const pieceOf = new Map<string, number>()
  for (const orderId of orderIds) siblings.filter((row) => row.orderId === orderId).forEach((row, at) => pieceOf.set(row.id, at + 1))
  const files = await db.storedFile.findMany({ where: { recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) }, category: 'MEASUREMENTS', status: 'AVAILABLE', supersededAt: null }, select: { recordId: true }, distinct: ['recordId'] })
  const withFile = new Set(files.map((file) => file.recordId))
  const language = (input.locale ?? '').slice(0, 2).toLowerCase() === 'it' ? 'it' : 'en'
  return lines.map((line) => ({
    orderId: line.orderId,
    number: customerNumberOf('ORDER', line.order.customerSeq)?.words[language] ?? null,
    piece: pieceOf.get(line.id) ?? 1,
    state: measurementOf(line.kind, withFile.has(line.id), line.measurementProfileId) ?? 'MISSING',
  }))
}

/** The Sizes of one style for one customer on a day; null when its catalogue does not offer the style (the route's 404). */
export async function portalSizesFor(db: FactoryClient, input: PortalSizesInput): Promise<PortalSizesRead | null> {
  const catalogue = await readCatalogue(db, { companyId: input.companyId, partyId: input.partyId, day: input.day, styleIds: [input.styleId] })
  const offered = catalogue.styles.get(input.styleId) ?? null
  // owr-s4-f4b (the lead 12-05; walk F4a): the customer's OWN design its catalogue does not offer yet ("The factory works on it") reads its
  // Sizes too — through the catalogue's SAME wall (portal-ordering ownDesignsOf: brandPartyId = the session's party, this portal's company
  // or every company, not archived). Any other style: null (the route's 404), another customer's design included.
  const own = offered ? null : (await ownDesignsOf(db, { companyId: input.companyId, partyId: input.partyId, offered: [], styleId: input.styleId }))[0] ?? null
  if (!offered && !own) return null
  const style = await db.style.findUnique({ where: { id: input.styleId }, select: { ...STYLE_COLUMNS, productType: true, mtmAllowed: true } })
  if (!style) return null
  const pictureFile = await pictureFileOf(db, input.partyId, style.id)
  const mode = style.mtmAllowed && style.sizes.length === 0 ? ('MADE_TO_MEASURE' as const) : ('SIZES' as const)
  // owr-s4-f4 (row 5): a made-to-measure product's own sheets, for a person who reads the orders (none for a product in sizes).
  const sheets = mode === 'MADE_TO_MEASURE' && input.readsOrders === true ? await measurementSheetsOf(db, { partyId: input.partyId, styleId: style.id, locale: input.locale }) : []
  const base = { mode, sizes: [...style.sizes], baseSize: style.baseSize, sheets }
  // owr-s4-20c: the customer's sheet PDF's own read (the same revision the catalogue names).
  // owr-s4-f4b: an own design not offered reads its newest released revision (none yet: no points, no protectors, no materials).
  const revision = offered
    ? offered.revisionNow === null ? null : await db.styleRevision.findFirst({ where: { styleId: style.id, revision: offered.revisionNow, status: 'RELEASED' }, select: REVISION_COLUMNS })
    : await db.styleRevision.findFirst({ where: { styleId: style.id, status: 'RELEASED' }, select: REVISION_COLUMNS, orderBy: { revision: 'desc' } })
  const sheet = sheetAnswerOf(
    offered
      ? await portalSheetOf(db, { companyId: input.companyId, partyId: input.partyId, offered, locale: input.locale })
      : await portalOwnDesignSheetOf(db, { companyId: input.companyId, partyId: input.partyId, styleId: style.id, revisionId: revision?.id ?? null, locale: input.locale }),
  )
  if (!revision) return { answer: { ...base, points: [], protectors: [], materials: [], sheet }, pictureFile }

  const spec = specViewOf(await loadSpec(db, style, revision))
  const language = (input.locale ?? '').slice(0, 2).toLowerCase()
  const points = spec.spec === null
    ? []
    : spec.points.map((point) => ({
        code: point.code,
        name: (language ? point.nameI18n?.[language] : undefined) ?? point.name,
        howTo: point.howTo?.trim() ? point.howTo : null,
        values: Object.fromEntries(point.cells.map((cell) => [cell.size, cell.value ? millimetres(cell.value.nominal, point.uom) : null])),
      }))
  const placements = await db.protectorPlacement.findMany({ where: { revisionId: revision.id }, select: { pocket: true, level: true }, orderBy: { seq: 'asc' } })
  return { answer: { ...base, points, protectors: protectorZones(style.productType, placements), materials: await materialsOf(db, style.id, revision.id), sheet }, pictureFile }
}

/** GET /portal/catalogue/:styleId/sizes (the customer's portal session; read as the person). */
export async function catalogueSizes(app: FastifyInstance, request: FastifyRequest, styleId: string): Promise<CatalogueSizesView> {
  const reader = portalReader(app, request)
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.')
  const day = await portalDay(request, appClock(app).now())
  const readsOrders = can(reader.actor, PORTAL_SALES_ORDERS_VIEW, { companyId: reader.session.company.id, partyId: reader.session.partyId }) // owr-s4-f4
  const read = await reader.inTenant((db) => portalSizesFor(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, day, styleId, locale: reader.session.person.locale, readsOrders }))
  // Not in the customer's catalogue: the same answer as a style that does not exist.
  if (!read) throw new NotFoundError('Style not found.')
  // The store is called after the read, as the tenant's system (the partner role holds no store account).
  const file = read.pictureFile
  const address = file ? (await smallAddresses(systemCallerOf(request)(reader.session.tenantId), [file])).get(file.id) : undefined
  return { ...read.answer, picture: file && address ? { fileId: file.id, url: address.url } : null }
}
