import { describe, expect, it } from 'vitest'
import { freePlace, ownWayOf, SAME_WAY, type ProductStep } from './own-way'
import { basketRoute, scannedSteps } from './route'

const steps = (...departments: (string | null)[]): ProductStep[] => departments.map((departmentId, index) => ({ id: `s${index + 1}`, seq: (index + 1) * 10, departmentId }))
const way = (...departments: string[]) => departments.map((departmentId) => ({ departmentId, operationId: `op-${departmentId}` }))
const PRODUCT = steps('pattern', 'cut', 'patch', 'stitch', 'quality', 'pack')

describe('the way of one order on the floor', () => {
  it('the product’s own way changes nothing; a line with no way of its own neither', () => {
    expect(ownWayOf(PRODUCT, way('pattern', 'cut', 'patch', 'stitch', 'quality', 'pack'))).toEqual(SAME_WAY)
    expect(ownWayOf(PRODUCT, [])).toBe(SAME_WAY)
  })
  it('a shorter way skips; a longer one adds at its place', () => {
    expect(ownWayOf(PRODUCT, way('cut', 'stitch', 'quality', 'pack'))).toEqual({ skip: ['s1', 's3'], add: [], limits: [] })
    expect(ownWayOf(PRODUCT, way('pattern', 'cut', 'emboss', 'patch', 'stitch', 'quality', 'pack')).add).toEqual([{ departmentId: 'emboss', operationId: 'op-emboss', after: 20, before: 30 }])
    // Two added one after the other share the gap; the first of a way stands before everything.
    expect(ownWayOf(PRODUCT, way('dye', 'pattern', 'cut', 'patch', 'stitch', 'wash', 'iron', 'quality', 'pack')).add.map((step) => [step.departmentId, step.after, step.before])).toEqual([['dye', 0, 10], ['wash', 40, 50], ['iron', 40, 50]])
  })
  it('another order of the same departments: the fewest steps move', () => {
    expect(ownWayOf(PRODUCT, way('pattern', 'patch', 'cut', 'stitch', 'quality', 'pack'))).toMatchObject({ skip: ['s2'], add: [{ departmentId: 'cut', after: 30, before: 40 }], limits: [] })
  })
  it('several steps of one department go together; a workshop’s step stays', () => {
    const product = steps('cut', 'stitch', 'stitch', 'stitch', null, 'quality', 'pack')
    expect(ownWayOf(product, way('cut', 'stitch', 'quality', 'pack'))).toEqual(SAME_WAY)
    expect(ownWayOf(product, way('cut', 'quality', 'pack'))).toMatchObject({ skip: ['s2', 's3', 's4'], add: [] })
  })
  it('says what it cannot do: the last step stays, one department has one stop', () => {
    expect(ownWayOf(PRODUCT, way('cut', 'stitch', 'quality'))).toMatchObject({ skip: ['s1', 's3'], limits: [{ code: 'LAST_STAYS', departmentId: 'pack' }] })
    expect(ownWayOf(PRODUCT, way('cut', 'stitch', 'cut', 'quality', 'pack')).limits).toEqual([{ code: 'TWICE', departmentId: 'cut' }])
  })
  it('the basket then walks exactly this way: an added step keeps its place, one added later on the floor goes before the last', () => {
    const product = steps('cut', 'stitch', 'pack')
    const made = ownWayOf(product, way('cut', 'emboss', 'pack'))
    const seq = freePlace(made.add[0]!.after, made.add[0]!.before, new Set(product.map((step) => step.seq)))!
    const operations = [...product.map((step) => ({ ...step, scanRequired: true })), { id: 'x1', seq, departmentId: 'emboss', scanRequired: false }, { id: 'x2', seq: 40, departmentId: 'wash', scanRequired: false }]
    const edits = [...made.skip.map((operationId) => ({ kind: 'SKIP' as const, operationId })), { kind: 'ADD' as const, operationId: 'x1' }]
    expect(scannedSteps(basketRoute(operations, edits)).map((step) => step.departmentId)).toEqual(['cut', 'emboss', 'pack'])
    expect(scannedSteps(basketRoute(operations, [...edits, { kind: 'ADD', operationId: 'x2' }])).map((step) => step.departmentId)).toEqual(['cut', 'emboss', 'wash', 'pack'])
    // A basket of another line of the same work order knows nothing of it.
    expect(scannedSteps(basketRoute(operations, [])).map((step) => step.departmentId)).toEqual(['cut', 'stitch', 'pack'])
  })
  it('no room between two places: none is given', () => {
    expect(freePlace(20, 30, new Set([21]))).toBe(22)
    expect(freePlace(20, 21, new Set())).toBeNull()
  })
})
