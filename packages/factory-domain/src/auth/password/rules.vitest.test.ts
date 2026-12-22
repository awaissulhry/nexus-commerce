import { describe, expect, it } from 'vitest'
import { PASSWORD_FAULTS, PASSWORD_WORDS, passwordFault } from './rules'

/** What a new password must be, as codes a page says in its own words. */
describe('a new password', () => {
  const person = { email: 'paolo@seed-moto.example', displayName: 'Paolo Prova' }
  it('three plain words are good; every fault has its code and its words', () => {
    expect(passwordFault('three words are easy', person)).toBeNull()
    const faults = [undefined, 'short', 'x'.repeat(300), ' '.repeat(14), 'abababababab', 'Password1234', 'prova prova moto'].map((password) => passwordFault(password, person))
    expect(faults).toEqual(['missing', 'short', 'long', 'spaces', 'simple', 'common', 'name'])
    const companies = ['Seed Moto S.r.l.', 'Seed Factory A', 'BMX']
    for (const password of ['seedmoto2026', 'Seed Moto 2026!', 'my seed-moto bike']) expect(passwordFault(password, { ...person, companies }), password).toBe('company')
    for (const password of ['a red moto for two', 'bmx in the morning']) expect(passwordFault(password, { ...person, companies }), password).toBeNull()
    for (const fault of PASSWORD_FAULTS) expect(PASSWORD_WORDS[fault]).toBeTruthy()
  })
})
