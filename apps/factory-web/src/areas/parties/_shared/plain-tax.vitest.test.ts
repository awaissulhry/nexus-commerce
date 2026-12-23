import { describe, expect, it } from 'vitest'
import { sellsAbroad } from '../../../lib/session/session'
import { blankIdentity, identityBody, identityProblems, plainIdentity, plainNumberOf } from './model'

/** A customer of a company outside Italy: a country and one tax number. What the Italian rules call it follows by itself. */
const typed = (country: string, number: string) => plainIdentity(blankIdentity(country), country, number)

describe('the tax number of a customer, as one field', () => {
  it('fits every country without a question', () => {
    for (const [country, number, mode] of [['PK', '1234567-8', 'EXTRA_EU'], ['IT', 'IT12345670017', 'IT_B2B'], ['IT', '12345670017', 'IT_B2B'], ['DE', '123456789', 'EU_B2B'], ['US', '12-3456789', 'EXTRA_EU']] as const) {
      const draft = typed(country, number)
      expect([country, draft.taxMode, identityProblems(draft)]).toEqual([country, mode, {}])
      expect(identityBody(draft, false)).toMatchObject({ country, vatNumber: number, sdiRecipientCode: null, pec: null })
    }
  })

  it('takes the codice fiscale of a private person in Italy as what it is', () => {
    expect(identityBody(typed('IT', 'RSSMRA80A01H501U'), false)).toMatchObject({ taxMode: 'IT_B2C', vatNumber: null, fiscalCode: 'RSSMRA80A01H501U' })
  })

  it('follows another country, and keeps what an Italian company typed', () => {
    const german = plainIdentity(typed('IT', 'IT12345670017'), 'DE', plainNumberOf(typed('IT', 'IT12345670017')))
    expect([german.country, german.taxMode]).toEqual(['DE', 'EU_B2B'])
    const italian = { ...typed('IT', 'IT12345670017'), fiscalCode: '12345670017', sdiRecipientCode: 'ABC1234', pec: 'seed@pec.example.com' }
    expect(plainIdentity(italian, 'IT', 'IT12345670009')).toMatchObject({ vatNumber: 'IT12345670009', fiscalCode: '12345670017', sdiRecipientCode: 'ABC1234', pec: 'seed@pec.example.com' })
  })

  it('is asked this way only where the selling company stands outside Italy', () => {
    expect([sellsAbroad({ country: 'PK' }), sellsAbroad({ country: 'IT' }), sellsAbroad({}), sellsAbroad(null)]).toEqual([true, false, false, false])
  })
})
