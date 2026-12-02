import { describe, expect, it } from 'vitest'
import { sharedPhotoName } from './share-name'

// owr-s5-35 (the lead d3 2026-12-02, pick A; P fplus.js:213 fphShare): the customer's copy of a floor photo is named by the design's
// words in the order's language, then the step's stored words; the extension from the content type.
// owr-s5-37 step 4 (the lead d3 2026-12-02, "B — follow the design", pick A; P fplus.js:195 STG(m.step).en): a STEP is its DEPARTMENT's
// name in the order's language (nameI18n[language], else its name) — never the office's operation name; QUALITY unchanged.

/** Two departments as the read stores them (the seed's names: the long name, the it name; the chip's short word is never used here). */
const STITCHING = { name: 'Stitching', nameI18n: { en: 'Stitching', it: 'Cucitura', ur: 'سلائی' } }
const QUALITY_DEPT = { name: 'Quality check', nameI18n: { en: 'Quality check', it: 'Controllo qualità' } }
/** A STEP as from-the-floor.ts stores it: the department's stored name as its words, and the department. */
const stepOf = (department: { readonly name: string; readonly nameI18n: Readonly<Record<string, string>> }) => ({ kind: 'STEP' as const, words: department.name, department })

describe('sharedPhotoName — the name of the floor photo the customer receives', () => {
  it('the quality step: "Quality check · <the step\'s words>", in English and in Italian', () => {
    expect(sharedPhotoName({ language: 'en', what: { kind: 'QUALITY', words: 'Photo of the front' }, contentType: 'image/jpeg' })).toBe('Photo from the factory - Quality check · Photo of the front.jpg')
    expect(sharedPhotoName({ language: 'it', what: { kind: 'QUALITY', words: 'Foto del davanti' }, contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Controllo qualità · Foto del davanti.jpg')
    expect(sharedPhotoName({ language: 'en', what: { kind: 'QUALITY', words: null }, contentType: 'image/png' })).toBe('Photo from the factory - Quality check.png')
  })

  // owr-s5-37 step 4 (pin moved to the new truth): a step's photo is named by its DEPARTMENT in the order's language — before, the step's
  // stored words as they came ({ kind: 'STEP', words: 'Sewing' } → "… - Sewing").
  it('a step\'s photo: its department\'s name in the order\'s language — "Stitching" / "Cucitura", "Quality check" / "Controllo qualità"', () => {
    expect(sharedPhotoName({ language: 'en', what: stepOf(STITCHING), contentType: 'image/webp' })).toBe('Photo from the factory - Stitching.webp')
    expect(sharedPhotoName({ language: 'it', what: stepOf(STITCHING), contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Cucitura.jpg')
    // The department's long name, never the chip's short word ("Quality" / "Qualità").
    expect(sharedPhotoName({ language: 'en', what: stepOf(QUALITY_DEPT), contentType: 'image/jpeg' })).toBe('Photo from the factory - Quality check.jpg')
    expect(sharedPhotoName({ language: 'it', what: stepOf(QUALITY_DEPT), contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Controllo qualità.jpg')
    // The department wins over the words: never the office's operation name.
    expect(sharedPhotoName({ language: 'it', what: { kind: 'STEP', words: 'Sew and assemble the body', department: STITCHING }, contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Cucitura.jpg')
  })

  it('owr-s5-37 step 4: no name in the order\'s language → the department\'s name; another language reads English, never a third one', () => {
    expect(sharedPhotoName({ language: 'it', what: stepOf({ name: 'Embroidery', nameI18n: {} }), contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Embroidery.jpg')
    expect(sharedPhotoName({ language: 'it', what: stepOf({ name: 'Embroidery', nameI18n: { it: '  ' } }), contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Embroidery.jpg')
    // An Urdu or German order reads English words and the English name (the department's Urdu name is never used).
    expect(sharedPhotoName({ language: 'ur', what: stepOf(STITCHING), contentType: 'image/jpeg' })).toBe('Photo from the factory - Stitching.jpg')
    expect(sharedPhotoName({ language: 'de', what: stepOf({ name: 'Stitching', nameI18n: { de: 'Nähen' } }), contentType: 'image/jpeg' })).toBe('Photo from the factory - Stitching.jpg')
  })

  it('nothing stored: the design\'s words alone; a STEP with no department keeps its stored words', () => {
    expect(sharedPhotoName({ language: 'it', what: null, contentType: 'image/heic' })).toBe('Foto dalla fabbrica.heic')
    expect(sharedPhotoName({ language: 'en', what: { kind: 'STEP', words: null }, contentType: 'image/jpeg' })).toBe('Photo from the factory.jpg')
    expect(sharedPhotoName({ language: 'en', what: { kind: 'STEP', words: 'Stitching', department: null }, contentType: 'image/jpeg' })).toBe('Photo from the factory - Stitching.jpg')
  })

  it('the quality step is unchanged by a department (QUALITY: its step\'s words)', () => {
    expect(sharedPhotoName({ language: 'it', what: { kind: 'QUALITY', words: 'Foto del davanti', department: null }, contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Controllo qualità · Foto del davanti.jpg')
  })

  it('another language reads English; a clip keeps its kind; an unknown type is a .jpg', () => {
    expect(sharedPhotoName({ language: 'de', what: null, contentType: 'image/jpeg' })).toBe('Photo from the factory.jpg')
    // owr-s5-37 step 4 (pin moved): the step is a department.
    expect(sharedPhotoName({ language: 'en', what: stepOf({ name: 'Cutting', nameI18n: { en: 'Cutting', it: 'Taglio' } }), contentType: 'video/mp4' })).toBe('Photo from the factory - Cutting.mp4')
    expect(sharedPhotoName({ language: 'en', what: null, contentType: 'VIDEO/QuickTime' })).toBe('Photo from the factory.mov')
    expect(sharedPhotoName({ language: 'en', what: null, contentType: 'application/octet-stream' })).toBe('Photo from the factory.jpg')
  })

  it('no character a file name cannot hold; long words are cut', () => {
    // owr-s5-37 step 4 (pins moved): a department's name is cleaned and cut the same way.
    expect(sharedPhotoName({ language: 'en', what: stepOf({ name: 'Seam / lining: "left"\tside', nameI18n: {} }), contentType: 'image/jpeg' })).toBe('Photo from the factory - Seam lining left side.jpg')
    const long = sharedPhotoName({ language: 'en', what: stepOf({ name: 'x'.repeat(300), nameI18n: {} }), contentType: 'image/jpeg' })
    expect(long.length).toBeLessThanOrEqual(124)
    expect(long.endsWith('.jpg')).toBe(true)
  })
})
