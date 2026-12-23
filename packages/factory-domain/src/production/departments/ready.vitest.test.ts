import { describe, expect, it } from 'vitest'
import { DEPARTMENT_OF_KIND } from './kinds'
import { centreNameOf, DEPARTMENT_TURN, DEPARTMENT_WORKS, freeCentreCode, freeStationCode, madeOf, missingReady, READY_DEPARTMENTS, READY_MORE, READY_NUMBERS, readyDepartment, readyNames, readySeq, WORK_CENTRE_OF_KIND, WORK_GIVES, workOfKind } from './ready'

/** The ONE list of ready departments, and what "What happens here?" gives. */
const known = (number: number, name: string, workCentreKind: string, shortName = name) => ({ id: `d${number}`, number, name, shortName, workCentreKind })

describe('the ready departments', () => {
  it('are nine, each number once; the six a factory ticks have the kinds a route needs', () => {
    expect(READY_DEPARTMENTS.map((entry) => entry.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(READY_NUMBERS.map((number) => [readyDepartment(number)!.shortName, readyDepartment(number)!.kind, readyDepartment(number)!.floorReady])).toEqual([
      ['Pattern', 'CUTTING', true],
      ['Cutting', 'CUTTING', true],
      ['Patch & print', 'FINISHING', true],
      ['Stitching', 'SEWING', true],
      ['Quality', 'INSPECTION', true],
      ['Packing', 'PACKING', true],
    ])
    expect(READY_MORE.map((number) => readyDepartment(number)!.shortName)).toEqual(['Molding'])
    expect(readyDepartment(10)).toBeNull()
  })

  it('agree with the department a kind falls back to, and every one has its names and its place', () => {
    for (const [kind, number] of Object.entries(DEPARTMENT_OF_KIND)) if (typeof number === 'number') expect(readyDepartment(number)!.kind, kind).toBe(kind)
    for (const entry of READY_DEPARTMENTS) expect(Object.values(readyNames(entry)).every((name) => name.length > 0)).toBe(true)
    expect([...DEPARTMENT_TURN].sort((a, b) => a - b)).toEqual(READY_DEPARTMENTS.map((entry) => entry.number))
    expect(READY_NUMBERS.map(readySeq)).toEqual([20, 30, 50, 60, 80, 90])
  })

  it('knows which the factory has: by number and kind, else by name; only the missing ones are made, in the list’s order', () => {
    expect(missingReady([6, 1, 5, 99], []).map((entry) => entry.number)).toEqual([1, 5, 6])
    const departments = [known(5, 'Quality check', 'INSPECTION', 'Quality'), known(10, 'packing', 'ASSEMBLY'), known(1, 'Laser room', 'ASSEMBLY')]
    expect(madeOf(readyDepartment(5)!, departments)?.id).toBe('d5')
    // Typed by hand before anybody said what happens there: it answers to the name, its kind is still to be said.
    expect(madeOf(readyDepartment(6)!, departments)?.id).toBe('d10')
    // A number an older department took for something else is not the ready one.
    expect(madeOf(readyDepartment(1)!, departments)).toBeNull()
    expect(missingReady(READY_NUMBERS, departments).map((entry) => entry.number)).toEqual([1, 2, 3, 4])
  })
})

describe('"What happens here?"', () => {
  it('gives each answer its kind; every one but "Other" has screens on the floor at once', () => {
    expect(DEPARTMENT_WORKS.map((work) => [work, WORK_GIVES[work].workCentreKind, WORK_GIVES[work].floorReady])).toEqual([
      ['CUTTING', 'CUTTING', true],
      ['SEWING', 'SEWING', true],
      ['FINISHING', 'FINISHING', true],
      ['CHECK', 'INSPECTION', true],
      ['PACKING', 'PACKING', true],
      ['OTHER', 'ASSEMBLY', false],
    ])
    for (const work of DEPARTMENT_WORKS) expect(workOfKind(WORK_GIVES[work].workCentreKind)).toBe(work)
    expect(workOfKind('SUBCONTRACT')).toBe('OTHER')
  })

  it('names the work centre of each kind, with a free code', () => {
    expect(Object.values(WORK_CENTRE_OF_KIND).map((centre) => centre.code)).toEqual(['CUT', 'SEW', 'ASM', 'FIN', 'QC', 'PACK'])
    expect(freeCentreCode('PACKING', new Set())).toBe('PACK')
    expect(freeCentreCode('PACKING', new Set(['PACK', 'PACK-2']))).toBe('PACK-3')
    // One name, in the company's language, the words of the ready department that does the same work.
    expect(['CUTTING', 'SEWING', 'FINISHING', 'INSPECTION', 'PACKING', 'ASSEMBLY'].map((kind) => centreNameOf(kind as 'CUTTING', 'it'))).toEqual(['Taglio', 'Cucitura', 'Patchwork e stampa', 'Controllo qualità', 'Imballaggio', 'Assemblaggio'])
    for (const [kind, centre] of Object.entries(WORK_CENTRE_OF_KIND)) expect(READY_DEPARTMENTS.filter((entry) => entry.kind === kind).some((entry) => entry.it === centre.it && entry.ur === centre.ur), kind).toBe(true)
    expect([centreNameOf('CUTTING', 'en'), centreNameOf('CUTTING', 'de')]).toEqual(['Cutting', 'Cutting'])
    // A station of the kind has the kind's code and its number.
    expect(freeStationCode('SEWING', new Set())).toBe('SEW-01')
    expect(freeStationCode('SEWING', new Set(['SEW-01', 'SEW-02', 'CUT-03']))).toBe('SEW-03')
  })
})
