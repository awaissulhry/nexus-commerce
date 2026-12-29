import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { SheetChip, SheetColumnId } from './model'
import { LEAST_TWO, widthsForRoom } from './room'
import { hasTwoButtons } from './rows'
import { ChipRow } from './view/SheetCells'

const COLUMNS: readonly SheetColumnId[] = ['what', 'customer', 'wanted', 'promised', 'where', 'news', 'material', 'sizes', 'pieces', 'details', 'act']
const sum = (widths: object) => Object.values(widths).reduce((all: number, width) => all + (width as number), 0)

/** The room of the columns between the ticks and the pinned buttons, at the windows an office works in. */
const ROOM = { 1280: 968, 1470: 1158, 1728: 1416, /* the scroll bar stands and the buttons are wider for it */ '1280, a standing scroll bar': 938 }

describe('Waits · news stands whole in sight before the pinned buttons', () => {
  it.each(Object.entries(ROOM))('window %s: Order … Waits · news fit in the room, no less and no more', (_window, room) => {
    const widths = widthsForRoom(room, COLUMNS, 'office')
    expect(Object.keys(widths).sort()).toEqual(['customer', 'identity', 'news', 'promised', 'wanted', 'what', 'where'])
    expect(sum(widths)).toBeLessThanOrEqual(room)
    // The longest single word of a chip; a chip with more words has more lines.
    expect(widths.news).toBeGreaterThanOrEqual(154)
    // A day and the longest step are never cut.
    expect(widths.wanted).toBeGreaterThanOrEqual(98)
    expect(widths.promised).toBeGreaterThanOrEqual(98)
    expect(widths.where).toBeGreaterThanOrEqual(160)
  })

  it('subject, customer and Order give first; the news keeps its width while they can', () => {
    const widths = widthsForRoom(ROOM[1470], COLUMNS, 'office')
    expect(widths.news).toBe(250)
    expect(widths.what).toBeLessThan(196)
    expect(widths.customer).toBeLessThan(150)
    expect(widths.identity).toBeLessThan(312)
  })

  it('with room to spare the news takes it, up to three chips in a line', () => {
    expect(widthsForRoom(1300, COLUMNS, 'office')).toMatchObject({ what: 196, news: 282 })
    expect(widthsForRoom(3000, COLUMNS, 'office')).toMatchObject({ what: 196, news: 380 })
  })

  it('an order still being written has "+" and the bin beside its whole number: Order keeps the room for them, the others make up for it', () => {
    const widths = widthsForRoom(ROOM[1470], COLUMNS, 'office', {}, 0, true)
    expect(widths.identity).toBeGreaterThanOrEqual(LEAST_TWO)
    expect(sum(widths)).toBeLessThanOrEqual(ROOM[1470])
    expect(widthsForRoom(600, COLUMNS, 'office', {}, 0, true).identity).toBe(LEAST_TWO)
    expect(widthsForRoom(600, COLUMNS, 'office').identity).toBe(214)
    const draft = { number: 'SO-2026-0020', life: 'DRAFT', may: { open: true, confirm: true, deleteDraft: true, editLines: 'DRAFT' } } as const
    expect(hasTwoButtons(draft, 'office')).toBe(true)
    expect(hasTwoButtons({ ...draft, number: null }, 'office')).toBe(false)
    expect(hasTwoButtons({ ...draft, life: 'CONFIRMED' }, 'office')).toBe(false)
  })

  it('a width that a person pulled is theirs: it is not moved, the others make up for it', () => {
    const widths = widthsForRoom(ROOM[1470], COLUMNS, 'office', { what: 240 })
    expect(widths).not.toHaveProperty('what')
    expect(sum(widths) + 240).toBeLessThanOrEqual(ROOM[1470])
  })

  it('too little room for the least of all: the least, and the sheet scrolls', () => {
    expect(widthsForRoom(500, COLUMNS, 'office')).toEqual(widthsForRoom(600, COLUMNS, 'office'))
  })

  it('the column taken away: every other is as wide as it starts, but the one a person pulled', () => {
    const widths = widthsForRoom(900, COLUMNS.filter((id) => id !== 'news'), 'office', { customer: 90 })
    expect(widths).toMatchObject({ identity: 312, what: 196, where: 160, details: 196 })
    expect(widths).not.toHaveProperty('customer')
  })

  it('before the grid is measured nothing moves', () => {
    expect(widthsForRoom(0, COLUMNS, 'office')).toEqual({})
  })

  it('a column of the door before the news takes its part of the room', () => {
    const moved: readonly SheetColumnId[] = ['details', ...COLUMNS.filter((id) => id !== 'details')]
    expect(sum(widthsForRoom(1500, moved, 'portal', {}, 160)) + 160).toBeLessThanOrEqual(1500)
    expect(widthsForRoom(1500, moved, 'portal', {}, 160).news).toBeLessThan(widthsForRoom(1500, moved, 'portal').news!)
  })
})

describe('the chips', () => {
  const chip = (words: string): SheetChip => ({ tone: 'info', icon: 'mail', words, door: { kind: 'page', target: 'open:x' } })
  const say = (_key: string, values?: { count?: number }) => `+ ${values?.count}`
  it('"+ n" is a door that says the words of the rest', () => {
    const html = renderToStaticMarkup(createElement(ChipRow, { chips: ['One', 'Two', 'Three', 'Waits for the label', 'Late'].map(chip), onOpen: () => undefined, t: say as never }))
    expect(html).toMatch(/<button[^>]*aria-label="\+ 2: Waits for the label · Late"/)
  })
  it('three or fewer: no door', () => {
    expect(renderToStaticMarkup(createElement(ChipRow, { chips: ['One', 'Two', 'Three'].map(chip), onOpen: () => undefined, t: say as never }))).not.toContain('fw-osh-more')
  })
})
