import type { Prisma } from '@nexus/factory-db'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { guessLike } from '@nexus/factory-domain/product/new-product/rules'
import type { ProductType } from '@nexus/factory-domain/product/styles/rules'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { groupToday, zoneToSay } from '../../../core/today'
import { smallAddresses } from '../images/small-pictures'
import { systemView } from '../../production/scans/access'
import { mayWrite } from '../materials/store'
import { mainPictures } from '../images/main-picture'
import { contextOf, STYLE_SCOPE } from '../styles/store'
import { mayReleaseOpen } from './release'
import { WAITING_DESIGN } from './waiting'
import { serverClock } from '../../../core/time'

/**
 * GET /product/new-product?designId=&customerId=&find= — what "A new product" shows, in one read: the products made already (the ones ordered last first,
 * each with what it can give), the drafts that wait to be filled ("designs of customers"), and the app's guess for one of them.
 *
 * product.styles.view, inside the person's own companies and customers (the brand wall: another customer's product is not there, and is never
 * guessed). No price, no cost. A certificate is named by its number only.
 */

/** The most products one read lists (a search narrows them). */
const PRODUCTS_MAX = 60
const DESIGNS_MAX = 40
/** Products weighed for the list and the guess. */
const WEIGHED_MAX = 2000

export async function newProductOffer(caller: CommandCaller, query: { readonly designId?: string | undefined; readonly customerId?: string | undefined; readonly find?: string | undefined }) {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const reach = scopeWhere(actor, PRODUCT_STYLES_VIEW, STYLE_SCOPE) as Prisma.StyleWhereInput
  const words = query.find?.trim() ?? ''
  return caller.withClient(async (db) => {
    const today = await groupToday(db, serverClock.now())
    const columns = { id: true, code: true, name: true, companyId: true, productType: true, productTypeProfileId: true, productTypeProfile: { select: { name: true } }, brandPartyId: true, brandParty: { select: { legalName: true, tradeName: true } }, sizes: true, mtmAllowed: true, ppeCategory: true, createdAt: true } as const satisfies Prisma.StyleSelect
    const active = await db.style.findMany({ where: { AND: [reach, { status: 'ACTIVE' }] }, select: columns, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: WEIGHED_MAX })
    // When each was ordered last, by anybody and by each customer: the newest order that names it.
    const lines = active.length === 0 ? [] : await db.$queryRaw<{ styleId: string; partyId: string; at: Date }[]>`
      SELECT l."styleId"::text AS "styleId", o."partyId"::text AS "partyId", max(o."createdAt") AS at
        FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."id" = l."orderId"
       WHERE l."styleId" = ANY(${active.map((style) => style.id)}::uuid[]) AND NOT l."takenOut" AND o."status"::text <> 'CANCELLED'
       GROUP BY 1, 2`
    const ordered = new Map<string, Date>()
    for (const row of lines) if (row.at > (ordered.get(row.styleId) ?? new Date(0))) ordered.set(row.styleId, row.at)

    // The drafts nobody filled yet (./waiting.ts), oldest first; the one asked for stands among them whatever its place.
    const waiting = { AND: [reach, WAITING_DESIGN, ...(query.customerId ? [{ brandPartyId: query.customerId }] : [])] }
    const designColumns = { ...columns, salesOrderLines: { select: { order: { select: { id: true, number: true } } }, orderBy: { id: 'asc' }, take: 1 } } as const satisfies Prisma.StyleSelect
    const oldest = await db.style.findMany({ where: waiting, select: designColumns, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: DESIGNS_MAX })
    const asked = query.designId && !oldest.some((draft) => draft.id === query.designId) ? await db.style.findFirst({ where: { AND: [waiting, { id: query.designId }] }, select: designColumns }) : null
    const designs = asked ? [asked, ...oldest] : oldest
    const design = query.designId ? (designs.find((draft) => draft.id === query.designId) ?? null) : null
    if (query.designId && !design) throw new NotFoundError('Style not found.', 'Il modello non si trova.')

    const revisions = new Map((await db.styleRevision.findMany({ where: { styleId: { in: active.map((style) => style.id) }, status: 'RELEASED' }, select: { id: true, styleId: true, labelTemplate: { select: { name: true, styleId: true, status: true } } } })).map((row) => [row.styleId, row]))
    const revisionIds = [...revisions.values()].map((row) => row.id)
    const steps = new Map((await db.routingOperation.groupBy({ by: ['revisionId'], where: { revisionId: { in: revisionIds } }, _count: { _all: true } })).map((row) => [row.revisionId, row._count._all]))
    const materials = new Map((await db.bomLine.groupBy({ by: ['revisionId'], where: { revisionId: { in: revisionIds } }, _count: { _all: true } })).map((row) => [row.revisionId, row._count._all]))
    const partsOf = (styleId: string) => {
      const revision = revisions.get(styleId)
      const label = revision?.labelTemplate ?? null
      return { steps: revision ? (steps.get(revision.id) ?? 0) : 0, materials: revision ? (materials.get(revision.id) ?? 0) : 0, label: label && label.styleId === null && label.status !== 'RETIRED' ? label.name : null }
    }
    const byCustomer = design ? new Map(lines.filter((row) => row.partyId === design.brandPartyId).map((row) => [row.styleId, row.at])) : new Map<string, Date>()
    const guess = design
      ? guessLike(design, active.map((style) => ({ styleId: style.id, productType: style.productType, productTypeProfileId: style.productTypeProfileId, orderedByCustomer: byCustomer.get(style.id)?.toISOString() ?? null, ordered: ordered.get(style.id)?.toISOString() ?? null, complete: partsOf(style.id).steps > 0 && partsOf(style.id).materials > 0 })))
      : null

    const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    const found = active.filter((style) => words === '' || [style.name, style.code, style.brandParty?.tradeName, style.brandParty?.legalName].some((text) => text && plain(text).includes(plain(words))))
    const listed = [...found].sort((a, b) => (ordered.get(b.id)?.getTime() ?? 0) - (ordered.get(a.id)?.getTime() ?? 0) || a.name.localeCompare(b.name)).slice(0, PRODUCTS_MAX)
    // The guess always stands among the products, also when the search or the limit left it out.
    const guessed = guess && !listed.some((style) => style.id === guess) ? active.filter((style) => style.id === guess) : []
    const products = [...guessed, ...listed]

    const shown = [...products, ...designs]
    const colours = await db.colourway.findMany({ where: { styleId: { in: products.map((style) => style.id) }, status: 'ACTIVE', brandPartyId: null }, select: { styleId: true, name: true }, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })
    const pictures = new Map((await db.styleImage.groupBy({ by: ['styleId'], where: { styleId: { in: shown.map((style) => style.id) } }, _count: { _all: true } })).map((row) => [row.styleId, row._count._all]))
    const mains = await mainPictures(db, shown.map((style) => style.id))
    const files = mains.size === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: [...mains.values()].map((main) => main.fileId) }, status: 'AVAILABLE' }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } })
    const addresses = await smallAddresses(systemView(caller), files)
    const pictureOf = (styleId: string) => {
      const main = mains.get(styleId)
      return main ? { fileId: main.fileId, src: addresses.get(main.fileId)?.url ?? null } : null
    }
    const coverage = await db.certificateCoverage.findMany({ where: { styleId: { in: products.map((style) => style.id) }, status: 'ACTIVE', certificate: { status: { in: ['VALID', 'DRAFT', 'SUSPENDED'] } } }, select: { styleId: true, certificate: { select: { number: true } } }, orderBy: { createdAt: 'asc' } })
    const face = (style: (typeof active)[number]) => ({
      id: style.id,
      code: style.code,
      name: style.name,
      productType: style.productType as ProductType,
      kind: style.productTypeProfile?.name ?? null,
      kindId: style.productTypeProfileId,
      customer: style.brandPartyId ? { id: style.brandPartyId, name: style.brandParty?.tradeName ?? style.brandParty?.legalName ?? '' } : null,
      picture: pictureOf(style.id),
    })
    return {
      products: products.map((style) => ({
        ...face(style),
        ordered: ordered.has(style.id) ? businessDate(ordered.get(style.id)!, zoneToSay(today, style.companyId)) : null,
        sizes: [...style.sizes],
        madeToMeasure: style.mtmAllowed,
        colours: colours.filter((colour) => colour.styleId === style.id).map((colour) => colour.name),
        parts: { ...partsOf(style.id), pictures: pictures.get(style.id) ?? 0 },
        certificates: [...new Set(coverage.filter((row) => row.styleId === style.id).map((row) => row.certificate.number))],
        needsCertificate: style.ppeCategory === 'CATEGORY_II' || style.ppeCategory === 'CATEGORY_III',
      })),
      designs: designs.map((style) => ({ ...face(style), order: style.salesOrderLines[0]?.order ?? null, madeOn: businessDate(style.createdAt, zoneToSay(today, style.companyId)), files: pictures.get(style.id) ?? 0 })),
      guess,
      may: { release: mayReleaseOpen(context, null) || active.some((style) => mayReleaseOpen(context, style.companyId)), certificate: active.some((style) => mayWrite(actor, CERTIFICATES_MANAGE, style.companyId)) },
    }
  })
}
