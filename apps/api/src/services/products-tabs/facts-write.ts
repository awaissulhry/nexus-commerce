/**
 * Not finished: one missing fact is typed in (or taken from Nexus's suggestion) and saved for the whole product, with Undo.
 * Only what is EMPTY is written: a size that has its own brand, price or bar code keeps it. Every write goes through the one
 * door of product facts (`applyProductBulkEdits`), so the checks, the versions and the history are those of the grid.
 */
import { logger } from '../../utils/logger.js'
import prisma from '../../db.js'
import { addToProduct, undoLibrary, type LibraryUndo } from '../content/library-edit.service.js'
import { barcodeDuplicates, barcodeProblem } from '../identity/identity-write-guards.js'
import { PRIMARY_CONTENT_LOCALE } from '../pim/content-locale.js'
import { saveEdits } from './save-edits.js'
import type { Actor } from '../pim/family-moves.service.js'
import { productReadCacheService } from '../product-read-cache.service.js'
import type { FactId } from './facts-read.js'
import { readUnits, type Unit } from './units.js'

export interface FactAsk { id: string; fact: FactId; /** Name, brand, kind. */ value?: string; /** Whole cents, in the money of the master price. */ priceCents?: number; /** Bar codes by product. */ codes?: Record<string, string>; photoIds?: string[] }
export interface FieldChange { id: string; field: string; value: unknown }
export type FactUndo = { kind: 'fields'; changes: FieldChange[] } | { kind: 'photos'; undo: LibraryUndo }
export class FactError extends Error { constructor(message: string, readonly rows: Record<string, string> = {}, readonly statusCode = 409) { super(message) } }

async function write(changes: readonly FieldChange[], actor: Actor & { ip?: string | null; can?: (right: string) => boolean }): Promise<void> {
  // One question for each field: a name is a text in the shop's own language, a price is not.
  const texts = changes.filter((c) => c.field === 'name'), rest = changes.filter((c) => c.field !== 'name')
  for (const part of [texts, rest]) {
    if (!part.length) continue
    const answer = await saveEdits({
      changes: part.map((c) => ({ ...c, ...(c.field === 'name' ? { contentAddress: { tier: 'source' as const }, contentState: 'reviewed' as const } : {}) })),
      ...(part === texts ? { marketplaceContexts: [{ locale: PRIMARY_CONTENT_LOCALE } as never] } : {}),
    }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, can: actor.can, logger })
    if (answer.errors?.length) throw new FactError(answer.errors[0].error, Object.fromEntries(answer.errors.flatMap((e) => (e.id ? [[e.id, e.error]] : []))))
  }
}

const same = <T>(v: T | null | undefined) => v ?? null
async function unitOf(id: string): Promise<Unit> {
  const holds = (u: Unit) => u.id === id || u.sizes.some((s) => s.id === id)
  const direct = (await readUnits({ ids: [id] })).find(holds)
  // Loose sizes of one name are one row: the others are found in the whole list.
  const unit = direct?.kind === 'loose' ? (await readUnits()).find(holds) : direct
  if (!unit) throw new FactError('This product is not here any more.', {}, 404)
  return unit
}

export async function saveFact(ask: FactAsk, actor: Actor & { ip?: string | null; can?: (right: string) => boolean }): Promise<{ saved: number; /** null: it went out to a channel already, so there is nothing to put back. */ undo: FactUndo | null }> {
  const unit = await unitOf(ask.id)
  const ids = [...new Set([...(unit.kind === 'family' ? [unit.id] : []), ...unit.sizes.map((s) => s.id)])]
  const rows = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, brand: true, productType: true, basePrice: true, gtin: true, ean: true, upc: true } })
  const at = new Map(rows.map((r) => [r.id, r])), changes: FieldChange[] = [], before: FieldChange[] = []
  const set = (id: string, field: string, value: unknown, was: unknown) => { changes.push({ id, field, value }); before.push({ id, field, value: was }) }
  const value = ask.value?.trim() ?? ''
  if (ask.fact === 'photo') {
    if (!ask.photoIds?.length) throw new FactError('Choose a photo first.', {}, 400)
    const done = await addToProduct(ask.photoIds, unit.id, true, actor.id)
    const added = await prisma.productImage.findMany({ where: { productId: done.productId, sourceAssetId: { in: ask.photoIds } }, select: { id: true } })
    return { saved: ask.photoIds.length, undo: { kind: 'photos', undo: { kind: 'add', photos: added.map((a) => a.id) } } }
  }
  if (ask.fact === 'text') throw new FactError('A text is written in the studio or with AI.', {}, 400)
  if (ask.fact === 'name') {
    if (!value) throw new FactError('Type a name first.', {}, 400)
    for (const id of ids) {
      if (at.get(id)?.name.trim()) continue
      const size = unit.sizes.find((s) => s.id === id)
      set(id, 'name', id === unit.id && unit.kind === 'family' ? value : [value, size?.colour, size?.size].filter(Boolean).join(' '), at.get(id)?.name ?? '')
    }
  }
  if (ask.fact === 'brand' || ask.fact === 'type') {
    if (!value) throw new FactError(ask.fact === 'brand' ? 'Choose a brand first.' : 'Choose a kind first.', {}, 400)
    const field = ask.fact === 'brand' ? 'brand' as const : 'productType' as const
    for (const id of ids) if (!at.get(id)?.[field]?.trim()) set(id, field, value, same(at.get(id)?.[field]))
  }
  if (ask.fact === 'price') {
    if (!Number.isInteger(ask.priceCents) || ask.priceCents! <= 0) throw new FactError('Type a price first.', {}, 400)
    for (const id of ids) if (!(Number(at.get(id)?.basePrice ?? 0) > 0)) set(id, 'basePrice', ask.priceCents! / 100, Number(at.get(id)?.basePrice ?? 0))
  }
  if (ask.fact === 'code') {
    const codes = Object.entries(ask.codes ?? {}).map(([id, code]) => [id, code.replace(/[\s-]/g, '')] as const).filter(([, code]) => code)
    if (!codes.length) throw new FactError('Type a bar code first.', {}, 400)
    const wrong: Record<string, string> = {}
    for (const [id, code] of codes) {
      const row = at.get(id)
      if (!row) wrong[id] = 'This size is not in the product any more.'
      else if ([row.gtin, row.ean, row.upc].some((c) => c?.trim())) wrong[id] = 'This size has a bar code already.'
      else if (barcodeProblem(code)) wrong[id] = 'The last number does not fit. Look at the code again.'
      else if (codes.some(([other, c]) => other !== id && c === code)) wrong[id] = 'Two sizes cannot have the same code.'
    }
    if (!Object.keys(wrong).length) for (const twin of await barcodeDuplicates(codes.map(([id, code]) => ({ id, field: 'gtin', code })))) wrong[twin.id] = `${twin.otherSku} has this code already.`
    if (Object.keys(wrong).length) throw new FactError(Object.values(wrong)[0], wrong)
    for (const [id, code] of codes) set(id, 'gtin', code, same(at.get(id)?.gtin))
  }
  if (!changes.length) throw new FactError('It is there already. Look at the page again.')
  await write(changes, actor)
  // A price that is on sale has gone to the channels: "no price" cannot be put back there.
  const live = ask.fact === 'price' && [...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].some((l) => l.live)
  return { saved: changes.length, undo: live ? null : { kind: 'fields', changes: before } }
}

/** The door refuses an empty name and a price of 0, and it is right: this is only the way back to what stood there before. */
async function emptyAgain(changes: readonly FieldChange[], actor: Actor & { ip?: string | null; can?: (right: string) => boolean }): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const c of changes) {
      const field = c.field as 'name' | 'basePrice'
      const now = await tx.product.findFirst({ where: { id: c.id, deletedAt: null }, select: { name: true, basePrice: true, channelListings: { where: { isPublished: true }, select: { id: true }, take: 1 } } })
      if (!now) throw new FactError('This product is not here any more.', {}, 404)
      if (field === 'basePrice' && now.channelListings.length) throw new FactError('This price is on a channel already. Change it in Pricing.')
      await tx.product.update({ where: { id: c.id }, data: { [field]: c.value, version: { increment: 1 } } })
      await tx.auditLog.create({ data: { entityType: 'Product', entityId: c.id, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: { [field]: field === 'name' ? now.name : Number(now.basePrice) }, after: { [field]: c.value } as never, metadata: { reason: 'not-finished:undo' } } })
    }
    await productReadCacheService.refreshInTransaction(tx, changes.map((c) => c.id))
  })
}

const UNDO_FIELDS = new Set(['name', 'brand', 'productType', 'basePrice', 'gtin'])
export async function undoFact(undo: FactUndo, actor: Actor & { ip?: string | null; can?: (right: string) => boolean }): Promise<void> {
  if (undo?.kind === 'photos' && undo.undo?.kind === 'add') { await undoLibrary({ kind: 'add', photos: (undo.undo.photos ?? []).filter((id) => typeof id === 'string').slice(0, 200) }); return }
  if (undo?.kind !== 'fields' || !Array.isArray(undo.changes) || !undo.changes.length || undo.changes.length > 1000 || undo.changes.some((c) => typeof c?.id !== 'string' || !UNDO_FIELDS.has(c.field))) throw new FactError('This cannot be taken back.', {}, 400)
  const changes = undo.changes.map((c) => ({ id: c.id, field: c.field, value: c.value })), blank = (c: FieldChange) => (c.field === 'name' && !c.value) || (c.field === 'basePrice' && !(Number(c.value) > 0))
  const back = changes.filter((c) => !blank(c)), empty = changes.filter(blank).map((c) => ({ ...c, value: c.field === 'name' ? '' : 0 }))
  if (empty.length) await emptyAgain(empty, actor)
  if (back.length) await write(back, actor)
}
