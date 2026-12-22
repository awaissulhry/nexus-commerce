import { describe, expect, it } from 'vitest'
import { designationMeasures, personOnLabel, type PersonMeasures } from './person'

const record = (profileId: string, values: Record<string, string>, checked = true): PersonMeasures => ({ profileId, checked, measures: Object.fromEntries(Object.entries(values).map(([point, value]) => [point, { value, unit: point === 'weight' ? 'kg' : 'cm' }])) })
const WHOLE = { chest: '102.5', waist: '88', height: '179', sleeve: '64', weight: '81', neck: '40' }

describe('the label of a garment made to one person', () => {
  it('says the measures of the size designation, and no other measure of that person', () => {
    expect(designationMeasures('EN 17092', record('a', WHOLE))).toEqual({ chest: { min: '102.5', max: '102.5', unit: 'cm' }, height: { min: '179', max: '179', unit: 'cm' }, waist: { min: '88', max: '88', unit: 'cm' } })
    // Trousers name no chest, a jacket no waist: either says the body with the height.
    expect(Object.keys(designationMeasures('EN 17092', record('a', { Waist: '88', HEIGHT: '179' }))!)).toEqual(['height', 'waist'])
    expect(designationMeasures('EN 17092', record('a', { chest: '102', waist: '88' }))).toBeNull()
    expect(designationMeasures('EN 17092', record('a', { height: '179', sleeve: '64' }))).toBeNull()
    expect(designationMeasures('EN 17092', record('a', { height: '0', chest: '102' }))).toBeNull()
  })

  it('gloves say the hand and boots the foot', () => {
    expect(designationMeasures('EN 13594', record('a', { ...WHOLE, hand: '21' }))).toEqual({ hand: { min: '21', max: '21', unit: 'cm' } })
    expect(designationMeasures('EN 13594', record('a', WHOLE))).toBeNull()
    expect(designationMeasures('EN 13634', record('a', { 'foot-length': '27' }))).toEqual({ foot_length: { min: '27', max: '27', unit: 'cm' } })
  })

  it('speaks from the revision the garment was cut to, when it is whole and confirmed; else from the newest later one that is', () => {
    expect(personOnLabel('EN 17092', [record('cut', WHOLE), record('newer', { ...WHOLE, chest: '110' })])).toMatchObject({ state: 'READY', profileId: 'cut', measures: { chest: { min: '102.5' } } })
    const bare = record('cut', { chest: '102', sleeve: '64' })
    expect(personOnLabel('EN 17092', [bare, record('newest', WHOLE, false), record('older', { ...WHOLE, chest: '104' })])).toMatchObject({ state: 'READY', profileId: 'older', measures: { chest: { min: '104' } } })
  })

  it('waits while one is missing or nobody confirmed them: the record to open is named, and no measure', () => {
    expect(personOnLabel('EN 17092', [])).toEqual({ state: 'MISSING', profileId: null, measures: null })
    expect(personOnLabel('EN 17092', [record('cut', { chest: '102' })])).toEqual({ state: 'MISSING', profileId: 'cut', measures: null })
    expect(personOnLabel('EN 17092', [record('cut', { chest: '102' }), record('newest', { chest: '103' })])).toEqual({ state: 'MISSING', profileId: 'newest', measures: null })
    expect(personOnLabel('EN 17092', [record('cut', WHOLE, false)])).toEqual({ state: 'TO_CHECK', profileId: 'cut', measures: null })
  })
})
