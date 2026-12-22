import { describe, expect, it } from 'vitest'
import { designationMeasures, personOnLabel, type PersonMeasures } from './person'

const record = (profileId: string, values: Record<string, string>, checked = true): PersonMeasures => ({ profileId, takenOn: '2026-10-20', checked, measures: Object.fromEntries(Object.entries(values).map(([point, value]) => [point, { value, unit: point === 'weight' ? 'kg' : 'cm' }])) })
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

  it('speaks from the revision the garment was cut to, and from no other one', () => {
    expect(personOnLabel('EN 17092', [record('cut', WHOLE), record('newer', { ...WHOLE, chest: '110' })])).toEqual({ state: 'READY', profileId: 'cut', again: null, lacks: [], measures: { chest: { min: '102.5', max: '102.5', unit: 'cm' }, height: { min: '179', max: '179', unit: 'cm' }, waist: { min: '88', max: '88', unit: 'cm' } } })
  })

  it('a later confirmed one lends what is missing, only where every measure that both hold is the same', () => {
    const cut = record('cut', { chest: '102.50', sleeve: '64' })
    // The same person again, now with a height; 1025 mm is 102.5 cm.
    const same: PersonMeasures = { ...record('same', { height: '179', waist: '88', sleeve: '64' }), measures: { ...record('x', { height: '179', waist: '88', sleeve: '64' }).measures, chest: { value: '1025', unit: 'mm' } } }
    expect(personOnLabel('EN 17092', [cut, same])).toMatchObject({ state: 'READY', profileId: 'cut', measures: { chest: { min: '102.50' }, height: { min: '179' } } })
    // Measured again, and not the same: a number of it would be a false label. The day and the measure are said, no number.
    const other = { ...record('other', { ...WHOLE, chest: '110' }), takenOn: '2027-01-12' }
    expect(personOnLabel('EN 17092', [cut, other])).toEqual({ state: 'CHANGED', profileId: 'other', measures: null, again: { takenOn: '2027-01-12', points: ['chest'] }, lacks: [] })
    // An older one that is the same lends still.
    expect(personOnLabel('EN 17092', [cut, other, same])).toMatchObject({ state: 'READY', measures: { chest: { min: '102.50' }, height: { min: '179' } } })
  })

  it('a record nobody confirmed counts once a later one with the same measures is confirmed, and says only what that one holds', () => {
    const cut = record('cut', { ...WHOLE, bust: '99' }, false)
    expect(personOnLabel('EN 17092', [cut, record('same', { height: '179', chest: '102.5' })]).measures).toEqual({ chest: { min: '102.5', max: '102.5', unit: 'cm' }, height: { min: '179', max: '179', unit: 'cm' } })
    expect(personOnLabel('EN 17092', [cut, record('same', WHOLE, false)])).toMatchObject({ state: 'TO_CHECK', profileId: 'same' })
  })

  it('waits while one is missing or nobody confirmed them: the record to open is named, and no measure', () => {
    const waits = (state: string, profileId: string | null, lacks: string[] = []) => ({ state, profileId, measures: null, again: null, lacks })
    expect(personOnLabel('EN 17092', [])).toEqual(waits('MISSING', null))
    expect(personOnLabel('EN 17092', [record('cut', { chest: '102' })])).toEqual(waits('MISSING', 'cut', ['height']))
    expect(personOnLabel('EN 17092', [record('cut', { sleeve: '64' })])).toEqual(waits('MISSING', 'cut', ['height', 'chest']))
    expect(personOnLabel('EN 17092', [record('cut', { chest: '102' }), record('newest', { chest: '102', waist: '88' })])).toEqual(waits('MISSING', 'newest', ['height']))
    expect(personOnLabel('EN 17092', [record('cut', WHOLE, false)])).toEqual(waits('TO_CHECK', 'cut'))
  })

  it('a point that the factory\'s own list does not ask is named, for nobody can write it; "chest girth" is the chest, and the height is always asked', () => {
    const gloves = { ...record('cut', { height: '179' }), asked: ['wrist', 'palm_length'] }
    expect(personOnLabel('EN 13594', [gloves])).toMatchObject({ state: 'NO_POINT', profileId: null, lacks: ['hand'] })
    expect(personOnLabel('EN 17092', [{ ...record('cut', { sleeve: '64' }), asked: ['sleeve'] }])).toMatchObject({ state: 'NO_POINT', lacks: ['chest'] })
    expect(personOnLabel('EN 17092', [{ ...record('cut', { chest_girth: '102' }), asked: ['chest_girth'] }])).toMatchObject({ state: 'MISSING', lacks: ['height'] })
    expect(personOnLabel('EN 17092', [{ ...record('cut', { 'Chest girth': '102', height: '179' }), asked: ['Chest girth'] }])).toMatchObject({ state: 'READY', measures: { chest: { min: '102' }, height: { min: '179' } } })
  })
})
