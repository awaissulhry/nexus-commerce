import { describe, expect, it } from 'vitest'
import { unwrittenWordsOf, wordsMovedTo } from './line-words'

const jacket = { code: 'JKT-01', colour: 'Black', names: ['Jacket', 'Giacca', 'Giacca da moto'] }

describe('words of a line that nobody typed', () => {
  it('the code, any name of the product and the colour; what the server puts behind them is the tail', () => {
    expect(unwrittenWordsOf('JKT-01 Jacket - Black', jacket)).toEqual({ begins: 'CODE', known: true, added: '', tail: '' })
    expect(unwrittenWordsOf('JKT-01 Giacca da moto - Black, made to measure', jacket)).toEqual({ begins: 'CODE', known: true, added: '', tail: ', made to measure' })
    expect(unwrittenWordsOf('Giacca, Black, size 50', jacket)).toEqual({ begins: 'NAME', known: true, added: '', tail: ', size 50' })
  })
  it('a name the product had before is no word of a person', () => {
    expect(unwrittenWordsOf('JKT-01 Old jacket - Black', jacket)).toEqual({ begins: 'CODE', known: false, added: '', tail: '' })
  })
  it('what a person put behind the name is kept apart', () => {
    expect(unwrittenWordsOf('JKT-01 Giacca, red zip - Black', jacket)?.added).toBe(', red zip')
    expect(unwrittenWordsOf('JKT-01 Giacca da moto (team) - Black', jacket)?.added).toBe(' (team)')
    expect(unwrittenWordsOf('JKT-01 Giaccone - Black', jacket)?.added).toBe('')
  })
  it('anything else a person wrote', () => {
    for (const typed of ['', 'Jackets for the team', 'JKT-01', 'JKT-01 - Black', 'JKT-01 Jacket - Red', 'JKT-01 Jacket - Blackish', 'Jacket, Blackish', 'Jackets, Black', 'JKT-010 Jacket - Black']) expect(unwrittenWordsOf(typed, jacket), typed).toBeNull()
    expect(unwrittenWordsOf('JKT-01 Jacket - ', { ...jacket, colour: '' })).toBeNull()
  })
  it('a size out of the chart is the server\'s own word too', () => {
    expect(unwrittenWordsOf('JKT-01 Giacca - Black - size 60 out of the chart, made to measure', jacket)).toMatchObject({ known: true, tail: ' - size 60 out of the chart, made to measure' })
  })
})

describe('a line that takes another colour or another product', () => {
  const red = { code: 'JKT-01', name: 'Giacca', colour: 'Red' }
  const moved = (words: string) => wordsMovedTo(words, jacket, red)
  it('names the new one; the server\'s own words behind it stay, and nobody has to look', () => {
    expect(moved('JKT-01 Jacket - Black')).toEqual({ words: 'JKT-01 Giacca - Red', look: false })
    for (const own of [', made to measure', ', size 50', ' - size 60 out of the chart, made to measure']) expect(moved(`JKT-01 Giacca - Black${own}`)).toEqual({ words: `JKT-01 Giacca - Red${own}`, look: false })
  })
  it('what a person wrote behind the name or at the end stays, and somebody looks', () => {
    expect(moved('JKT-01 Giacca - Black, red zip')).toEqual({ words: 'JKT-01 Giacca - Red, red zip', look: true })
    expect(moved('JKT-01 Giacca, red zip - Black, made to measure')).toEqual({ words: 'JKT-01 Giacca, red zip - Red, made to measure', look: true })
  })
  it('words of a person, or a name that nobody knows, stay whole', () => {
    for (const typed of ['The black jackets of Anna', 'JKT-01 for Anna - Black']) expect(moved(typed)).toEqual({ words: typed, look: true })
  })
})
