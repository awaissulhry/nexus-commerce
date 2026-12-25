/** Settings › Catalog set-up: codes from names, and refusals of the server in the words of the page. */
import { describe, expect, it } from 'vitest'
import { CODE, codeFrom, codeProblem, KINDS, kindWords, refusalWords } from './catalogWords'

describe('a code', () => {
  it('is made from the name, and the server takes it', () => {
    expect(['CE Certification', 'Größe & Paßform', '3D Mesh', '  Taglia  ', 'Perché?'].map(codeFrom)).toEqual(['ce_certification', 'grosse_passform', 'x_3d_mesh', 'taglia', 'perche'])
    for (const name of ['CE Certification', '3D Mesh', 'x'.repeat(90), 'a '.repeat(60)]) expect(codeFrom(name)).toMatch(CODE)
    expect(codeFrom('???')).toBe('')
  })
  it('typed by hand it is checked before the press', () => {
    expect([codeProblem(''), codeProblem('armor_level'), codeProblem('Armor')]).toEqual([undefined, undefined, 'Small letters, digits and _, and a letter first.'])
  })
})
describe('words', () => {
  it('every kind of the server has a word', () => {
    expect(KINDS.map((one) => one.value).sort()).toEqual(['asset', 'boolean', 'date', 'multiselect', 'number', 'reference', 'select', 'text', 'textarea'])
    expect(kindWords('select')).toBe('One choice')
  })
  it('a refusal says what to do; an unknown one stays', () => {
    expect(refusalWords('attribute code "armor" already exists')).toBe('There is one with this code already. Choose another code.')
    expect(refusalWords('cannot delete group: attributes are still attached. Move or delete them first.')).toBe('It still has attributes. Move them into another group first.')
    expect(refusalWords('reparent rejected: would create a cycle in the family hierarchy')).toContain('cannot be above it')
    expect(refusalWords('armor has 3 product values. Archive it instead.')).toBe('armor has 3 product values. Archive it instead.')
  })
})
