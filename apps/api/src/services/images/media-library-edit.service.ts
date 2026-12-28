import type { Prisma } from '@prisma/client'
import { inverseMediaOps, applyMediaOps, mediaPlanSchema, MediaPlanEditError, replaceAssetInPlan, type MediaItem, type MediaLayer, type MediaPlan } from '@nexus/shared/media-plan'
import prisma from '../../db.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { samePhoto, pictureKeys } from './media-library-identity.js'
import { familyPhotos, familyRoot, readPlan, stackOf, type SamePhotoLayerUndo } from './media-plan.service.js'
import { photoHome, photoInUse } from './photo-from-url.service.js'
import { libraryChanged } from './photo-store.service.js'

/**
 * Images server (2026-12-24) — edits of one photo that reach every place at once: replace it everywhere, take it out of the
 * library, its alt text per language. Each is one transaction over every layer of the family (Shared, each channel, each
 * listing and alias, each Amazon market) and has its way back. Nothing is sent to a channel: a publish does that.
 */

const conflict = () => new WorkspaceScopeError('Someone else changed these photos at the same moment. Reload the page and try again.', 409)
const GONE = 'This photo is not in this product\'s library any more. Reload the page.'
type Tx = Prisma.TransactionClient

/** Edits every stored layer with `change`; the answer is each changed layer's way back. */
async function editLayers(tx: Tx, rootId: string, actorId: string | null, change: (plan: MediaPlan) => MediaPlan): Promise<SamePhotoLayerUndo[]> {
  const undo: SamePhotoLayerUndo[] = []
  for (const row of await tx.productMediaPlan.findMany({ where: { productId: rootId } })) {
    const plan = readPlan(row.plan), next = change(plan)
    if (next === plan || JSON.stringify(next) === JSON.stringify(plan)) continue
    const saved = await tx.productMediaPlan.updateMany({ where: { id: row.id, revision: row.revision }, data: { plan: next as Prisma.InputJsonValue, revision: { increment: 1 }, updatedById: actorId } })
    if (!saved.count) throw conflict()
    undo.push({ layer: row.layer as MediaLayer, channel: row.channel, marketplace: row.marketplace, accountId: row.channelConnectionId, aliasKey: row.aliasKey, ops: inverseMediaOps(row.layer as MediaLayer, plan, next) })
  }
  return undo
}

/**
 * Puts the layers back. With `refused`: refused in these words (nothing changes) when a set was changed after the edit. Without it: a
 * set that was changed stays as it is now, the others go back; the answer is how many stayed.
 */
async function undoLayers(tx: Tx, rootId: string, layers: SamePhotoLayerUndo[], same: (a: string, b: string) => boolean, refused?: string): Promise<number> {
  const rows = await tx.productMediaPlan.findMany({ where: { productId: rootId } })
  let left = 0
  for (const step of layers) {
    const row = rows.find(r => r.layer === step.layer && r.channel === step.channel && r.marketplace === step.marketplace && r.channelConnectionId === step.accountId && r.aliasKey === step.aliasKey)
    let next: MediaPlan | null = null
    if (row) try { next = applyMediaOps(stackOf(rows, row), step.layer, step.ops, same) } catch (error) {
      if (!(error instanceof MediaPlanEditError)) throw error
    }
    if (!row || !next) { if (refused) throw new WorkspaceScopeError(refused, 409); left++; continue }
    const saved = await tx.productMediaPlan.updateMany({ where: { id: row.id, revision: row.revision }, data: { plan: next as Prisma.InputJsonValue, revision: { increment: 1 } } })
    if (!saved.count) throw conflict()
  }
  return left
}

// ── Replace everywhere ──────────────────────────────────────────────────────────────────────────────────────────

export interface ReplaceUndo { from: string; to: string; layers: SamePhotoLayerUndo[] }

/**
 * Every set, swatch and SKU that shows `from` (or a copy of it on another SKU) shows `to` in the same slot. `from` stays in
 * the library, unused. A set that shows `to` already keeps it once: `from` is taken out there.
 */
export async function replacePhotoEverywhere(productId: string, input: { from: string; to: string }, actorId: string | null) {
  const rootId = await familyRoot(productId)
  const rows = await familyPhotos(rootId)
  const from = rows.find(r => r.id === input.from), to = rows.find(r => r.id === input.to)
  if (!from || !to) throw new WorkspaceScopeError(GONE, 409)
  const keys = pictureKeys(rows)
  if (keys.get(from.id) === keys.get(to.id)) throw new WorkspaceScopeError('These are the same photo. Choose another one.', 422)
  if (from.mediaType !== to.mediaType) throw new WorkspaceScopeError('Replace a photo with a photo, and a video with a video.', 422)
  const old = rows.filter(r => keys.get(r.id) === keys.get(from.id)).map(r => r.id)
  const same = samePhoto(rows)
  // Two versions of one photo (a chart in IT and DE) count as one photo in a set; replacing one by the other is wanted.
  const repeats = (a: string, b: string) => !old.includes(a) && same(a, b)
  const layers = await prisma.$transaction(tx => editLayers(tx, rootId, actorId, plan => old.reduce((current, id) => replaceAssetInPlan(current, id, to.id, repeats), plan)))
  if (layers.length) libraryChanged(rootId, rootId, 'replace-everywhere', { from: from.id, to: to.id })
  return { rootId, layersChanged: layers.length, undo: { from: from.id, to: to.id, layers } satisfies ReplaceUndo }
}

export async function undoReplacePhoto(productId: string, undo: ReplaceUndo) {
  const rootId = await familyRoot(productId)
  const rows = await familyPhotos(rootId)
  if (!rows.some(r => r.id === undo.from)) throw new WorkspaceScopeError('The old photo is not in the library any more, so this cannot be undone.', 409)
  await prisma.$transaction(tx => undoLayers(tx, rootId, undo.layers, samePhoto(rows), 'A photo set changed after the photo was replaced, so this cannot be undone.'))
  libraryChanged(rootId, rootId, 'replace-everywhere-undo', { from: undo.from, to: undo.to })
  return { rootId }
}

// ── Out of the library, with Undo ───────────────────────────────────────────────────────────────────────────────

/** The plan without some photos; the other photos keep their order. */
function without(plan: MediaPlan, ids: ReadonlySet<string>): MediaPlan {
  const keep = (items?: MediaItem[]) => items?.filter(i => !ids.has(i.assetId))
  const each = (record?: Record<string, MediaItem[]>) => record && Object.fromEntries(Object.entries(record).map(([key, items]) => [key, keep(items)!]))
  const sets: MediaPlan['sets'] = { ...plan.sets }
  if (sets.common) sets.common = keep(sets.common)
  if (sets.safety) sets.safety = keep(sets.safety)
  if (sets.values) sets.values = each(sets.values)
  if (sets.skus) sets.skus = each(sets.skus)
  if (sets.swatches) sets.swatches = Object.fromEntries(Object.entries(sets.swatches).filter(([, item]) => !item || !ids.has(item.assetId)))
  return mediaPlanSchema.parse({ ...plan, sets })
}

/** "It stands in the A+ page …": the pages and the brand kit that show one of these photos, in one sentence, or null. */
async function photosHeldElsewhere(ids: readonly string[]): Promise<string | null> {
  const photos = await prisma.productImage.findMany({ where: { id: { in: [...ids] } }, select: { id: true, url: true } })
  const [found, kits] = await Promise.all([
    prisma.$queryRaw<Array<{ name: string }>>`SELECT DISTINCT c.name FROM "APlusModule" m JOIN "APlusContent" c ON c.id = m."contentId"
      WHERE c."removedAt" IS NULL AND NOT c."isPattern" AND EXISTS (SELECT 1 FROM unnest(${photos.map(p => `"pi_${p.id}"`)}::text[]) AS photo WHERE strpos(m.payload::text, photo) > 0) ORDER BY c.name`,
    prisma.brandKit.findMany({ select: { logos: true } }),
  ])
  const pages = found.map(row => row.name)
  const logo = kits.some(k => { const text = JSON.stringify(k.logos ?? null); return photos.some(p => [p.id, `pi_${p.id}`, p.url].some(id => text.includes(JSON.stringify(id)))) })
  if (!pages.length && !logo) return null
  const one = photos.length === 1
  return `${one ? 'This photo stands' : 'One of these photos stands'} in ${[...(pages.length ? [`the A+ page ${pages.slice(0, 3).map(n => `“${n}”`).join(', ')}${pages.length > 3 ? ` and ${pages.length - 3} more` : ''}`] : []), ...(logo ? ['the brand kit'] : [])].join(' and ')}. Take it out there first.`
}

/**
 * Takes photos out of the library, and out of every photo set that shows them (`takeOut`; without it a used photo is
 * refused with its places). The whole photo is kept in `MediaPhotoRemoval`, its file at the photo store is not touched:
 * `restorePhotos` brings it back with its places. All or nothing.
 */
export async function removePhotos(productId: string, input: { ids: string[]; takeOut?: boolean }, actorId: string | null) {
  const rootId = await familyRoot(productId)
  const wanted = [...new Set(input.ids)]
  const family = await familyPhotos(rootId)
  if (wanted.some(id => !family.some(r => r.id === id))) throw new WorkspaceScopeError(GONE, 409)
  // One library card is one picture: its copies on other SKUs go with it.
  const keys = pictureKeys(family)
  const gone = new Set(family.filter(r => wanted.some(id => keys.get(id) === keys.get(r.id))).map(r => r.id))
  // An A+ page or the brand kit that shows it would have a hole: Content › Library refuses the same, in the same words.
  const held = await photosHeldElsewhere([...gone])
  if (held) throw new WorkspaceScopeError(held, 409)
  const home = await photoHome(rootId)
  const plans = await prisma.productMediaPlan.findMany({ where: { productId: rootId }, select: { plan: true } })
  if (home) for (const id of gone) {
    const placed = plans.some(row => JSON.stringify(row.plan).includes(`"assetId":"${id}"`))
    if (placed && !input.takeOut) throw new WorkspaceScopeError('A photo you ticked is in use. Look where, then delete it everywhere.', 409)
    if (placed) continue
    const reason = await photoInUse(home, id, true)
    // A version of another photo, or a copy of a picture that goes too, is no reason to keep it.
    if (reason && !/language version|same picture/.test(reason)) throw new WorkspaceScopeError(`A photo cannot be deleted: ${reason}.`, 409)
  }
  const removal = await prisma.$transaction(async tx => {
    const layers = await editLayers(tx, rootId, actorId, plan => without(plan, gone))
    const rows = await tx.productImage.findMany({ where: { id: { in: [...gone] } } })
    const marks = await tx.productImage.findMany({ where: { OR: [{ sameAsImageId: { in: [...gone] } }, { derivedFromImageId: { in: [...gone] } }], id: { notIn: [...gone] } }, select: { id: true, sameAsImageId: true, derivedFromImageId: true } })
    const saved = await tx.mediaPhotoRemoval.create({ data: { productId: rootId, photoId: wanted[0], actorId, layers: layers as unknown as Prisma.InputJsonValue,
      photo: JSON.parse(JSON.stringify({ rows, marks })) as Prisma.InputJsonValue }, select: { id: true } })
    await tx.productImage.deleteMany({ where: { id: { in: [...gone] } } })
    return { id: saved.id, layers: layers.length, photos: rows.length }
  })
  libraryChanged(rootId, rootId, 'remove', { photos: wanted.length })
  return { rootId, removalId: removal.id, removed: wanted.length, layersChanged: removal.layers }
}

/** What a photo could not get back, in words; null = everything is as it was. */
export function backWords({ placesLeft, notMain }: { placesLeft: number; notMain: number }): string | null {
  return [
    placesLeft ? `${placesLeft} photo ${placesLeft === 1 ? 'set was' : 'sets were'} changed after the delete: put the photo in there yourself.` : '',
    notMain ? `Another photo is the main one now, so ${notMain === 1 ? 'this one is' : `${notMain} are`} back as an ordinary photo.` : '',
  ].filter(Boolean).join(' ') || null
}

/**
 * The way back from `removePhotos`: the photos, their marks and their places. A photo always comes back into the library. What somebody
 * did after the delete stays theirs: a photo set they changed (`placesLeft`), another main photo they chose (`notMain`; a product has
 * one, the database holds that rule). `words` says it.
 */
export async function restorePhotos(productId: string, removalId: string) {
  const rootId = await familyRoot(productId)
  const removal = await prisma.mediaPhotoRemoval.findFirst({ where: { id: removalId, productId: rootId } })
  if (!removal) throw new WorkspaceScopeError('This delete cannot be undone any more.', 404)
  if (removal.restoredAt) throw new WorkspaceScopeError('These photos are back already.', 409)
  const { rows, marks } = removal.photo as unknown as { rows: Array<Record<string, unknown> & { id: string; productId: string; isPrimary?: boolean; sameAsImageId: string | null; derivedFromImageId: string | null }>; marks: Array<{ id: string; sameAsImageId: string | null; derivedFromImageId: string | null }> }
  const left = await prisma.$transaction(async tx => {
    const claimed = await tx.mediaPhotoRemoval.updateMany({ where: { id: removalId, restoredAt: null }, data: { restoredAt: new Date() } })
    if (!claimed.count) throw new WorkspaceScopeError('These photos are back already.', 409)
    // First every row without its links, then the links: a photo may point at another one of the same delete.
    const main = new Set((await tx.productImage.findMany({ where: { productId: { in: rows.map(r => r.productId) }, isPrimary: true }, select: { productId: true } })).map(r => r.productId))
    const notMain = rows.filter(r => r.isPrimary && main.has(r.productId)).length
    for (const { workspaceId: _workspace, sameAsImageId: _same, derivedFromImageId: _from, ...row } of rows)
      await tx.productImage.create({ data: { ...row, isPrimary: !!row.isPrimary && !main.has(row.productId), aiNotes: row.aiNotes ?? undefined, altByLanguage: row.altByLanguage ?? undefined } as never })
    const present = new Set((await tx.productImage.findMany({ where: { id: { in: [...rows, ...marks].flatMap(r => [r.id, r.sameAsImageId, r.derivedFromImageId]).filter((id): id is string => !!id) } }, select: { id: true } })).map(r => r.id))
    for (const link of [...rows, ...marks]) if (present.has(link.id) && (link.sameAsImageId || link.derivedFromImageId)) await tx.productImage.update({ where: { id: link.id }, data: {
      ...(link.sameAsImageId && present.has(link.sameAsImageId) ? { sameAsImageId: link.sameAsImageId } : {}), ...(link.derivedFromImageId && present.has(link.derivedFromImageId) ? { derivedFromImageId: link.derivedFromImageId } : {}) } })
    const family = await tx.productImage.findMany({ where: { product: { OR: [{ id: rootId }, { parentId: rootId }] } }, select: { id: true, productId: true, url: true, contentHash: true, versionGroupId: true, sameAsImageId: true } })
    return { placesLeft: await undoLayers(tx, rootId, removal.layers as unknown as SamePhotoLayerUndo[], samePhoto(family)), notMain }
  }).catch(error => {
    if ((error as { code?: string }).code === 'P2002') throw new WorkspaceScopeError('This photo was added again after the delete. It is in the library already.', 409)
    throw error
  })
  libraryChanged(rootId, rootId, 'restore', { photos: rows.length })
  return { rootId, restored: rows.length, ...left, words: backWords(left) }
}

// ── Alt text per language ───────────────────────────────────────────────────────────────────────────────────────

/** Etsy and Shopify take up to 500 letters; a screen reader stops listening long before. The page counts to 125. */
export const ALT_TEXT_MAX = 500
const LANGUAGE = /^[a-z]{2,3}$/

export function readAltTexts(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((e): e is [string, string] => LANGUAGE.test(e[0]) && typeof e[1] === 'string' && !!e[1].trim()))
}
const withoutEnding = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '').trim().toLowerCase()
const lastOf = (url: string) => { const last = url.split('?')[0].split('/').pop() ?? ''; try { return decodeURIComponent(last) } catch { return last } }
/** The photo's one old text, when it is a text: after an upload it holds the file's name ("IMG_0032 (2)"), and nobody can use that. */
export function wordsOfPhoto(photo: { alt: string | null; fileName?: string | null; url?: string }): string | null {
  const text = photo.alt?.trim() ?? ''
  if (!text || [photo.fileName ?? '', lastOf(photo.url ?? '')].some(name => name && withoutEnding(name) === withoutEnding(text))) return null
  return /\.(jpe?g|png|webp|gif|tiff?|heic|avif)$/i.test(text) || /^(img|dsc[nf]?|pxl|dji|gopr|mvi|photo|image|screenshot|whatsapp image)[\s_-]*\(?\d/i.test(text) || (/^\S+$/.test(text) && /[\d_]/.test(text)) ? null : text
}
/** The alt text for a language: its own, else the photo's one text, else nothing: never the name of a file. */
export const altTextFor = (photo: { alt: string | null; altByLanguage?: unknown; fileName?: string | null; url?: string }, language: string) => readAltTexts(photo.altByLanguage)[language] ?? wordsOfPhoto(photo) ?? ''

/** Saves some languages of one photo's alt text (null or empty = none). The answer holds the texts before, for Undo. */
export async function saveAltTexts(productId: string, photoId: string, texts: Record<string, string | null>) {
  const rootId = await familyRoot(productId)
  for (const [language, text] of Object.entries(texts)) {
    if (!LANGUAGE.test(language)) throw new WorkspaceScopeError('Choose a language for each text.', 422)
    if (text && text.trim().length > ALT_TEXT_MAX) throw new WorkspaceScopeError(`The ${language.toUpperCase()} text has ${text.trim().length} letters. The most is ${ALT_TEXT_MAX}.`, 422)
  }
  const saved = await prisma.$transaction(async tx => {
    const rows = await tx.productImage.findMany({ where: { product: { OR: [{ id: rootId }, { parentId: rootId }] } }, select: { id: true, productId: true, url: true, contentHash: true, sameAsImageId: true, altByLanguage: true } })
    const photo = rows.find(r => r.id === photoId)
    if (!photo) throw new WorkspaceScopeError(GONE, 409)
    const before = readAltTexts(photo.altByLanguage)
    const next = { ...before }
    for (const [language, text] of Object.entries(texts)) { if (text?.trim()) next[language] = text.trim(); else delete next[language] }
    // A picture is one photo on every SKU: its copies say the same.
    const keys = pictureKeys(rows)
    await tx.productImage.updateMany({ where: { id: { in: rows.filter(r => keys.get(r.id) === keys.get(photoId)).map(r => r.id) } }, data: { altByLanguage: next } })
    return { before, next }
  })
  libraryChanged(rootId, rootId, 'alt-text', { imageId: photoId })
  return { photoId, alt: saved.next, before: Object.fromEntries(Object.keys(texts).map(language => [language, saved.before[language] ?? null])) }
}
