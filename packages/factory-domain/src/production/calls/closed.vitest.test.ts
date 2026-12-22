import { describe, expect, it } from 'vitest'
import { closerOf } from './closed'

describe('who closed the call of a person hurt', () => {
  const nobody = { worker: false, firstAider: false, leader: false }
  it('is a role, never a name', () => {
    expect(closerOf({ callerId: 'a', closedById: null }, nobody)).toBe('HERE')
    expect(closerOf({ callerId: 'a', closedById: 'a' }, { ...nobody, worker: true })).toBe('YOU')
    expect(closerOf({ callerId: 'a', closedById: 'u' }, nobody)).toBe('OFFICE')
    expect(closerOf({ callerId: 'a', closedById: 'b' }, { worker: true, firstAider: true, leader: true })).toBe('FIRST_AIDER')
    expect(closerOf({ callerId: 'a', closedById: 'b' }, { worker: true, firstAider: false, leader: true })).toBe('LEADER')
    // A call that names nobody, closed by somebody signed in: not "you".
    expect(closerOf({ callerId: null, closedById: 'b' }, { ...nobody, worker: true })).toBe('FLOOR')
  })
})
