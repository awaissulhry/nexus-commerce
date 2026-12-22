import { describe, expect, it } from 'vitest'
import en from '../../../../messages/en/admin.json'
import it_ from '../../../../messages/it/admin.json'
import { ApiError } from '../../../lib/api/errors'
import { countryStopOf, crossingOf, issueKey } from './model'

/** One wrong country would take the Italian VAT off every invoice: the page asks first, and says each refusal in its own words. */
const italian = { country: 'IT', address: { line1: 'Via Finta 1', postalCode: '00000', city: 'Seedville', country: 'IT' } } as never
const refused = (...paths: string[]) => new ApiError('conflict', 409, 'conflict', 'refused', null, paths.map((path) => ({ path, message: 'refused' })))
const said = (words: unknown, key: string): unknown => key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], words)

describe('a company whose country changes', () => {
  it('asks only when the change crosses the border of Italy', () => {
    expect(crossingOf(italian, { address: { country: 'PK' } })).toBe('OUT')
    expect(crossingOf(italian, { address: { country: 'IT' } })).toBeNull()
    expect(crossingOf(italian, { tradeName: 'Seed' })).toBeNull()
  })

  it('says why it is refused, in both languages', () => {
    for (const stop of ['INVOICES', 'TAX_OFFICE', 'REGIME', 'VAT_NUMBER']) {
      const key = countryStopOf(refused(`country/${stop}`))!
      expect(key).toBe(`company.country.stop.${stop}`)
      for (const words of [en, it_]) expect(said(words, key)).toEqual(expect.any(String))
    }
    expect(countryStopOf(refused('version'))).toBeNull()
    for (const path of ['company/country/REGIME', 'company/taxNumber']) for (const words of [en, it_]) expect(said(words, issueKey(path)), path).toEqual(expect.any(String))
  })
})
