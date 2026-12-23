import { describe, expect, it } from 'vitest'
import { protectionCheck, protectionGoes } from './protection'

describe('a product that stops being protective', () => {
  it('is only that way round, from any category', () => {
    for (const from of ['CATEGORY_I', 'CATEGORY_II', 'CATEGORY_III']) expect(protectionGoes(from, 'NOT_PPE'), from).toBe(true)
    for (const [from, to] of [['NOT_PPE', 'CATEGORY_II'], ['NOT_PPE', 'NOT_PPE'], ['CATEGORY_II', 'CATEGORY_I'], ['CATEGORY_II', 'CATEGORY_III']]) expect(protectionGoes(from!, to!), `${from} ${to}`).toBe(false)
  })
  it('is passed with a reason by who keeps the declarations, by nobody else; in both languages', () => {
    expect([protectionCheck(true).overridable, protectionCheck(false).overridable]).toEqual([true, false])
    for (const may of [true, false]) expect(protectionCheck(may).said).toEqual({ en: protectionCheck(may).words, it: expect.stringMatching(/protettiv/) })
  })
})
