import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { sheetPaper, sheetPicturesOf, type SheetDoor, type SheetFacts } from '@nexus/factory-domain/product/sheet/paper'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { systemCallerOf } from '../../../platform/files/files'
import { appClock } from '../../../platform/portal/tasks/clock'
import { readCatalogue } from '../../sales/portal-ordering/catalogue'
import { portalReader } from '../../sales/portal-orders/access'
import { contextOf } from '../bom/store'
import { leathersOf } from '../leathers/leathers'
import { readStyle } from '../styles/store'
import { pictureBytes } from '../techpack/documents'
import { renderSheet } from './pdf'
import type { SheetQuery } from './contract'

/**
 * owr-s4-5 step 3 (S4; brief owr-s4-server-B.md § 3 = C4, S4 lead answer 6; design prod.js:140-143, :180) — the product sheet as a
 * real PDF (./pdf.ts, factory-domain product/sheet/paper.ts for its rows), never a price:
 *
 *   GET /product/styles/:styleId/sheet.pdf?revisionId=   office, product.styles.view over the style (its brand too: another
 *                                                        customer's design is not found). The revision asked (of this style,
 *                                                        else 404), else the newest released, else the newest, gives the
 *                                                        material and the pictures; REVISION names the newest released and the
 *                                                        newest draft.
 *   GET /portal/catalogue/:styleId/sheet.pdf             the customer's portal session (portal.catalogue.view, its party), only
 *                                                        for a style its catalogue offers today — the catalogue's OWN check
 *                                                        (sales/portal-ordering readCatalogue, as GET /portal/catalogue/:styleId/
 *                                                        sizes uses it): any other style is the same 404. No code, no revision;
 *                                                        the newest RELEASED revision's material and pictures; a picture whose
 *                                                        content names another customer never prints (platform/files/content-wall).
 *
 * The pictures: the style's StyleImage — the revision's own first, then one of no revision — picked by the domain's ONE rule
 * (sheetPicturesOf: the FRONT / BACK views, else the main picture and the next one; owr-s4-14b, look SP-4). Their bytes as the tech
 * pack reads them (techpack/documents pictureBytes: AVAILABLE JPEG or PNG
 * within the limits, its sha256 checked); none, or a picture the PDF cannot embed: the tile says "No picture" (the reason is not
 * printed). For the portal the store is read as the tenant's system after the reach check (the partner role holds no store
 * account). Answer: the PDF and its file name "<Name>-product-sheet.pdf".
 */

type Reader = FactoryClient | CommandTx

export interface SheetFile {
  readonly pdf: Buffer
  readonly fileName: string
}

const nameOf = (row: { readonly tradeName: string | null; readonly legalName: string } | null): string | null => (row ? row.tradeName?.trim() || row.legalName : null)

export interface SheetRead {
  readonly facts: SheetFacts
  /** The FRONT and BACK pictures' files (null: none). */
  readonly front: string | null
  readonly back: string | null
}

/**
 * The front and back pictures of a style for a revision. owr-s4-14b (look SP-4: the PDF drew "No picture" in both tiles while the page's
 * Design card showed the front picture — it took only pictures marked FRONT / BACK, and a picture of no view, as the seed's and most
 * uploads, never printed): the domain's ONE rule (product/sheet/paper sheetPicturesOf), the one the page's preview follows — the FRONT
 * view, else the main picture, else the first; the BACK view, else the next picture of no view. The revision's own pictures first, then
 * the ones of no revision, each in the gallery's order (its place, then the oldest).
 */
async function pictureFilesOf(db: Reader, styleId: string, revisionId: string | null): Promise<{ front: string | null; back: string | null }> {
  const rows = await db.styleImage.findMany({
    where: { styleId, OR: [{ revisionId: null }, ...(revisionId === null ? [] : [{ revisionId }])] },
    select: { fileId: true, view: true, revisionId: true, isMain: true, seq: true, createdAt: true, id: true },
  })
  const ordered = [...rows].sort((a, b) => Number(b.revisionId !== null) - Number(a.revisionId !== null) || a.seq - b.seq || a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
  const { front, back } = sheetPicturesOf(ordered)
  return { front: front?.fileId ?? null, back: back?.fileId ?? null }
}

/** The leathers' names (the main one first), else the main line's material, of a revision. owr-s4-14b (item 10): the portal Sizes
 *  read sends the same names for the product page's MATERIALS fact (ONE rule for the sheet and the page). */
export async function materialsOf(db: Reader, styleId: string, revisionId: string | null): Promise<string[]> {
  if (revisionId === null) return []
  const { leathers } = await leathersOf(db, styleId, revisionId)
  if (leathers.length > 0) return leathers.map((leather) => leather.name)
  const main = await db.bomLine.findFirst({ where: { revisionId, isMain: true }, select: { itemId: true } })
  const item = main ? await db.item.findUnique({ where: { id: main.itemId }, select: { name: true } }) : null
  return item ? [item.name] : []
}

/** The facts of the sheet for one door (see the module comment); `revisionId` is the revision to read the material and pictures of. */
async function sheetRead(db: Reader, styleId: string, revisionId: string | null, door: SheetDoor, companyId: string | null, partyId: string | null): Promise<SheetRead> {
  const style = await db.style.findUnique({
    where: { id: styleId },
    select: { name: true, code: true, productType: true, productTypeProfileId: true, brandPartyId: true, sizes: true, mtmAllowed: true, ppeCategory: true, ppeStandard: true, ppeClass: true, companyId: true },
  })
  if (!style) throw new NotFoundError('Style not found.')
  const type = style.productTypeProfileId ? await db.productTypeProfile.findUnique({ where: { id: style.productTypeProfileId }, select: { name: true } }) : null
  // The office names the customer; the portal only says whether it is the customer's own design.
  const brand = style.brandPartyId === null ? null : door === 'portal' ? (style.brandPartyId === partyId ? 'yours' : null) : nameOf(await db.party.findUnique({ where: { id: style.brandPartyId }, select: { tradeName: true, legalName: true } }))
  const revisions = door === 'portal' ? [] : await db.styleRevision.findMany({ where: { styleId, status: { in: ['RELEASED', 'DRAFT'] } }, select: { revision: true, status: true }, orderBy: { revision: 'desc' } })
  const owner = style.companyId ?? companyId
  const company = owner ? await db.company.findUnique({ where: { id: owner }, select: { tradeName: true, legalName: true } }) : null
  const pictures = await pictureFilesOf(db, styleId, revisionId)
  return {
    facts: {
      name: style.name,
      code: style.code,
      productType: style.productType,
      typeName: type?.name ?? null,
      customerName: brand,
      sizes: [...style.sizes],
      madeToMeasure: style.mtmAllowed && style.sizes.length === 0,
      materials: await materialsOf(db, styleId, revisionId),
      ppeCategory: style.ppeCategory,
      ppeStandard: style.ppeStandard,
      ppeClass: style.ppeClass,
      released: revisions.find((row) => row.status === 'RELEASED')?.revision ?? null,
      draft: revisions.find((row) => row.status === 'DRAFT')?.revision ?? null,
      companyName: nameOf(company),
    },
    ...pictures,
  }
}

async function paint(read: SheetRead, door: SheetDoor, bytes: ReadonlyMap<string, Buffer>): Promise<SheetFile> {
  const paper = sheetPaper(read.facts, door)
  const pdf = await renderSheet(paper, { front: read.front ? (bytes.get(read.front) ?? null) : null, back: read.back ? (bytes.get(read.back) ?? null) : null }, serverClock.now())
  return { pdf, fileName: paper.fileName }
}

/** GET /product/styles/:styleId/sheet.pdf?revisionId= */
export async function officeSheet(caller: CommandCaller, styleId: string, query: SheetQuery): Promise<SheetFile> {
  const context = contextOf(caller)
  // product.styles.view over the style and its brand: another customer's design is not found.
  await readStyle(caller, styleId)
  const workCompany = context.audience === 'office' ? (context.companyId ?? null) : null
  const read = await caller.withClient(async (db) => {
    const revision =
      query.revisionId !== undefined
        ? await db.styleRevision.findFirst({ where: { id: query.revisionId, styleId }, select: { id: true } })
        : ((await db.styleRevision.findFirst({ where: { styleId, status: 'RELEASED' }, select: { id: true }, orderBy: { revision: 'desc' } })) ??
          (await db.styleRevision.findFirst({ where: { styleId }, select: { id: true }, orderBy: { revision: 'desc' } })))
    if (query.revisionId !== undefined && !revision) throw new NotFoundError('Revision not found.')
    return sheetRead(db, styleId, revision?.id ?? null, 'office', workCompany, null)
  })
  const bytes = await pictureBytes(caller, [read.front, read.back].filter((fileId): fileId is string => fileId !== null))
  return paint(read, 'office', bytes)
}

/**
 * The portal's read, in the tenant's scope as the person (as the portal's inTenant runs it): null when its catalogue does not offer
 * the style today (the route's 404), else the facts, with a picture walled for this customer left out.
 */
export async function portalSheetFor(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleId: string }): Promise<SheetRead | null> {
  const catalogue = await readCatalogue(db, { companyId: input.companyId, partyId: input.partyId, day: input.day, styleIds: [input.styleId] })
  const offered = catalogue.styles.get(input.styleId)
  if (!offered) return null
  const revision = offered.revisionNow === null ? null : await db.styleRevision.findFirst({ where: { styleId: input.styleId, revision: offered.revisionNow, status: 'RELEASED' }, select: { id: true } })
  const read = await sheetRead(db, input.styleId, revision?.id ?? null, 'portal', input.companyId, input.partyId)
  const walled = await contentWalledFor(db, input.partyId, [read.front, read.back].filter((fileId): fileId is string => fileId !== null))
  return { ...read, front: read.front && !walled.has(read.front) ? read.front : null, back: read.back && !walled.has(read.back) ? read.back : null }
}

/** GET /portal/catalogue/:styleId/sheet.pdf */
export async function portalSheet(app: FastifyInstance, request: FastifyRequest, styleId: string): Promise<SheetFile> {
  const reader = portalReader(app, request)
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.')
  const day = businessDate(appClock(app).now())
  const read = await reader.inTenant((db) => portalSheetFor(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, day, styleId }))
  // Not in the customer's catalogue: the same answer as a style that does not exist.
  if (!read) throw new NotFoundError('Style not found.')
  // The store is read after the reach check, as the tenant's system (the partner role holds no store account).
  const bytes = await pictureBytes(systemCallerOf(request)(reader.session.tenantId), [read.front, read.back].filter((fileId): fileId is string => fileId !== null))
  return paint(read, 'portal', bytes)
}
