/**
 * owr-s5-35 (the lead d3 2026-12-02, pick A; P fplus.js:213 fphShare "Photo from the factory: <the step>"; look11 S5-22): the NAME of
 * the copy of a floor photo that the customer receives. The customer never reads the floor's upload name (it carries the basket's card
 * code and the floor's time stamp): the copy is named by the design's words, in the ORDER's language (SalesOrder.language: "it" or
 * "en"; any other language reads English), then the step's own stored words — as the card's title says them: "Quality check · <the
 * step's words>", the step's name, or none — and the extension from the content type. Never a basket code, a time stamp or a worker.
 *
 * owr-s5-37 step 4 (the lead d3 2026-12-02, "B — follow the design", pick A; P fplus.js:195 `STG(m.step).en`, :213 fphShare "Photo from
 * the factory: <the step>"): a STEP is the DEPARTMENT of the operation the floor named (from-the-floor.ts PhotoWhat.department), named
 * in the copy's language as the office's card names it — the department's own stored words, nameI18n[language], else its name (the
 * web's lib/department departmentOfAnswer `.name`; no second copy of any word): "Photo from the factory - Stitching" / "Foto dalla
 * fabbrica - Cucitura", "… - Quality check" / "… - Controllo qualità". The copy's language is the one its first words take (it, else
 * English), so the name never mixes two languages. Never the office's operation name. QUALITY unchanged.
 */

/** The department of a STEP as stored (from-the-floor.ts PhotoWhat.department, factory-domain baskets/steps DepartmentLook): its names. */
export interface SharedPhotoDepartment {
  readonly name: string
  readonly nameI18n: Readonly<Record<string, string>>
}

/**
 * What the photo shows, as stored (from-the-floor.ts PhotoWhat); null: nothing stored. owr-s5-37 step 4: a STEP's `department` (absent
 * or null: its stored words).
 */
export type SharedPhotoWhat = { readonly kind: 'QUALITY' | 'STEP'; readonly words: string | null; readonly department?: SharedPhotoDepartment | null } | null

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

/** owr-s5-37 step 4: a department's name in a language — nameI18n[language], else its name (the office card's own rule). */
const departmentNameIn = (department: SharedPhotoDepartment, language: 'en' | 'it'): string => department.nameI18n[language]?.trim() || department.name

export function sharedPhotoName(input: { readonly language: string; readonly what: SharedPhotoWhat; readonly contentType: string }): string {
  const language = input.language === 'it' ? 'it' : 'en'
  const words = WORDS[language]
  const what = input.what
  // owr-s5-37 step 4: a STEP is its department's name in the copy's language (no department: the stored words).
  const stepWords = what === null ? '' : what.kind === 'QUALITY' ? (what.words ? `${words.quality} · ${what.words}` : words.quality) : what.department ? departmentNameIn(what.department, language) : (what.words ?? '')
  const step = cleanWords(stepWords)
  const base = (step ? `${words.photo} - ${step}` : words.photo).slice(0, MAX_BASE).trim()
  return `${base}.${EXTENSIONS[input.contentType.trim().toLowerCase()] ?? 'jpg'}`
}
