import { describe, expect, it } from 'vitest'
import { languagesOf, openPapers } from './rules'

const blocked = (code: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION', ...languages: string[]) => ({ code, state: 'BLOCKED' as const, problems: languages.length > 0 ? languages.map((language) => ({ path: `documents/${code}/${language}`, message: 'Missing.' })) : [{ path: `documents/${code}`, message: 'None on file.' }] })

describe('which signed papers are open, and in which languages', () => {
  it('names each language the compliance step asks for, for each paper', () => {
    expect(openPapers([blocked('DECLARATION_OF_CONFORMITY', 'it', 'en'), { code: 'USER_INFORMATION', state: 'OK', problems: [] }], ['de'])).toEqual([{ kind: 'DECLARATION_OF_CONFORMITY', needed: ['it', 'en'], choices: [] }])
  })

  it('asks for one language when none is named, the order’s own first, then where it goes', () => {
    expect(openPapers([blocked('USER_INFORMATION'), blocked('DECLARATION_OF_CONFORMITY')], ['fr', ...languagesOf('BE'), null, 'IT'])).toEqual([
      { kind: 'DECLARATION_OF_CONFORMITY', needed: [], choices: ['fr', 'nl', 'de', 'it', 'en'] },
      { kind: 'USER_INFORMATION', needed: [], choices: ['fr', 'nl', 'de', 'it', 'en'] },
    ])
  })

  it('says nothing for a product that needs none, or has them', () => {
    expect(openPapers([{ code: 'DECLARATION_OF_CONFORMITY', state: 'NOT_REQUIRED', problems: [] }], ['en'])).toEqual([])
    expect(languagesOf('XX')).toEqual([])
    expect(languagesOf(null)).toEqual([])
  })
})
