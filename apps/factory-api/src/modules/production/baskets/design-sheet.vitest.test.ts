import { describe, expect, it } from 'vitest'
import { centimetresOf, designFileOk, designImageOf, sheetFileOk, type DesignFileRow, type DesignImageRow } from './design-sheet'

/**
 * owr-s5-20 step 7 (look W-82 (3) c; P/ui.js:297 designSheetHTML) — the design sheet's pure rules (written, run at the end: Owner rule):
 * which Front and Back picture the sheet draws (the cell's colourway's own first, then the work order's revision's, the main one, its
 * place, the oldest — and only a file the floor may see), which file never reaches the floor (body data, sound, a fiscal file), and a
 * measurement in centimetres (a point in MM ÷ 10). Made-up ids.
 */

const REVISION = 'rev-1'
const COLOURWAY = 'cw-red'
const AT = { revisionId: REVISION, colourwayId: COLOURWAY }
const image = (fileId: string, extra: Partial<DesignImageRow> = {}): DesignImageRow => ({ fileId, view: 'FRONT', revisionId: null, colourwayId: null, isMain: false, seq: 0, createdAt: new Date('2026-11-01T10:00:00.000Z'), ...extra })
const all = (...ids: string[]) => new Set(ids)

describe('the side a picture shows: FRONT for Front, BACK for Back; none: null', () => {
  it('a FRONT picture is never the Back; a DETAIL or an unmarked picture is neither', () => {
    const images = [image('f-front'), image('f-back', { view: 'BACK' }), image('f-detail', { view: 'DETAIL' }), image('f-none', { view: null })]
    const shown = all('f-front', 'f-back', 'f-detail', 'f-none')
    expect(designImageOf(images, 'FRONT', AT, shown)).toBe('f-front')
    expect(designImageOf(images, 'BACK', AT, shown)).toBe('f-back')
    expect(designImageOf([image('f-detail', { view: 'DETAIL' })], 'FRONT', AT, all('f-detail'))).toBeNull()
    expect(designImageOf([], 'BACK', AT, all())).toBeNull()
  })
})

describe('which picture of a side: the basket\'s own colourway and revision first, the main one, its place, the oldest', () => {
  it('the cell\'s colourway before the style\'s; another colourway never', () => {
    const images = [image('f-style', { isMain: true }), image('f-red', { colourwayId: COLOURWAY, seq: 5 }), image('f-blue', { colourwayId: 'cw-blue', isMain: true })]
    expect(designImageOf(images, 'FRONT', AT, all('f-style', 'f-red', 'f-blue'))).toBe('f-red')
    expect(designImageOf([image('f-blue', { colourwayId: 'cw-blue' })], 'FRONT', AT, all('f-blue'))).toBeNull()
  })

  it('the work order\'s revision before the style\'s; another revision never', () => {
    const images = [image('f-style'), image('f-rev', { revisionId: REVISION, seq: 3 }), image('f-old', { revisionId: 'rev-0' })]
    expect(designImageOf(images, 'FRONT', AT, all('f-style', 'f-rev', 'f-old'))).toBe('f-rev')
    expect(designImageOf([image('f-old', { revisionId: 'rev-0' })], 'FRONT', AT, all('f-old'))).toBeNull()
    expect(designImageOf([image('f-style')], 'FRONT', { revisionId: null, colourwayId: COLOURWAY }, all('f-style'))).toBe('f-style')
  })

  it('then the main one, then its place in the gallery, then the oldest', () => {
    expect(designImageOf([image('f-2', { seq: 2 }), image('f-main', { isMain: true, seq: 9 })], 'FRONT', AT, all('f-2', 'f-main'))).toBe('f-main')
    expect(designImageOf([image('f-2', { seq: 2 }), image('f-1', { seq: 1 })], 'FRONT', AT, all('f-2', 'f-1'))).toBe('f-1')
    expect(designImageOf([image('f-new', { createdAt: new Date('2026-11-20T10:00:00.000Z') }), image('f-old')], 'FRONT', AT, all('f-new', 'f-old'))).toBe('f-old')
  })

  it('only a file the floor may see: the best one not shown gives way to the next; none shown: no picture', () => {
    const images = [image('f-red', { colourwayId: COLOURWAY }), image('f-style')]
    expect(designImageOf(images, 'FRONT', AT, all('f-style'))).toBe('f-style')
    expect(designImageOf(images, 'FRONT', AT, all())).toBeNull()
  })
})

describe('the floor never sees body data, sound or a fiscal file on the sheet', () => {
  it('a picture passes; a measurement sheet, a body or fitting photo, a voice note, a fiscal archive do not', () => {
    expect(sheetFileOk({ kind: 'PHOTO', category: null })).toBe(true)
    expect(sheetFileOk({ kind: 'ATTACHMENT', category: 'ARTWORK' })).toBe(true)
    for (const category of ['MEASUREMENTS', 'BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO']) expect(sheetFileOk({ kind: 'PHOTO', category }), category).toBe(false)
    for (const kind of ['AUDIO', 'FISCAL_ARCHIVE']) expect(sheetFileOk({ kind, category: null }), kind).toBe(false)
  })
})

/**
 * owr-s5-21 — the Owner's "1" (LF2/OWNER-YES.md, addendum 2026-11-30 22:30): the style's own FRONT / BACK file WITHOUT the FLOOR mark —
 * of the tenant, of no company or of the work order's company, AVAILABLE, the current version, never priced, never body data or a sound.
 */
describe('owr-s5-21 — the file of a Front or Back picture (the Owner\'s "1": no FLOOR mark asked)', () => {
  const WORK_ORDER = { tenantId: 'tenant-1', companyId: 'company-a' }
  const file = (extra: Partial<DesignFileRow> = {}): DesignFileRow => ({ tenantId: 'tenant-1', companyId: null, status: 'AVAILABLE', supersededAt: null, priced: false, kind: 'PHOTO', category: null, ...extra })

  it('a file of no company, or of the work order\'s own company, AVAILABLE, current, not priced: shown', () => {
    expect(designFileOk(file(), WORK_ORDER)).toBe(true)
    expect(designFileOk(file({ companyId: 'company-a' }), WORK_ORDER)).toBe(true)
  })

  it('never another company\'s picture, nor another tenant\'s', () => {
    expect(designFileOk(file({ companyId: 'company-b' }), WORK_ORDER)).toBe(false)
    expect(designFileOk(file({ tenantId: 'tenant-2' }), WORK_ORDER)).toBe(false)
  })

  it('never a superseded version, a file not AVAILABLE (being checked, deleted, waiting for its upload) or a priced file', () => {
    expect(designFileOk(file({ supersededAt: new Date('2026-11-30T10:00:00.000Z') }), WORK_ORDER)).toBe(false)
    for (const status of ['PENDING_UPLOAD', 'QUARANTINED', 'DELETED']) expect(designFileOk(file({ status }), WORK_ORDER), status).toBe(false)
    expect(designFileOk(file({ priced: true }), WORK_ORDER)).toBe(false)
  })

  it('never body data or a sound, as every file of the sheet (sheetFileOk)', () => {
    for (const category of ['MEASUREMENTS', 'BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO']) expect(designFileOk(file({ category }), WORK_ORDER), category).toBe(false)
    for (const kind of ['AUDIO', 'FISCAL_ARCHIVE']) expect(designFileOk(file({ kind }), WORK_ORDER), kind).toBe(false)
  })
})

describe('Measurements (cm): a spec value in centimetres', () => {
  it('CM as it is, without trailing zeros; MM ÷ 10', () => {
    expect(centimetresOf('104', 'CM')).toBe('104')
    expect(centimetresOf('52.50', 'CM')).toBe('52.5')
    expect(centimetresOf('640', 'MM')).toBe('64')
    expect(centimetresOf('5.5', 'MM')).toBe('0.55')
  })
})
