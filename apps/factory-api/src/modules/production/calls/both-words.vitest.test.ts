import { inWords, wordsOfRefusal } from '@nexus/factory-domain/core/errors'
import { describe, expect, it } from 'vitest'
import { IncidentRefusedError } from '../../safety/incidents/access'
import { ScanRefusedError } from '../scans/access'
import { TimingRefusedError } from '../terminal/access'
import { CallRefusedError } from './access'

/** A refusal of a rule becomes a 409 in these classes: its Italian goes with it, to the error and to its issue. */
describe('a rule\'s refusal keeps both languages on its way out', () => {
  const said = inWords('The basket is with another team.', 'Il cesto è di un’altra squadra.')
  const errors = [
    new CallRefusedError({ code: 'OTHER_TEAM', ...said, fix: 'Ask.' }),
    new ScanRefusedError({ code: 'ON_HOLD', ...said, fix: 'Ask.', final: true }),
    new TimingRefusedError({ code: 'ON_HOLD', ...said, fix: 'Ask.', final: true }),
    new IncidentRefusedError({ code: 'ANONYMOUS_INJURY', ...said, field: 'personName' }),
  ]
  for (const error of errors) {
    it(error.name, () => {
      expect(error.message).toBe(said.message)
      expect(wordsOfRefusal(error.message, error.words, error.issues)).toEqual(said.words)
      expect(error.issues[0]).toEqual({ path: `refusal/${error.refusal.code}`, ...said })
    })
  }

  it('one that says only English says no Italian', () => {
    const plain = new CallRefusedError({ code: 'X', message: 'No.', fix: 'Ask.' })
    expect(plain.issues[0]).toMatchObject({ path: 'refusal/X', message: 'No.' })
    expect(wordsOfRefusal(plain.message, plain.words, plain.issues)).toBeUndefined()
  })
})
