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
  it('the kind and the thickness: a leather that is another material is said, however alike the names are', () => {
    const cowhide: ListedMaterial = { code: 'LEA-C12', names: ['Cowhide 1.2 mm'], kind: 'LEATHER', isMain: true, optionValueId: null }
    const part: ListedMaterial = { ...kangaroo, isMain: false }
    const material = (name: string, itemCode: string) => ({ ...leather(name), itemCode })
    expect(listSaysInstead(material('Kangaroo 1.2 mm', 'LEA-K12'), [kangaroo], none), 'thicker').toEqual(['Kangaroo 1.0 mm'])
    expect(listSaysInstead(material('Kangaroo perforated', 'LEA-KP'), [kangaroo], none), 'perforated').toEqual(['Kangaroo 1.0 mm'])
    expect(listSaysInstead(material('Kangaroo', 'LEA-K10'), [cowhide, part], none), 'only a small part of it').toEqual(['Cowhide 1.2 mm'])
    expect(listSaysInstead(material('Kangaroo', 'LEA-K10'), [cowhide, { ...thread, names: ['Kangaroo thread'] }], none), 'a thread').toEqual(['Cowhide 1.2 mm'])
    // Only a name: the same four.
    expect(listSaysInstead(leather('Kangaroo 1.2 mm'), [kangaroo], none)).toEqual(['Kangaroo 1.0 mm'])
    expect(listSaysInstead(leather('Kangaroo perforated'), [kangaroo], none)).toEqual(['Kangaroo 1.0 mm'])
    expect(listSaysInstead(leather('Kangaroo'), [cowhide, part], none)).toEqual(['Cowhide 1.2 mm'])
    expect(listSaysInstead(leather('Kangaroo'), [cowhide, { ...thread, names: ['Kangaroo thread'] }], none)).toEqual(['Cowhide 1.2 mm'])
    expect(listSaysInstead(leather('Kangaroo'), [{ ...thread, names: ['Kangaroo thread'] }], none), 'nothing but a thread').toEqual([])
  })
  it('the customer’s own words: "kangaroo please, in black" is the kangaroo of the list; another leather or another thickness is not', () => {
    const inWords = (words: string) => listSaysInstead({ valueId: '', code: '', names: [words], inWords: true }, [kangaroo, thread], none)
    for (const words of ['Kangaroo', 'kangaroo please, in black', 'canguro nero', 'Kangaroo 1.0 mm, black']) expect(inWords(words), words).toBeNull()
    for (const words of ['Kangaroo per favore, nero', 'black kangaroo for the race suit', 'canguro 1,0', 'kangaroo leather', 'pelle di canguro', 'kangaroo 10/10', 'in black, please']) expect(inWords(words), words).toBeNull()
    // The list says more than the words: its leather is a special one.
    expect(listSaysInstead({ valueId: '', code: '', names: ['kangaroo please'], inWords: true }, [{ ...kangaroo, names: ['Kangaroo perforated'] }], none)).toEqual(['Kangaroo perforated'])
    // They hold the name of the list and mean another thing: a person reads them.
    const others = ['Cowhide', 'cowhide, no thread in white', 'kangaroo 1.2 mm', 'kangaroo 1.2', 'kangaroo 12/10', 'perforated kangaroo', 'canguro traforato', 'kangaroo stretch', 'cowhide instead of kangaroo', 'not kangaroo', 'vacchetta, non canguro', 'kangaroo or cowhide, what you advise']
    for (const words of others) expect(inWords(words), words).toEqual(['Kangaroo 1.0 mm'])
  })
})
