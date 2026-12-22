import { describe, expect, it } from 'vitest'
import { PASSWORD_FAULTS, PASSWORD_WORDS, passwordFault } from './rules'

/** What a new password must be, as codes a page says in its own words. */
describe('a new password', () => {
  const person = { email: 'paolo@seed-moto.example', displayName: 'Paolo Prova' }
  it('three plain words are good; every fault has its code and its words', () => {
    expect(passwordFault('three words are easy', person)).toBeNull()
    const faults = [undefined, 'short', 'x'.repeat(300), ' '.repeat(14), 'abababababab', 'Password1234', 'prova prova moto'].map((password) => passwordFault(password, person))
    expect(faults).toEqual(['missing', 'short', 'long', 'spaces', 'simple', 'common', 'name'])
    for (const fault of PASSWORD_FAULTS) expect(PASSWORD_WORDS[fault]).toBeTruthy()
  })
})
