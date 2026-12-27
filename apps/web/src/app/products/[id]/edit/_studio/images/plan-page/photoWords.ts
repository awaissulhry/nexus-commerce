import { languageWord, type PhotoUse } from './libraryModel'
import { isCodeName, type LibraryAsset, type MediaRead } from './model'
import { photoInSlot } from './buyer'
import { saleRows, type PlaceLayout, type PlaceLine, type PlaceRead } from './places'

/** The words of the photo window (2026-12-24). Pure. */

/** The file's own name, when a person gave it one ("storm-armour-it.jpg"); a storage code says nothing. */
export function fileName(photo: Pick<LibraryAsset, 'url'>): string | null {
  const last = (() => { try { return decodeURIComponent(new URL(photo.url).pathname.split('/').pop() ?? '') } catch { return '' } })()
  return last && !isCodeName(last) ? last : null
}
export const addedWords = (iso: string | undefined, now = new Date()) => { const at = iso ? new Date(iso) : null; return at && !Number.isNaN(at.getTime()) ? `added ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })}` : null }

export interface UseState { tone: 'success' | 'warning' | 'neutral' | 'danger'; words: string }
/** Does a buyer of this place see this photo now? Only the place's own read answers it. */
export function saleOfPhoto(read: MediaRead, line: PlaceLine | undefined, at: PlaceLayout | undefined, place: PlaceRead | null, photoId: string): UseState {
  const said = line?.summary
  if (!line || !said) return { tone: 'neutral', words: 'Not known' }
  if (line.state?.tone === 'draft') return { tone: 'neutral', words: 'Draft' }
  if (!place?.live.readAt || !at) return said.photos.tone === 'live' ? { tone: 'success', words: 'On sale' } : { tone: 'neutral', words: 'Not known' }
  const states = saleRows(read, place, at).flatMap(row => row.slots.filter(s => s.index !== null && photoInSlot(at, row, s.index) === photoId).map(s => s.state?.match))
  if (states.includes('DIFFERENT')) return { tone: 'warning', words: line.at.market && said.ownPhotos ? 'Waits for the ZIP' : 'Not published' }
  return states.length && states.every(s => s === 'SAME') ? { tone: 'success', words: 'On sale' } : { tone: 'neutral', words: 'Not known' }
}

/** Which countries show this version, said once under the list. */
export function versionWords(read: MediaRead, photo: LibraryAsset, uses: readonly PhotoUse[]): string | null {
  const group = photo.versionGroupId ? read.library.filter(a => a.versionGroupId === photo.versionGroupId) : []
  if (group.length < 2) return null
  const others = group.filter(a => a.id !== photo.id && a.languageTag !== 'zxx').map(a => languageWord(a.languageTag))
  const amazon = uses.filter(u => u.channel === 'AMAZON').length > 0
  return `Each place shows the version in its language${others.length ? `. There is one in ${others.length === 1 ? others[0] : `${others.slice(0, -1).join(', ')} and ${others.at(-1)}`} too` : ''}.${amazon ? ' Amazon keeps one photo set for all markets: a market shows another language only when you give it photos of its own.' : ''}`
}
export const PHOTO_KINDS: Array<[string, string]> = [['MAIN', 'Main photo'], ['ALT', 'Product photo'], ['LIFESTYLE', 'In use'], ['SWATCH', 'Swatch'], ['DIAGRAM', 'Drawing or chart']]
