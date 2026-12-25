import sharp from 'sharp'
import { normalizeAmazonImageUrl } from './normalize-amazon-image-url.js'

/**
 * Images server (2026-12-24) — is the photo a channel shows mine? Never a guess: SAME and DIFFERENT need a proof, everything
 * in between is NOT_KNOWN. A channel keeps its own copy at its own address, in another size and quality, so the proof is the
 * address when the channel names ours, else the picture itself: a "print" of 16 × 16 cells with their average colour.
 *
 * Measured on 255 different made-up photos (24 December 2026): a copy at 500 px and quality 60 differs by at most 6.3 in its
 * worst cell; the nearest OTHER photo (another colour or angle of the same product) by at least 15.3. The upload gate's grey
 * hashes could not tell them apart: brown and black boots of one shot were as near as two copies of one photo.
 */

export const PRINT_CELLS = 16
const WORK = 240
const SAME_CELL = 8, SAME_MEAN = 1.5, OTHER_CELL = 13
/** Shapes that differ more than this are not one photo made smaller. */
const RATIO = 0.03

export interface MyPhoto { id: string; url: string; label: string; width?: number | null; height?: number | null; versionGroupId?: string | null; languageTag?: string | null }
export interface LivePhoto { slot: string; url: string; width: number | null; height: number | null
  /** The seller's own address, when the channel still names it. */
  source?: string | null
  /** The channel's own id of the photo (Shopify). */
  id?: string }
/** `EXTRA`: the channel has a photo here and my plan has none. A publish leaves it there unless a person takes it off. */
export type MatchState = 'SAME' | 'DIFFERENT' | 'NOT_KNOWN' | 'EXTRA'
export interface SlotMatch { state: MatchState; reason: string }
/** Address → print. A photo without one was never read: it is not known. */
export type Prints = Readonly<Record<string, string>>

/** 16 × 16 average colours, base64. The picture is made 240 px first, so its size and its sharp edges do not count. */
export async function printOf(buffer: Buffer): Promise<string> {
  const px = await sharp(buffer).rotate().flatten({ background: '#ffffff' }).toColourspace('srgb').resize(WORK, WORK, { fit: 'fill', fastShrinkOnLoad: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const { data, info } = px, step = WORK / PRINT_CELLS, sums = new Float64Array(PRINT_CELLS * PRINT_CELLS * 3)
  for (let y = 0; y < WORK; y++) for (let x = 0; x < WORK; x++) for (let c = 0; c < 3; c++)
    sums[(Math.floor(y / step) * PRINT_CELLS + Math.floor(x / step)) * 3 + c] += data[(y * WORK + x) * info.channels + Math.min(c, info.channels - 1)]
  return Buffer.from(sums.map(v => Math.round(v / (step * step)))).toString('base64')
}

/** How far two prints are apart: in the worst cell, and on average (0–255). */
export function printDistance(a: string, b: string): { worst: number; mean: number } | null {
  const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64'), cells = PRINT_CELLS * PRINT_CELLS
  if (x.length !== cells * 3 || y.length !== cells * 3) return null
  let worst = 0, sum = 0
  for (let i = 0; i < cells; i++) {
    const d = (Math.abs(x[i * 3] - y[i * 3]) + Math.abs(x[i * 3 + 1] - y[i * 3 + 1]) + Math.abs(x[i * 3 + 2] - y[i * 3 + 2])) / 3
    sum += d; if (d > worst) worst = d
  }
  return { worst, mean: sum / cells }
}

const address = (url: string) => normalizeAmazonImageUrl(url.trim()).split('?')[0]
const LANGUAGE = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })
const languageName = (tag: string | null | undefined) => tag && tag !== 'zxx' && tag !== 'mul' ? LANGUAGE.of(tag) ?? tag.toUpperCase() : null

/** A photo on sale that is proved to be none of the family's own: somebody put it there by hand, or Nexus cannot tell. */
export const notMine = (live: LivePhoto, library: readonly MyPhoto[], prints: Prints) => !library.some(p => against(live, p, prints) === 'SAME')

function against(live: LivePhoto, mine: MyPhoto, prints: Prints): MatchState {
  if (address(live.url) === address(mine.url) || (live.source && address(live.source) === address(mine.url))) return 'SAME'
  const a = prints[live.url], b = prints[mine.url], distance = a && b ? printDistance(a, b) : null
  if (!distance) return 'NOT_KNOWN'
  if (distance.worst >= OTHER_CELL) return 'DIFFERENT'
  const shaped = live.width && live.height && mine.width && mine.height ? Math.abs(live.width / live.height / (mine.width / mine.height) - 1) <= RATIO : true
  return shaped && distance.worst <= SAME_CELL && distance.mean <= SAME_MEAN ? 'SAME' : 'NOT_KNOWN'
}

/** One slot: my photo, the one on sale, and the words under it. `library`: which of my photos the live one is. */
export function matchSlot(mine: MyPhoto | null, live: LivePhoto | null, library: readonly MyPhoto[], prints: Prints): SlotMatch | null {
  if (!mine && !live) return null
  if (!live) return { state: 'DIFFERENT', reason: 'Not on sale yet' }
  if (!mine) return { state: 'DIFFERENT', reason: 'Only on sale' }
  const state = against(live, mine, prints)
  if (state === 'SAME') return { state, reason: 'Same' }
  // Which photo of the library is it? Said only when it is proved for one picture.
  const one = library.find(p => p.id !== mine.id && against(live, p, prints) === 'SAME')
  if (one) {
    const language = one.versionGroupId && one.versionGroupId === mine.versionGroupId ? languageName(one.languageTag) : null
    return { state: 'DIFFERENT', reason: language ? `${language} text` : `Old photo: ${one.label}` }
  }
  return state === 'DIFFERENT' ? { state, reason: 'Other photo' } : { state, reason: 'Not known' }
}
