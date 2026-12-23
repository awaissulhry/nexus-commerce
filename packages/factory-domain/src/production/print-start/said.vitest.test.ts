import { describe, expect, it } from 'vitest'
import { stopSaid } from './said'

describe('a stop of the print in plain words', () => {
  it('names the material and the product, in both languages; what brings its own words keeps them; an unknown one says nothing', () => {
    expect(stopSaid({ code: 'MATERIAL' }, { materials: ['Cowhide 1.2 mm, Black', 'Zip'] })).toEqual({ en: 'Not here yet, or too little of it: Cowhide 1.2 mm, Black, Zip.', it: 'Non è ancora qui, o è troppo poco: Cowhide 1.2 mm, Black, Zip.' })
    expect(stopSaid({ code: 'MATERIAL' })?.en).toBe('Some material is not here yet.')
    expect(stopSaid({ code: 'NO_LABEL' }, { product: 'Race suit' })?.en).toBe('Race suit has no label for the garment yet.')
    expect(stopSaid({ code: 'REST_WITHOUT_YES', said: { en: 'a', it: 'b' } })).toEqual({ en: 'a', it: 'b' })
    expect(stopSaid({ code: 'MADE_UP' })).toBeNull()
  })
})
