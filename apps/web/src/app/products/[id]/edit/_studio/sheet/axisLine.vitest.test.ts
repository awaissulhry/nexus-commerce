import { describe, expect, it } from 'vitest'

import { axisId, axisLine } from './axisLine'

const line = (values: Record<string, unknown>, axes: string[]) => axisLine(values, axes).map(entry => entry.value).join(' · ')

describe('the small line under a variation', () => {
  it('reads in the family’s order on every channel, whatever order the read has', () => {
    expect(line({ color: 'Giallo', size: 'S' }, ['Colore', 'Taglia'])).toBe('Giallo · S')
    expect(line({ size: 'S', color: 'Giallo' }, ['Colore', 'Taglia'])).toBe('Giallo · S')
    expect(line({ size: 'S', color: 'Giallo' }, ['Taglia', 'Colore'])).toBe('S · Giallo')
  })
  it('knows one axis by its names in the market languages', () => {
    for (const name of ['Colore', 'color', 'Colour', 'Farbe', 'couleur', 'color_name']) expect(axisId(name)).toBe('color')
    for (const name of ['Taglia', 'SIZE', 'Größe', 'taille']) expect(axisId(name)).toBe('size')
    expect(axisId('Lunghezza gamba')).toBe('lunghezzagamba')
  })
  it('an axis the family does not name comes last; an empty value is left out', () => {
    expect(line({ fit: 'Slim', size: 'S', color: '' }, ['Colore', 'Taglia'])).toBe('S · Slim')
    expect(axisLine(null, ['Colore'])).toEqual([])
  })
  it('says an axis once when it is stored under two names, with the family\'s own name', () => {
    expect(axisLine({ Color: 'Red', Taglia: 'L', Colore: 'Rosso' }, ['Colore', 'Taglia'])).toEqual([{ axis: 'Colore', value: 'Rosso' }, { axis: 'Taglia', value: 'L' }])
  })
})
