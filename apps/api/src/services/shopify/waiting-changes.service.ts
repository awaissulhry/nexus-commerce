/**
 * Every product family of this business whose changes wait in Nexus for the Shopify store: the draft of the product sheet (Claude's
 * set-shopify-content writes the same one), the listing's own title and description, the photos of the sheet and of the photo plan where each colour
 * is a product of its own, and a send that stands half. Counts and times only; what exactly would go is `reviewForSend` of one product.
 *
 * It reads the database, and the store once for each 50 products for one thing: a title that a person wrote waits only while the store has another
 * one, and only the store knows that. The photos of a product that is ONE product in the store are not counted here (its plan is compared per product).
 */
import { linkedFamilyChanges, shopifyLinkedDraftSchema } from '@nexus/shared/shopify-linked-products'
import prisma from '../../db.js'
import { marketLanguages } from '../pim/market-languages.js'
import { readShopifyDisplaySchema } from '../pim/channel-specs/shopify.js'
import type { WorkspaceDestination } from '../pim/workspace-destination.js'
import { shopifyAdmin } from './admin-client.js'
import { planGalleryFamily, readSheetGallerySources } from './channel-sheet-media.js'
import { object, PUBLISH_KEY } from './content-workspace.service.js'
import { LINKED_KEY, OPERATION_KEY } from './linked-products.service.js'
import { OWN_TEXT_SINCE } from './own-text-since.js'
import { ownTextEdits, ownTextsOf, OWN_TEXT_INCLUDE, readOwnTextHistory, type OwnText } from './own-text.js'

export interface WaitingFamily {
  productId: string
  sku: string
  name: string
  aliasKey: string | null
  /** Cells of the draft: metafields, tags, vendor, sales channels, prices, translations. */
  fields: number
  /** The listing's own title and description that the store does not have yet. */
  texts: number
  photos: number
  /** The last edit that waits. */
  since: string | null
  half: { completed: number; total: number; error: string | null } | null
  /** Photos that wait and cannot go as they stand, in the page's words. */
  photosStop: string | null
}
export interface WaitingPage { families: WaitingFamily[]; nextCursor: string | null; looked: number; /** Why titles and descriptions were not compared with the store, if they were not. */ textsNotRead: string | null }

const STEP = 50
/** Families looked at in one question: more is another question (`nextCursor`). */
const LOOK_AT = 400
const EDITED = ['shopify.draft.cells.saved', 'shopify.draft.saved']

/** Families with something in Nexus that CAN wait for this store, after `cursor`. */
const candidates = (accountId: string, cursor: string, take: number) => prisma.$queryRaw<Array<{ family: string; alias: string }>>`
  SELECT DISTINCT COALESCE(p."parentId", p."id") AS family, l."aliasKey" AS alias
  FROM "ChannelListing" l JOIN "Product" p ON p."id" = l."productId"
  WHERE l."channel" = 'SHOPIFY' AND l."marketplace" = 'GLOBAL' AND l."channelConnectionId" = ${accountId} AND p."deletedAt" IS NULL
    AND COALESCE(p."parentId", p."id") || '|' || l."aliasKey" > ${cursor}
    AND ( jsonb_path_exists(l."platformAttributes", '$."_nexusLinkedProducts"."edits"[*]') OR jsonb_path_exists(l."platformAttributes", '$."_nexusLinkedProducts"."nativeEdits"[*]')
      OR jsonb_path_exists(l."platformAttributes", '$."_nexusLinkedProducts"."mediaEdits"[*]') OR jsonb_typeof(l."platformAttributes"->'_nexusLinkedProducts'->'relationship') = 'object'
      OR l."platformAttributes"->'_nexusLinkedProductsOperation'->>'status' IN ('RUNNING', 'UNVERIFIED')
      OR jsonb_exists(l."platformAttributes", '_productMediaLocales')
      OR EXISTS (SELECT 1 FROM "ChannelListingTranslation" t WHERE t."channelListingId" = l."id" AND t."updatedAt" >= ${OWN_TEXT_SINCE} AND (t."name" IS NOT NULL OR t."description" IS NOT NULL OR jsonb_exists_any(t."attributes", ARRAY['title', 'description'])))
      OR EXISTS (SELECT 1 FROM "ShopifyColourProduct" c JOIN "ProductMediaPlan" m ON m."productId" = c."familyId" AND m."layer" = 'SHARED'
        WHERE c."familyId" = COALESCE(p."parentId", p."id") AND c."channelConnectionId" = ${accountId} AND c."aliasKey" = l."aliasKey" AND c."state" = 'LINKED' AND c."shopifyProductId" IS NOT NULL) )
  ORDER BY 1, 2 LIMIT ${take}`

export async function waitingChanges(accountId: string, options: { cursor?: string | null; limit?: number } = {}): Promise<WaitingPage> {
  const limit = Math.min(options.limit ?? 50, 50), out: WaitingFamily[] = []
  let cursor = options.cursor ?? '', looked = 0, textsNotRead: string | null = null
  const languages = await marketLanguages('SHOPIFY', 'GLOBAL').catch(() => [] as string[])
  for (;;) {
    const found = await candidates(accountId, cursor, STEP)
    if (!found.length) return { families: out, nextCursor: null, looked, textsNotRead }
    const families = found.map((f) => f.family)
    const [products, listings] = await Promise.all([
      prisma.product.findMany({ where: { id: { in: families }, deletedAt: null }, select: { id: true, sku: true, name: true } }),
      prisma.channelListing.findMany({ where: { channel: 'SHOPIFY', marketplace: 'GLOBAL', channelConnectionId: accountId, product: { deletedAt: null, OR: [{ id: { in: families } }, { parentId: { in: families } }] } }, include: OWN_TEXT_INCLUDE }),
    ])
    const of = (family: string, alias: string) => listings.filter((l) => l.aliasKey === alias && (l.product.parentId ?? l.product.id) === family)
    const roots = found.map(({ family, alias }) => of(family, alias).find((l) => l.productId === family) ?? null), rootIds = roots.flatMap((l) => (l ? [l.id] : []))
    const edited = rootIds.length ? await prisma.auditLog.groupBy({ by: ['entityId'], where: { entityType: 'ChannelListing', entityId: { in: rootIds }, action: { in: EDITED } }, _max: { createdAt: true } }) : []
    // The titles and descriptions of all of them, compared with the store in one go.
    const past = await readOwnTextHistory(prisma, listings.filter((l) => l.translations.length).map((l) => l.id))
    const texts = languages.length ? found.map(({ family, alias }) => ownTextsOf(of(family, alias) as never, languages, past)) : found.map(() => [] as OwnText[])
    let wait = new Set<string>()
    if (texts.some((t) => t.length)) try {
      const { graphql } = await shopifyAdmin(accountId), schema = await readShopifyDisplaySchema(accountId)
      const { edits } = await ownTextEdits(graphql, texts.flat().filter((t) => t.standing === 'new').map((t) => ({ ...t, unreviewed: false })), schema)
      wait = new Set(edits.map((e) => `${e.ownerId}|${e.translation?.fieldId ?? e.field}|${e.translation ? 'other' : 'main'}`))
    } catch (error) { textsNotRead = `The titles and descriptions were not compared with the store: ${error instanceof Error ? error.message.replace(/[.\s]+$/, '') : 'no answer'}.` }
    for (const [i, { family, alias }] of found.entries()) {
      const product = products.find((p) => p.id === family), root = roots[i]
      cursor = `${family}|${alias}`; looked++
      if (!product) continue
      const pa = object(root?.platformAttributes), draft = shopifyLinkedDraftSchema.safeParse(pa[LINKED_KEY]), operation = object(pa[OPERATION_KEY])
      const half = ['RUNNING', 'UNVERIFIED'].includes(operation.status) ? { completed: Number(operation.completed) || 0, total: ['changes', 'nativeEdits', 'mediaEdits', 'sheetGalleries'].reduce((n, key) => n + (Array.isArray(operation[key]) ? operation[key].length : 0), 0), error: operation.error ?? null } : null
      const own = texts[i].filter((t) => wait.has(`${t.productGid}|${t.field}|${t.main ? 'main' : 'other'}`))
      const row: WaitingFamily = { productId: family, sku: product.sku, name: product.name, aliasKey: alias || null, fields: 0, texts: own.length, photos: 0, since: null, half, photosStop: null }
      if (draft.success) {
        let links = 0
        try { links = linkedFamilyChanges(draft.data).length } catch { /* The review of the product says what is wrong with its links. */ }
        row.fields = links + draft.data.edits.filter((e) => e.value !== e.nextValue).length + (draft.data.nativeEdits ?? []).filter((e) => e.value !== e.nextValue).length
        row.photos = (draft.data.mediaEdits ?? []).length
      }
      await countGalleries(row, accountId, alias, of(family, alias))
      if (!row.fields && !row.texts && !row.photos && !row.half && !row.photosStop) continue
      const times = [edited.find((e) => e.entityId === root?.id)?._max.createdAt, ...own.map((t) => t.changedAt)].filter((t): t is Date => !!t).map((t) => t.getTime())
      row.since = times.length ? new Date(Math.max(...times)).toISOString() : null
      out.push(row)
      if (out.length >= limit) return { families: out, nextCursor: i === found.length - 1 && found.length < STEP ? null : cursor, looked, textsNotRead }
    }
    if (found.length < STEP) return { families: out, nextCursor: null, looked, textsNotRead }
    if (looked >= LOOK_AT) return { families: out, nextCursor: cursor, looked, textsNotRead }
  }
}

/** Photos of the sheet, or of the plan where each colour is a product: they wait while their print differs from the one that was sent. */
async function countGalleries(row: WaitingFamily, accountId: string, alias: string, listings: ReadonlyArray<{ platformAttributes: unknown }>): Promise<void> {
  const destination = { productId: row.productId, familyId: row.productId, accountId, marketplace: 'GLOBAL', aliasKey: alias || null } as unknown as WorkspaceDestination
  if (!listings.some((l) => object(l.platformAttributes)._productMediaLocales) && !(await planGalleryFamily(prisma as never, destination))) return
  try { row.photos += (await readSheetGallerySources(prisma as never, destination, await readShopifyDisplaySchema(accountId))).galleries.length } catch (error) { row.photosStop = error instanceof Error ? error.message : 'The photos could not be compared.' }
}

/** What of a family has its own way to the store, or none from here: said beside the changes, so that nobody waits for it. */
export async function otherWays(accountId: string, familyId: string, aliasKey: string | null): Promise<{ madeByNexus: boolean; whole: string | null; notInStore: string[]; colours: boolean }> {
  const [family, listings, colours] = await Promise.all([
    prisma.product.findFirst({ where: { id: familyId, deletedAt: null }, select: { id: true, children: { where: { deletedAt: null }, select: { id: true, sku: true }, orderBy: { sku: 'asc' } } } }),
    prisma.channelListing.findMany({ where: { channel: 'SHOPIFY', marketplace: 'GLOBAL', channelConnectionId: accountId, aliasKey: aliasKey ?? '', product: { deletedAt: null, OR: [{ id: familyId }, { parentId: familyId }] } }, select: { productId: true, platformAttributes: true } }),
    prisma.shopifyColourProduct.count({ where: { channelConnectionId: accountId, familyId, aliasKey: aliasKey ?? '', state: 'LINKED', shopifyProductId: { not: null } } }),
  ])
  const publish = object(object(listings.find((l) => l.productId === familyId)?.platformAttributes)[PUBLISH_KEY]), known = object(publish.variantIds)
  const held = (id: string) => !!object(listings.find((l) => l.productId === id)?.platformAttributes).variantId || !!known[id]
  // Nexus knows no size of it (a link of the product alone): then nothing can be said about sizes.
  const children = family?.children ?? [], any = children.some((c) => held(c.id))
  return { madeByNexus: !!publish.productId, whole: ['UNVERIFIED', 'PUBLISHING'].includes(publish.status) ? publish.error ?? 'its last full send was not confirmed' : null, notInStore: any ? children.filter((c) => !held(c.id)).map((c) => c.sku) : [], colours: colours > 0 }
}
