/**
 * Products › Families: put sizes into a family, take sizes out, make a new family — all of it in one go, or nothing.
 *
 * One session for hand moves and for the groups Nexus found, with Undo for 48 hours: all together or one by one. Every write
 * goes through the family rules of the studio (`product-relationship.service.ts`): never a parent under a parent, never a
 * product with a second listing, never one from the bin, and one lock for the whole family. Only Nexus changes: no stock, no
 * price, no text, and nothing is queued for a channel. A channel changes when a person publishes the family.
 */
import type { Prisma } from '@prisma/client'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { productReadCacheService } from '../product-read-cache.service.js'
import { writeVariationValues } from './category-attributes-write.js'
import { attachProduct, ProductRelationshipError, placeInFamily, relationshipParent, relationshipProduct, relationshipTransaction, reparentProduct, unlinkProducts } from './product-relationship.service.js'
import { variationBag } from './shared-variation-values.js'
import { canonicalVariantAxis } from './variant-attribute-keys.js'

export const UNDO_HOURS = 48
export const MAX_MOVES = 200

export interface FamilyMove {
  productId: string
  kind: 'IN' | 'OUT'
  /** IN: the family, or `new:<key>` of `makes`. */
  to?: string
  /** Where the person saw it: another person can have moved it meanwhile. null = without a family. */
  seenParentId: string | null
  colour?: string | null
  size?: string | null
}
export interface NewFamily { key: string; sku: string; name: string }
export interface Actor { id: string | null; name: string | null }
export interface MoveProblem { productId: string | null; words: string }
export class FamilyMovesError extends Error {
  constructor(message: string, readonly problems: MoveProblem[], readonly statusCode = 409) { super(message) }
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** The variation values and the legacy bag as they stand, for Undo (the shape the old Organize page wrote too). */
const BEFORE = '__organizeBefore'
export function valuesBefore(product: { variantAttributes: unknown; categoryAttributes: unknown }) {
  const store = (product.categoryAttributes as { variations?: unknown } | null)?.variations
  return { [BEFORE]: 2, variantAttributes: product.variantAttributes ?? null, variations: store ?? null }
}
export function readValuesBefore(value: unknown): { legacy: unknown; store?: Record<string, unknown> | null } {
  if (value && typeof value === 'object' && !Array.isArray(value) && (value as Record<string, unknown>)[BEFORE] === 2) {
    const snapshot = value as { variantAttributes?: unknown; variations?: unknown }
    return { legacy: snapshot.variantAttributes ?? null, store: (snapshot.variations ?? null) as Record<string, unknown> | null }
  }
  return { legacy: value ?? null }
}

/** The words a family uses for its colour and its size ("Colore", "Taglia"); a family without them takes the ones most families have. */
export function axisWords(axes: readonly string[], usual: readonly string[]): { colour: string; size: string } {
  const find = (kind: string) => axes.find((a) => canonicalVariantAxis(a) === kind) ?? usual.find((a) => canonicalVariantAxis(a) === kind)
  return { colour: find('color') ?? 'Color', size: find('size') ?? 'Size' }
}
/** Reads every main product, so it stands outside of the transaction: inside, any product write of the shop would take a move back. */
async function usualAxes(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ axis: string }>>`SELECT axis FROM "Product" p, unnest(p."variationAxes") axis WHERE p."parentId" IS NULL AND p."deletedAt" IS NULL GROUP BY axis ORDER BY count(*) DESC, axis`
  return rows.map((r) => r.axis)
}

async function writeValues(tx: Prisma.TransactionClient, productId: string, product: { variantAttributes: unknown; categoryAttributes: unknown }, words: { colour: string; size: string }, move: Pick<FamilyMove, 'colour' | 'size'>) {
  const now = variationBag(product as never) as Record<string, unknown>
  const set: Record<string, string> = {}
  for (const [key, value] of [[words.colour, text(move.colour)], [words.size, text(move.size)]] as const) if (value) set[key] = value
  if (!Object.keys(set).length) return set
  // The other axes of the product (a length, a set) stay; colour and size stand under the family's own words.
  const rest = Object.fromEntries(Object.entries(now).filter(([key]) => !Object.keys(set).some((k) => canonicalVariantAxis(k) === canonicalVariantAxis(key))))
  await writeVariationValues(tx as never, productId, { set: { ...rest, ...set }, unset: [], legacyDrop: Object.keys((product.variantAttributes ?? {}) as Record<string, unknown>) }, { replaceStore: true })
  return set
}

const audit = (tx: Prisma.TransactionClient, actor: Actor, productId: string, action: string, before: unknown, after: unknown, sessionId: string) =>
  tx.auditLog.create({ data: { userId: actor.id, entityType: 'Product', entityId: productId, action, before: before as never, after: after as never, metadata: { source: 'families', sessionId } } })

/** The studio's guard speaks of "aliases"; a person has a second listing. */
const plain = (words: string) => (/listing aliases/.test(words) ? 'It is listed two times on one channel. Close one of the two listings first, then it can move.' : words)

/** Does every move, or none of them. A move that is not possible is named with its reason; then nothing has changed. */
export async function doFamilyMoves(input: { moves: readonly FamilyMove[]; makes?: readonly NewFamily[]; actor: Actor }): Promise<{ sessionId: string; done: number; families: string[]; made: Array<{ key: string; id: string; sku: string }>; undoUntil: string }> {
  const { moves, makes = [], actor } = input
  if (!moves.length) throw new FamilyMovesError('There is nothing to do.', [], 400)
  if (moves.length > MAX_MOVES) throw new FamilyMovesError(`At most ${MAX_MOVES} products at once.`, [], 400)
  if (new Set(moves.map((m) => m.productId)).size !== moves.length) throw new FamilyMovesError('A product stands two times in the list.', [], 400)
  const undoUntil = new Date(Date.now() + UNDO_HOURS * 3_600_000)
  const usual = await usualAxes()
  return relationshipTransaction(async (tx) => {
    const problems: MoveProblem[] = []
    const session = await tx.catalogOrganizeSession.create({ data: { status: 'PUBLISHED', undoExpiresAt: undoUntil, createdById: actor.id, createdByName: actor.name } })
    const made: Array<{ key: string; id: string; sku: string }> = []
    const touched = new Set<string>()
    for (const make of makes) {
      const children = moves.filter((m) => m.kind === 'IN' && m.to === `new:${make.key}`)
      if (!children.length) continue
      const sku = text(make.sku), name = text(make.name)
      if (!sku || !name) { problems.push({ productId: null, words: 'A new family needs a name and a SKU.' }); continue }
      const taken = await tx.product.findUnique({ where: { workspace_sku: workspaceKey({ sku }) }, select: { id: true, deletedAt: true } })
      if (taken) { problems.push({ productId: null, words: `The SKU ${sku} exists already${taken.deletedAt ? ' (under Deleted)' : ''}. Give the new family another one.` }); continue }
      const first = await tx.product.findUnique({ where: { id: children[0].productId } })
      const words = axisWords([], usual)
      const axes = [...(children.some((c) => text(c.colour)) ? [words.colour] : []), ...(children.some((c) => text(c.size)) ? [words.size] : [])]
      const statuses = await tx.product.findMany({ where: { id: { in: children.map((c) => c.productId) } }, select: { status: true } })
      const parent = await tx.product.create({
        data: {
          sku, name, isParent: true, isMaster: true, masterSku: sku, variationAxes: axes, variationTheme: axes.join(',') || null, basePrice: first?.basePrice ?? 0, totalStock: 0,
          status: statuses.some((s) => s.status === 'ACTIVE') ? 'ACTIVE' : 'DRAFT', brand: first?.brand ?? null, manufacturer: first?.manufacturer ?? null, productType: first?.productType ?? null, familyId: first?.familyId ?? null, importSource: 'MANUAL',
        },
        select: { id: true, sku: true },
      })
      made.push({ key: make.key, ...parent })
      await audit(tx, actor, parent.id, 'FAMILY_MADE', null, { sku, name, sizes: children.length }, session.id)
    }
    if (made.length) await tx.catalogOrganizeSession.update({ where: { id: session.id }, data: { madeParentIds: made.map((m) => m.id) } })

    for (const move of moves) {
      try {
        const product = await tx.product.findUnique({ where: { id: move.productId }, select: { sku: true, parentId: true, parent: { select: { deletedAt: true } }, variantAttributes: true, categoryAttributes: true } })
        if (!product) throw new ProductRelationshipError('This product is gone.', 404)
        // A main product under Deleted is no family a person can open: the page shows the size without one (`units.ts`).
        const from = product.parent?.deletedAt ? null : product.parentId
        if (from !== move.seenParentId) throw new ProductRelationshipError(`${product.sku} was moved by somebody else meanwhile. Look at the page again.`)
        const before = valuesBefore(product)
        if (move.kind === 'OUT') {
          if (!from) throw new ProductRelationshipError(`${product.sku} is in no family.`)
          await unlinkProducts(tx, [move.productId], from)
          await tx.catalogOrganizeChange.create({ data: { sessionId: session.id, productId: move.productId, kind: 'OUT', toParentId: '', fromParentId: from, fromVariantAttributes: before as never } })
          await audit(tx, actor, move.productId, 'FAMILY_OUT', { parentId: from }, { parentId: null }, session.id)
          touched.add(from)
          continue
        }
        const key = move.to?.startsWith('new:') ? move.to.slice(4) : null
        const toParentId = key === null ? move.to : made.find((m) => m.key === key)?.id
        if (!toParentId) { if (key === null) throw new ProductRelationshipError('No family was chosen.', 400); continue }
        const parent = await relationshipParent(tx, toParentId)
        if (key === null) await placeInFamily(tx, move.productId, toParentId)
        else if (product.parentId) await reparentProduct(tx, move.productId, toParentId, product.parentId)
        else await attachProduct(tx, toParentId, move.productId, {})
        const own = await tx.product.findUniqueOrThrow({ where: { id: parent.id }, select: { variationAxes: true } })
        const words = axisWords(own.variationAxes, usual)
        // Two sizes with the same colour and size cannot stand in one family: a channel could not tell them apart.
        const twins = await tx.product.findMany({ where: { parentId: toParentId, deletedAt: null, id: { not: move.productId } }, select: { sku: true, variantAttributes: true, categoryAttributes: true } })
        const same = (bag: Record<string, unknown>, axis: string) => String(Object.entries(bag).find(([k]) => canonicalVariantAxis(k) === axis)?.[1] ?? '').trim().toLowerCase()
        const twin = twins.find((t) => { const bag = variationBag(t as never) as Record<string, unknown>; return same(bag, 'color') === text(move.colour).toLowerCase() && same(bag, 'size') === text(move.size).toLowerCase() })
        if (twin) throw new ProductRelationshipError(`${[text(move.colour), text(move.size)].filter(Boolean).join(', ') || 'A product without a colour and size'} is in this family already (${twin.sku}). Change the colour or the size.`)
        const attributes = await writeValues(tx, move.productId, product, words, move)
        await tx.catalogOrganizeChange.create({ data: { sessionId: session.id, productId: move.productId, kind: 'IN', toParentId, fromParentId: from, fromVariantAttributes: before as never, attributes } })
        await audit(tx, actor, move.productId, 'FAMILY_IN', { parentId: from }, { parentId: toParentId, ...attributes }, session.id)
        touched.add(toParentId)
        if (from) touched.add(from)
      } catch (error) {
        if (!(error instanceof ProductRelationshipError)) throw error
        problems.push({ productId: move.productId, words: plain(error.message) })
      }
    }
    // One "no" stops all: the transaction goes back, so the page can say "nothing has happened yet" and mean it.
    if (problems.length) throw new FamilyMovesError(problems.length === 1 ? problems[0].words : `${problems.length} of them are not possible. Nothing has changed.`, problems)
    await productReadCacheService.refreshInTransaction(tx, [...new Set([...moves.map((m) => m.productId), ...touched])])
    return { sessionId: session.id, done: moves.length, families: [...touched], made, undoUntil: undoUntil.toISOString() }
  })
}

type Change = { id: string; productId: string; kind: string; toParentId: string; fromParentId: string | null; fromVariantAttributes: unknown }

/** One change back, under the same family rules: a product that moved again since stays where a person put it. */
export async function takeBackInTransaction(tx: Prisma.TransactionClient, change: Change, at: Date): Promise<void> {
  const before = readValuesBefore(change.fromVariantAttributes)
  const now = await relationshipProduct(tx, change.productId)
  if (change.kind === 'OUT') {
    if (now.parentId) throw new ProductRelationshipError(`${now.sku} is in another family now. It stays there.`)
    await attachProduct(tx, change.fromParentId!, change.productId, {})
  } else {
    if (now.parentId !== change.toParentId) throw new ProductRelationshipError(`${now.sku} moved to another place after this change. It stays there.`)
    if (change.fromParentId === null) await unlinkProducts(tx, [change.productId], change.toParentId)
    else if (change.fromParentId !== change.toParentId) await reparentProduct(tx, change.productId, change.fromParentId, change.toParentId)
    await tx.product.update({ where: { id: change.productId }, data: { variantAttributes: (before.legacy as never) ?? undefined } })
    // A row from before the one store of variation values has no store to put back.
    if (before.store !== undefined) await writeVariationValues(tx as never, change.productId, { set: before.store ?? {}, unset: [], legacyDrop: [] }, { replaceStore: true })
  }
  await tx.catalogOrganizeChange.update({ where: { id: change.id }, data: { status: 'UNDONE', undoneAt: at } })
  await productReadCacheService.refreshInTransaction(tx, [change.productId, ...[change.toParentId, change.fromParentId].filter((id): id is string => !!id)])
}

/**
 * Undo: the whole session, or one change of it. All that can go back goes back in one step; what a person moved again since
 * is named and stays. A family that this session made goes under Deleted when nothing stands in it any more.
 */
export async function undoFamilyMoves(sessionId: string, actor: Actor, changeId?: string): Promise<{ undone: number; stays: MoveProblem[] }> {
  const session = await prisma.catalogOrganizeSession.findUnique({ where: { id: sessionId }, include: { changes: { orderBy: { createdAt: 'desc' } } } })
  if (!session) throw new FamilyMovesError('This change is not there any more.', [], 404)
  if (new Date() > session.undoExpiresAt) throw new FamilyMovesError(`The ${UNDO_HOURS} hours are over. Open the family in the studio to change it.`, [])
  const wanted = session.changes.filter((c) => c.status === 'APPLIED' && (!changeId || c.id === changeId))
  if (!wanted.length) throw new FamilyMovesError('It is taken back already.', [])
  const at = new Date(), stays: MoveProblem[] = []
  let undone = 0
  for (const change of wanted) {
    try {
      await relationshipTransaction(async (tx) => {
        await takeBackInTransaction(tx, change, at)
        await audit(tx, actor, change.productId, 'FAMILY_UNDO', { parentId: change.toParentId || null }, { parentId: change.fromParentId }, sessionId)
      })
      undone++
    } catch (error) {
      if (!(error instanceof ProductRelationshipError)) throw error
      stays.push({ productId: change.productId, words: plain(error.message) })
    }
  }
  await relationshipTransaction(async (tx) => {
    for (const id of session.madeParentIds) {
      const parent = await tx.product.findUnique({ where: { id }, select: { id: true, deletedAt: true, _count: { select: { children: true, channelListings: true } } } })
      if (parent && !parent.deletedAt && !parent._count.children && !parent._count.channelListings) {
        await tx.product.update({ where: { id }, data: { deletedAt: at, version: { increment: 1 } } })
        await productReadCacheService.refreshInTransaction(tx, [id])
      }
    }
    if (!(await tx.catalogOrganizeChange.count({ where: { sessionId, status: 'APPLIED' } }))) await tx.catalogOrganizeSession.update({ where: { id: sessionId }, data: { status: 'UNDONE', undoneAt: at } })
  })
  if (!undone) throw new FamilyMovesError(stays[0]?.words ?? 'Nothing could go back.', stays)
  return { undone, stays }
}
