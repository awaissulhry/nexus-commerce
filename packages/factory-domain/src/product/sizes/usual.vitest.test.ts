import { describe, expect, it } from 'vitest'
import { bodyMeasuresText } from '../../compliance/labels/render'
import { normaliseScale, normaliseSize, scaleProblems, sizeListProblems } from './rules'
import { USUAL_SCALES, usualMeasuresOf, waitsForALook } from './usual'

/** The usual size lists come with the body each size is for: a label of a protective garment prints nothing without it. */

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

describe('the usual body measures', () => {
  it('every size of every usual list has them, and they are good measures', () => {
    for (const scale of USUAL_SCALES) {
      const sizes = scale.sizes.map((code) => normaliseSize({ code, bodyMeasures: usualMeasuresOf(code) }))
      for (const size of sizes) expect(bodyMeasuresText(size.bodyMeasures), `${scale.code} ${size.code}`).not.toBeNull()
      expect(sizeListProblems(sizes)).toEqual([])
    }
  })

  it('a size by number is half its chest; a letter is two sizes by number', () => {
    expect(usualMeasuresOf('50')).toEqual({ chest: { min: '98', max: '102', unit: 'cm' }, waist: { min: '86', max: '90', unit: 'cm' }, height: { min: '174', max: '178', unit: 'cm' } })
    expect(usualMeasuresOf('M')).toEqual({ chest: { min: '94', max: '102', unit: 'cm' }, waist: { min: '82', max: '90', unit: 'cm' }, height: { min: '170', max: '178', unit: 'cm' } })
  })

  it('the sizes follow each other without a gap: nobody between 86 and 122 cm of chest is without a size', () => {
    const chests = USUAL_SCALES[0]!.sizes.map((code) => usualMeasuresOf(code)!.chest!)
    chests.slice(1).forEach((chest, index) => expect(chest.min).toBe(chests[index]!.max))
  })

  it('a size waits while its list was not looked at and it still says these numbers; its own numbers are its own at once', () => {
    const size = { code: '44', bodyMeasures: usualMeasuresOf('44') }
    expect([waitsForALook({ usualMeasures: true }, size), waitsForALook({ usualMeasures: false }, size)]).toEqual([true, false])
    expect(waitsForALook({ usualMeasures: true }, { code: '44', bodyMeasures: { chest: { min: '92', max: '96', unit: 'cm' } } })).toBe(false)
    expect(waitsForALook({ usualMeasures: true }, { code: '44', bodyMeasures: null })).toBe(false)
  })

  it('says nothing of a size it does not know', () => {
    for (const size of ['7.5', 'ONE', '52L', '38', 'toString', '']) expect(usualMeasuresOf(size)).toBeNull()
  })
})
