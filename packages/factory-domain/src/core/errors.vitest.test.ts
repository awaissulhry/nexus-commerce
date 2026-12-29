import { describe, expect, it } from 'vitest'
import { alsoInItalian, asSaid, bothOf, ConflictError, inWords, issuesInBoth, said, saidAlways, saidInOne, saidOf, saidTogether, saidWith, wordsOfRefusal } from './errors'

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

/** A function that gives a plain sentence says it with `said`: the answer finds the Italian by the English one. */
describe('a sentence that is known in both languages', () => {
  const problem = (line: number): string => said(`Line ${line} is closed.`, `La riga ${line} è chiusa.`)

  it('stays the English one, and is found however it came into the answer', () => {
    expect(problem(3)).toBe('Line 3 is closed.')
    expect(wordsOfRefusal(new ConflictError(problem(3)).message, undefined, undefined)).toEqual({ en: 'Line 3 is closed.', it: 'La riga 3 è chiusa.' })
    expect(issuesInBoth([{ path: 'body/line', message: problem(4) }])).toEqual([{ path: 'body/line', ...inWords('Line 4 is closed.', 'La riga 4 è chiusa.') }])
    expect([asSaid(problem(9)), asSaid('It is old.')]).toEqual([inWords('Line 9 is closed.', 'La riga 9 è chiusa.'), { message: 'It is old.' }])
    expect([{ column: 'line', message: problem(9) }, { column: 'line', message: 'It is old.' }].map(alsoInItalian)).toEqual([{ column: 'line', ...inWords('Line 9 is closed.', 'La riga 9 è chiusa.') }, { column: 'line', message: 'It is old.' }])
    const refusal = inWords('Seat 5 is taken.', 'Il posto 5 è occupato.')
    expect(wordsOfRefusal(refusal.message, undefined, undefined)).toEqual(refusal.words)
  })
  it('is not found once it is changed: a neutral sentence tells nothing', () => {
    problem(6)
    expect(bothOf('This line is closed.')).toBeUndefined()
    expect(issuesInBoth([{ path: 'body/line', message: 'This line is closed.' }])).toEqual([{ path: 'body/line', message: 'This line is closed.' }])
  })
  it('a sentence for a code never takes the words that somebody gave to it', () => {
    said('Not found.', 'La foto non si trova.')
    expect(bothOf('Not found.')).toBeUndefined()
  })
  it('several as one', () => {
    expect(bothOf(saidInOne([problem(7), 'It is old.', problem(8)]))).toEqual({ en: 'Line 7 is closed. It is old. Line 8 is closed.', it: 'La riga 7 è chiusa. It is old. La riga 8 è chiusa.' })
    expect([saidInOne([]), saidInOne(['It is old.']), bothOf(saidInOne(['It is old.', 'So is this.']))]).toEqual(['', 'It is old.', undefined])
  })
  it('its own words win over the ones that are known', () => {
    said('Choose a day.', 'Scegli un giorno.')
    expect(issuesInBoth([{ path: 'body/day', message: 'Choose a day.', words: { en: 'Choose a day.', it: 'Scegliete un giorno.' } }])[0]!.words!.it).toBe('Scegliete un giorno.')
  })
  it('a constant stays known, of the others the last ones', () => {
    saidAlways('It is archived.', 'È archiviato.')
    said('An early one.', 'Una delle prime.')
    for (let line = 0; line < 5_000; line++) problem(line)
    expect(bothOf('It is archived.')).toEqual({ en: 'It is archived.', it: 'È archiviato.' })
    expect([bothOf('An early one.'), bothOf('Line 0 is closed.')?.it]).toEqual([undefined, 'La riga 0 è chiusa.'])
  })
})
