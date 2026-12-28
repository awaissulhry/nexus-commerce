import { describe, expect, it } from 'vitest'
import { marketToWhere } from './oldMarket'
import { whereFromAddress } from './whereModel'

const said = (s: string) => { const q = new URLSearchParams(s); marketToWhere(q); return q.toString().replace(/%2C/g, ',') }

describe('the market of an old address, in the words of the bar "Where"', () => {
  it('one market, or several', () => {
    expect(said('market=de&q=tent')).toBe('q=tent&mks=DE')
    expect(said('market=IT,FR')).toBe('mks=IT,FR')
    expect(whereFromAddress(new URLSearchParams(said('market=de')))?.markets).toEqual(['DE'])
  })
  it('every market, or a word that is no market: the remembered choice counts', () => {
    expect(said('market=all&show=on')).toBe('show=on')
    expect(said('market=&show=on')).toBe('show=on')
    expect(said('show=on')).toBe('show=on')
  })
  it('a choice of the bar in the address is stronger', () => {
    expect(said('market=IT&mks=DE')).toBe('mks=DE')
    expect(said('market=IT&at=amazon-DE')).toBe('at=amazon-DE')
  })
})
