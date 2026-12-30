import { describe, expect, it } from 'vitest'
import { actPrefixOf, partPrefixOf } from './acts'
import { basketShare, chooseForWork, muchMore, type FreePart, type WorkLine } from './for-work'

const office = { oldestFirst: false, partly: false }
const cutter = { oldestFirst: true, partly: true }
const line = (over: Partial<WorkLine>): WorkLine => ({ needs: '60.2779', byHide: false, free: [], onHold: '0', inRolls: '0', forOthers: '0', outOfShade: '0', atWork: { lots: [], shades: [] }, ...over })
const hide = (id: string, quantity: string, over: Partial<FreePart> = {}): FreePart => ({ lotId: 'L1', hideId: id, quantity, ...over })
const lot = (lotId: string | null, quantity: string, over: Partial<FreePart> = {}): FreePart => ({ lotId, hideId: null, quantity, ...over })

describe('what a work gets of one material', () => {
  it('two hides of one lot cover it: both, whole', () => {
    expect(chooseForWork(line({ byHide: true, free: [hide('A', '32.5'), hide('B', '31')] }), office)).toEqual({ take: [{ lotId: 'L1', hideId: 'A', quantity: '32.5000' }, { lotId: 'L1', hideId: 'B', quantity: '31.0000' }], short: '0.0000' })
  })
  it('as many hides as it takes, and no more', () => {
    expect(chooseForWork(line({ needs: '30', byHide: true, free: [hide('A', '32.5'), hide('B', '31')] }), office)).toMatchObject({ take: [{ hideId: 'A' }] })
  })
  it('a quantity of one lot; what is kept without lots is one too', () => {
    expect(chooseForWork(line({ needs: '5', free: [lot('L1', '8')] }), office)).toEqual({ take: [{ lotId: 'L1', hideId: null, quantity: '5.0000' }], short: '0.0000' })
    expect(chooseForWork(line({ needs: '5', free: [lot(null, '5')] }), office)).toEqual({ take: [{ lotId: null, hideId: null, quantity: '5.0000' }], short: '0.0000' })
  })
  it('nothing needed: nothing taken, nothing said', () => {
    expect(chooseForWork(line({ needs: '0', free: [lot('L1', '8')] }), office)).toEqual({ take: [], short: '0.0000' })
    expect(chooseForWork(line({ needs: '-3', free: [lot('L1', '8')] }), office)).toEqual({ take: [], short: '0.0000' })
  })
  it('several lots: a person says which, unless the work holds one of them, or its customer gave one', () => {
    const two = [lot('L1', '8'), lot('L2', '9')]
    expect(chooseForWork(line({ needs: '5', free: two }), office)).toEqual({ leftOut: 'SEVERAL_LOTS', here: '17.0000' })
    expect(chooseForWork(line({ needs: '5', free: two, atWork: { lots: ['L2'], shades: [] } }), office)).toMatchObject({ take: [{ lotId: 'L2', quantity: '5.0000' }] })
    expect(chooseForWork(line({ needs: '5', free: [lot('L1', '8'), lot('L2', '9', { theirs: true })] }), office)).toMatchObject({ take: [{ lotId: 'L2' }] })
    expect(chooseForWork(line({ needs: '5', free: [lot('L1', '8'), lot('L2', '9', { mine: true })] }), office)).toMatchObject({ take: [{ lotId: 'L2' }] })
  })
  it('at Cutting a material nobody has to trace goes the oldest first, over several lots', () => {
    expect(chooseForWork(line({ needs: '10', free: [lot('L1', '8'), lot('L2', '9')] }), cutter)).toEqual({ take: [{ lotId: 'L1', hideId: null, quantity: '8.0000' }, { lotId: 'L2', hideId: null, quantity: '2.0000' }], short: '0.0000' })
  })
  it('too little: left out in the office with what is here; at Cutting what is here is gone all the same', () => {
    expect(chooseForWork(line({ needs: '10', free: [lot('L1', '8')] }), office)).toEqual({ leftOut: 'SHORT', here: '8.0000' })
    expect(chooseForWork(line({ needs: '10', free: [lot('L1', '8')] }), cutter)).toEqual({ take: [{ lotId: 'L1', hideId: null, quantity: '8.0000' }], short: '2.0000' })
  })
  it('says what stands in the way', () => {
    expect(chooseForWork(line({}), office)).toEqual({ leftOut: 'NONE_HERE', here: '0.0000' })
    expect(chooseForWork(line({ onHold: '20' }), cutter)).toEqual({ leftOut: 'ON_HOLD', here: '0.0000' })
    expect(chooseForWork(line({ inRolls: '20' }), office)).toMatchObject({ leftOut: 'IN_ROLLS' })
    expect(chooseForWork(line({ forOthers: '20', free: [lot('L1', '8')] }), office)).toEqual({ leftOut: 'FOR_OTHERS', here: '8.0000' })
  })
  it('a hide out of shade goes with no other', () => {
    expect(chooseForWork(line({ byHide: true, outOfShade: '30', free: [hide('A', '32.5')] }), office)).toMatchObject({ leftOut: 'SHADES' })
  })
  it('one shade for an order: the shade that has enough, the one the work holds, or nobody chooses', () => {
    const free = [hide('A', '30', { shade: 's1' }), hide('B', '30', { shade: 's2' }), hide('C', '30', { shade: 's2' })]
    expect(chooseForWork(line({ needs: '50', byHide: true, free }), office)).toMatchObject({ take: [{ hideId: 'B' }, { hideId: 'C' }] })
    expect(chooseForWork(line({ needs: '20', byHide: true, free, atWork: { lots: ['L1'], shades: ['s2'] } }), office)).toMatchObject({ take: [{ hideId: 'B' }] })
    expect(chooseForWork(line({ needs: '80', byHide: true, free }), office)).toEqual({ leftOut: 'SHADES', here: '90.0000' })
    expect(chooseForWork(line({ needs: '80', byHide: true, free }), cutter)).toMatchObject({ take: [{ hideId: 'B' }, { hideId: 'C' }], short: '20.0000' })
  })
})

describe('a comma that slipped', () => {
  it('more than twice the plan is asked once more; what a cutter wastes is not', () => {
    expect(muchMore('3014', '30.14')).toBe(true)
    expect(muchMore('60.29', '30.14')).toBe(true)
    expect(muchMore('60.28', '30.14')).toBe(false)
    expect(muchMore('0', '30.14')).toBe(false)
  })
})

describe("a basket's share", () => {
  it('its pieces of its size, and never what was given before', () => {
    expect(basketShare('60.2779', 2, 1, '60.2779')).toBe('30.1390')
    expect(basketShare('60.2779', 2, 1, '27.7779')).toBe('27.7779')
    expect(basketShare('60.2779', 2, 1, '0')).toBe('0.0000')
    expect(basketShare('60.2779', 2, 1, '-3.2')).toBe('0.0000')
    expect(basketShare('60.2779', 2, 5, '60.2779')).toBe('60.2779')
    expect(basketShare('60.2779', 0, 1, '60')).toBe('0.0000')
  })
})

describe('its moves are one act', () => {
  it('all parts share the front of their key, and a part has its own', () => {
    expect(actPrefixOf('inventory.giveAll:g-1:2:1')).toBe('inventory.giveAll:g-1')
    expect(actPrefixOf('inventory.usedAtCutting:b-1~k-9:12:3')).toBe('inventory.usedAtCutting:b-1~k-9')
    expect(partPrefixOf('inventory.giveAll:g-1:2:1')).toBe('inventory.giveAll:g-1:2')
  })
})
