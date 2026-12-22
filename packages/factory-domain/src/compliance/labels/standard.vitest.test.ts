import { describe, expect, it } from 'vitest'
import { standardLanguages } from './standard'

/** The languages of the standard label: those of the papers, else of who gets the goods, else of the maker. Italian is on it only for a reason. */

const plan = (over: Partial<Parameters<typeof standardLanguages>[0]>) => standardLanguages({ papers: [], destinations: [], companyCountry: 'PK', ...over })

describe('the languages of the standard label', () => {
  it('a factory in Pakistan with nothing yet: English, and never Italian by itself; one in Italy: Italian', () => {
    expect(plan({})).toEqual({ languages: ['en'], from: 'COMPANY', added: [], law: [] })
    expect(plan({ companyCountry: 'IT' }).languages).toEqual(['it'])
  })

  it('the papers on file speak first', () => {
    expect(plan({ papers: ['en'], destinations: [{ country: 'PK', language: 'en' }] })).toEqual({ languages: ['en'], from: 'PAPERS', added: [], law: [] })
    expect(plan({ papers: ['it', 'en', 'IT '] }).languages).toEqual(['it', 'en'])
  })

  it('no paper yet: the language of who gets the goods', () => {
    expect(plan({ destinations: [{ country: 'IT', language: 'it' }] })).toEqual({ languages: ['it'], from: 'DESTINATION', added: [], law: [] })
    expect(plan({ destinations: [{ country: 'US', language: null }] }).languages).toEqual(['en'])
  })

  it('a customer in Italy whose papers are English only: Italian is on the label too, and it is said', () => {
    expect(plan({ papers: ['en'], destinations: [{ country: 'IT', language: 'it' }] })).toEqual({ languages: ['en', 'it'], from: 'PAPERS', added: [{ language: 'it', country: 'IT' }], law: [] })
  })

  it('what the law of the country may ask is said, not added', () => {
    expect(plan({ destinations: [{ country: 'DE', language: 'en' }, { country: 'AT', language: 'en' }] })).toEqual({ languages: ['en'], from: 'DESTINATION', added: [], law: [{ language: 'de', country: 'DE' }] })
    expect(plan({ papers: ['en', 'de'], destinations: [{ country: 'DE', language: 'en' }] }).law).toEqual([])
  })
})
