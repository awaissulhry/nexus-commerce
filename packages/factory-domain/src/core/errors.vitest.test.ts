import { describe, expect, it } from 'vitest'
import { ConflictError, inWords, saidOf, saidTogether, saidWith, wordsOfRefusal } from './errors'

/** A refusal written with `inWords` keeps its Italian on its way out; one without it stays as it was. */
describe('what a refusal says', () => {
  const held = { code: 'HELD', ...inWords('It is held.', 'È fermo.') }
  const plain = { code: 'OLD', message: 'It is old.' }

  it('keeps its second language, or has none', () => {
    expect(saidOf(held)).toEqual({ message: 'It is held.', words: { en: 'It is held.', it: 'È fermo.' } })
    expect(saidOf(plain)).toEqual({ message: 'It is old.' })
  })
  it('with what it is about', () => {
    expect(saidWith(held, 'A1')).toEqual(inWords('It is held. (A1)', 'È fermo. (A1)'))
    expect(saidWith(held, undefined)).toEqual(inWords('It is held.', 'È fermo.'))
    expect(saidWith(plain, 'A1')).toEqual({ message: 'It is old. (A1)' })
  })
  it('several as one: Italian when one of them has it', () => {
    expect(saidTogether([held, plain])).toEqual(inWords('It is held. It is old.', 'È fermo. It is old.'))
    expect(saidTogether([plain, plain])).toEqual({ message: 'It is old. It is old.' })
  })
  it('the error and the issue that says the same are one', () => {
    expect(new ConflictError('It is held.', 'È fermo.').words).toEqual({ en: 'It is held.', it: 'È fermo.' })
    expect(new ConflictError('It is held.').words).toBeUndefined()
    expect(wordsOfRefusal('It is held.', undefined, [{ path: 'refusal/HELD', ...saidOf(held) }])).toEqual({ en: 'It is held.', it: 'È fermo.' })
    expect(wordsOfRefusal('Something else.', undefined, [{ path: 'refusal/HELD', ...saidOf(held) }])).toBeUndefined()
  })
})
