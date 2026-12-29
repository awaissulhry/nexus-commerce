import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../../../../messages/en/production-baskets.json'
import it_ from '../../../../../../messages/it/production-baskets.json'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import type { ApiClient } from '../../../../../lib/api/client'
import { fromTheFloorSchema, keepPhoto, sharePhoto, type DepartmentRow, type FromTheFloor } from '../../api'
import { FromTheFloorView, type FromTheFloorActions, type FromTheFloorModel } from './FromTheFloorView'
import { answerOf, mayDecideOf, oldestFirst, photoStateOf, photoTitleOf, shareAllOf, shareInOrder, toneOf, waitingCount } from './model'

/**
 * owr-s5-29 (build/briefs/owr-s5-29.md; P/fplus.js:183-197 floorSec, rec.js:11 `sec`, rec.js:472; look S2-14 / M-86) — the office order's
 * Production tab › "From the floor" as the design's card: its count, tone and ONE answer line, the late rows, the photo rows with what each
 * shows, and the acts each reader may use. Pure model + the view drawn to a string (no network). Written, not run (Owner rule).
 *
 * owr-s5-37 step 3 (the lead d3 12-02, "B — follow the design", pick A; P fplus.js:195 `STG(m.step).en`): a floor note's step is titled by
 * its DEPARTMENT's long name in the reader's language (the server's `what.department`, drawn by the board's rule: nameI18n[locale] ||
 * name) — "Stitching" / "Cucitura", "Quality check" / "Controllo qualità"; the pins that said a step by its name ("Sewing") moved to it.
 */

const at = (minute: number) => new Date(Date.UTC(2026, 10, 26, 8, minute)).toISOString()
const photo = (fileId: string, minute: number, more: Partial<FromTheFloor['photos'][number]> = {}): FromTheFloor['photos'][number] => ({ fileId, src: null, at: at(minute), basketCode: 'B-0402', shared: false, what: null, ...more })
const late = (id: string, minute: number, more: Partial<FromTheFloor['late'][number]> = {}): FromTheFloor['late'][number] => ({ id, days: 2, reason: 'MATERIAL', state: 'OPEN', at: at(minute), basketCodes: ['B-0402'], by: null, ...more })
// owr-s5-32 step 4 (pin moved to the new truth): who may decide is the read's `mayDecide` (the server's word) — true by default here, as
// `canShare: true` was in the view model before.
const read = (more: Partial<FromTheFloor> = {}): FromTheFloor => ({ started: true, mayDecide: true, photos: [], late: [], customerPhotos: { fromFloor: 0, fromChat: 0 }, ...more })
// owr-s5-37 step 3: two departments as the server sends their look (the seed's names: the long name, the chip's short one, the it name).
const STITCHING: DepartmentRow = { id: 'dept-4', number: 4, name: 'Stitching', shortName: 'Stitching', nameI18n: { en: 'Stitching', it: 'Cucitura' }, tone: 'cyan', icon: 'shirt' }
const QUALITY_DEPT: DepartmentRow = { id: 'dept-5', number: 5, name: 'Quality check', shortName: 'Quality', nameI18n: { en: 'Quality check', it: 'Controllo qualità' }, tone: 'purple', icon: 'shield-check' }
/** A floor note's step as the server sends it (owr-s5-37 step 2): STEP, the department's stored name, its look. */
const stepOf = (department: DepartmentRow) => ({ kind: 'STEP', words: department.name, department })

const NO_ACTS: FromTheFloorActions = { onShare: () => undefined, onShareAll: () => undefined, onKeep: () => undefined, onHolds: () => undefined, onChange: () => undefined, onRetry: () => undefined }
const model = (value: FromTheFloor | null, more: Partial<FromTheFloorModel> = {}): FromTheFloorModel => ({ state: value ? 'ready' : 'loading', read: value, canAnswer: true, busy: null, problem: null, ...more })
const draw = (value: FromTheFloorModel, locale: 'en' | 'it' = 'en'): string =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['production-baskets', 'orders']) }, createElement(FromTheFloorView, { model: value, actions: NO_ACTS })))
/** The page's words without tags (React's text markers and entities as the reader sees them). */
const textOf = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

describe('owr-s5-29 step 2 — the card\'s count, tone and answer (P fplus.js:184-191)', () => {
  it('n = the photos that wait + the open warnings; yellow while n > 0, else slate', () => {
    const value = read({ photos: [photo('f1', 1), photo('f2', 2, { shared: true }), photo('f3', 3, { kept: true })], late: [late('l1', 4), late('l2', 5, { state: 'KEPT' })] })
    expect(waitingCount(value)).toBe(2)
    expect(toneOf(value)).toBe('yellow')
    expect(toneOf(read())).toBe('slate')
    expect(toneOf(null)).toBe('slate')
  })

  it('a photo is NEW, SHARED or KEPT — shared wins (the customer has it)', () => {
    expect(photoStateOf({ shared: false })).toBe('NEW')
    expect(photoStateOf({ shared: false, kept: true })).toBe('KEPT')
    expect(photoStateOf({ shared: true, kept: true })).toBe('SHARED')
  })

  it('the answer: n waits (+ the customer\'s photos when they have some) · Nothing waits (+ always the sentence) · Nothing yet', () => {
    expect(answerOf(read({ photos: [photo('f1', 1)] }))).toEqual({ lead: { kind: 'waits', count: 1 }, withCustomer: null })
    expect(answerOf(read({ photos: [photo('f1', 1), photo('f2', 2, { shared: true })], customerPhotos: { fromFloor: 1, fromChat: 0 } }))).toEqual({ lead: { kind: 'waits', count: 1 }, withCustomer: { kind: 'shared', count: 1 } })
    expect(answerOf(read({ photos: [photo('f2', 2, { shared: true })], customerPhotos: { fromFloor: 1, fromChat: 2 } }))).toEqual({ lead: { kind: 'nothingWaits' }, withCustomer: { kind: 'split', total: 3, floor: 1, chat: 2 } })
    // An answered warning alone: Nothing waits (no longer "Nothing yet": P round 36 W3-33), with the sentence even at 0.
    expect(answerOf(read({ late: [late('l1', 1, { state: 'KEPT' })] }))).toEqual({ lead: { kind: 'nothingWaits' }, withCustomer: { kind: 'shared', count: 0 } })
    expect(answerOf(read())).toEqual({ lead: { kind: 'nothingYet' }, withCustomer: null })
    expect(answerOf(read({ customerPhotos: { fromFloor: 0, fromChat: 1 } }))).toEqual({ lead: { kind: 'nothingYet' }, withCustomer: { kind: 'split', total: 1, floor: 0, chat: 1 } })
    // A reader who may not read the order's chat (fromChat null): the floor's photos only.
    expect(answerOf(read({ photos: [photo('f2', 2, { shared: true })], customerPhotos: { fromFloor: 1, fromChat: null } })).withCustomer).toEqual({ kind: 'shared', count: 1 })
  })

  // owr-s5-37 step 3 (pin moved to the new truth): a step is its DEPARTMENT's name in the reader's language — before, the step's name as
  // the server sent it ({ kind: 'STEP', words: 'Sewing' } → "Sewing").
  it('what a photo shows, as stored: "Quality check · <step words>", the step\'s department, or "Photo" — never a guess', () => {
    for (const locale of ['en', 'it']) {
      expect(photoTitleOf({ kind: 'QUALITY', words: 'Photo of the front' }, locale)).toEqual({ kind: 'quality', view: 'Photo of the front' })
      expect(photoTitleOf({ kind: 'QUALITY', words: null }, locale)).toEqual({ kind: 'quality', view: null })
      expect(photoTitleOf({ kind: 'STEP', words: null }, locale)).toEqual({ kind: 'photo' })
      expect(photoTitleOf({ kind: 'SOMETHING_NEW', words: 'x' }, locale)).toEqual({ kind: 'photo' })
      expect(photoTitleOf(null, locale)).toEqual({ kind: 'photo' })
    }
  })

  it('owr-s5-37 step 3: a step is its department\'s LONG name in the reader\'s language — "Stitching" / "Cucitura", "Quality check" / "Controllo qualità"', () => {
    expect(photoTitleOf(stepOf(STITCHING), 'en')).toEqual({ kind: 'step', step: 'Stitching' })
    expect(photoTitleOf(stepOf(STITCHING), 'it')).toEqual({ kind: 'step', step: 'Cucitura' })
    // The long name (P STG(m.step).en), never the chip's short word ("Quality" / "Qualità").
    expect(photoTitleOf(stepOf(QUALITY_DEPT), 'en')).toEqual({ kind: 'step', step: 'Quality check' })
    expect(photoTitleOf(stepOf(QUALITY_DEPT), 'it')).toEqual({ kind: 'step', step: 'Controllo qualità' })
    // A department with no name in the reader's language: its name.
    expect(photoTitleOf(stepOf({ ...STITCHING, nameI18n: { en: 'Stitching' } }), 'it')).toEqual({ kind: 'step', step: 'Stitching' })
    expect(photoTitleOf({ kind: 'STEP', words: 'Stitching', department: { ...STITCHING, nameI18n: null } }, 'it')).toEqual({ kind: 'step', step: 'Stitching' })
    // The department wins over the words: the card never says the office's operation name.
    expect(photoTitleOf({ kind: 'STEP', words: 'Sew and assemble the body', department: STITCHING }, 'en')).toEqual({ kind: 'step', step: 'Stitching' })
    // An older server (no department): the STEP's words.
    expect(photoTitleOf({ kind: 'STEP', words: 'Stitching' }, 'it')).toEqual({ kind: 'step', step: 'Stitching' })
  })

  it('oldest first, as the floor sent them (ties by id)', () => {
    expect(oldestFirst([photo('b', 2), photo('a', 1), photo('c', 2)], (row) => row.fileId).map((row) => row.fileId)).toEqual(['a', 'b', 'c'])
  })

  it('the answer parses with the new fields; an unknown `what` kind still parses (the card says "Photo")', () => {
    const parsed = fromTheFloorSchema.parse({ ...read({ photos: [photo('f1', 1, { what: { kind: 'SOMETHING_NEW', words: 'x' } })] }), extra: true })
    expect(parsed.photos[0]!.what).toEqual({ kind: 'SOMETHING_NEW', words: 'x' })
    expect(() => fromTheFloorSchema.parse({ photos: [], late: [] })).toThrow()
    // owr-s5-37 step 3: a STEP's department parses as the server sends it (the board's department shape).
    const step = fromTheFloorSchema.parse(read({ photos: [photo('s1', 1, { what: stepOf(STITCHING) })] }))
    expect(step.photos[0]!.what).toEqual({ kind: 'STEP', words: 'Stitching', department: STITCHING })
  })
})

describe('owr-s5-29 step 2 — the card drawn (look S2-14 / M-86)', () => {
  const full = read({
    // owr-s5-37 step 3 (pin moved): the step photo carries its department (was { kind: 'STEP', words: 'Sewing' }).
    photos: [photo('q1', 1, { what: { kind: 'QUALITY', words: 'Photo of the front' } }), photo('s1', 2, { what: stepOf(STITCHING), shared: true }), photo('k1', 3, { kept: true, basketCode: null })],
    late: [late('l1', 4, { days: 2 }), late('l2', 5, { days: 1, state: 'KEPT', by: 'Mara Example' })],
    customerPhotos: { fromFloor: 1, fromChat: 2 },
  })

  it('the design\'s card: camera tile, the count, ONE ⓘ, the answer, the late rows, the photo rows — no "Changed on the floor"', () => {
    const text = textOf(draw(model(full)))
    expect(text).toContain('From the floor')
    expect(text).toContain('2 things wait for a decision. 3 photos with the customer: 1 from the floor, 2 from the chat.')
    expect(text).toContain('The floor says: about 2 days late. Material missing · basket B-0402')
    expect(text).toContain('The floor ·')
    expect(text).toContain('The customer does not know yet.')
    expect(text).toContain('Change the promise…')
    expect(text).toContain('The date holds')
    // The answered warning: a quiet line with its teller and the flag.
    expect(text).toContain('The floor said: about 1 day late. Material missing · basket B-0402')
    expect(text).toContain('Mara Example ·')
    expect(text).toContain('Quality check · Photo of the front')
    expect(text).toContain('Stitching')
    expect(text).toContain('The customer sees it')
    expect(text).toContain('Kept inside')
    expect(text).toContain('Share with the customer')
    expect(text).toContain('Keep inside')
    expect(text).not.toContain('Changed on the floor')
    expect(text).not.toContain('Nothing from the floor for this order yet.')
    const html = draw(model(full))
    expect(html).toContain('id="from-the-floor"')
    expect(html).toContain('fw-sec-tone-yellow')
    expect(html.match(/class="fw-sec-n"[^>]*>2</)).not.toBeNull()
  })

  // owr-s5-31 step 3 (look10 S5-19 (4); P core.js:343 fmtT "26/11 07:55"): the day and the time, no year — the web's shared formatDayTime
  // (lib/i18n/format; Europe/Rome: 08:01 UTC on 26 November is 09:01), in a warning's small line and a photo's.
  it('the times as the design says them: "26/11 09:01", never "26/11/2026, 09:01"', () => {
    for (const locale of ['en', 'it'] as const) {
      const text = textOf(draw(model(full), locale))
      expect(text).toContain('B-0402 · 26/11 09:01')
      expect(text).toContain('· 26/11 09:04 ·')
      expect(text).not.toContain('26/11/2026')
    }
  })

  it('order: the open warning, the answered one, then the photos oldest first', () => {
    const text = textOf(draw(model(full)))
    const order = ['The floor says:', 'The floor said:', 'Quality check · Photo of the front', 'Stitching', 'Kept inside'].map((words) => text.indexOf(words))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  // owr-s5-32 step 4 (pin moved): "may not share" is the read's `mayDecide: false` (the server's word), no longer the view model's canShare.
  it('who may not decide (the read\'s mayDecide false) reads "Waits for sales"; who may not answer gets no late buttons', () => {
    const text = textOf(draw(model({ ...full, mayDecide: false }, { canAnswer: false })))
    expect(text).toContain('Waits for sales')
    expect(text).not.toContain('Share with the customer')
    expect(text).not.toContain('Keep inside')
    expect(text).not.toContain('Change the promise…')
  })

  it('nothing at all: "Nothing yet. A photo from the floor comes here. You share it with one tap." — slate, no count', () => {
    const html = draw(model(read()))
    expect(textOf(html)).toContain('Nothing yet. A photo from the floor comes here. You share it with one tap.')
    expect(html).toContain('fw-sec-tone-slate')
    expect(html).not.toContain('class="fw-sec-n"')
  })

  it('before the order has started (P rec.js:472): nothing is drawn', () => {
    expect(draw(model(read({ started: false })))).toBe('')
  })

  it('in Italian: the card\'s words and "cesto"', () => {
    const text = textOf(draw(model(full), 'it'))
    expect(text).toContain('Dal reparto')
    expect(text).toContain('2 cose aspettano una decisione.')
    expect(text).toContain('cesto B-0402')
    expect(text).toContain('Controllo qualità · Photo of the front')
    // owr-s5-37 step 3: the step photo's title is its department in Italian.
    expect(text).toContain('Cucitura')
    expect(text).not.toContain('Stitching')
  })

  it('every word the card uses is in en AND it; the old words are gone', () => {
    const keys = ['title', 'info', 'shareAll', 'waits_one', 'waits_other', 'nothingWaits', 'nothingYet', 'nothingYetMore', 'withCustomer_one', 'withCustomer_other', 'sharedCount_one', 'sharedCount_other', 'late', 'lateSays_one', 'lateSays_other', 'lateSaid_one', 'lateSaid_other', 'basket_one', 'basket_other', 'theFloor', 'notKnown', 'holds', 'changePromise', 'promiseChanged', 'photos', 'quality', 'qualityView', 'photo', 'share', 'keep', 'kept', 'customerSees', 'waitsForSales']
    for (const words of [en, it_] as Record<string, any>[]) {
      for (const key of keys) expect(typeof words.floor[key], key).toBe('string')
      for (const gone of ['empty', 'changed', 'why', 'lateNote', 'inside', 'shared']) expect(words.floor, gone).not.toHaveProperty(gone)
      expect(words).not.toHaveProperty('changeReason')
      expect(words).not.toHaveProperty('lateState')
    }
    expect(en.floor.info).toBe('Photos and warnings that the floor sent for this order. You decide what the customer sees. The customer never sees who made a photo, and never a face.')
  })

  it('the rows use DS tokens only (no raw colour) and the kit, never a hand-made head', () => {
    const css = readFileSync(new URL('../../baskets.css', import.meta.url), 'utf8')
    const block = css.slice(css.indexOf('/* ── From the floor'), css.indexOf('/* ── owb-fl-lm4'))
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
    const view = readFileSync(new URL('./FromTheFloorView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("from '../../../../../lib/record-sections/Kit'")
    expect(view).not.toContain('<h3')
  })
})

describe('owr-s5-29 step 3 — Share all n with the customer (P fplus.js:192, :214 fphShareAll)', () => {
  const three = read({ photos: [photo('f3', 3), photo('f1', 1), photo('f2', 2, { shared: true }), photo('f4', 4)] })

  it('only for who shares, only while more than ONE photo waits; the waiting photos in the card\'s order', () => {
    expect(shareAllOf(three, true)).toEqual(['f1', 'f3', 'f4'])
    expect(shareAllOf(three, false)).toBeNull()
    expect(shareAllOf(read({ photos: [photo('f1', 1), photo('f2', 2, { shared: true })] }), true)).toBeNull()
    expect(shareAllOf(null, true)).toBeNull()
  })

  it('one share per photo, in order; the first refusal stops the rest and comes back to be said', async () => {
    const asked: string[] = []
    const refusal = new Error('Made-up refusal')
    const outcome = await shareInOrder(['f1', 'f2', 'f3'], async (fileId) => {
      asked.push(fileId)
      if (fileId === 'f2') throw refusal
    })
    expect(asked).toEqual(['f1', 'f2'])
    expect(outcome).toEqual({ shared: 1, stopped: true, error: refusal })
    expect(await shareInOrder(['f1', 'f2'], async () => undefined)).toEqual({ shared: 2, stopped: false, error: null })
  })

  it('the head draws "Share all 3 with the customer"; with one photo waiting, or for who may not share, no head button', () => {
    expect(textOf(draw(model(three)))).toContain('Share all 3 with the customer')
    expect(textOf(draw(model({ ...three, mayDecide: false })))).not.toContain('Share all')
    expect(textOf(draw(model(read({ photos: [photo('f1', 1)] }))))).not.toContain('Share all')
    expect(textOf(draw(model(three), 'it'))).toContain('Condividi tutte le 3 con il cliente')
  })

  it('while something runs every act of the card waits (held, with the busy words)', () => {
    const html = draw(model(three, { busy: 'share-all' }))
    expect(html).not.toMatch(/<button(?![^>]*aria-disabled="true")[^>]*>(?:(?!<\/button>)[\s\S])*Share with the customer/)
  })
})

describe('owr-s5-29 step 4 — Keep inside, STORED (the lead\'s pick A)', () => {
  it('a photo the server says is kept no longer waits: n, the tone and Share all leave it out; it says "Kept inside"', () => {
    const value = read({ photos: [photo('f1', 1, { kept: true }), photo('f2', 2)] })
    expect(waitingCount(value)).toBe(1)
    expect(shareAllOf(value, true)).toBeNull()
    expect(toneOf(read({ photos: [photo('f1', 1, { kept: true })] }))).toBe('slate')
    expect(answerOf(read({ photos: [photo('f1', 1, { kept: true })] })).lead).toEqual({ kind: 'nothingWaits' })
    const text = textOf(draw(model(read({ photos: [photo('f1', 1, { kept: true })] }))))
    expect(text).toContain('Kept inside')
    expect(text).not.toContain('Keep inside')
    expect(fromTheFloorSchema.parse(read({ photos: [photo('f1', 1, { kept: true })] })).photos[0]!.kept).toBe(true)
  })

  it('Keep inside calls the server once per tap (POST …/from-the-floor/photos/:fileId/keep with the order, its own key)', async () => {
    const calls: unknown[][] = []
    const api = { request: async (...args: unknown[]) => calls.push(args) } as unknown as ApiClient
    await keepPhoto(api, 'file-1', 'order-1')
    expect(calls).toHaveLength(1)
    expect(calls[0]![0]).toBe('POST')
    expect(calls[0]![1]).toBe('/production/baskets/from-the-floor/photos/file-1/keep')
    expect(calls[0]![2]).toMatchObject({ body: { salesOrderId: 'order-1' }, idempotencyKey: expect.any(String) })
  })

  it('no page memory any more: the part sends Keep inside and reads again (a reload shows it as kept)', () => {
    const part = readFileSync(new URL('../FromTheFloorPart.tsx', import.meta.url), 'utf8')
    expect(part).toContain('onKeep: (fileId) => void run(fileId, () => keepPhoto(api, fileId, orderId))')
    expect(part).not.toContain('setKept')
  })
})

describe('owr-s5-32 step 4 — Share / Keep inside follow the server\'s `mayDecide` for THIS order, never the session\'s permissions', () => {
  const waiting = read({ photos: [photo('f1', 1), photo('f2', 2)] })
  /** The same read as the server sends it without the field (an older server): parsed, `mayDecide` absent. */
  const absent = fromTheFloorSchema.parse({ started: true, photos: [photo('f1', 1), photo('f2', 2)], late: [], customerPhotos: { fromFloor: 0, fromChat: 0 } })

  it('mayDecide true: Share with the customer + Keep inside on each waiting photo, and Share all n', () => {
    const text = textOf(draw(model({ ...waiting, mayDecide: true })))
    expect(text).toContain('Share with the customer')
    expect(text).toContain('Keep inside')
    expect(text).toContain('Share all 2 with the customer')
    expect(text).not.toContain('Waits for sales')
  })

  it('mayDecide false, or absent: "Waits for sales" on each waiting photo — no Share, no Keep inside, no Share all', () => {
    expect(absent.mayDecide).toBeUndefined()
    for (const value of [{ ...waiting, mayDecide: false }, absent]) {
      const text = textOf(draw(model(value)))
      expect(text).toContain('Waits for sales')
      expect(text).not.toContain('Share with the customer')
      expect(text).not.toContain('Keep inside')
      expect(text).not.toContain('Share all')
    }
    expect([mayDecideOf({ ...waiting, mayDecide: true }), mayDecideOf({ ...waiting, mayDecide: false }), mayDecideOf(absent), mayDecideOf(null)]).toEqual([true, false, false, false])
    expect(fromTheFloorSchema.parse({ ...waiting, mayDecide: false }).mayDecide).toBe(false)
  })

  it('the view model carries no permission: the part passes no canShare and no longer reads mayShare (the session decides only the late answer)', () => {
    const part = readFileSync(new URL('../FromTheFloorPart.tsx', import.meta.url), 'utf8')
    const view = readFileSync(new URL('./FromTheFloorView.tsx', import.meta.url), 'utf8')
    const rules = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    expect(part).not.toMatch(/mayShare|canShare:/)
    expect(part).toContain('model={{ state, read, canAnswer: mayAnswerLate(permissions), busy, problem }}')
    expect(view).not.toContain('model.canShare')
    expect(view).toContain('const decides = mayDecideOf(ready)')
    expect(rules).not.toMatch(/export const mayShare/)
  })

  /** A made-up API client that keeps what each request sent (its method, path, body and key). */
  const recorder = () => {
    const sent: { method: string; path: string; body: unknown; key: string | undefined }[] = []
    const api = {
      request: async (method: string, path: string, options: { readonly body?: unknown; readonly idempotencyKey?: string }) => {
        sent.push({ method, path, body: options.body, key: options.idempotencyKey })
        return null
      },
    } as unknown as ApiClient
    return { api, sent }
  }

  it('Share calls the S5 command once per tap — POST …/from-the-floor/photos/:fileId/share with the order only, its own key; never the generic use-on', async () => {
    const { api, sent } = recorder()
    await sharePhoto(api, 'file-1', 'order-1')
    expect(sent).toEqual([{ method: 'POST', path: '/production/baskets/from-the-floor/photos/file-1/share', body: { salesOrderId: 'order-1' }, key: expect.any(String) }])
    // The body names the order only (never a party, a record or a sharing), and the path is not use-on's.
    expect(sent[0]!.path).not.toContain('use-on')
  })

  it('Share all n: the same call once per waiting photo, in the card\'s order, each with its own key', async () => {
    const { api, sent } = recorder()
    const ids = shareAllOf(read({ photos: [photo('f3', 3), photo('f1', 1), photo('f2', 2)], mayDecide: true }), true)!
    expect(await shareInOrder(ids, (fileId) => sharePhoto(api, fileId, 'order-1'))).toEqual({ shared: 3, stopped: false, error: null })
    expect(sent.map((request) => request.path)).toEqual(['f1', 'f2', 'f3'].map((fileId) => `/production/baskets/from-the-floor/photos/${fileId}/share`))
    expect(sent.every((request) => request.method === 'POST')).toBe(true)
    expect(new Set(sent.map((request) => request.key)).size).toBe(3)
  })
})

describe('"Change the promise…"', () => {
  it('opens while the order is still read: the date has the focus, not the cross that is another one a moment later', () => {
    const source = readFileSync(new URL('./PromiseWindow.tsx', import.meta.url), 'utf8')
    expect(source).toContain("useEffect(() => fields.current?.querySelector('button')?.focus(), [])")
    expect(source.indexOf('ref={fields}')).toBeLessThan(source.indexOf('<DateField'))
  })
})
