import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { mediaLayerKey, type MediaLayer } from '@nexus/shared/media-plan'
import prisma from '../../db.js'
import { publishListingEvent } from '../listing-events.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { previewMediaSwitch, switchToMediaPlan } from './media-plan-seed.service.js'
import { familyRoot } from './media-plan.service.js'

/**
 * Images server (2026-12-24) — all products to the photo plan (the Owner's choice). A few families per call: it can be looked
 * at first (`previewPlanMove` writes nothing), it goes on where it stopped (a family is a row: MOVED, FAILED or UNDONE), it
 * is counted, and each family can be put back. The move writes the plan and adds missing addresses to the library. It sends
 * nothing to a channel and changes no live photo; a later Publish of that family sends the photos that place shows today
 * (media-plan-today.service.ts). A family where that is not possible is not moved here: a person looks at it on its Images page.
 */

export const MOVE_AT_ONCE = 25
const digest = (plan: unknown) => createHash('sha256').update(JSON.stringify(plan, (_key, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value)).digest('hex')
const roots = { parentId: null, deletedAt: null } as const

export interface PlanMoveCount { families: number; onPlan: number; moved: number; failed: number; undone: number; toMove: number }
/** How many families there are, and where they are. Counts only: it answers at once. */
export async function countPlanMove(): Promise<PlanMoveCount> {
  const [families, onPlan, states] = await Promise.all([
    prisma.product.count({ where: roots }),
    prisma.productMediaPlan.count({ where: { layer: 'SHARED', product: roots } }),
    prisma.mediaPlanMove.groupBy({ by: ['state'], _count: { _all: true } }),
  ])
  const of = (state: string) => states.find(s => s.state === state)?._count._all ?? 0
  return { families, onPlan, moved: of('MOVED'), failed: of('FAILED'), undone: of('UNDONE'), toMove: Math.max(0, families - onPlan) }
}

/** The next families not on the plan, by id. A family a person put back is left alone unless it is named. */
async function nextFamilies(input: { after?: string; limit: number; ids?: string[]; failedToo?: boolean }) {
  const skip = input.ids ? [] : (await prisma.mediaPlanMove.findMany({ where: { state: { in: input.failedToo ? ['UNDONE'] : ['UNDONE', 'FAILED'] } }, select: { productId: true } })).map(r => r.productId)
  return prisma.product.findMany({ where: { ...roots, mediaPlans: { none: { layer: 'SHARED' } }, id: { ...(input.after ? { gt: input.after } : {}), ...(input.ids ? { in: input.ids } : skip.length ? { notIn: skip } : {}) } },
    orderBy: { id: 'asc' }, take: Math.min(input.limit, MOVE_AT_ONCE), select: { id: true, sku: true, name: true } })
}

export interface PlanMoveRow { productId: string; sku: string; name: string; ok: boolean; error: string | null; source: string | null
  numbers: { photos: number; videos: number; added: number; placed: number; notPlaced: number; layers: number; places: number; placesWithProblem: number } | null; notPlaced: Array<{ id: string; label: string; url: string }>; report: string[]
  /** Places that would get other photos than today: the family stays where it is until a person decides on its Images page. */
  decide: string[] }

const PLACE: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
async function look(family: { id: string; sku: string; name: string }): Promise<PlanMoveRow & { revision: string | null }> {
  const row = { productId: family.id, sku: family.sku, name: family.name }
  try {
    const seen = await previewMediaSwitch(family.id)
    if (seen.switched) return { ...row, ok: false, error: 'It uses the photo plan already.', source: null, numbers: null, notPlaced: [], report: [], decide: [], revision: null }
    return { ...row, ok: true, error: null, source: seen.sharedSource, numbers: seen.numbers, notPlaced: seen.notPlaced.filter(p => p.mediaType === 'IMAGE').map(({ id, label, url }) => ({ id, label, url })), report: seen.report, revision: seen.revision,
      decide: seen.decide.map(p => { const d = seen.destinations.find(x => x.key === p.key); return d ? `${PLACE[d.channel]}${d.marketplace === 'GLOBAL' ? '' : ` ${d.marketplace}`}${d.alias ? ` · ${d.alias.label}` : ''}` : p.key }) }
  } catch (error) {
    return { ...row, ok: false, error: error instanceof Error ? error.message : String(error), source: null, numbers: null, notPlaced: [], report: [], decide: [], revision: null }
  }
}

/** The dry run: what the move would do to the next families. Writes nothing. */
export async function previewPlanMove(input: { after?: string; limit?: number; ids?: string[] } = {}) {
  const families = await nextFamilies({ ...input, limit: input.limit ?? MOVE_AT_ONCE, failedToo: true })
  const rows: PlanMoveRow[] = []
  for (const family of families) { const { revision: _revision, ...row } = await look(family); rows.push(row) }
  const sum = (key: 'photos' | 'placed' | 'notPlaced' | 'added' | 'placesWithProblem') => rows.reduce((n, r) => n + (r.numbers?.[key] ?? 0), 0)
  return { rows, next: families.length === Math.min(input.limit ?? MOVE_AT_ONCE, MOVE_AT_ONCE) ? families.at(-1)!.id : null,
    totals: { families: rows.length, ready: rows.filter(r => r.ok && !r.decide.length).length, toDecide: rows.filter(r => r.ok && r.decide.length).length, withError: rows.filter(r => !r.ok).length, photos: sum('photos'), placed: sum('placed'), notPlaced: sum('notPlaced'), added: sum('added'), placesWithProblem: sum('placesWithProblem') } }
}

async function record(productId: string, data: Prisma.MediaPlanMoveUncheckedUpdateInput & { state: string }) {
  if (!(await prisma.mediaPlanMove.updateMany({ where: { productId }, data: data as Prisma.MediaPlanMoveUncheckedUpdateManyInput })).count)
    await prisma.mediaPlanMove.create({ data: { productId, ...data } as Prisma.MediaPlanMoveUncheckedCreateInput })
}

/**
 * Moves ONE family and writes down what it was, so that it can be put back (`undoPlanMove`): the way of the Images page
 * and of the move of all families.
 */
export async function startMediaPlan(productId: string, input: { revision: string }, actorId: string | null, seen?: Pick<PlanMoveRow, 'numbers' | 'source' | 'report' | 'notPlaced'>) {
  const rootId = await familyRoot(productId), familyWhere = { product: { OR: [{ id: rootId }, { parentId: rootId }] } }
  const before = new Set((await prisma.productImage.findMany({ where: familyWhere, select: { id: true } })).map(r => r.id))
  const done = await switchToMediaPlan(rootId, input, actorId)
  const [after, layers] = await Promise.all([prisma.productImage.findMany({ where: familyWhere, select: { id: true } }), prisma.productMediaPlan.findMany({ where: { productId: rootId } })])
  await record(rootId, { state: 'MOVED', error: null, actorId, movedAt: new Date(), undoneAt: null, ...(seen?.numbers ? { numbers: seen.numbers as unknown as Prisma.InputJsonValue } : {}),
    report: { source: seen?.source ?? null, notes: done.report, notPlaced: seen?.notPlaced ?? [] } as unknown as Prisma.InputJsonValue,
    layers: Object.fromEntries(layers.map(l => [mediaLayerKey({ layer: l.layer as MediaLayer, channel: l.channel, marketplace: l.marketplace, accountId: l.channelConnectionId, aliasKey: l.aliasKey }), digest(l.plan)])), importedIds: after.map(r => r.id).filter(id => !before.has(id)) })
  return done
}

/** Moves the next families (or the named ones). Each is a transaction of its own: one that fails is written down and the others go on. */
export async function runPlanMove(input: { limit?: number; ids?: string[]; failedToo?: boolean } = {}, actorId: string | null = null) {
  const families = await nextFamilies({ ...input, limit: input.limit ?? MOVE_AT_ONCE })
  const rows: PlanMoveRow[] = []
  for (const family of families) {
    const { revision, ...seen } = await look(family)
    if (!seen.ok || !revision) { await record(family.id, { state: 'FAILED', error: seen.error, actorId }); rows.push(seen); continue }
    if (seen.decide.length) {
      const error = `${seen.decide.join(', ')} would get other photos than today. Look at it on the Images page of this product and decide there.`
      await record(family.id, { state: 'FAILED', error, actorId }); rows.push({ ...seen, ok: false, error }); continue
    }
    try {
      await startMediaPlan(family.id, { revision }, actorId, seen)
      rows.push(seen)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await record(family.id, { state: 'FAILED', error: message, actorId })
      rows.push({ ...seen, ok: false, error: message })
    }
  }
  return { rows, moved: rows.filter(r => r.ok).length, failed: rows.filter(r => !r.ok).length, count: await countPlanMove() }
}

/**
 * Puts one family back to how it was before the move: its plan goes, and the library rows the move added go. Refused when
 * somebody changed a photo of the plan after the move: that work would be lost.
 */
export async function undoPlanMove(productId: string, actorId: string | null = null) {
  const move = await prisma.mediaPlanMove.findFirst({ where: { productId } })
  if (!move || move.state !== 'MOVED') throw new WorkspaceScopeError(move?.state === 'UNDONE' ? 'This product is back already.' : 'This product was not moved by this step, so there is nothing to put back.', 409)
  const known = (move.layers ?? {}) as Record<string, string>
  await prisma.$transaction(async tx => {
    const layers = await tx.productMediaPlan.findMany({ where: { productId } })
    const now = Object.fromEntries(layers.map(l => [mediaLayerKey({ layer: l.layer as MediaLayer, channel: l.channel, marketplace: l.marketplace, accountId: l.channelConnectionId, aliasKey: l.aliasKey }), digest(l.plan)]))
    if (Object.keys(now).length !== Object.keys(known).length || Object.entries(known).some(([key, value]) => now[key] !== value))
      throw new WorkspaceScopeError('Somebody changed photos of this product after the move. Putting it back would lose that work, so nothing was changed.', 409)
    const gone = await tx.productMediaPlan.deleteMany({ where: { productId, id: { in: layers.map(l => l.id) }, revision: { in: [...new Set(layers.map(l => l.revision))] } } })
    if (gone.count !== layers.length) throw new WorkspaceScopeError('Somebody changed these photos at this moment. Try again.', 409)
    // A photo the move added goes only when nothing was made of it since (a crop, a version, "the same photo").
    if (move.importedIds.length) await tx.productImage.deleteMany({ where: { id: { in: move.importedIds }, versionGroupId: null, sameAsImageId: null, derivatives: { none: {} }, sameAsCopies: { none: {} } } })
    await tx.mediaPlanMove.updateMany({ where: { id: move.id }, data: { state: 'UNDONE', undoneAt: new Date(), actorId } })
  })
  publishListingEvent({ type: 'product.media.changed', productId, layer: 'SHARED', ts: Date.now() })
  return { productId, state: 'UNDONE' as const }
}
