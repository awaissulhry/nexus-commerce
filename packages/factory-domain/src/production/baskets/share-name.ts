/**
 * owr-s5-35 (the lead d3 2026-12-02, pick A; P fplus.js:213 fphShare "Photo from the factory: <the step>"; look11 S5-22): the NAME of
 * the copy of a floor photo that the customer receives. The customer never reads the floor's upload name (it carries the basket's card
 * code and the floor's time stamp): the copy is named by the design's words, in the ORDER's language (SalesOrder.language: "it" or
 * "en"; any other language reads English), then the step's own stored words — as the card's title says them: "Quality check · <the
 * step's words>", the step's name, or none — and the extension from the content type. Never a basket code, a time stamp or a worker.
 */

/** What the photo shows, as stored (from-the-floor.ts PhotoWhat); null: nothing stored. */
export type SharedPhotoWhat = { readonly kind: 'QUALITY' | 'STEP'; readonly words: string | null } | null

const WORDS = Object.freeze({
  en: { photo: 'Photo from the factory', quality: 'Quality check' },
  it: { photo: 'Foto dalla fabbrica', quality: 'Controllo qualità' },
})

/** The floor's picture and clip types (platform/files rules: IMAGES + FLOOR_CLIP_TYPES) → their extension. */
const EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
})

/** The longest name before the extension (a long step's words are cut). */
const MAX_BASE = 120

/** No character a file name cannot hold (a path's slashes, a drive's colon, quotes, control characters); one space between words. */
const cleanWords = (text: string): string =>
  text
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export function sharedPhotoName(input: { readonly language: string; readonly what: SharedPhotoWhat; readonly contentType: string }): string {
  const words = input.language === 'it' ? WORDS.it : WORDS.en
  const what = input.what
  const stepWords = what === null ? '' : what.kind === 'QUALITY' ? (what.words ? `${words.quality} · ${what.words}` : words.quality) : (what.words ?? '')
  const step = cleanWords(stepWords)
  const base = (step ? `${words.photo} - ${step}` : words.photo).slice(0, MAX_BASE).trim()
  return `${base}.${EXTENSIONS[input.contentType.trim().toLowerCase()] ?? 'jpg'}`
}
