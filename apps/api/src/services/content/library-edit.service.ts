/**
 * Content › Library (2026-12-24) — what a person changes on files: name, folder, tags, alt text per language; add to a product,
 * replace everywhere, keep one of two, delete into the bin. A card is one picture with many rows (library-read.ts), so a change
 * goes to all of them. Every change answers its way back, and `undoLibrary` takes it. A product's photo is taken out, brought
 * back and replaced by the studio's own service (images/media-library-edit.service.ts): there is no second way.
 * Nothing here is sent to a channel.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceKey } from '@nexus/database/workspace-context'
import { ALT_TEXT_MAX, readAltTexts, removePhotos, replacePhotoEverywhere, restorePhotos, undoReplacePhoto, type ReplaceUndo } from '../images/media-library-edit.service.js'
import { applyMediaPlanOps } from '../images/media-plan.service.js'
import { libraryChanged } from '../images/photo-store.service.js'
import { cleanUpUnreferencedMedia } from '../images/media-file-cleanup.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { proposeAltTexts } from './content-ai.js'
import { forgetLibrary, loadLibrary, useWords, type Card } from './library-read.js'

const refuse = (message: string, status = 409): never => { throw new WorkspaceScopeError(message, status) }
const GONE = 'This file is not in the library any more. Reload the page.'
const json = (value: unknown) => value as Prisma.InputJsonValue
const LANGUAGE = /^[a-z]{2,3}$/

export async function cardsOf(ids: readonly string[]): Promise<Card[]> {
  const { byId } = await loadLibrary(), cards = [...new Set(ids)].map(id => byId.get(id) ?? refuse(GONE, 404))
  return [...new Set(cards)]
}

// ── One file for the panel ──────────────────────────────────────────────────────────────────────────

export async function fileView(id: string) {
  const [card] = await cardsOf([id]), library = await loadLibrary()
  const tags = await prisma.tag.findMany({ where: { id: { in: card.tagIds } }, select: { name: true } }), documents = await prisma.aPlusContent.findMany({ where: { id: { in: card.documents } }, select: { id: true, name: true, marketplace: true, kind: true } })
  const overlays = card.assetId ? await prisma.assetLocaleOverlay.findMany({ where: { assetId: card.assetId }, orderBy: { locale: 'asc' } }) : []
  const brief = (c: Card) => ({ id: c.id, name: c.name, url: c.url, width: c.width, height: c.height, used: useWords(c) })
  return {
    id: card.id, kind: card.kind, name: card.name, label: card.label, url: card.url, poster: card.poster, width: card.width, height: card.height, bytes: card.bytes, mime: card.mime, seconds: card.seconds, createdAt: card.createdAt, folderId: card.folderId, tags: tags.map(t => t.name).sort(),
    alt: card.alt, altOne: card.altOne, problems: card.problems, language: card.language, assetId: card.assetId, storage: card.storage,
    usedIn: card.products.map(product => ({ productId: product, name: library.names.get(product)?.name ?? 'Product', photo: library.names.get(product)?.photo ?? null, photoId: card.photos.find(p => p.rootId === product)?.id ?? null, channels: card.channels })),
    /** Families that hold it in their photo library without showing it. */
    alsoIn: [...new Set(card.photos.map(p => p.rootId))].filter(r => !card.products.includes(r)).map(r => ({ productId: r, name: library.names.get(r)?.name ?? 'Product' })),
    documents: documents.map(d => ({ id: d.id, name: d.name, market: d.marketplace, kind: d.kind })), logo: card.logo,
    twins: card.twins.map(t => library.byId.get(t)).filter((c): c is Card => !!c).map(brief), strips: overlays.map(o => ({ locale: o.locale, text: o.text, position: o.position, color: o.color, bgColor: o.bgColor, enabled: o.enabled })),
  }
}

// ── Name, folder, tags, alt text ────────────────────────────────────────────────────────────────────

export interface FileChange { name?: string; folderId?: string | null; tags?: string[]; alt?: Record<string, string | null> }
interface RowBefore { photo?: { id: string; fileName: string | null; folderId: string | null; tagIds: string[]; altByLanguage: Record<string, string> | null }; asset?: { id: string; label: string; folderId: string | null; tagIds: string[]; altByLanguage: Record<string, string> | null } }
export type LibraryUndo =
  | { kind: 'files'; rows: RowBefore[] }
  | { kind: 'delete'; removals: Array<{ productId?: string; removalId: string }> }
  | { kind: 'replace'; steps: Array<{ productId: string; undo: ReplaceUndo }>; added: string[] }
  | { kind: 'add'; photos: string[] }
  | { kind: 'keep-one'; replace: Array<{ productId: string; undo: ReplaceUndo }>; removals: Array<{ productId?: string; removalId: string }>; added: string[] }

async function tagIdsFor(names: readonly string[]): Promise<string[]> {
  const ids: string[] = []
  for (const name of [...new Set(names.map(n => n.trim().slice(0, 60)).filter(Boolean))]) {
    // The same word in other letters is the same tag.
    const found = await prisma.tag.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true } })
    ids.push(found?.id ?? (await prisma.tag.upsert({ where: { workspace_name: workspaceKey({ name }) }, update: {}, create: { name }, select: { id: true } })).id)
  }
  return [...new Set(ids)]
}
async function folderExists(id: string | null | undefined) { if (id && !(await prisma.assetFolder.count({ where: { id } }))) refuse('This folder is not here any more. Reload the page.', 404) }

/** Changes some files at once; `tags` as a function of what each has now. */
async function changeCards(cards: readonly Card[], change: { name?: string; folderId?: string | null; tagIds?: (now: string[]) => string[]; alt?: Record<string, string | null> }): Promise<LibraryUndo> {
  const photoIds = cards.flatMap(c => c.photos.map(p => p.id)), assetIds = cards.flatMap(c => (c.assetId ? [c.assetId] : []))
  const [photos, assets] = await Promise.all([prisma.productImage.findMany({ where: { id: { in: photoIds } }, select: { id: true, fileName: true, folderId: true, tagIds: true, altByLanguage: true } }), prisma.digitalAsset.findMany({ where: { id: { in: assetIds } }, select: { id: true, label: true, folderId: true, altByLanguage: true, tags: { select: { tagId: true } } } })])
  const altOf = (now: unknown) => { const next = { ...readAltTexts(now) }; for (const [l, text] of Object.entries(change.alt ?? {})) { if (text?.trim()) next[l] = text.trim(); else delete next[l] } return next }
  const rows: RowBefore[] = [...photos.map((p): RowBefore => ({ photo: { id: p.id, fileName: p.fileName, folderId: p.folderId, tagIds: p.tagIds, altByLanguage: p.altByLanguage ? readAltTexts(p.altByLanguage) : null } })), ...assets.map((a): RowBefore => ({ asset: { id: a.id, label: a.label, folderId: a.folderId, tagIds: a.tags.map(t => t.tagId), altByLanguage: a.altByLanguage ? readAltTexts(a.altByLanguage) : null } }))]
  const cardOf = new Map(cards.flatMap(c => [...c.photos.map(p => [p.id, c] as const), ...(c.assetId ? [[c.assetId, c] as const] : [])]))
  await prisma.$transaction(async tx => {
    for (const p of photos) { const card = cardOf.get(p.id)!; await tx.productImage.update({ where: { id: p.id }, data: { ...(change.name !== undefined ? { fileName: change.name } : {}), ...(change.folderId !== undefined ? { folderId: change.folderId } : {}), ...(change.tagIds ? { tagIds: change.tagIds(card.tagIds) } : {}), ...(change.alt ? { altByLanguage: altOf({ ...card.alt }) } : {}) } }) }
    for (const a of assets) {
      const card = cardOf.get(a.id)!
      await tx.digitalAsset.update({ where: { id: a.id }, data: { updatedAt: new Date(), ...(change.name !== undefined ? { label: change.name } : {}), ...(change.folderId !== undefined ? { folderId: change.folderId } : {}), ...(change.alt ? { altByLanguage: altOf({ ...card.alt }) } : {}) } })
      if (change.tagIds) { await tx.assetTag.deleteMany({ where: { assetId: a.id } }); const next = change.tagIds(card.tagIds); if (next.length) await tx.assetTag.createMany({ data: next.map(tagId => ({ assetId: a.id, tagId })), skipDuplicates: true }) }
    }
  }, { timeout: 30_000 })
  forgetLibrary()
  if (change.alt) for (const root of new Set(cards.flatMap(c => c.photos.map(p => p.rootId)))) libraryChanged(root, root, 'alt-text')
  return { kind: 'files', rows }
}
async function backToRows(rows: readonly RowBefore[]) {
  await prisma.$transaction(async tx => {
    for (const { photo, asset } of rows) {
      if (photo) await tx.productImage.updateMany({ where: { id: photo.id }, data: { fileName: photo.fileName, folderId: photo.folderId, tagIds: photo.tagIds, altByLanguage: photo.altByLanguage ? json(photo.altByLanguage) : {} } })
      if (asset && (await tx.digitalAsset.updateMany({ where: { id: asset.id }, data: { label: asset.label, folderId: asset.folderId, altByLanguage: asset.altByLanguage ? json(asset.altByLanguage) : {}, updatedAt: new Date() } })).count) {
        await tx.assetTag.deleteMany({ where: { assetId: asset.id } }); const there = await tx.tag.findMany({ where: { id: { in: asset.tagIds } }, select: { id: true } })
        if (there.length) await tx.assetTag.createMany({ data: there.map(t => ({ assetId: asset.id, tagId: t.id })) })
      }
    }
  }, { timeout: 30_000 })
}

export async function changeFile(id: string, change: FileChange) {
  const cards = await cardsOf([id]), name = change.name?.trim()
  if (change.name !== undefined && !name) refuse('Give the file a name.', 422)
  await folderExists(change.folderId)
  for (const [language, text] of Object.entries(change.alt ?? {})) {
    if (!LANGUAGE.test(language)) refuse('Choose a language for each text.', 422)
    if (text && text.trim().length > ALT_TEXT_MAX) refuse(`The ${language.toUpperCase()} text has ${text.trim().length} letters. The most is ${ALT_TEXT_MAX}.`, 422)
  }
  const tagIds = change.tags ? await tagIdsFor(change.tags) : undefined
  const undo = await changeCards(cards, { ...(name ? { name: name.slice(0, 200) } : {}), ...(change.folderId !== undefined ? { folderId: change.folderId } : {}), ...(tagIds ? { tagIds: () => tagIds } : {}), ...(change.alt ? { alt: change.alt } : {}) })
  return { file: await fileView(id), undo }
}
export async function tagFiles(ids: readonly string[], add: readonly string[], remove: readonly string[] = []) {
  const cards = await cardsOf(ids), plus = await tagIdsFor(add), minus = new Set(remove.length ? (await prisma.tag.findMany({ where: { name: { in: [...remove] } }, select: { id: true } })).map(t => t.id) : [])
  if (!plus.length && !minus.size) refuse('Write a tag first.', 422)
  return { changed: cards.length, undo: await changeCards(cards, { tagIds: now => [...new Set([...now.filter(t => !minus.has(t)), ...plus])] }) }
}
export async function moveFiles(ids: readonly string[], folderId: string | null) { await folderExists(folderId); const cards = await cardsOf(ids); return { changed: cards.length, undo: await changeCards(cards, { folderId }) } }

/** Alt texts for some pictures, as a proposal: nothing is saved. Only the languages that have none. */
export async function proposeAlts(ids: readonly string[], languages: readonly string[]) {
  const cards = (await cardsOf(ids)).filter(c => c.kind === 'photo'), library = await loadLibrary()
  const asks = cards.flatMap(c => { const need = languages.filter(l => !c.alt[l]); const product = library.names.get(c.products[0] ?? c.photos[0]?.rootId ?? ''); return need.length ? [{ id: c.id, about: { product: product?.name, name: c.label, words: Object.values(c.alt)[0] ?? c.altOne }, languages: [...need], max: 125 }] : [] })
  const texts = asks.length ? await proposeAltTexts(asks) : {}
  return { files: cards.map(c => ({ id: c.id, name: c.name, url: c.url, now: c.alt, texts: texts[c.id] ?? {} })) }
}
export async function saveAlts(items: ReadonlyArray<{ id: string; alt: Record<string, string | null> }>) {
  const rows: RowBefore[] = []
  for (const item of items) { const { undo } = await changeFile(item.id, { alt: item.alt }); if (undo.kind === 'files') rows.push(...undo.rows) }
  return { changed: items.length, undo: { kind: 'files', rows } satisfies LibraryUndo }
}

// ── Folders ─────────────────────────────────────────────────────────────────────────────────────────

export async function saveFolder(input: { id?: string; name?: string; parentId?: string | null }) {
  const name = input.name?.trim().slice(0, 80)
  if (!input.id && !name) refuse('Give the folder a name.', 422)
  if (input.parentId) await folderExists(input.parentId)
  if (input.id && input.parentId) for (let at: string | null = input.parentId; at;) { if (at === input.id) refuse('A folder cannot stand in itself.', 422); at = (await prisma.assetFolder.findFirst({ where: { id: at }, select: { parentId: true } }))?.parentId ?? null }
  if (name && await prisma.assetFolder.count({ where: { name: { equals: name, mode: 'insensitive' }, parentId: input.parentId ?? null, ...(input.id ? { id: { not: input.id } } : {}) } })) refuse('There is a folder with this name already.', 409)
  if (!input.id) return prisma.assetFolder.create({ data: { name: name!, parentId: input.parentId ?? null, order: await prisma.assetFolder.count() }, select: { id: true, name: true, parentId: true } })
  await folderExists(input.id)
  return prisma.assetFolder.update({ where: { id: input.id }, data: { ...(name ? { name } : {}), ...(input.parentId !== undefined ? { parentId: input.parentId } : {}) }, select: { id: true, name: true, parentId: true } })
}
/** The folder goes, its files stay: they move one up. The answer holds the way back. */
export async function deleteFolder(id: string) {
  const folder = await prisma.assetFolder.findFirst({ where: { id }, select: { id: true, name: true, parentId: true, order: true } }) ?? refuse('This folder is not here any more. Reload the page.', 404)
  const [children, assets, photos] = await Promise.all([prisma.assetFolder.findMany({ where: { parentId: id }, select: { id: true } }), prisma.digitalAsset.findMany({ where: { folderId: id }, select: { id: true } }), prisma.productImage.findMany({ where: { folderId: id }, select: { id: true } })])
  await prisma.$transaction([prisma.assetFolder.updateMany({ where: { parentId: id }, data: { parentId: folder.parentId } }), prisma.digitalAsset.updateMany({ where: { folderId: id }, data: { folderId: folder.parentId } }), prisma.productImage.updateMany({ where: { folderId: id }, data: { folderId: folder.parentId } }), prisma.assetFolder.delete({ where: { id } })])
  forgetLibrary()
  return { files: assets.length + photos.length, undo: { folder, children: children.map(c => c.id), assets: assets.map(a => a.id), photos: photos.map(p => p.id) } }
}
export async function restoreFolder(undo: { folder: { id: string; name: string; parentId: string | null; order: number }; children: string[]; assets: string[]; photos: string[] }) {
  await prisma.$transaction(async tx => {
    if (!(await tx.assetFolder.count({ where: { id: undo.folder.id } }))) await tx.assetFolder.create({ data: undo.folder })
    await tx.assetFolder.updateMany({ where: { id: { in: undo.children } }, data: { parentId: undo.folder.id } }); await tx.digitalAsset.updateMany({ where: { id: { in: undo.assets } }, data: { folderId: undo.folder.id } }); await tx.productImage.updateMany({ where: { id: { in: undo.photos } }, data: { folderId: undo.folder.id } })
  })
  forgetLibrary()
  return { ok: true }
}

// ── To a product, everywhere, one of two ────────────────────────────────────────────────────────────

/** The row of this picture in a family's photo library; made when the family has none. */
async function photoIn(card: Card, rootId: string): Promise<{ id: string; added: boolean }> {
  const there = card.photos.find(p => p.rootId === rootId)
  if (there) return { id: there.id, added: false }
  const last = await prisma.productImage.aggregate({ where: { productId: rootId }, _max: { sortOrder: true } }), sortOrder = (last._max.sortOrder ?? -1) + 1
  if (!card.photos.length && card.assetId) {
    const asset = (await prisma.digitalAsset.findFirst({ where: { id: card.assetId } })) ?? refuse(GONE, 404)
    if (asset.storageProvider === 'shopify') { const { attachShopifyMedia } = await import('../shopify/media-library.service.js'); const done = await attachShopifyMedia(rootId, asset, 'ALT', undefined, card.kind === 'video' ? 'video' : 'image'); return { id: done.image.id, added: !done.reused } }
    const image = await prisma.productImage.create({ data: { productId: rootId, url: asset.url, publicId: asset.storageProvider === 'cloudinary' ? asset.storageId : null, type: 'ALT', alt: asset.label, sortOrder, width: card.width, height: card.height, mimeType: asset.mimeType, fileSize: asset.sizeBytes || null, contentHash: asset.contentHash, perceptualHash: asset.perceptualHash, dhash256: asset.dhash256, sourceAssetId: asset.id, mediaType: card.kind === 'video' ? 'VIDEO' : 'IMAGE', posterUrl: card.poster, durationSec: card.seconds, altByLanguage: card.alt, fileName: card.name, folderId: card.folderId, tagIds: card.tagIds }, select: { id: true } })
    await prisma.assetUsage.createMany({ data: [{ assetId: asset.id, scope: 'product', productId: rootId, role: 'alt', sortOrder }], skipDuplicates: true })
    return { id: image.id, added: true }
  }
  const { id: _id, productId: _product, createdAt: _made, updatedAt: _changed, workspaceId: _business, isPrimary: _first, derivedFromImageId: _from, sameAsImageId: _same, distinctFromIds: _not, aiNotes: _notes, ...row } = await prisma.productImage.findFirst({ where: { id: card.photos[0].id } }) ?? refuse(GONE, 404)
  return { id: (await prisma.productImage.create({ data: { ...row, altByLanguage: card.alt, productId: rootId, type: 'ALT', sortOrder, versionGroupId: null }, select: { id: true } })).id, added: true }
}
async function rootOf(productId: string) { const p = await prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true, parentId: true } }); return p ? p.parentId ?? p.id : refuse('This product is not here any more. Choose another one.', 404) }

/** Files into a product's photo library; `show`: also at the end of the row for every colour. */
export async function addToProduct(ids: readonly string[], productId: string, show: boolean, actorId: string | null) {
  const cards = (await cardsOf(ids)).filter(c => c.kind !== 'file'), rootId = await rootOf(productId)
  if (!cards.length) refuse('Only photos and videos go to a product.', 422)
  const rows = []
  for (const card of cards) rows.push(await photoIn(card, rootId))
  if (show) {
    const photos = rows.filter((_, i) => cards[i].kind === 'photo').map(r => r.id)
    if (photos.length) await applyMediaPlanOps(rootId, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: photos }] }, actorId)
  }
  forgetLibrary(); libraryChanged(rootId, rootId, 'library-add', { photos: rows.length })
  return { productId: rootId, added: rows.filter(r => r.added).length, there: rows.filter(r => !r.added).length, undo: { kind: 'add', photos: show ? [] : rows.filter(r => r.added).map(r => r.id) } satisfies LibraryUndo }
}

async function replaceIn(from: Card, to: Card, actorId: string | null) {
  const steps: Array<{ productId: string; undo: ReplaceUndo }> = [], added: string[] = []
  for (const rootId of new Set(from.photos.map(p => p.rootId))) {
    if (!from.products.includes(rootId)) continue
    const target = await photoIn(to, rootId); if (target.added) added.push(target.id)
    const done = await replacePhotoEverywhere(rootId, { from: from.photos.find(p => p.rootId === rootId)!.id, to: target.id }, actorId)
    if (done.layersChanged) steps.push({ productId: rootId, undo: done.undo })
  }
  return { steps, added }
}
/** Every place of every product that shows `from` shows `to`. `from` stays in the library. */
export async function replaceFile(fromId: string, toId: string, actorId: string | null) {
  const [from] = await cardsOf([fromId]), [to] = await cardsOf([toId])
  if (from.id === to.id) refuse('This is the same file. Choose another one.', 422)
  if (from.kind !== to.kind) refuse('Replace a photo with a photo, and a video with a video.', 422)
  const { steps, added } = await replaceIn(from, to, actorId)
  forgetLibrary()
  return { products: steps.length, undo: { kind: 'replace', steps, added } satisfies LibraryUndo }
}
/** Two that look the same: the kept one takes every place of the other, and the other goes to the bin. */
export async function keepOne(keepId: string, otherId: string, actorId: string | null) {
  const [keep] = await cardsOf([keepId]), [other] = await cardsOf([otherId])
  if (keep.id === other.id) refuse('This is the same file already.', 422)
  if (other.documents.length || other.logo) refuse(`${other.name} stands in ${other.logo ? 'the brand kit' : 'an A+ page'}. Change it there first.`)
  const { steps, added } = await replaceIn(other, keep, actorId)
  forgetLibrary()
  const removed = await deleteFiles([other.id], actorId)
  return { kept: keep.id, undo: { kind: 'keep-one', replace: steps, added, removals: removed.undo.removals } satisfies LibraryUndo }
}

// ── The bin ─────────────────────────────────────────────────────────────────────────────────────────

/** What a delete takes away, before it is pressed: "used in 3 products". */
export async function deleteFacts(ids: readonly string[]) {
  const cards = await cardsOf(ids), used = cards.filter(c => c.products.length), products = new Set(used.flatMap(c => c.products)), held = cards.filter(c => c.documents.length || c.logo)
  return { files: cards.length, used: used.length, products: products.size, held: held.map(c => ({ id: c.id, name: c.name, where: c.logo ? 'the brand kit' : 'an A+ page' })) }
}
/** Into the bin, out of every photo set. The files at the photo store stay until "Delete for good". */
export async function deleteFiles(ids: readonly string[], actorId: string | null) {
  const cards = await cardsOf(ids), held = cards.find(c => c.documents.length || c.logo)
  if (held) refuse(`${held.name} stands in ${held.logo ? 'the brand kit' : 'an A+ page'}. Take it out there first.`)
  const removals: Array<{ productId?: string; removalId: string }> = [], byRoot = new Map<string, string[]>()
  for (const c of cards) for (const p of c.photos) byRoot.set(p.rootId, [...(byRoot.get(p.rootId) ?? []), p.id])
  try {
    for (const [productId, photos] of byRoot) removals.push({ productId, removalId: (await removePhotos(productId, { ids: photos, takeOut: true }, actorId)).removalId })
    for (const c of cards) if (c.assetId) removals.push({ removalId: await prisma.$transaction(async tx => {
      const { tags, usages, localeOverlays, ...asset } = await tx.digitalAsset.findFirst({ where: { id: c.assetId! }, include: { tags: true, usages: true, localeOverlays: true } }) ?? refuse(GONE, 404)
      const kept = await tx.libraryRemoval.create({ data: { assetId: asset.id, asset: json(JSON.parse(JSON.stringify(asset))), usages: json(JSON.parse(JSON.stringify(usages))), overlays: json(JSON.parse(JSON.stringify(localeOverlays))), tagIds: tags.map(t => t.tagId), actorId }, select: { id: true } })
      await tx.digitalAsset.delete({ where: { id: asset.id } })
      return kept.id
    }) })
  } catch (error) {
    // All or nothing: what is in the bin already comes back.
    await restoreRemovals(removals).catch(() => undefined); forgetLibrary()
    throw error
  }
  forgetLibrary()
  return { deleted: cards.length, undo: { kind: 'delete', removals } satisfies LibraryUndo }
}
async function restoreAsset(removalId: string) {
  const row = await prisma.libraryRemoval.findFirst({ where: { id: removalId, restoredAt: null } }) ?? refuse('This file is not in the bin any more.', 404)
  const { workspaceId: _business, ...asset } = row.asset as Record<string, unknown>
  await prisma.$transaction(async tx => {
    if (!(await tx.libraryRemoval.updateMany({ where: { id: removalId, restoredAt: null }, data: { restoredAt: new Date() } })).count) refuse('This file is back already.')
    const folder = asset.folderId ? await tx.assetFolder.count({ where: { id: asset.folderId as string } }) : 0
    await tx.digitalAsset.create({ data: { ...asset, folderId: folder ? asset.folderId : null, metadata: asset.metadata ?? undefined, altByLanguage: asset.altByLanguage ?? undefined } as never })
    const strip = (rows: unknown) => (rows as Array<Record<string, unknown>>).map(({ workspaceId: _w, ...r }) => r)
    const there = new Set((await tx.product.findMany({ where: { id: { in: strip(row.usages).map(u => u.productId).filter((p): p is string => typeof p === 'string') } }, select: { id: true } })).map(p => p.id))
    const usages = strip(row.usages).filter(u => !u.productId || there.has(u.productId as string)); if (usages.length) await tx.assetUsage.createMany({ data: usages as never, skipDuplicates: true })
    const overlays = strip(row.overlays); if (overlays.length) await tx.assetLocaleOverlay.createMany({ data: overlays as never, skipDuplicates: true })
    const tags = await tx.tag.findMany({ where: { id: { in: row.tagIds } }, select: { id: true } }); if (tags.length) await tx.assetTag.createMany({ data: tags.map(t => ({ assetId: asset.id as string, tagId: t.id })), skipDuplicates: true })
  }).catch(error => { if ((error as { code?: string }).code === 'P2002') refuse('This file was added again after the delete. It is in the library already.'); throw error })
}
async function restoreRemovals(removals: ReadonlyArray<{ productId?: string; removalId: string }>) {
  for (const r of [...removals].reverse()) { if (r.productId) await restorePhotos(r.productId, r.removalId); else await restoreAsset(r.removalId) }
}

export async function readBin() {
  const [files, photos] = await Promise.all([prisma.libraryRemoval.findMany({ where: { restoredAt: null }, orderBy: { createdAt: 'desc' }, take: 500 }), prisma.mediaPhotoRemoval.findMany({ where: { restoredAt: null }, orderBy: { createdAt: 'desc' }, take: 500 })])
  const names = new Map((await prisma.product.findMany({ where: { id: { in: photos.map(p => p.productId) } }, select: { id: true, name: true, deletedAt: true } })).map(p => [p.id, p]))
  const last = (url: unknown) => { try { return decodeURIComponent(String(url ?? '').split('?')[0].split('/').pop() ?? '') } catch { return 'File' } }
  return { items: [
    ...files.map(f => { const a = f.asset as Record<string, unknown>; return { id: f.id, name: String(a.label ?? 'File'), url: a.type === 'image' ? String(a.url) : null, kind: a.type === 'video' ? 'video' : a.type === 'image' ? 'photo' : 'file', from: null as string | null, deletedAt: f.createdAt.toISOString(), productId: null as string | null } }),
    ...photos.map(p => { const rows = (p.photo as { rows?: Array<Record<string, unknown>> }).rows ?? [], row = rows.find(r => r.id === p.photoId) ?? rows[0] ?? {}; return { id: p.id, name: String(row.fileName ?? last(row.url)), url: row.mediaType === 'VIDEO' ? (row.posterUrl as string | null) ?? null : String(row.url ?? ''), kind: row.mediaType === 'VIDEO' ? 'video' : 'photo', from: names.get(p.productId)?.name ?? 'A deleted product', deletedAt: p.createdAt.toISOString(), productId: p.productId } }),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)) }
}
export async function restoreFromBin(items: ReadonlyArray<{ id: string; productId?: string | null }>) {
  await restoreRemovals(items.map(i => ({ removalId: i.id, ...(i.productId ? { productId: i.productId } : {}) }))); forgetLibrary()
  return { restored: items.length }
}
/** "Delete for good": the row goes, and the file at our own photo store when nothing else shows it. No way back. */
export async function deleteForGood(items: ReadonlyArray<{ id: string; productId?: string | null }>) {
  let done = 0
  for (const item of items) {
    const files: Array<{ publicId: string; url: string; mediaType: string }> = []
    if (item.productId) {
      const row = await prisma.mediaPhotoRemoval.findFirst({ where: { id: item.id, productId: item.productId, restoredAt: null } }); if (!row) continue
      for (const p of (row.photo as { rows?: Array<Record<string, unknown>> }).rows ?? []) if (p.publicId) files.push({ publicId: String(p.publicId), url: String(p.url), mediaType: String(p.mediaType ?? 'IMAGE') })
      done += (await prisma.mediaPhotoRemoval.deleteMany({ where: { id: row.id, restoredAt: null } })).count
    } else {
      const row = await prisma.libraryRemoval.findFirst({ where: { id: item.id, restoredAt: null } }); if (!row) continue
      const a = row.asset as Record<string, unknown>; if (a.storageProvider === 'cloudinary') files.push({ publicId: String(a.storageId), url: String(a.url), mediaType: a.type === 'video' ? 'VIDEO' : a.type === 'image' ? 'IMAGE' : 'FILE' })
      done += (await prisma.libraryRemoval.deleteMany({ where: { id: row.id, restoredAt: null } })).count
    }
    for (const file of files) {
      // Another file in the bin may still need these bytes.
      const inBin = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM (SELECT 1 FROM "MediaPhotoRemoval" WHERE "restoredAt" IS NULL AND strpos(photo::text, ${file.publicId}) > 0 UNION ALL SELECT 1 FROM "LibraryRemoval" WHERE "restoredAt" IS NULL AND strpos(asset::text, ${file.publicId}) > 0) x`
      if (Number(inBin[0]?.n ?? 0) === 0) await cleanUpUnreferencedMedia(file).catch(() => false)
    }
  }
  return { deleted: done }
}

/** Takes one change back. */
export async function undoLibrary(undo: LibraryUndo) {
  const unplace = async (ids: readonly string[]) => { for (const id of ids) { const row = await prisma.productImage.findFirst({ where: { id }, select: { id: true, productId: true, sourceAssetId: true, product: { select: { id: true, parentId: true } } } }); if (!row) continue; const { removalId } = await removePhotos(row.product.parentId ?? row.product.id, { ids: [id] }, null); await prisma.mediaPhotoRemoval.deleteMany({ where: { id: removalId } }); if (row.sourceAssetId) await prisma.assetUsage.deleteMany({ where: { assetId: row.sourceAssetId, productId: row.productId, scope: 'product' } }) } }
  switch (undo.kind) {
    case 'files': await backToRows(undo.rows); break
    case 'delete': await restoreRemovals(undo.removals); break
    case 'replace': for (const s of undo.steps) await undoReplacePhoto(s.productId, s.undo); await unplace(undo.added); break
    case 'add': await unplace(undo.photos); break
    case 'keep-one': await restoreRemovals(undo.removals); for (const s of undo.replace) await undoReplacePhoto(s.productId, s.undo); await unplace(undo.added); break
  }
  forgetLibrary()
  return { ok: true }
}
