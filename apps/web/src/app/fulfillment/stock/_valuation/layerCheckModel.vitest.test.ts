import { describe, expect, it } from 'vitest'
import { askOf, checkRows, differenceWords, nexusSays, outcomeOf, pieces, tickedSums, type ApiCheckRow } from './layerCheckModel'

const row = (over: Partial<ApiCheckRow>): ApiCheckRow => ({
  productId: 'p1', sku: 'TEST-GLOVE-M', name: 'Glove', deleted: false, shelf: 10, way: 0, layers: 110, difference: 100,
  layersValueCents: 510_000, afterValueCents: 10_000, withoutCost: false, ...over,
})

describe('Nexus says / the layers say', () => {
  it('says how the two differ, pieces between two warehouses counted as ours', () => {
    expect(differenceWords(row({}))).toBe('100 too many')
    expect(differenceWords(row({ difference: -3 }))).toBe('3 missing')
    expect(nexusSays(row({ shelf: 2, way: 4 }))).toBe(6)
    expect([pieces(1), pieces(1200)]).toEqual(['1 piece', '1,200 pieces'])
    expect(checkRows(null)).toBeNull()
    expect(checkRows({ rows: [row({})], agreeing: 4 })![0].id).toBe('p1')
  })

  it('adds up the ticked rows: too many and missing never cancel each other out', () => {
    expect(tickedSums([row({}), row({ productId: 'p2', difference: -3, layersValueCents: 0, afterValueCents: 0, withoutCost: true })]))
      .toEqual({ products: 2, tooMany: 100, missing: 3, fromCents: 510_000, toCents: 10_000, withoutCost: 1 })
  })

  it('sends the numbers the person saw, nothing else', () => {
    expect(askOf(row({}))).toEqual({ productId: 'p1', shelf: 10, way: 0, layers: 110 })
  })

  it('names each product that was refused, and keeps the steps for Undo', () => {
    const asked = [row({}), row({ productId: 'p2', sku: 'TEST-GLOVE-L' })]
    expect(outcomeOf([{ productId: 'p1', ok: true, repairId: 'a1' }, { productId: 'p2', ok: false, code: 'MOVED', error: 'Its stock changed since you looked. Nothing was saved.' }], asked))
      .toEqual({ words: '1 product put right · 1 not', tone: 'warning', repairIds: ['a1'], refused: ['TEST-GLOVE-L: Its stock changed since you looked. Nothing was saved.'] })
    expect(outcomeOf([{ productId: 'p1', ok: true, repairId: 'a1' }], asked)).toMatchObject({ words: '1 product put right', tone: 'success' })
    expect(outcomeOf([{ productId: 'p2', ok: false, code: 'AGREES', error: 'x' }], asked)).toMatchObject({ words: 'Nothing was put right', tone: 'danger' })
  })
})
