import { describe, expect, it } from 'vitest'
import { FLOOR_NOTE_TILE_CODES, FLOOR_NOTE_TILES, isClip, NO_FACES_REMINDER, noteProblem, noteText, PHOTO_NOTE_TILE, threadClosedCheck } from './rules'

describe('a comment or a photo from the floor (MES-101, COL-017)', () => {
  it('says what differs, where, and the worker’s words', () => {
    expect(noteText({ tileCode: 'STITCHING_DIFFERS', note: null, bundleCode: null, operation: null })).toBe('Stitching differs')
    expect(noteText({ tileCode: 'DAMAGED', note: 'Left sleeve', bundleCode: 'B-000123', operation: { seq: 30, name: 'Collar' } })).toBe('Damaged (B-000123 at Op 30 Collar): Left sleeve')
    expect(noteText({ tileCode: 'DAMAGED', note: null, bundleCode: 'B-000123', operation: null })).toBe('Damaged (B-000123)')
  })

  it('"Other" says what in a few words, or shows it in a picture', () => {
    expect(noteProblem({ tileCode: 'OTHER', note: null, files: 0 })).toMatch(/few words/)
    expect(noteProblem({ tileCode: 'OTHER', note: 'Wrong thread', files: 0 })).toBeNull()
    expect(noteProblem({ tileCode: 'OTHER', note: null, files: 1 })).toBeNull()
    expect(noteProblem({ tileCode: 'DAMAGED', note: null, files: 0 })).toBeNull()
  })

  // B-OF-034 (order files tab): the photo an office ask for a file asked for.
  it('"Photo for an ask" needs its photo, says no more', () => {
    expect(noteProblem({ tileCode: 'ASKED_FILE', note: null, files: 0 })).toBe('A photo for an ask needs the photo.')
    expect(noteProblem({ tileCode: 'ASKED_FILE', note: null, files: 1 })).toBeNull()
    expect(noteText({ tileCode: 'ASKED_FILE', note: null, bundleCode: null, operation: { seq: 20, name: 'Sew' } })).toBe('Photo for an ask (Op 20 Sew)')
  })

  // owr-s5-f4 (FLOOR finish plan row 8; P fplus.js:212 fphoto "Photo: Patch & print"): the basket's Photo button's own tile.
  it('the Photo button: "Photo: ‹the department\'s short name›" (no basket, no operation in its words), its photo required, never a note tile', () => {
    expect(noteText({ tileCode: 'PHOTO', note: null, bundleCode: 'B-0405', operation: { seq: 30, name: 'Patchwork & printing' }, department: 'Patch & print' })).toBe('Photo: Patch & print')
    expect(noteText({ tileCode: 'PHOTO', note: null, bundleCode: 'B-0405', operation: null, department: null })).toBe('Photo')
    expect(noteText({ tileCode: 'PHOTO', note: null, bundleCode: null, operation: null })).toBe('Photo')
    expect(noteProblem({ tileCode: 'PHOTO', note: null, files: 0 })).toBe('A photo note needs the photo.')
    expect(noteProblem({ tileCode: 'PHOTO', note: null, files: 1 })).toBeNull()
    // The API takes it; a note window never offers it.
    expect(FLOOR_NOTE_TILE_CODES).toContain('PHOTO')
    expect(FLOOR_NOTE_TILES.map((tile) => tile.code)).not.toContain('PHOTO')
    expect(PHOTO_NOTE_TILE).toEqual({ code: 'PHOTO', label: { it: 'Foto', en: 'Photo' }, needsDetail: false })
    // Unchanged: "Other" still names the basket and the step (a note of the Operation screen).
    expect(noteText({ tileCode: 'OTHER', note: null, bundleCode: 'B-0405', operation: { seq: 30, name: 'Patchwork & printing' }, department: 'Patch & print' })).toBe('Other (B-0405 at Op 30 Patchwork & printing)')
  })

  it('the photo step reminds: no faces, in the words of the floor', () => {
    expect(NO_FACES_REMINDER).toMatchObject({ code: 'NO_FACES', en: 'Keep faces out of the picture.' })
    expect(NO_FACES_REMINDER.it).toMatch(/volti/)
  })

  it('tells a clip from a picture by its type', () => {
    expect(isClip('video/mp4')).toBe(true)
    expect(isClip(' Video/WebM; codecs=vp9')).toBe(true)
    expect(isClip('image/jpeg')).toBe(false)
  })
})

// owr-ov-c5 (BLOCKS.md C64): a note on a thread closed in the office is posted anyway with a reason (floor.work), opening it again.
describe('owr-ov-c5: a note on a closed thread (C64)', () => {
  it('may be passed by a person who works on the floor; without floor.work it stays a stop', () => {
    expect(threadClosedCheck(true)).toMatchObject({ code: 'THREAD_CLOSED', overridable: true })
    expect(threadClosedCheck(true).words).toMatch(/closed in the office\. Post anyway/)
    expect(threadClosedCheck(false).overridable).toBe(false)
  })
})
