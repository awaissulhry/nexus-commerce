import { describe, expect, it } from 'vitest'
import { normaliseScale, normaliseSize, scaleProblems, sizeListProblems } from './rules'
import { USUAL_SCALES } from './usual'

describe('the usual size lists', () => {
  it('are two valid lists, from small to large, each code once', () => {
    expect(USUAL_SCALES.map((scale) => [scale.name, scale.sizes.length])).toEqual([
      ['44 to 60', 9],
      ['S to XXL', 5],
    ])
    for (const scale of USUAL_SCALES) {
      expect(scaleProblems(normaliseScale(scale)), scale.code).toEqual([])
      expect(sizeListProblems(scale.sizes.map((code) => normaliseSize({ code }))), scale.code).toEqual([])
    }
  })
})
