import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { dispositionOf, PREVIEW_URL_SECONDS } from '@nexus/factory-domain/files/preview/rules'
import { isStrippable } from '@nexus/factory-domain/files/thumbs/strip'
import { isPictureType } from '@nexus/factory-domain/product/images/rules'
import type { CommandCaller } from '../../../core/command'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { presignedView, storeCall, systemCallerOf } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { appClock } from '../../../platform/portal/tasks/clock'
import { smallAddresses, type PresignFile } from '../../product/images/small-pictures'
import { portalReader } from '../portal-orders/access'
import { DRAFT_REQUEST, LISTED_REQUEST, OFFERED_REQUEST } from '../portal-orders/store'
import { offersOf, offerStands } from './offers'
import { readCatalogue, type CatalogueStyle } from './catalogue'
import { LIVE_LINE } from './store'
import { companyDay } from '../../../core/zones'

/**
 * owb-pd-lm18s (LOOK MATCH of the customer's Products, A8 + A9; lead 88's yes, S1's yes in shared-asks 22:21): what the portal's
 * catalogue shows beside each style — ADDITIVE read fields on S1's catalogue reads, and one picture-bytes route. Every answer is the
 * signed-in customer's own, read in the tenant's scope after today's reach check (./catalogue readCatalogue: a style of another
 * brand's own label, a draft or archived style and an unknown id are never in it).
 *
 *   which pictures  a style's gallery (StyleImage): a flat or a photo (never a tech-pack PAGE: its callouts hold construction and
 *                   measures), of the style or of a RELEASED revision (a draft revision's picture never leaves), of no colourway
 *                   or of a colourway the catalogue offers; its file AVAILABLE, a picture type, a picture or an attachment (never
 *                   a document, a certificate or a fiscal file), never `priced`, never a body / made-to-measure / measurement
 *                   file, and past the portal's content wall (platform/files/content-wall contentWalledFor: a picture whose
 *                   content, or its source's, names another customer is left out, uncounted). So "Your designs" show the
 *                   customer's own designs only, the factory's range its range pictures only.
 *   the row's       `picture { fileId, small }`: the style's main picture, else its first offered colourway's own picture;
 *   picture         `small` says the ~320 px preview exists (the portal is shown nothing else of a photo).
 *   colours[].hex   the colour library's hex of each offered colourway (Colour.hex; null: none).
 *   orders          the customer's OWN orders with the style (its party, the portal's company; a cancelled one left out); owr-s2-fl3:
 *                   + its DRAFT orders for a reader who keeps drafts (ordersWith).
 *   style.pictures  GET /portal/catalogue/:styleId: the Design sheet's pictures that can be shown (a stripped copy exists), main
 *                   first, at most DESIGN_PICTURES_MAX, each with its side read from its caption (front / back; else null) and
 *                   its two addresses.
 *   the bytes       GET /portal/catalogue/pictures?styleIds=a,b: each asked style in the catalogue with a row picture that can be
 *                   shown: `url` the stripped copy (EXIF and position removed: what a portal is shown of a photo), `smallUrl` its
 *                   ~320 px preview, both presigned for 60 seconds as the tenant's system after the reads (the partner role
 *                   holds no store account); a style not in the catalogue, or without such a picture, is simply absent.
 * Never a price, a cost, a size number or an office-only file.
 */

export type PictureSide = 'FRONT' | 'BACK'

/** The most styles one bytes read takes (a page of cards). */
export const CATALOGUE_PICTURES_MAX = 60
/** The most pictures the Design sheet shows. */
export const DESIGN_PICTURES_MAX = 12

/** A gallery picture the customer may be shown, its file as the presign needs it. */
export interface ShownPicture extends PresignFile {
  readonly styleId: string
  readonly colourwayId: string | null
  readonly isMain: boolean
  readonly side: PictureSide | null
}

const FRONT = /\b(front|fronte|davanti)\b/i
const BACK = /\b(back|retro|dietro)\b/i

/** A flat's side from its caption ("Front", "Retro" …); null: none said. */
export function sideOf(caption: string | null): PictureSide | null {
  if (!caption) return null
  if (FRONT.test(caption)) return 'FRONT'
  if (BACK.test(caption)) return 'BACK'
  return null
}

/** A picture the portal can be shown at all: its stripped copy (and so its small preview) exists. */
export const canShow = (file: Pick<PresignFile, 'thumbnailKey' | 'contentType'>): boolean => file.thumbnailKey !== null && isStrippable(file.contentType)

/** The files never shown in the catalogue: body, made-to-measure and measurement files. */
const SIZE_OR_BODY = ['BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO', 'MEASUREMENTS'] as const

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

/** The gallery pictures of the catalogue's styles this customer may be shown, per style, main first then in gallery order. */
export async function shownPictures(db: FactoryClient, partyId: string, styles: readonly CatalogueStyle[]): Promise<Map<string, ShownPicture[]>> {
  const out = new Map<string, ShownPicture[]>()
  if (styles.length === 0) return out
  const styleIds = styles.map((style) => style.id)
  const offered = new Set(styles.flatMap((style) => style.colourways.filter((colourway) => colourway.available).map((colourway) => colourway.id)))
  const released = new Set((await db.styleRevision.findMany({ where: { styleId: { in: styleIds }, status: 'RELEASED' }, select: { id: true } })).map((row) => row.id))
  const images = (
    await db.styleImage.findMany({
      where: { styleId: { in: styleIds }, kind: { in: ['SKETCH', 'PHOTO'] } },
      select: { styleId: true, revisionId: true, colourwayId: true, fileId: true, isMain: true, caption: true },
      orderBy: [{ isMain: 'desc' }, { seq: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    })
  ).filter((image) => (image.revisionId === null || released.has(image.revisionId)) && (image.colourwayId === null || offered.has(image.colourwayId)))
  if (images.length === 0) return out
  const files = await db.storedFile.findMany({
    where: {
      id: { in: unique(images.map((image) => image.fileId)) },
      status: 'AVAILABLE',
      priced: false,
      kind: { in: ['PHOTO', 'ATTACHMENT'] },
      OR: [{ category: null }, { category: { notIn: [...SIZE_OR_BODY] } }],
    },
    select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true },
  })
  const pictures = files.filter((file) => isPictureType(file.contentType))
  const walled = pictures.length > 0 ? await contentWalledFor(db, partyId, pictures.map((file) => file.id)) : new Set<string>()
  const byId = new Map(pictures.filter((file) => !walled.has(file.id)).map((file) => [file.id, file]))
  for (const image of images) {
    const file = byId.get(image.fileId)
    if (!file) continue
    const list = out.get(image.styleId) ?? []
    list.push({ ...file, styleId: image.styleId, colourwayId: image.colourwayId, isMain: image.isMain, side: sideOf(image.caption) })
    out.set(image.styleId, list)
  }
  return out
}

/** The row's picture: the style's main picture, else its first offered colourway's own picture (in the catalogue's order). */
export function rowPictureOf(style: CatalogueStyle, pictures: readonly ShownPicture[]): ShownPicture | null {
  const main = pictures.find((picture) => picture.isMain)
  if (main) return main
  for (const colourway of style.colourways) {
    if (!colourway.available) continue
    const own = pictures.find((picture) => picture.colourwayId === colourway.id)
    if (own) return own
  }
  return null
}

/** The colour library's hex of each colourway asked (null: none). */
export async function hexesOf(db: FactoryClient, colourwayIds: readonly string[]): Promise<Map<string, string | null>> {
  if (colourwayIds.length === 0) return new Map()
  const rows = await db.colourway.findMany({ where: { id: { in: unique(colourwayIds) } }, select: { id: true, colour: { select: { hex: true } } } })
  return new Map(rows.map((row) => [row.id, row.colour?.hex ?? null]))
}

/**
 * The customer's OWN orders with each style: its party, the portal's company, goods lines, a cancelled order left out.
 * owr-s4-29 (F1; S2's yes; design prod.js:36 `prodOrders` — the card :148 and the product page :85 count ONE list): + its requests the
 * portal's order list shows (portal-orders/store LISTED_REQUEST: the SENT ones, and those whose offer stands; an accepted one is its order, counted once) with a line
 * still in it (LIVE_LINE) that names the style — so the card's count is the rows the product page lists (its ALL chip, a cancelled
 * order left out). Read in the tenant's scope: the party and the company are named here, never another customer's request.
 * owr-s2-fl3 (plan row 8; design prod.js:34 `prodOrders` counts drafts): `drafts` — the reader keeps drafts (portal-orders/access
 * isDraftKeeper, the Orders page's own rule) — counts its customer's DRAFT orders too (DRAFT_REQUEST), with a line still in it naming the
 * style: the rows the product page lists with the list's drafts option. A reader without the right counts as before (never a draft it
 * cannot open).
 */
export async function ordersWith(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly styleIds: readonly string[]; readonly drafts: boolean }): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (input.styleIds.length === 0) return out
  const styleIds = unique(input.styleIds)
  const statuses: ('SENT' | 'DRAFT')[] = input.drafts ? [LISTED_REQUEST.status, DRAFT_REQUEST.status] : [LISTED_REQUEST.status]
  const lines = await db.salesOrderLine.findMany({
    where: { styleId: { in: styleIds }, partyId: input.partyId, companyId: input.companyId, kind: { not: 'FEE' }, order: { status: { not: 'CANCELLED' } } },
    select: { styleId: true, orderId: true },
    distinct: ['styleId', 'orderId'],
  })
  const asked = await db.portalOrderRequestLine.findMany({
    where: { styleId: { in: styleIds }, partyId: input.partyId, ...LIVE_LINE, request: { partyId: input.partyId, companyId: input.companyId, OR: [{ status: { in: statuses } }, OFFERED_REQUEST] } },
    select: { styleId: true, requestId: true, request: { select: { status: true, quoteId: true } } },
    distinct: ['styleId', 'requestId'],
  })
  const offers = await offersOf(db, { ids: asked.map((line) => line.request.quoteId), partyId: input.partyId })
  const listed = asked.filter(({ request }) => request.status !== 'ACCEPTED' || offerStands(offers.get(request.quoteId ?? '')))
  for (const line of lines) out.set(line.styleId, (out.get(line.styleId) ?? 0) + 1)
  for (const line of listed) if (line.styleId !== null) out.set(line.styleId, (out.get(line.styleId) ?? 0) + 1)
  return out
}

/** What the catalogue's cards carry beside S1's fields, for the styles of one read. */
export interface CardExtras {
  readonly pictures: ReadonlyMap<string, ShownPicture[]>
  readonly hexes: ReadonlyMap<string, string | null>
  readonly orders: ReadonlyMap<string, number>
}

export async function cardExtrasOf(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly styles: readonly CatalogueStyle[]; readonly drafts: boolean }): Promise<CardExtras> {
  const pictures = await shownPictures(db, input.partyId, input.styles)
  const hexes = await hexesOf(db, input.styles.flatMap((style) => style.colourways.filter((colourway) => colourway.available).map((colourway) => colourway.id)))
  const orders = await ordersWith(db, { companyId: input.companyId, partyId: input.partyId, styleIds: input.styles.map((style) => style.id), drafts: input.drafts })
  return { pictures, hexes, orders }
}

/** A card's additive fields (owb-pd-lm18s): its picture, its colours' hex (by colourway id) and the customer's orders with it. */
export function cardFieldsOf(style: CatalogueStyle, extras: CardExtras): { picture: { fileId: string; small: boolean } | null; hexOf: (colourwayId: string) => string | null; orders: number } {
  const picture = rowPictureOf(style, extras.pictures.get(style.id) ?? [])
  return {
    picture: picture ? { fileId: picture.id, small: canShow(picture) } : null,
    hexOf: (colourwayId) => extras.hexes.get(colourwayId) ?? null,
    orders: extras.orders.get(style.id) ?? 0,
  }
}

/** The stripped copy's and the small preview's addresses of each file (one presign each per distinct file), after the reads. */
export async function pictureAddresses(caller: CommandCaller, files: readonly PresignFile[]): Promise<Map<string, { url: string; smallUrl: string; expiresAt: string }>> {
  const shown = [...new Map(files.filter(canShow).map((file) => [file.id, file])).values()]
  const out = new Map<string, { url: string; smallUrl: string; expiresAt: string }>()
  if (shown.length === 0) return out
  const small = await smallAddresses(caller, shown)
  const runtime = processFiles()
  for (const file of shown) {
    const preview = small.get(file.id)
    if (!preview) continue
    const request = await storeCall(() =>
      runtime.storage.presignDownload(caller, file.storeAccountId, { key: file.thumbnailKey!, contentType: file.contentType, disposition: dispositionOf('inline', file.originalName), expiresInSeconds: PREVIEW_URL_SECONDS, now: runtime.clock.now() }),
    )
    const stripped = presignedView(request)
    out.set(file.id, { url: stripped.url, smallUrl: preview.url, expiresAt: stripped.expiresAt < preview.expiresAt ? stripped.expiresAt : preview.expiresAt })
  }
  return out
}

/** The Design sheet's pictures of one style, the files to presign (the caller adds the addresses). */
export function designPicturesOf(pictures: readonly ShownPicture[]): ShownPicture[] {
  return pictures.filter(canShow).slice(0, DESIGN_PICTURES_MAX)
}

/** The row pictures that can be shown of the asked styles this customer's catalogue offers today (the bytes route's read). */
export async function cataloguePictureFiles(db: FactoryClient, input: { readonly companyId: string; readonly partyId: string; readonly day: BusinessDate; readonly styleIds: readonly string[] }): Promise<Map<string, ShownPicture>> {
  const catalogue = await readCatalogue(db, { companyId: input.companyId, partyId: input.partyId, day: input.day, styleIds: input.styleIds })
  const styles = [...catalogue.styles.values()]
  const pictures = await shownPictures(db, input.partyId, styles)
  const out = new Map<string, ShownPicture>()
  for (const style of styles) {
    const picture = rowPictureOf(style, pictures.get(style.id) ?? [])
    if (picture && canShow(picture)) out.set(style.id, picture)
  }
  return out
}

/** GET /portal/catalogue/pictures?styleIds=a,b (see the module's head). */
export async function cataloguePictures(app: FastifyInstance, request: FastifyRequest, styleIds: readonly string[]): Promise<{ pictures: { styleId: string; fileId: string; url: string; smallUrl: string; expiresAt: string }[]; asOf: string }> {
  const reader = portalReader(app, request)
  const now = appClock(app).now()
  const files = await reader.inTenant(async (db) => cataloguePictureFiles(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, day: await companyDay(db, reader.session.company.id, now), styleIds }))
  const addresses = files.size > 0 ? await pictureAddresses(systemCallerOf(request)(reader.session.tenantId), [...files.values()]) : new Map<string, { url: string; smallUrl: string; expiresAt: string }>()
  const pictures: { styleId: string; fileId: string; url: string; smallUrl: string; expiresAt: string }[] = []
  // In the asked order; a style not in the catalogue, or without a picture that can be shown, is absent.
  for (const styleId of styleIds) {
    const file = files.get(styleId)
    const address = file ? addresses.get(file.id) : undefined
    if (file && address) pictures.push({ styleId, fileId: file.id, ...address })
  }
  return { pictures, asOf: toUtcIso(now) }
}
