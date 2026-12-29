import { describe, expect, it } from 'vitest'
import { pointName } from './model'

describe('a place on the body', () => {
  it("is named in the person's language", () => {
    expect((['chest', 'waist', 'height'] as const).map((point) => pointName(point, 'it'))).toEqual(['Petto', 'Vita', 'Altezza'])
    expect(pointName('chest', 'en')).toBe('Chest')
  })
  it('that nobody knows is said by its code, as words', () => {
    expect(pointName('back_length', 'it')).toBe('Back length')
  })
})
