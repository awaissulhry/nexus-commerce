import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ANSWERS, heldReasonOf, isTap, placeOf } from './tap'
import { BOXES_UP, MOST_LETTERS, wholeText, type Piece } from './whole-text'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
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

describe('on a touch screen a tap shows it', () => {
  it('a tap is short and stays where it is: a scroll and a long press are none', () => {
    const down = { x: 100, y: 200, at: 1_000 }
    expect(isTap(down, { x: 104, y: 203, at: 1_090 })).toBe(true)
    expect(isTap(down, { x: 100, y: 214, at: 1_090 })).toBe(false)
    expect(isTap(down, { x: 100, y: 200, at: 1_500 })).toBe(false)
    expect(isTap(null, down)).toBe(false)
  })

  it('never beside something the tap does: links, buttons, fields, what is chosen from a list', () => {
    for (const one of ['a', 'button', 'label', 'summary', 'input', '[role="tab"]', '[role^="menuitem"]', '[role="option"]', '[contenteditable="true"]']) expect(ANSWERS.split(', '), one).toContain(one)
    expect(read('./WholeText.tsx')).toContain("getComputedStyle(from).cursor === 'pointer'")
  })

  it('a button that is held says why, as it is written on it; without words the page says it beside it', () => {
    const button = (attributes: Record<string, string>) => ({ getAttribute: (name: string) => attributes[name] ?? null })
    expect(heldReasonOf(button({ 'aria-description': 'Write how many first.', title: 'Send' }))).toBe('Write how many first.')
    expect(heldReasonOf(button({ title: ' Nobody is chosen yet. ' }))).toBe('Nobody is chosen yet.')
    expect(heldReasonOf(button({ 'aria-label': 'Send' }))).toBeNull()
  })

  it('stands above the text, below it at the top of the screen, and never over the side', () => {
    const screen = { width: 390, height: 844 }
    const bubble = { width: 260, height: 60 }
    expect(placeOf({ left: 100, top: 300, width: 100, bottom: 320 }, bubble, screen)).toEqual({ left: 20, top: 232, arrow: 130, below: false })
    expect(placeOf({ left: 8, top: 20, width: 60, bottom: 40 }, bubble, screen)).toEqual({ left: 8, top: 48, arrow: 30, below: true })
    const right = placeOf({ left: 330, top: 300, width: 52, bottom: 320 }, bubble, screen)
    expect([right.left + bubble.width, right.left + right.arrow]).toEqual([382, 356])
    // A cell that goes on behind the edge: the arrow stays on the screen.
    expect(placeOf({ left: 300, top: 300, width: 600, bottom: 320 }, bubble, screen)).toMatchObject({ left: 122, arrow: 250 })
  })
})
