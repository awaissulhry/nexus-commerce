import { describe, expect, it } from 'vitest'
import { createTranslator, catalogueFor } from '../../../../../lib/i18n/messages'
import { COUNTS, NO_NEWS, PRODUCTION_ROW, SENT_ROW, TILES, readLine, readRow } from './fixtures'
import { OFFICE_COLUMNS, filtersOf, newsChipsOf, sheetOrderOf, tilesOf } from './map'
import type { SheetNews } from './api'

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const PREFIX = '/w/demo'

const chipsOf = (news: Partial<SheetNews>, over: Parameters<typeof readRow>[0] = {}) => newsChipsOf(readRow({ ...over, news: { ...NO_NEWS, ...news } }), PREFIX, t)

describe('owb-of3 step 2 — each "Waits · news" fact is its chip, and each chip a door', () => {
  // owr-s5-f1011 (pin moved; row 43; prototype sheet.js:15 `chatOpen`): "n new" opens the order's chat (the host: the ONE chat panel, else the page).
  it('"n new" opens the order’s chat', () => {
    expect(chipsOf({ unread: 2 })).toEqual([expect.objectContaining({ words: '2 new', tone: 'info', icon: 'message-circle', door: { kind: 'window', target: 'chat:ORDER:order-1' } })])
  })

  it('Remake of … opens the order it is a remake of', () => {
    expect(chipsOf({ remakeOf: { id: 'order-9', number: 'SO-2026-0009' } })[0]).toMatchObject({ words: 'Remake of SO-2026-0009', door: { kind: 'page', target: 'page:/w/demo/sales/orders/order-9' } })
  })

  // owr-s5-f1011 (pin moved; row 43; prototype sheet.js:18 `chatOpen`): With the designer opens the Sent order's chat; Sent as text its page.
  it('Sent as text opens the order (a draft or sent order: today’s draft page, L3); With the designer its chat', () => {
    const chips = newsChipsOf(readRow({ kind: 'REQUEST', id: 'req-1', life: 'SENT', news: { ...NO_NEWS, sentAsText: true, withDesigner: true } }), PREFIX, t)
    expect(chips.map((chip) => chip.words)).toEqual(['Sent as text', 'With the designer'])
    expect(chips.map((chip) => chip.door)).toEqual([{ kind: 'page', target: 'page:/w/demo/sales/orders/new?draft=req-1' }, { kind: 'window', target: 'chat:REQUEST:req-1' }])
  })

  it('the next act is a window: Confirm · Print and start… · Print again · Ship', () => {
    expect(chipsOf({ next: 'CONFIRM' })[0]).toMatchObject({ words: 'Confirm', door: { kind: 'window', target: 'confirm:ORDER:order-1' } })
    expect(chipsOf({ next: 'PRINT' })[0]).toMatchObject({ words: 'Print and start…', door: { kind: 'window', target: 'print:ORDER:order-1' } })
    expect(chipsOf({ next: 'PRINT_AGAIN' })[0]).toMatchObject({ words: 'Print again', tone: 'danger', door: { kind: 'window', target: 'printAgain:ORDER:order-1' } })
    expect(chipsOf({ next: 'SHIP' })[0]).toMatchObject({ words: 'Ship', door: { kind: 'window', target: 'ship:ORDER:order-1' } })
  })

  it('Design: waits / approved / change', () => {
    expect(chipsOf({ design: 'WAITS' })[0]?.words).toBe('Design: waits')
    expect(chipsOf({ design: 'APPROVED' })[0]?.words).toBe('Design approved')
    expect(chipsOf({ design: 'CHANGE' })[0]?.words).toBe('Design: change asked')
  })

  it('n problems opens Production; the label opens Shipments; "I paid" opens Money', () => {
    expect(chipsOf({ problems: 2 })[0]).toMatchObject({ words: '2 problems', door: { target: 'page:/w/demo/sales/orders/order-1?tab=production' } })
    expect(chipsOf({ label: 'RECEIVED' })[0]).toMatchObject({ words: 'Label received', door: { target: 'page:/w/demo/sales/orders/order-1?tab=shipments' } })
    expect(chipsOf({ label: 'WAITS' })[0]).toMatchObject({ words: 'Waits for the label', tone: 'warning' })
    expect(chipsOf({ paymentNotices: 1 })[0]).toMatchObject({ words: '1 “I paid”', door: { target: 'page:/w/demo/sales/orders/order-1?tab=money' } })
  })

  it('n to answer opens the asks window; n open and Late open the order', () => {
    const onPieces = { lines: [readLine(1, { asks: [{ requestId: 'ask-1', column: 'pieces' as const, from: '5', to: '7' }, { requestId: 'ask-2', column: 'sizes' as const, from: 'M', to: 'L' }] }), readLine(2, { asks: [{ requestId: 'ask-3', column: 'cancel' as const, from: '', to: '' }] })] }
    expect(chipsOf({ openAsks: 3 }, onPieces)[0]).toMatchObject({ words: '3 to answer', door: { kind: 'window', target: 'asks:ORDER:order-1' } })
    expect(chipsOf({ openDetails: 2 })[0]).toMatchObject({ words: '2 open', tone: 'warning' })
    expect(chipsOf({ late: true })[0]).toMatchObject({ words: 'Late', tone: 'danger', icon: 'clock' })
  })

  // Next round 2026-12-18 (B2): "n to answer" counts every open ask (a rush, a hold …); one the window does not list (no piece of it) opens the
  // order's Changes tab, where every ask is — never a window that says "Every ask is answered." under a chip that says 1.
  it('n to answer with an ask on no piece (a rush) opens the order’s Changes tab', () => {
    expect(chipsOf({ openAsks: 1 })[0]).toMatchObject({ words: '1 to answer', door: { kind: 'page', target: 'page:/w/demo/sales/orders/order-1?tab=changes' } })
    const one = { lines: [readLine(1, { asks: [{ requestId: 'ask-1', column: 'pieces' as const, from: '5', to: '7' }] })] }
    expect(chipsOf({ openAsks: 2 }, one)[0]).toMatchObject({ words: '2 to answer', door: { kind: 'page', target: 'page:/w/demo/sales/orders/order-1?tab=changes' } })
    expect(chipsOf({ openAsks: 1 }, one)[0]).toMatchObject({ door: { kind: 'window', target: 'asks:ORDER:order-1' } })
  })

  // s3-after-print (Session 3, plan § 2 N11): the papers on the floor may be old; it comes before this person's news, and names no file.
  it('"File changed after print" opens the Files tab, first after "N for you"; an older answer without it: no chip', () => {
    expect(chipsOf({ fileChangedAfterPrint: true, newFiles: 1, next: 'PRINT_AGAIN' }, { waitCounts: { forYou: 2, onOther: 0 } }).map((chip) => chip.words)).toEqual(['2 for you', 'File changed after print', '1 new file', 'Print again'])
    expect(chipsOf({ fileChangedAfterPrint: true })[0]).toMatchObject({ tone: 'warning', icon: 'alert-triangle', hint: 'The customer changed a file after the print: open the files', door: { kind: 'page', target: 'page:/w/demo/sales/orders/order-1?tab=files' } })
    expect(chipsOf({ fileChangedAfterPrint: false })).toEqual([])
    expect(createTranslator('it', catalogueFor('it', 'orders-sheet', 'office'))('office.chip.fileAfterPrint')).toBe('File cambiato dopo la stampa')
  })

  it('no fact, no chip; facts keep the design’s order', () => {
    expect(chipsOf({})).toEqual([])
    expect(newsChipsOf(PRODUCTION_ROW, PREFIX, t).map((chip) => chip.words)).toEqual(['3 new', '2 problems', 'Late'])
  })
})

describe('owb-of3 step 2 — the office columns, filters and tiles', () => {
  it('the office sheet has no price column', () => {
    expect(OFFICE_COLUMNS).toEqual(['what', 'customer', 'wanted', 'promised', 'where', 'news', 'material', 'sizes', 'pieces', 'details', 'act'])
    expect(JSON.stringify(sheetOrderOf(SENT_ROW, PREFIX, t))).not.toMatch(/price|amount/i)
  })

  // owb-of-wf2 (W2): a tab's count is the read's own count of its filter (`counts`), no longer a tile's; each tile still opens its filter.
  it('each tab says the read’s count of its filter (a 0 too; All with the withdrawn only while they are drawn), and each tile opens its filter', () => {
    const counts = Object.fromEntries(filtersOf(COUNTS, t).map((filter) => [filter.id, filter.count]))
    expect(counts).toEqual({ all: 10, drafts: 0, incoming: 3, confirmed: 2, production: 7, ready: 5, shipped: 1, delivered: 1 })
    expect(filtersOf(COUNTS, t, true).find((filter) => filter.id === 'all')!.count).toBe(12)
    const picked: string[] = []
    tilesOf(TILES, t, (filter) => picked.push(filter)).forEach((tile) => tile.onPick())
    // Video fix PR-1 (O1): Late opens All (with the bar's promised:late — owr-s5-f11's test), no longer In production.
    expect(picked).toEqual(['incoming', 'confirmed', 'production', 'production', 'all', 'ready'])
  })

  // owb-of-wf2 (W1): the design's 8 tabs — the Withdrawn tab went (the withdrawn orders stay under All, behind the toolbar's chip).
  it('the filters: All · Drafts · Incoming · Confirmed · In production · Ready to ship · Shipped · Delivered — no Withdrawn tab', () => {
    expect(filtersOf(COUNTS, t).map((filter) => filter.words)).toEqual(['All', 'Drafts', 'Incoming', 'Confirmed', 'In production', 'Ready to ship', 'Shipped', 'Delivered'])
    expect(tilesOf(TILES, t, () => undefined).map((tile) => tile.words)).toEqual(['Incoming', 'Waiting for the print', 'In production', 'Problems', 'Late', 'Ready to ship'])
  })

  it('a row as the part’s order keeps the read’s number (a request never takes an office number)', () => {
    const order = sheetOrderOf(SENT_ROW, PREFIX, t)
    expect(order).toMatchObject({ key: 'REQUEST:req-sent', number: 'RQ-0042', record: { kind: 'REQUEST', id: 'req-sent', version: 3 } })
    expect(order.lines[0]?.key).toBe('REQUEST:req-sent/line-1')
  })
})
