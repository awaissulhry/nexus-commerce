import { describe, expect, it } from 'vitest'
import { sharedPhotoName } from './share-name'

// owr-s5-35 (the lead d3 2026-12-02, pick A; P fplus.js:213 fphShare): the customer's copy of a floor photo is named by the design's
// words in the order's language, then the step's stored words; the extension from the content type.
describe('sharedPhotoName — the name of the floor photo the customer receives', () => {
  it('the quality step: "Quality check · <the step\'s words>", in English and in Italian', () => {
    expect(sharedPhotoName({ language: 'en', what: { kind: 'QUALITY', words: 'Photo of the front' }, contentType: 'image/jpeg' })).toBe('Photo from the factory - Quality check · Photo of the front.jpg')
    expect(sharedPhotoName({ language: 'it', what: { kind: 'QUALITY', words: 'Foto del davanti' }, contentType: 'image/jpeg' })).toBe('Foto dalla fabbrica - Controllo qualità · Foto del davanti.jpg')
    expect(sharedPhotoName({ language: 'en', what: { kind: 'QUALITY', words: null }, contentType: 'image/png' })).toBe('Photo from the factory - Quality check.png')
  })

  it('a step\'s photo: the step\'s name; nothing stored: the design\'s words alone', () => {
    expect(sharedPhotoName({ language: 'en', what: { kind: 'STEP', words: 'Sewing' }, contentType: 'image/webp' })).toBe('Photo from the factory - Sewing.webp')
    expect(sharedPhotoName({ language: 'it', what: null, contentType: 'image/heic' })).toBe('Foto dalla fabbrica.heic')
    expect(sharedPhotoName({ language: 'en', what: { kind: 'STEP', words: null }, contentType: 'image/jpeg' })).toBe('Photo from the factory.jpg')
  })

  it('another language reads English; a clip keeps its kind; an unknown type is a .jpg', () => {
    expect(sharedPhotoName({ language: 'de', what: null, contentType: 'image/jpeg' })).toBe('Photo from the factory.jpg')
    expect(sharedPhotoName({ language: 'en', what: { kind: 'STEP', words: 'Cutting' }, contentType: 'video/mp4' })).toBe('Photo from the factory - Cutting.mp4')
    expect(sharedPhotoName({ language: 'en', what: null, contentType: 'VIDEO/QuickTime' })).toBe('Photo from the factory.mov')
    expect(sharedPhotoName({ language: 'en', what: null, contentType: 'application/octet-stream' })).toBe('Photo from the factory.jpg')
  })

  it('no character a file name cannot hold; long words are cut', () => {
    expect(sharedPhotoName({ language: 'en', what: { kind: 'STEP', words: 'Seam / lining: "left"\tside' }, contentType: 'image/jpeg' })).toBe('Photo from the factory - Seam lining left side.jpg')
    const long = sharedPhotoName({ language: 'en', what: { kind: 'STEP', words: 'x'.repeat(300) }, contentType: 'image/jpeg' })
    expect(long.length).toBeLessThanOrEqual(124)
    expect(long.endsWith('.jpg')).toBe(true)
  })
})
