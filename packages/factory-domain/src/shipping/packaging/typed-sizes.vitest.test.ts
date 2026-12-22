import { describe, expect, it } from 'vitest'
import { sizeKey, sizeWords, typedSizeProblems, typedSizes, type TypedBox } from './typed-sizes'

const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 22, 10, minute))
const box = (lengthCm: string, widthCm: string, heightCm: string, minute = 0): TypedBox => ({ lengthCm, widthCm, heightCm, at: at(minute) })

describe('a box size typed by the packer', () => {
  it('is the same however the box lies on the table, and however the number is written', () => {
    expect(sizeKey(box('30', '40', '20'))).toBe(sizeKey(box('40.00', '30.0', '20')))
    expect(sizeWords(box('30.00', '40.50', '20'))).toBe('40.5 × 30 × 20')
    // The height is not a side to turn: a flat box is another box.
    expect(sizeKey(box('40', '30', '20'))).not.toBe(sizeKey(box('40', '20', '30')))
  })

  it('has three sides above 0, at most 3 metres', () => {
    expect(typedSizeProblems({ lengthCm: '40', widthCm: '30.5', heightCm: '20' })).toEqual([])
    expect(typedSizeProblems({ lengthCm: '0', widthCm: '30', heightCm: 'x' }).map((problem) => problem.path)).toEqual(['body/size/lengthCm', 'body/size/heightCm'])
    expect(typedSizeProblems({ lengthCm: '4000', widthCm: '30', heightCm: '20' }).map((problem) => problem.path)).toEqual(['body/size/lengthCm'])
  })

  it('is offered once, the newest first, with how many boxes had it', () => {
    const found = typedSizes([box('40', '30', '20', 1), box('60', '40', '40', 5), box('30', '40', '20', 3)], [])
    expect(found.map((size) => [sizeWords(size), size.boxes])).toEqual([['60 × 40 × 40', 1], ['40 × 30 × 20', 2]])
    expect(found[1]!.lastAt).toEqual(at(3))
  })

  it('is not offered any more once the company has a box type of that size', () => {
    const types = [{ innerLengthCm: '40.00', innerWidthCm: '30.00', innerHeightCm: '20.00' }, { innerLengthCm: null, innerWidthCm: null, innerHeightCm: null }]
    expect(typedSizes([box('40', '30', '20'), box('50', '30', '20')], types).map(sizeWords)).toEqual(['50 × 30 × 20'])
  })
})
