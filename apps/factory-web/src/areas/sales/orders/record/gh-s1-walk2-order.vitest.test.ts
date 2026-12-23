import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { recordOf, resetPictureCache, want, type ReadPictures } from '../../../../lib/record-picture/cache'
import { BATCH_WAIT_MS, previewPending, rowPictureOf, type PictureAnswer } from '../../../../lib/record-picture/model'
import { openPictureState, orderPictureViewOf, usedAs } from '../../../../lib/record-picture/order-picture'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { confirmedPlaceKeysOf, nextKeyOf } from './view/overview/FlowParts'

// gh-s1-walk2-order (glitch hunt 12-07, S5's walk 2 on the look copy, rows E17–E19): the order page after a new picture and after the print.
const here = dirname(fileURLToPath(import.meta.url))
const read = (path: string) => readFileSync(join(here, path), 'utf8')
const NOW = Date.parse('2026-12-08T10:00:00.000Z')
const answer = (more: Partial<PictureAnswer> = {}): PictureAnswer => ({ id: 'so-1', styleId: 'st-1', styleCode: 'SEED-JKT-01', styleName: 'Seed jacket', styleCount: 1, fileId: 'file-new', contentType: 'image/png', small: null, ...more })

describe('gh-s1-walk2-order E17 — a new picture of the order: never the old one, never "no picture"', () => {
  beforeEach(() => {
    resetPictureCache()
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('a picture whose small preview is not made yet is "being made" (a JPEG, PNG or WebP); a PDF, a made preview or no file is not', () => {
    expect(previewPending(answer())).toBe(true)
    expect(previewPending(answer({ contentType: 'image/jpeg; charset=binary' }))).toBe(true)
    expect(previewPending(answer({ contentType: 'image/webp' }))).toBe(true)
    expect(previewPending(answer({ contentType: 'application/pdf' }))).toBe(false)
    expect(previewPending(answer({ small: { url: 'https://store.example.com/s?sig=1', expiresAt: new Date(NOW + 60_000).toISOString() } }))).toBe(false)
    expect(previewPending(answer({ fileId: null, contentType: null }))).toBe(false)
    expect(rowPictureOf(answer())).toMatchObject({ fileId: 'file-new', small: false, preparing: true })
    expect(rowPictureOf(answer({ contentType: 'application/pdf' }))).not.toHaveProperty('preparing')
  })

  it('the part says the small picture is being made (the waiting mark), in both languages — not the bare placeholder', async () => {
    const reader = vi.fn<ReadPictures>(async (_source, ids) => ids.map((id) => answer({ id })))
    void want('order', 'so-1', reader)
    await vi.advanceTimersByTimeAsync(BATCH_WAIT_MS)
    expect(recordOf('order', 'so-1')).toMatchObject({ fileId: 'file-new', small: null })
    const en = render(createElement(RecordPicture, { source: 'order', recordId: 'so-1', number: 'SO-2026-0001', size: 'line', read: reader, onOpen: () => undefined }))
    expect(en).toContain('aria-label="SO-2026-0001: the small picture is being made"')
    expect(en).toContain('title="SO-2026-0001: the small picture is being made"')
    expect(en).toContain('fw-rpic-wait')
    const it = render(createElement(RecordPicture, { source: 'order', recordId: 'so-1', number: 'SO-2026-0001', size: 'line', read: reader }), 'it')
    expect(it).toContain("SO-2026-0001: l&#x27;immagine piccola è in preparazione")
  })

  it('the window draws its picture again once the saved picture changes (its key), and the band too (the order read names the new file)', () => {
    const opened = orderPictureViewOf(openPictureState({ fileId: null, version: 3 }, []))
    expect(opened.pictureKey).toBe('design')
    expect(orderPictureViewOf(usedAs(openPictureState({ fileId: null, version: 3 }, []), { fileId: 'file-new', version: 4 })).pictureKey).toBe('file-new')
    const view = read('../../../../lib/record-picture/view/OrderPictureWindowView.tsx')
    expect(view).toContain('<RecordPicture key={view.pictureKey} source={model.record.source}')
    expect(read('./band/view/BandParts.tsx')).toContain("<RecordPicture key={fileId ?? 'design'} source={source}")
  })

  it('E18: the picture uploaded from the window is a new file of the order — the page reads its files again when the upload is done', () => {
    expect(read('./band/use-order-flow.ts')).toContain('officeOrderPictureUpload(api, { orderId, companyId, partyId, share: shares, onDone: () => filesChanged.current?.() })')
    expect(read('./OrderRecord.tsx')).toContain('onFilesChanged: orderFiles.reload /* gh-s1-walk2-order (E18) */')
  })
})

describe('gh-s1-walk2-order E19 — a confirmed order printed already never "waits for the print"', () => {
  it('"Where it is now": Confirmed · Printed after the first print; "Confirmed: waits for the print" only before it', () => {
    expect(confirmedPlaceKeysOf(true)).toEqual(['life.CONFIRMED', 'note.PRINTED'])
    expect(confirmedPlaceKeysOf(false)).toEqual(['note.WAITS_FOR_PRINT'])
    const card = read('./view/overview/WhereCard.tsx')
    expect(card).toContain("confirmedPlaceKeysOf(printed).map((key) => cells.life(key)).join(' · ')")
    expect(card).toContain('label: legs.here?.label ?? null, printed /* gh-s1-walk2-order (E19) */, printStops')
  })

  it('the next box: "Printed and started …" once printed (also for who does not print); before it the print, as before; a hold first', () => {
    expect(nextKeyOf('CONFIRMED', false, { printed: true })).toBe('next.printed')
    // A draft: the customer's own waits for them; ours for its lines, then for the Confirm.
    expect([nextKeyOf('DRAFT', false), nextKeyOf('DRAFT', false, { draft: 'EMPTY' }), nextKeyOf('DRAFT', false, { draft: 'FILLED' })]).toEqual(['next.DRAFT', 'next.fillLines', 'next.confirmOurs'])
    expect(nextKeyOf('CONFIRMED', true, { printed: true })).toBe('next.printed')
    expect(nextKeyOf('CONFIRMED', false, { printed: false })).toBe('next.CONFIRMED')
    expect(nextKeyOf('CONFIRMED', true)).toBe('lm.next.salesPrints')
    expect(nextKeyOf('CONFIRMED', false, { printed: true, onHold: true })).toBe('next.onHold')
    expect(nextKeyOf('IN_PRODUCTION', false, { printed: true })).toBe('next.IN_PRODUCTION')
  })

  it('the words in both languages', () => {
    for (const locale of LOCALES) {
      const flow = createTranslator(locale, messagesFor(locale, ['order-record-flow'])['order-record-flow']!)
      const life = createTranslator(locale, messagesFor(locale, ['order-life'])['order-life']!)
      expect(flow('next.printed'), locale).not.toBe('next.printed')
      expect(textOf(confirmedPlaceKeysOf(true).map((key) => life(key)).join(' · ')), locale).toBe(locale === 'it' ? 'Confermato · Stampato' : 'Confirmed · Printed')
    }
  })
})
