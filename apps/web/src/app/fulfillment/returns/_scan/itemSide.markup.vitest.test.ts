/** What the person at the table reads beside the item, before a grade is picked: the buyer who waits for another size. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ReturnRow } from '@nexus/shared/returns'
import { ItemSide } from './ItemSide'

const piece = { id: 'p1', productId: 'x', name: 'Test Jacket', size: 'M', colour: 'Black', sku: 'TEST-M', ean: null, image: null, quantity: 1, paid: null, grade: null, place: null, odd: null, note: null, photos: [] }
const row = { id: 'r1', number: 'RMA-1', channel: 'SHOPIFY', channelName: 'Shopify', market: null, buyer: 'Test Buyer', order: null, pieces: [piece], count: 1, reason: { id: 'small', words: 'Too small' }, says: null, clock: null } as unknown as ReturnRow
const draw = (swap: { title: string; words: string } | null) => renderToStaticMarkup(createElement(ItemSide, { row, unit: { key: 'p1', itemId: 'p1', count: 1 }, seen: false, odd: null, touch: false, held: null, notes: [], swap, onOdd: () => {}, onOpen: () => {} }))
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('Scan in › the right item', () => {
  it('🔴 the buyer waits for another size: said before the reason and the buttons, with the way to it', () => {
    const text = words(draw({ title: 'This buyer waits for size L', words: 'This is a swap: one L is kept and leaves after the check. No money goes back.' }))
    expect(text).toContain('This buyer waits for size L This is a swap: one L is kept and leaves after the check. No money goes back. Open the return')
    expect(text.indexOf('This buyer waits')).toBeLessThan(text.indexOf('Too small'))
  })
  it('a plain return says nothing of it', () => { expect(words(draw(null))).not.toMatch(/waits for size|swap|Open the return/) })
})
