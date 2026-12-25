import { describe, expect, it } from 'vitest'
import { BOXES_UP, MOST_LETTERS, wholeText, type Piece } from './whole-text'

const box = (text: string, more: Partial<Piece> = {}): Piece => ({ cut: false, text: () => text, title: null, ...more })

describe('a text that ends in dots can be read whole', () => {
  it('says the cut text, on the box that cuts it, with one space where the page has lines', () => {
    expect(wholeText([box('rain'), box('Reorder:\n  rain trousers', { cut: true }), box('the row')])).toEqual({ at: 1, title: 'Reorder: rain trousers' })
  })

  it('says nothing where nothing is cut, or where the cut box is empty', () => {
    expect(wholeText([box('rain'), box('rain trousers')])).toBeNull()
    expect(wholeText([box(' ', { cut: true })])).toBeNull()
    expect(wholeText([])).toBeNull()
  })

  it('takes the nearest cut box: a cut name in a cut cell is the name', () => {
    expect(wholeText([box('Demo Rider Shop', { cut: true }), box('Demo Rider Shop · Torino', { cut: true })])?.title).toBe('Demo Rider Shop')
  })

  it('does not read a whole card when the pointer is deep inside it', () => {
    const inside = Array.from({ length: BOXES_UP }, () => box('one word'))
    expect(wholeText([...inside, box('a whole card', { cut: true })])).toBeNull()
  })

  it("keeps the page's own hint: below the text, and alone when it says the text already", () => {
    expect(wholeText([box('Confirm the order', { cut: true, title: 'A price is missing' })])?.title).toBe('Confirm the order\nA price is missing')
    expect(wholeText([box('Confirm the order', { cut: true }), box('the row', { title: 'A price is missing' })])?.title).toBe('Confirm the order\nA price is missing')
    expect(wholeText([box('Demo Rider Shop', { cut: true, title: 'Demo Rider  Shop, Torino' })])).toBeNull()
  })

  it('says both on the small label with a reason inside a cut cell, because only the nearest hint shows', () => {
    expect(wholeText([box('Change'), box('Change', { title: 'The customer asks' }), box('Demo Brand · Change', { cut: true })])).toEqual({ at: 1, title: 'Demo Brand · Change\nThe customer asks' })
  })

  it('ends a very long text itself', () => {
    const title = wholeText([box('a'.repeat(MOST_LETTERS + 50), { cut: true })])?.title ?? ''
    expect(title).toHaveLength(MOST_LETTERS + 1)
    expect(title.endsWith('…')).toBe(true)
  })

  it('reads a text only when it is cut', () => {
    let read = 0
    wholeText([box('', { text: () => String(++read) }), box('', { text: () => String(++read) })])
    expect(read).toBe(0)
  })
})
