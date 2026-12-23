import { describe, expect, it } from 'vitest'
import { listSaysInstead, type ListedMaterial } from './not-listed'

const kangaroo: ListedMaterial = { code: 'LEA-K10', names: ['Kangaroo 1.0 mm', 'Canguro 1,0 mm'], kind: 'LEATHER', isMain: true, optionValueId: null }
const thread: ListedMaterial = { code: 'THR-1', names: ['Thread'], kind: 'THREAD', isMain: false, optionValueId: null }
const leather = (name: string, code = name.toUpperCase()) => ({ valueId: `v-${name}`, code, names: [name] })
const none = new Set<string>()

describe('the leather of the order and the list of its product', () => {
  it('another leather than the list has: what the list says instead', () => {
    expect(listSaysInstead(leather('Cowhide'), [kangaroo, thread], none)).toEqual(['Kangaroo 1.0 mm'])
    expect(listSaysInstead(leather('Goat leather'), [kangaroo], none)).toEqual(['Kangaroo 1.0 mm'])
  })
  it('the same leather, in other words, by its code or in another language: they agree', () => {
    for (const name of ['Kangaroo', 'Kangaroo leather', 'canguro']) expect(listSaysInstead(leather(name), [kangaroo], none), name).toBeNull()
    expect(listSaysInstead(leather('Full-grain cowhide'), [{ ...kangaroo, names: ['Cowhide 1.2 mm'] }], none)).toBeNull()
    expect(listSaysInstead(leather('Roo', 'LEA-K10'), [kangaroo], none)).toBeNull()
  })
  it('the pick brings it in, or the list has a line only for it: they agree; a list with no leather names none', () => {
    const cowhide = leather('Cowhide')
    expect(listSaysInstead(cowhide, [kangaroo], new Set([cowhide.valueId]))).toBeNull()
    expect(listSaysInstead(cowhide, [kangaroo, { ...kangaroo, code: 'LEA-C', names: ['Skin type 4'], isMain: false, optionValueId: cowhide.valueId }], none)).toBeNull()
    expect(listSaysInstead(cowhide, [thread], none)).toEqual([])
    expect(listSaysInstead(cowhide, [], none), 'no list yet').toBeNull()
  })
  it('by the material it stands for; the leather a product is made in anyway names no material; a garment of cotton is no leather that lacks', () => {
    expect(listSaysInstead({ ...leather('Type one'), itemCode: 'LEA-K10' }, [kangaroo], none)).toBeNull()
    expect(listSaysInstead({ ...leather('Type one'), itemCode: 'LEA-C12' }, [kangaroo], none)).toEqual(['Kangaroo 1.0 mm'])
    expect(listSaysInstead({ ...leather('Standard'), isDefault: true }, [kangaroo], none)).toBeNull()
    expect(listSaysInstead({ ...leather('Cowhide'), itemCode: 'LEA-C12', isDefault: true }, [kangaroo], none)).toEqual(['Kangaroo 1.0 mm'])
    expect(listSaysInstead(leather('Cotton'), [{ ...thread, code: 'FAB-1', names: ['Cotton jersey'], kind: 'FABRIC' }], none)).toBeNull()
  })
})
