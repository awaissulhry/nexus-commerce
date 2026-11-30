import { describe, expect, it } from 'vitest'
import { PORTAL_FILES_PER_RECORD, PORTAL_UPLOAD_REFUSALS, PORTAL_UPLOAD_WORDS, portalFileKindOf, portalUploadWords } from './uploads'
import { PORTAL_VOICE_PER_RECORD, PORTAL_VOICE_SECONDS, PORTAL_VOICE_TYPES } from './uploads' // owr-s1-3

/** B-TH-085 (TH-7, G1): the kind a portal upload is filed as, and the portal's words for a refused one. */
describe('B-TH-085 portal uploads', () => {
  it('a picture is a photo, a ZIP a document, a design file or anything else an attachment', () => {
    expect(portalFileKindOf('image/jpeg')).toBe('PHOTO')
    expect(portalFileKindOf('image/heic')).toBe('PHOTO')
    expect(portalFileKindOf('application/zip')).toBe('DOCUMENT')
    expect(portalFileKindOf('image/vnd.adobe.photoshop')).toBe('ATTACHMENT')
    expect(portalFileKindOf('application/postscript')).toBe('ATTACHMENT')
    expect(portalFileKindOf('application/pdf')).toBe('ATTACHMENT')
    // An SVG goes up as a photo and is refused there by the files module's words ("send a PDF or PNG").
    expect(portalFileKindOf('image/svg+xml')).toBe('PHOTO')
  })

  it('every refusal has its words in Italian and English, in the person’s language, naming no one', () => {
    for (const code of PORTAL_UPLOAD_REFUSALS) {
      expect(PORTAL_UPLOAD_WORDS[code].it.length).toBeGreaterThan(10)
      expect(PORTAL_UPLOAD_WORDS[code].en.length).toBeGreaterThan(10)
    }
    expect(portalUploadWords('TOO_MANY_FILES', 'en')).toContain(String(PORTAL_FILES_PER_RECORD))
    expect(portalUploadWords('NO_UPLOAD', 'it')).toBe(PORTAL_UPLOAD_WORDS.NO_UPLOAD.it)
    expect(portalUploadWords('NO_UPLOAD', 'de')).toBe(PORTAL_UPLOAD_WORDS.NO_UPLOAD.it)
  })
})

/** owr-s1-3 s3.3 (S1-contract § 4): the chat composer's voice messages — AUDIO at the voice door only, their own cap and words. */
describe('owr-s1-3 the chat composer’s voice messages', () => {
  it('audio/webm is AUDIO (each of the six sounds), at the voice door', () => {
    expect(portalFileKindOf('audio/webm', { voice: true })).toBe('AUDIO')
    for (const type of PORTAL_VOICE_TYPES) expect(portalFileKindOf(type, { voice: true })).toBe('AUDIO')
  })

  it('image/png stays PHOTO', () => {
    expect(portalFileKindOf('image/png', { voice: true })).toBe('PHOTO')
    expect(portalFileKindOf('image/png')).toBe('PHOTO')
  })

  it('a zip stays DOCUMENT', () => {
    expect(portalFileKindOf('application/zip', { voice: true })).toBe('DOCUMENT')
    expect(portalFileKindOf('application/zip')).toBe('DOCUMENT')
  })

  it('without the voice door a sound stays an ATTACHMENT (an order’s or a draft’s files keep their kinds)', () => {
    expect(portalFileKindOf('audio/webm')).toBe('ATTACHMENT')
    // A sound that is not one of the six is no voice message.
    expect(portalFileKindOf('audio/flac', { voice: true })).toBe('ATTACHMENT')
  })

  it('TOO_MANY_VOICE names the voice cap (200), never the 50 files; a voice message runs at most 120 seconds', () => {
    expect(PORTAL_VOICE_PER_RECORD).toBe(200)
    expect(PORTAL_VOICE_SECONDS).toBe(120)
    expect(portalUploadWords('TOO_MANY_VOICE', 'en')).toBe('This already holds 200 of your voice messages: write to us in the messages for the rest.')
    expect(portalUploadWords('TOO_MANY_VOICE', 'it')).toBe('Qui ci sono già 200 vostri messaggi vocali: scriveteci nei messaggi per il resto.')
    expect(portalUploadWords('TOO_MANY_FILES', 'en')).toContain(String(PORTAL_FILES_PER_RECORD))
  })
})
