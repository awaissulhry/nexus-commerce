import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../../../../lib/i18n/messages'
import { opensWaits } from '../../../../../lib/order-waits/model'
import { sheetRowSchema } from './api'
import { NO_NEWS, readRow } from './fixtures'
import { markRowOpen, newsChipsOf, sheetOrderOf, withPictures } from './map'

/**
 * N14, N15, N32, N9 (owner round 2026-12-17, Session 3 PR 2; contract § 9.2; picture 10) — the office list's row: "N for you" first and its
 * door, what is new since this person last opened it, the message's first words, who may be marked, and the pictures read again in place.
 * Made-up data.
 */

const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
const PREFIX = '/w/demo'
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('N14, N15: Waits · news', () => {
  it('"2 for you" first, then "New order", "1 new file", "4 new", then the chips of before — each a door', () => {
    const row = readRow({ unread: true, waitCounts: { forYou: 2, onOther: 1 }, news: { ...NO_NEWS, unread: 9, newOrder: true, newFiles: 1, newMessages: 4, late: true } })
    const chips = newsChipsOf(row, PREFIX, t)
    expect(chips.map((chip) => chip.words).slice(0, 4)).toEqual(['2 for you', 'New order', '1 new file', '4 new'])
    expect(chips.length).toBeGreaterThan(4)
    expect(chips.map((chip) => chip.mark).slice(0, 5)).toEqual(['you', 'news', 'news', 'news', undefined])
    const doors = chips.slice(0, 4).map((chip) => chip.door?.target)
    expect(doors).toEqual(['page:/w/demo/sales/orders/order-1?waits=1', 'page:/w/demo/sales/orders/order-1', 'page:/w/demo/sales/orders/order-1?tab=files', 'chat:ORDER:order-1'])
    // the chip's page opens with the window open
    expect(opensWaits(new URL(`http://x${doors[0]!.slice('page:'.length)}`).searchParams)).toBe(true)
  })
  it('a Sent order: the same, on the Draft / Sent page; nothing new and nothing waits: none of them (only the other side: its grey number); an older answer: the chat’s unread', () => {
    const sent = newsChipsOf(readRow({ kind: 'REQUEST', id: 'req-1', life: 'SENT', waitCounts: { forYou: 1, onOther: 0 }, news: { ...NO_NEWS, newFiles: 2, newMessages: 0 } }), PREFIX, t)
    expect(sent.map((chip) => [chip.words, chip.door?.target])).toEqual([
      ['1 for you', 'page:/w/demo/sales/orders/new?draft=req-1&waits=1'],
      ['2 new files', 'page:/w/demo/sales/orders/new?draft=req-1&tab=files'],
    ])
    expect(newsChipsOf(readRow({ waitCounts: { forYou: 0, onOther: 0 }, news: { ...NO_NEWS, unread: 2, newOrder: false, newFiles: 0, newMessages: 0 } }), PREFIX, t)).toEqual([])
    // Next round 2026-12-18 (B1, Owner Q3 = A; pin moved): the row says the page's ONE number — nothing for you, 3 on the customer: the grey
    // "3 wait on the customer" (no amber edge), the same door as "N for you".
    expect(newsChipsOf(readRow({ waitCounts: { forYou: 0, onOther: 3 }, news: { ...NO_NEWS, unread: 2, newOrder: false, newFiles: 0, newMessages: 0 } }), PREFIX, t).map((chip) => [chip.words, chip.tone, chip.mark, chip.door?.target])).toEqual([['3 wait on the customer', 'neutral', 'waits', 'page:/w/demo/sales/orders/order-1?waits=1']])
    expect(newsChipsOf(readRow({ news: { ...NO_NEWS, unread: 2 } }), PREFIX, t).map((chip) => chip.words)).toEqual(['2 new'])
  })
})

describe('N15, N32: the row', () => {
  it('bold, the message’s words and the mark go to the sheet; a draft nobody sent has no mark', () => {
    expect(sheetOrderOf(readRow({ unread: true, snippet: 'Made-up: 12 jackets.' }), PREFIX, t)).toMatchObject({ unread: true, snippet: 'Made-up: 12 jackets.', may: { mark: true } })
    expect(markRowOpen({ kind: 'ORDER', life: 'CONFIRMED' })).toBe(true)
    expect(markRowOpen({ kind: 'REQUEST', life: 'SENT' })).toBe(true)
    expect(markRowOpen({ kind: 'REQUEST', life: 'DRAFT' })).toBe(false)
    expect(sheetOrderOf(readRow({ kind: 'REQUEST', id: 'd', life: 'DRAFT' }), PREFIX, t).may).not.toHaveProperty('mark')
  })
  it('an older answer, or one this page cannot read: not bold, no words, no number — never an error', () => {
    const { unread: _unread, snippet: _snippet, ...older } = readRow()
    expect(sheetRowSchema.parse(older)).toMatchObject({ unread: false, snippet: null })
    expect(sheetRowSchema.parse(older)).not.toHaveProperty('waitCounts.forYou')
    expect(sheetRowSchema.parse({ ...older, unread: 'yes', snippet: 4, waitCounts: 'x' })).toMatchObject({ unread: false, snippet: null })
  })
})

describe('N9: another picture of an order', () => {
  it('only the pictures of the rows shown change: no row moves, comes or goes', () => {
    const shown = [readRow({ id: 'a', number: 'A' }), readRow({ id: 'b', number: 'B' })]
    const read = [readRow({ id: 'b', number: 'B changed', picture: { fileId: 'f' } as never }), readRow({ id: 'new' })]
    expect(withPictures(shown, read).map((row) => [row.id, row.number, (row.picture as { fileId?: string } | null)?.fileId ?? null])).toEqual([['a', 'A', null], ['b', 'B', 'f']])
  })
  it('the list reads them again on picture_set, and that news does not wait behind "Show"', () => {
    const hook = source('./use-office-sheet.ts')
    const at = hook.indexOf("if (pictureSetSeen('office', change)) return rereadPictures()")
    expect(at).toBeGreaterThan(0)
    const counts = hook.indexOf('news(change)', hook.indexOf('const live = useLive('))
    expect(counts).toBeGreaterThan(0)
    expect(at).toBeLessThan(counts)
  })
})
