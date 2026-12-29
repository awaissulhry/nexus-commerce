import { describe, expect, it } from 'vitest'
import { sameOrder } from './sameOrder'

const rows = (ids: string) => ids.split('').map((id) => ({ id }))
const ids = (list: Array<{ id: string }>) => list.map((r) => r.id).join('')

describe('a line keeps its place after a press', () => {
  it('🔴 the first read keeps the order of the server; a switched line does not go away; a new one stands first', () => {
    expect(ids(sameOrder(rows('abc'), []))).toBe('abc')
    expect(ids(sameOrder(rows('bca'), ['a', 'b', 'c']))).toBe('abc')
    expect(ids(sameOrder(rows('bcna'), ['a', 'b', 'c']))).toBe('nabc')
    expect(ids(sameOrder(rows('ca'), ['a', 'b', 'c']))).toBe('ac')
  })
})
