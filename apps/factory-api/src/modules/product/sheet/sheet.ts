import { productNamesIn } from '../../../platform/portal/product-name'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { sheetPaper, sheetPicturesOf, type SheetDoor, type SheetFacts, type SheetLanguage } from '@nexus/factory-domain/product/sheet/paper'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { systemCallerOf } from '../../../platform/files/files'
import { appClock } from '../../../platform/portal/tasks/clock'
import { readCatalogue, type CatalogueStyle } from '../../sales/portal-ordering/catalogue'
// owr-s4-20c (wall fix): the portal door's pictures are the customer's catalogue's own (S2's ONE filter, read only).
import { shownPictures } from '../../sales/portal-ordering/catalogue-pictures'
import { portalReader } from '../../sales/portal-orders/access'
import { contextOf } from '../bom/store'
import { mainMaterialOf } from '../leathers/leathers'
import { withoutOthersPictures } from '../styles/colours-of-others'
import { readStyle } from '../styles/store'
import { pictureBytes } from '../techpack/documents'
import { renderSheet } from './pdf'
import type { SheetQuery } from './contract'
import { portalDay } from '../../../platform/portal/clock'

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
  /** The paper's language: the portal person's; at the office the customer's whose design it is, else that of the person who asks. */
  readonly language: SheetLanguage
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
 * owr-s4-20c (wall fix, the S4 lead: the customer's PDF — and the portal Sizes read's `sheet` — picked from EVERY picture of the style, so it
 * could print a priced picture, a size / body photo, a tech-pack page, a picture of a colourway not offered or of a draft revision): `shown`
 * = the files the customer's catalogue shows (sales/portal-ordering catalogue-pictures shownPictures, the ONE filter: SKETCH / PHOTO of a
 * released revision or none, of an offered colourway or none, AVAILABLE, never priced, never a size / body file, past the content wall);
 * the portal door picks its Front / Back only among them. The office door passes none (every picture of the style, as before).
 * s2-lines-tabs (the brand wall, D7): the office's paper names no customer, so a picture of a colour made for one customer is not on it.
 */
export async function pictureFilesOf(db: Reader, styleId: string, revisionId: string | null, shown: ReadonlySet<string> | null = null): Promise<{ front: string | null; back: string | null }> {
  const all = await db.styleImage.findMany({
    where: { styleId, OR: [{ revisionId: null }, ...(revisionId === null ? [] : [{ revisionId }])] },
    select: { fileId: true, view: true, revisionId: true, colourwayId: true, isMain: true, seq: true, createdAt: true, id: true },
  })
  const rows = shown === null ? await withoutOthersPictures(db, all, null) : all.filter((row) => shown.has(row.fileId))
  const ordered = [...rows].sort((a, b) => Number(b.revisionId !== null) - Number(a.revisionId !== null) || a.seq - b.seq || a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
  const { front, back } = sheetPicturesOf(ordered)
  return { front: front?.fileId ?? null, back: back?.fileId ?? null }
}

/** The main material of a revision by name. owr-s4-14b (item 10): the portal Sizes read sends the same names for the product page's
 *  MATERIALS fact. owr-s4-15b (look round 3 SP-7 / C4): the ONE rule of the gate, the leathers read and the Tech pack (leathers/leathers
 *  mainMaterialOf: the leathers, else the main line's material, else the leather lines of the material list). */
export async function materialsOf(db: Reader, styleId: string, revisionId: string | null): Promise<string[]> {
  return mainMaterialOf(db, styleId, revisionId)
}

/**
 * The facts of the sheet for one door (see the module comment); `revisionId` is the revision to read the material and pictures of.
 * `locale` = the language of the person who asks: the portal's customer reads the paper in it; the office's paper of a customer's design is in
 * that customer's own language, for it goes to them.
 */
const inLanguage = (texts: unknown, language: SheetLanguage): string | null => {
  const text = texts !== null && typeof texts === 'object' ? (texts as Record<string, unknown>)[language] : null
  return typeof text === 'string' && text.trim() !== '' ? text.trim() : null
}

async function sheetRead(db: Reader, styleId: string, revisionId: string | null, door: SheetDoor, companyId: string | null, partyId: string | null, locale: string | null = null, shown: ReadonlySet<string> | null = null): Promise<SheetRead> {
  const style = await db.style.findUnique({
    where: { id: styleId },
    select: { id: true, name: true, code: true, productType: true, productTypeProfileId: true, brandPartyId: true, sizes: true, mtmAllowed: true, ppeCategory: true, protectionSaid: true, ppeStandard: true, ppeClass: true, companyId: true },
  })
  if (!style) throw new NotFoundError('Style not found.')
  const type = style.productTypeProfileId ? await db.productTypeProfile.findUnique({ where: { id: style.productTypeProfileId }, select: { name: true, nameI18n: true } }) : null
  // The office names the customer; the portal only says whether it is the customer's own design.
  const customer = style.brandPartyId === null || door === 'portal' ? null : await db.party.findUnique({ where: { id: style.brandPartyId }, select: { tradeName: true, legalName: true, language: true } })
  const brand = style.brandPartyId === null ? null : door === 'portal' ? (style.brandPartyId === partyId ? 'yours' : null) : nameOf(customer)
  const language: SheetLanguage = customer ? (customer.language === 'it' ? 'it' : 'en') : partnerLocaleOf(locale)
  const revisions = door === 'portal' ? [] : await db.styleRevision.findMany({ where: { styleId, status: { in: ['RELEASED', 'DRAFT'] } }, select: { revision: true, status: true }, orderBy: { revision: 'desc' } })
  const owner = style.companyId ?? companyId
  const company = owner ? await db.company.findUnique({ where: { id: owner }, select: { tradeName: true, legalName: true } }) : null
  const pictures = await pictureFilesOf(db, styleId, revisionId, shown)
  return {
    language,
    facts: {
      // The one read of a product's name for a customer: the page, its paper and the file's name say the same.
      name: locale !== null ? ((await productNamesIn(db, [style.id], language)).get(style.id) ?? style.name) : style.name,
      code: style.code,
      productType: style.productType,
      typeName: type ? (inLanguage(type.nameI18n, language) ?? type.name) : null,
      customerName: brand,
      sizes: [...style.sizes],
      madeToMeasure: style.mtmAllowed && style.sizes.length === 0,
      materials: await materialsOf(db, styleId, revisionId),
      ppeCategory: style.protectionSaid ? style.ppeCategory : null,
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
  const paper = sheetPaper(read.facts, door, read.language)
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
    if (query.revisionId !== undefined && !revision) throw new NotFoundError('Version not found.')
    const person = context.audience === 'office' ? ((await db.user.findUnique({ where: { id: context.actorId }, select: { locale: true } }))?.locale ?? 'it') : 'it'
    return sheetRead(db, styleId, revision?.id ?? null, 'office', workCompany, null, person)
  })
  const bytes = await pictureBytes(caller, [read.front, read.back].filter((fileId): fileId is string => fileId !== null))
  return paint(read, 'office', bytes)
}

/**
 * The portal door's sheet of a style its catalogue offers (`offered`: the catalogue's own row of it; its `revisionNow` the newest released
 * revision it names, null: none). owr-s4-20c (look round 4 SP-5 / W67 d; design prod.js:142-143 ONE paper): ONE read for the customer's PDF
 * (portalSheetFor) and the portal Sizes read's `sheet` (the product page draws the PDF's own facts and pictures). Wall fix (the S4 lead): its
 * Front / Back only among the pictures the customer's catalogue shows (shownPictures — the content wall is in it).
 */
/**
 * owr-s4-f4b (the lead 12-05): the sheet facts of the customer's OWN design that its catalogue does not offer yet — the caller checked the
 * design is the session party's (sales/portal-ordering ownDesignsOf, the catalogue's own wall) — at its newest released revision (none:
 * the style's own facts). No picture leaves here (the catalogue's picture rule needs an offered entry).
 */
export async function portalOwnDesignSheetOf(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly styleId: string; readonly revisionId: string | null; readonly locale: string | null }): Promise<SheetRead> {
  return sheetRead(db, input.styleId, input.revisionId, 'portal', input.companyId, input.partyId, input.locale, new Set())
}

export async function portalSheetOf(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly offered: CatalogueStyle; readonly locale: string | null }): Promise<SheetRead> {
  const styleId = input.offered.id
  const revision = input.offered.revisionNow === null ? null : await db.styleRevision.findFirst({ where: { styleId, revision: input.offered.revisionNow, status: 'RELEASED' }, select: { id: true } })
  const shown = new Set(((await shownPictures(db, input.partyId, [input.offered])).get(styleId) ?? []).map((picture) => picture.id))
  return sheetRead(db, styleId, revision?.id ?? null, 'portal', input.companyId, input.partyId, input.locale, shown)
}

/**
 * The portal's read, in the tenant's scope as the person (as the portal's inTenant runs it): null when its catalogue does not offer
 * the style today (the route's 404), else the facts, with a picture walled for this customer left out. owr-s4-20c: `locale` the
 * person's language (the product's name as the customer reads it; absent: the style's name).
 */
export async function portalSheetFor(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleId: string; readonly locale?: string | null }): Promise<SheetRead | null> {
  const catalogue = await readCatalogue(db, { companyId: input.companyId, partyId: input.partyId, day: input.day, styleIds: [input.styleId] })
  const offered = catalogue.styles.get(input.styleId)
  if (!offered) return null
  return portalSheetOf(db, { companyId: input.companyId, partyId: input.partyId, offered, locale: input.locale ?? null })
}

/** GET /portal/catalogue/:styleId/sheet.pdf */
export async function portalSheet(app: FastifyInstance, request: FastifyRequest, styleId: string): Promise<SheetFile> {
  const reader = portalReader(app, request)
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.')
  const day = await portalDay(request, appClock(app).now())
  const read = await reader.inTenant((db) => portalSheetFor(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, day, styleId, locale: reader.session.person.locale }))
  // Not in the customer's catalogue: the same answer as a style that does not exist.
  if (!read) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  // The store is read after the reach check, as the tenant's system (the partner role holds no store account).
  const bytes = await pictureBytes(systemCallerOf(request)(reader.session.tenantId), [read.front, read.back].filter((fileId): fileId is string => fileId !== null))
  return paint(read, 'portal', bytes)
}
