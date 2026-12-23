import { describe, expect, it } from 'vitest'
import { unwrittenWordsOf } from './line-words'

const jacket = { code: 'JKT-01', colour: 'Black', names: ['Jacket', 'Giacca', 'Giacca da moto'] }

describe('words of a line that nobody typed', () => {
  it('the code, any name of the product and the colour; what the server puts behind them is the tail', () => {
    expect(unwrittenWordsOf('JKT-01 Jacket - Black', jacket)).toEqual({ begins: 'CODE', added: '', tail: '' })
    expect(unwrittenWordsOf('JKT-01 Giacca da moto - Black, made to measure', jacket)).toEqual({ begins: 'CODE', added: '', tail: ', made to measure' })
    expect(unwrittenWordsOf('Giacca, Black, size 50', jacket)).toEqual({ begins: 'NAME', added: '', tail: ', size 50' })
  })
  it('a name the product had before is no word of a person', () => {
    expect(unwrittenWordsOf('JKT-01 Old jacket - Black', jacket)).toEqual({ begins: 'CODE', added: '', tail: '' })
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
})
