import { describe, expect, it } from 'vitest'
import { cleanName, closeRefusal, defaultOperationCode, DEPARTMENT_REFUSAL_CODES, DEPARTMENT_REFUSALS, departmentRefusalWords, DEPARTMENT_TONES, nameTakenBy, nextDepartmentNumber, nextSeq, orderRefusal, renameRefusal, seqAt, TURN_TONES, turnOf, workRefusal } from './rules'

/** owb-pd1 1.3: keeping the factory's departments, pure. owr-s4-5 step 4: the icon and tone by turn, the factory's order. */
describe('a new department (S4 settle 7; owr-s4-5 step 4, design prod.js deptAdd)', () => {
  it('takes its icon by turn of 7 and its tone by turn of 6, counted from number 10 (the seed\'s nine first)', () => {
    expect(turnOf(10)).toEqual({ icon: 'layers', tone: 'cyan' })
    expect(turnOf(11)).toEqual({ icon: 'boxes', tone: 'violet' })
    // "needle" has no lucide icon: the nearest, pin.
    expect(turnOf(12)).toEqual({ icon: 'pin', tone: 'pink' })
    expect(turnOf(16)).toEqual({ icon: 'flag', tone: 'cyan' })
    expect(turnOf(17)).toEqual({ icon: 'layers', tone: 'violet' })
    // A number below 10 (a tenant without the seed) starts at the first turn.
    expect(turnOf(1)).toEqual({ icon: 'layers', tone: 'cyan' })
    for (const tone of TURN_TONES) expect(DEPARTMENT_TONES).toContain(tone)
  })

  it('takes the highest number ever given + 1 (a closed one keeps its number: none comes back)', () => {
    expect(nextDepartmentNumber([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe(10)
    expect(nextDepartmentNumber([1, 9, 4])).toBe(10)
    // 1 to 9 belong to the ready list: a department made by hand never takes one.
    expect(nextDepartmentNumber([])).toBe(10)
    expect(nextDepartmentNumber([2])).toBe(10)
    expect(nextSeq([])).toBe(10)
    // After every other one, also when the places have holes.
    expect(nextSeq([20, 30, 90])).toBe(100)
    expect(defaultOperationCode(10)).toBe('DEPT-10')
  })
})

describe('names', () => {
  const seeded = [
    { id: 'a', name: 'Patchwork & printing', shortName: 'Patch & print' },
    { id: 'b', name: 'Quality check', shortName: 'Quality' },
  ]

  it('cleans a name: trimmed, one space between words', () => {
    expect(cleanName('  Laser   cutting ')).toBe('Laser cutting')
    expect(cleanName('   ')).toBe('')
    expect(cleanName(undefined)).toBe('')
  })

  it('is taken by another department’s name or short name, letter case aside; never by the department itself', () => {
    expect(nameTakenBy('quality', seeded)?.id).toBe('b')
    expect(nameTakenBy('PATCH & PRINT', seeded)?.id).toBe('a')
    expect(nameTakenBy(' quality   check ', seeded)?.id).toBe('b')
    expect(nameTakenBy('Quality', seeded, 'b')).toBeNull()
    expect(nameTakenBy('Embroidery', seeded)).toBeNull()
  })

  it('refuses a blank name, a rename of a floor department and of a closed one', () => {
    const open = { floorReady: false, status: 'ACTIVE', name: 'Embroidery', shortName: 'Embroidery' }
    expect(renameRefusal(open, { name: '  ' })).toBe('NAME_EMPTY')
    expect(renameRefusal(open, { name: 'Embroidery hall' })).toBeNull()
    expect(renameRefusal({ ...open, floorReady: true }, { name: 'Embroidery hall' })).toBe('FLOOR_FIXED')
    expect(renameRefusal({ ...open, floorReady: true }, { shortName: 'Emb.' })).toBe('FLOOR_FIXED')
    // The same names again change nothing: no refusal, even on the floor.
    expect(renameRefusal({ ...open, floorReady: true }, { name: 'Embroidery' })).toBeNull()
    expect(renameRefusal({ ...open, status: 'CLOSED' }, { name: 'Embroidery hall' })).toBe('CLOSED')
    expect(closeRefusal({ floorReady: true })).toBe('FLOOR_FIXED')
    expect(closeRefusal({ floorReady: false })).toBeNull()
  })
})

describe('what happens in a department, said later', () => {
  const free = { number: 12, name: 'Final check', status: 'ACTIVE', workCentreKind: 'ASSEMBLY', basketsHere: 0, openWorkOrders: 0, releasedRoutes: 0, rates: 0, routesEndHere: 0 }

  it('may change while nothing carries the old kind; else the first thing in the way', () => {
    expect(workRefusal(free)).toBeNull()
    expect(workRefusal({ ...free, status: 'CLOSED', basketsHere: 1 })).toBe('WORK_CLOSED')
    expect(workRefusal({ ...free, basketsHere: 2, openWorkOrders: 1 })).toBe('WORK_BASKETS')
    expect(workRefusal({ ...free, openWorkOrders: 1, releasedRoutes: 1 })).toBe('WORK_ORDERS')
    expect(workRefusal({ ...free, releasedRoutes: 1 })).toBe('WORK_ROUTES')
    expect(workRefusal({ ...free, rates: 1 })).toBe('WORK_RATES')
    expect(workRefusal({ ...free, workCentreKind: 'PACKING', routesEndHere: 1 })).toBe('WORK_LAST')
  })

  it('stays in a department of the ready list; one that only took its number may still be told', () => {
    expect(workRefusal({ ...free, number: 5, name: 'Quality check', workCentreKind: 'INSPECTION' })).toBe('WORK_READY')
    expect(workRefusal({ ...free, number: 5, name: 'Quality check' })).toBeNull()
    expect(workRefusal({ ...free, number: 8 })).toBeNull()
  })

  it('names what stands in the way', () => {
    expect(departmentRefusalWords('WORK_BASKETS', 'en', { names: 'B-0001, B-0002' })).toContain('B-0001, B-0002')
    expect(departmentRefusalWords('WORK_ROUTES', 'it', { names: 'SEED-1' })).toContain('SEED-1')
  })
})

describe('the words of a refusal', () => {
  it('has English and Italian words for every code, the code filled in', () => {
    for (const code of DEPARTMENT_REFUSAL_CODES) {
      expect(DEPARTMENT_REFUSALS[code].en.length, code).toBeGreaterThan(0)
      expect(DEPARTMENT_REFUSALS[code].it.length, code).toBeGreaterThan(0)
    }
    expect(departmentRefusalWords('CODE_TAKEN', 'en', { code: 'DEPT-10' })).toContain('DEPT-10')
    expect(departmentRefusalWords('NAME_EMPTY')).toBe('A department needs a name.')
  })
})

describe('the factory\'s order (owr-s4-5 step 4, D4)', () => {
  it('puts each department at place × 10; refuses an id twice, one that is no department, one left out', () => {
    expect([seqAt(1), seqAt(2), seqAt(9)]).toEqual([10, 20, 90])
    expect(orderRefusal(['a', 'b', 'c'], ['c', 'b', 'a'])).toBeNull()
    expect(orderRefusal(['a', 'a', 'b', 'c'], ['a', 'b', 'c'])).toEqual({ code: 'ORDER_TWICE', ids: ['a'] })
    expect(orderRefusal(['a', 'b', 'c', 'x'], ['a', 'b', 'c'])).toEqual({ code: 'ORDER_UNKNOWN', ids: ['x'] })
    expect(orderRefusal(['a', 'b'], ['a', 'b', 'c'])).toEqual({ code: 'ORDER_MISSING', ids: ['c'] })
    for (const code of ['ORDER_TWICE', 'ORDER_UNKNOWN', 'ORDER_MISSING'] as const) {
      expect(DEPARTMENT_REFUSAL_CODES).toContain(code)
      expect(departmentRefusalWords(code, 'it').length).toBeGreaterThan(10)
    }
  })
})
