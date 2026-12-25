import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { order as demoOrder } from '../../_demo/fixtures'
import { orderSchema } from '../../api'
import { askWaitLinesOf, DEFAULT_WAIT_MAY, noMockupOf, pWaitsOf, sizesLaterOf, waitingLinesOf } from './waits'

/**
 * owr-s2-f3c (F3b's web read; plan-S2-f3.md § Split; P files.js:25-31 "no mockup yet" · "Attach a mockup") — the order read's
 * `lines[].hasMockup` (office readers only) makes a garment line wait for its mockup: row 12 "{n} lines still wait for a mockup or the
 * sizes" counts it, Files › Waiting for files lists it with "no mockup yet" first, and "Attach a mockup" puts the picked file on that line
 * as its ARTWORK (the line artwork route: files.upload + orders.manage). Absent (an older read) says nothing. Made-up names only.
 */

const NO_MOCKUP = { id: 'l-1', kind: 'SIZE_GRID', sizes: [{ size: '50' }], closedShort: null, hasMockup: false }
const HAS_MOCKUP = { ...NO_MOCKUP, id: 'l-2', hasMockup: true }
const OLD_READ = { id: 'l-3', kind: 'SIZE_GRID', sizes: [{ size: '50' }], closedShort: null }
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-f3c: a garment line with no mockup waits for one', () => {
  it('only a garment line the read says has no mockup — not one with a mockup, not an older read, not a fee or freight line, not one closed short', () => {
    expect(noMockupOf(NO_MOCKUP)).toBe(true)
    expect(noMockupOf({ ...NO_MOCKUP, kind: 'MADE_TO_MEASURE' })).toBe(true)
    expect(noMockupOf(HAS_MOCKUP)).toBe(false)
    expect(noMockupOf(OLD_READ)).toBe(false)
    for (const kind of ['FEE', 'FREIGHT_ESTIMATE', 'PLANT']) expect(noMockupOf({ ...NO_MOCKUP, kind }), kind).toBe(false)
    expect(noMockupOf({ ...NO_MOCKUP, closedShort: { quantity: 1 } })).toBe(false)
  })

  it('row 12 counts it beside the sizes to follow (ONE row, one count), never once the order left the factory', () => {
    const lines = [NO_MOCKUP, HAS_MOCKUP, OLD_READ, { id: 'l-4', kind: 'SIZE_GRID', sizes: [{ size: null }], closedShort: null, hasMockup: true }]
    expect(waitingLinesOf({ lines, life: 'IN_PRODUCTION' }).map((line) => line.id)).toEqual(['l-1', 'l-4'])
    const rows = pWaitsOf({ lines, life: 'IN_PRODUCTION' }, DEFAULT_WAIT_MAY).filter((row) => row.kind === 'LINES_WAIT')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.words).toMatchObject({ kind: 'phrase', phrase: { key: 'waits.row.linesWait', params: { count: 2 } } })
    expect(waitingLinesOf({ lines: [NO_MOCKUP], life: 'DELIVERED' })).toEqual([])
  })

  it("ov2b's sizes to follow with SOME sizes known (S1's catch): the count above its size rows waits too; equal to them does not", () => {
    const some = { id: 'l-5', kind: 'SIZE_GRID', sizes: [{ size: '50', quantity: 2 }], quantity: 10, closedShort: null }
    expect(sizesLaterOf(some)).toBe(true)
    expect(sizesLaterOf({ ...some, quantity: 2 })).toBe(false)
    expect(sizesLaterOf({ ...some, closedShort: { quantity: 8 } })).toBe(false)
    // An older reader that gives no count says nothing beyond the sizes it names.
    expect(sizesLaterOf({ id: 'l-6', kind: 'SIZE_GRID', sizes: [{ size: '50' }], closedShort: null })).toBe(false)
    expect(waitingLinesOf({ lines: [some], life: 'IN_PRODUCTION' }).map((line) => line.id)).toEqual(['l-5'])
  })

  it('Files › Waiting for files names why: no mockup yet (and sizes come later), from the same rule', () => {
    const base = demoOrder('IN_PRODUCTION')
    const line = { ...base.lines[0]!, id: 'l-mock', kind: 'SIZE_GRID', hasMockup: false, closedShort: null }
    expect(askWaitLinesOf({ ...base, lines: [line] }, null)).toMatchObject([{ id: 'l-mock', noMockup: true, sizesLater: false }])
    expect(askWaitLinesOf({ ...base, lines: [{ ...line, hasMockup: true }] }, null)).toEqual([])
  })

  it('the web order read keeps the yes / no (an older read without it parses too)', () => {
    const base = demoOrder('IN_PRODUCTION')
    const parsed = orderSchema.parse({ ...base, lines: [{ ...base.lines[0]!, hasMockup: false }] })
    expect(parsed.lines[0]!.hasMockup).toBe(false)
    expect(orderSchema.parse(base).lines[0]!.hasMockup).toBeUndefined()
  })
})

describe('owr-s2-f3c: "Attach a mockup" — the picked file onto that line as its ARTWORK, only for who may', () => {
  it('the row says "no mockup yet" first (P\'s order) and draws the button only with the page\'s door; the file picker takes a PDF or a picture', () => {
    const body = read('../../../../../lib/record-thread/files-view/asks/view/AsksBody.tsx')
    expect(body).toContain("const why = [line.noMockup ? t('waits.noMockup') : null, line.sizesLater ? t('waits.sizesLater') : null]")
    expect(body).toContain('{line.noMockup && onAttach ? (')
    expect(body).toContain('accept="application/pdf,image/*"')
    expect(body).toContain("onAttach={actions?.onAttachMockup ? (file) => actions.onAttachMockup?.(line.id, file) : undefined")
  })

  it('the door: the line artwork route (uploadArtwork, kind ORDER), the files read again and the order read again; given only with files.upload AND orders.manage', () => {
    const hook = read('../../../../_shared/record-thread/use-order-files.ts')
    expect(hook).toContain("uploadArtwork(api, { kind: 'ORDER', orderId, lineId }, file)")
    expect(hook).toContain('...(input.attachMockup && orderId')
    const page = read('../OrderRecord.tsx')
    // owr-buildc-f5f6s (row 21, pin moved): after it the order, its picture and its design pages read again (mockupOn).
    expect(page).toContain("attachMockup: session.permissions.includes('files.upload') && session.permissions.includes('orders.manage') ? { onDone: () => mockupOn(), onFailed: (password: boolean) => setNotice({ tone: 'danger', words: { key: password ? 'files.mockupPassword' : 'files.mockupFailed' } }) } : null,")
    expect(page).toContain('    void load()\n  }\n  const orderFiles = useOrderFiles(api, {')
  })

  it('its words in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale]['file-asks']!['waits.noMockup'], `${locale} noMockup`).toEqual(expect.any(String))
      expect(CATALOGUE[locale]['file-asks']!['waits.attachMockup'], `${locale} attachMockup`).toEqual(expect.any(String))
      expect(CATALOGUE[locale]['orders']!['files.mockupFailed'], `${locale} mockupFailed`).toEqual(expect.any(String))
    }
    expect(CATALOGUE.en['file-asks']!['waits.noMockup']).toBe('no mockup yet')
    expect(CATALOGUE.en['file-asks']!['waits.attachMockup']).toBe('Attach a mockup')
  })
})
