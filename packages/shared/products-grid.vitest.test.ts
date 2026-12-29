import { describe, expect, it } from 'vitest'
import { countedStock, stockLevelOf } from './products-grid.js'

describe('out, low or enough', () => {
  it('🔴 a product is judged by its own pieces; pieces at Amazon never hide an empty shelf at home', () => {
    expect(countedStock({ own: 3, amazon: 80, fulfilment: 'BOTH' })).toEqual({ from: 'own', pieces: 3 })
    expect(countedStock({ own: 0, amazon: 80, fulfilment: 'BOTH' })).toEqual({ from: 'own', pieces: 0 })
    expect(countedStock({ own: 7, amazon: 0, fulfilment: 'FBA' })).toEqual({ from: 'own', pieces: 7 })
  })
  it('🔴 a product that lives only at Amazon is judged by its pieces there', () => {
    expect(countedStock({ own: 0, amazon: 4, fulfilment: 'FBA' })).toEqual({ from: 'amazon', pieces: 4 })
    expect(countedStock({ own: 0, amazon: 0, fulfilment: null })).toEqual({ from: 'own', pieces: 0 })
  })
  it('low is up to the limit of the product, 5 where it has none; below nothing is out too', () => {
    expect([stockLevelOf(0, 10), stockLevelOf(-2, 10), stockLevelOf(10, 10), stockLevelOf(11, 10), stockLevelOf(1, 0)]).toEqual(['out', 'out', 'low', 'ok', 'ok'])
    expect([stockLevelOf(5, null), stockLevelOf(6, undefined)]).toEqual(['low', 'ok'])
  })
})
