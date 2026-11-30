/**
 * owr-b-7 (D8, ADD only): `OrderedList.renderTrailing` — a slot at the end of each row, after ↑ ↓ (the design's route builder
 * row "↑ ↓ ×", prototype prod.js `rbDel`). Absent: every row is today's, byte for byte. Present: drawn last in every row, also
 * for a list of one item (no ↑ ↓ then, the × still there), and with the keyboard grip.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderedList, type OrderedListProps } from './OrderedList'

const noop = () => {}
const draw = (props: Partial<OrderedListProps>) => renderToStaticMarkup(createElement(OrderedList, { label: 'Route', items: ['cut', 'sew', 'pack'], onChange: noop, ...props }))
const take = (item: string, index: number) => createElement('button', { type: 'button', 'data-take': item, 'aria-label': `Take step ${index + 1}, ${item}, out` }, '×')
/** The inside of each row, in order. */
const rows = (html: string) => [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1])

describe('OrderedList trailing slot (owr-b-7, D8)', () => {
  it('absent, the list is exactly as before (same markup as with the slot left undefined)', () => {
    const before = draw({})
    expect(draw({ renderTrailing: undefined })).toBe(before)
    expect(before).not.toContain('data-take')
  })

  it('present, each row ends with it, after the Move down button', () => {
    const html = draw({ renderTrailing: take })
    const inside = rows(html)
    expect(inside).toHaveLength(3)
    inside.forEach((row, index) => {
      const item = ['cut', 'sew', 'pack'][index]
      expect(row.endsWith(`<button type="button" data-take="${item}" aria-label="Take step ${index + 1}, ${item}, out">×</button>`), item).toBe(true)
      expect(row.indexOf(`Move ${item} down`), item).toBeGreaterThan(-1)
      expect(row.indexOf(`Move ${item} down`), item).toBeLessThan(row.indexOf('data-take'))
    })
  })

  it('a list of one item has no ↑ ↓ but keeps the slot', () => {
    const html = draw({ items: ['cut'], renderTrailing: take })
    expect(html).not.toContain('Move cut up')
    expect(rows(html)[0].endsWith('aria-label="Take step 1, cut, out">×</button>')).toBe(true)
  })

  it('with the keyboard grip (no ↑ ↓ buttons) the slot still ends the row', () => {
    const html = draw({ keyboardGrip: true, renderTrailing: take })
    expect(html).not.toContain('Move sew down')
    expect(rows(html)[1].endsWith('aria-label="Take step 2, sew, out">×</button>')).toBe(true)
  })

  it('a row may leave it empty', () => {
    const html = draw({ renderTrailing: (item, index) => (index === 0 ? null : take(item, index)) })
    expect(rows(html)[0]).not.toContain('data-take')
    expect(rows(html)[1]).toContain('data-take="sew"')
  })
})
