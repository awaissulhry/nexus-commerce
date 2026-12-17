import { describe, expect, it } from 'vitest'
import { SNIPPET_MAX, snippetOf, writtenMessageOf } from './written-message'

describe('N32: the first words of the message on a list row', () => {
  it('is one line; nothing written: none', () => {
    expect(snippetOf('Hello,\n\n  ten jackets\tplease ')).toBe('Hello, ten jackets please')
    expect(snippetOf(' \n ')).toBeNull()
    expect(snippetOf(null)).toBeNull()
  })

  it('is cut at a word, about 120 characters, with "…"', () => {
    const text = 'Ten jackets in black leather with the racing stripe, sizes as the sheet says, please send the first one before the end of the month because of the fair'
    const cut = snippetOf(text)!
    expect([...cut].length).toBeLessThanOrEqual(SNIPPET_MAX)
    expect(cut.endsWith('…')).toBe(true)
    expect(text.startsWith(cut.slice(0, -1))).toBe(true)
    expect(text[cut.length - 1]).toBe(' ')
  })

  it('cuts a very long word inside, and never an emoji in two', () => {
    expect(snippetOf('x'.repeat(300))).toBe(`${'x'.repeat(SNIPPET_MAX - 1)}…`)
    expect(snippetOf('🧥'.repeat(300))).toBe(`${'🧥'.repeat(SNIPPET_MAX - 1)}…`)
  })
})

describe('N32: the message card', () => {
  const described = { seq: 2, kind: 'DESCRIBED', description: ' a blue one ' }
  it('holds the subject, the text and the lines in the customer’s own words', () => {
    expect(writtenMessageOf({ subject: ' New order ', note: ' Ten jackets ', lines: [{ seq: 1, kind: 'CATALOGUE', description: 'x' }, described], hasFiles: false })).toEqual({ subject: 'New order', text: 'Ten jackets', lines: [{ seq: 2, words: 'a blue one' }] })
  })
  it('is there for files or described lines alone, and not for an order typed from the catalogue', () => {
    expect(writtenMessageOf({ subject: null, note: null, lines: [], hasFiles: true })).toEqual({ subject: null, text: null, lines: [] })
    expect(writtenMessageOf({ subject: null, note: ' ', lines: [described], hasFiles: false })?.lines).toHaveLength(1)
    expect(writtenMessageOf({ subject: 'Reorder', note: null, lines: [{ seq: 1, kind: 'CATALOGUE', description: null }], hasFiles: false })).toBeNull()
  })
})
