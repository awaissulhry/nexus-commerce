import prisma from '../../db.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { matchSlot, type LivePhoto, type MyPhoto } from './live-photo-match.js'
import { familyPrints, liveReadOf } from './media-live.service.js'
import { familyRoot, loadMediaContext } from './media-plan.service.js'
import { PhotoFileError } from './photo-file.js'
import { readPhotoBytes } from './photo-derive.service.js'
import { savePhoto } from './photo-store.service.js'

/**
 * Images server (2026-12-24) — "Bring in live photos": the photos a place shows on the channel, into the library. It works from
 * the last read (it calls no channel), a photo the library holds already is answered and not stored again, and it places
 * nothing: the page puts them into the slots with its own edits, so its Undo works.
 */

const AT_ONCE = 3
export interface BroughtIn { photos: Record<string, string>; added: string[]; failed: Array<{ url: string; message: string }> }

export async function bringInLivePhotos(productId: string, input: { key: string; market?: string | null }, actorId: string | null): Promise<BroughtIn> {
  const rootId = await familyRoot(productId), ctx = await loadMediaContext(rootId, { pictures: false }), d = ctx.destinations.find(x => x.key === input.key)
  if (!d) throw new WorkspaceScopeError('This place is not one of the product\'s places any more. Reload the page.', 404)
  const market = d.channel === 'AMAZON' ? (input.market ?? d.markets[0] ?? '').toUpperCase() : ''
  const live = liveReadOf(await prisma.mediaLiveRead.findFirst({ where: { productId: rootId, placeKey: d.key, market } }))
  if (!live?.readAt) throw new WorkspaceScopeError('Nexus did not read the photos of this place yet. Press "Read again" first.', 409)
  const library = ctx.library.filter(p => (p.mediaType ?? 'IMAGE') === 'IMAGE') as MyPhoto[], prints = await familyPrints(rootId)
  const wanted = [...new Map(live.rows.flatMap(r => r.slots).filter(s => s.url).map((s): [string, LivePhoto] => [s.url, s])).values()]
  const out: BroughtIn = { photos: {}, added: [], failed: [] }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, wanted.length) }, async () => { while (next < wanted.length) {
    const photo = wanted[next++], known = library.find(p => matchSlot(p, photo, [], prints)?.state === 'SAME')
    if (known) { out.photos[photo.url] = known.id; continue }
    try {
      // The prints above are the proof that no library photo is this one: a photo that only looks like it is stored too.
      const saved = await savePhoto({ productId: rootId, buffer: await readPhotoBytes(photo.source ?? photo.url), fileName: `${ctx.root.sku}-${d.channel.toLowerCase()}-${photo.slot}.jpg`, alt: `${ctx.root.sku} ${photo.slot}`, force: true, source: 'live-photos', actorId })
      if (saved.kind === 'alike') continue
      out.photos[photo.url] = saved.image.id
      if (saved.kind === 'new') out.added.push(saved.image.id)
    } catch (error) { out.failed.push({ url: photo.url, message: error instanceof PhotoFileError ? error.message : 'This photo could not be read from the channel.' }) }
  } }))
  if (!Object.keys(out.photos).length && out.failed.length) throw new WorkspaceScopeError(out.failed[0].message, 502)
  return out
}
