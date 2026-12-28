import { describe, expect, it } from 'vitest'

import { scopeProblem, type ScopeAddress } from './scopeProblem'

const options = {
  channels: [{ id: 'AMAZON', label: 'Amazon', markets: ['DE', 'IT'] }, { id: 'ETSY', label: 'Etsy', markets: ['GLOBAL'] }],
  markets: [{ code: 'DE', label: 'DE · Germany', channels: ['AMAZON'] }, { code: 'FR', label: 'FR · France', channels: [] }, { code: 'IT', label: 'IT · Italy', channels: ['AMAZON'] }],
  locales: [],
}
const address = (over: Partial<Omit<ScopeAddress, 'asked'>> & { asked?: Partial<ScopeAddress['asked']> } = {}): ScopeAddress => ({
  scope: 'ETSY', market: 'GLOBAL', options, languages: ['en'], ...over,
  asked: { scope: 'ETSY', market: 'GLOBAL', locale: 'en', locales: null, listing: false, ...over.asked },
})

describe('an address the studio cannot show', () => {
  it('is no problem when the place and its language exist', () => {
    expect(scopeProblem(address())).toBeNull()
    expect(scopeProblem(address({ asked: { locale: null } }))).toBeNull()
  })

  it('a language the channel does not use: says which it uses, and one press shows it', () => {
    expect(scopeProblem(address({ asked: { locale: 'it' } }))).toEqual({
      title: 'Etsy has no text in Italian', message: 'The languages here: English.',
      fix: { label: 'Show it in English', patch: { locale: 'en', locales: undefined } },
    })
    expect(scopeProblem(address({ asked: { locale: null, locales: ['en', 'it'] } }))?.title).toBe('Etsy has no text in Italian')
  })

  it('a channel that does not sell in this market opens on one where it does', () => {
    const problem = scopeProblem(address({ scope: 'master', market: 'FR', languages: ['it'], asked: { scope: 'AMAZON', market: 'FR', locale: null } }))
    expect(problem?.title).toBe('Amazon does not sell in FR · France')
    expect(problem?.fix?.patch).toEqual({ market: 'DE', locale: undefined, locales: undefined })
  })

  it('a channel nobody connected leads back to the shared product', () => {
    expect(scopeProblem(address({ scope: 'master', market: 'IT', asked: { scope: 'WOOCOMMERCE', market: 'IT', locale: null } }))?.fix?.label).toBe('Show the shared product')
  })

  it('never says that a market does not exist when the list could not be read', () => {
    const problem = scopeProblem(address({ scope: 'master', market: null, languages: [], unread: true, options: { channels: [], markets: [], locales: [] }, asked: { scope: 'AMAZON', market: 'IT', locale: 'it' } }))
    expect(problem).toMatchObject({ title: 'Your channels and markets could not be read', fix: null })
  })

  it('an unknown market, and a listing without its channel, have a step out too', () => {
    expect(scopeProblem(address({ scope: 'master', market: 'IT', asked: { scope: null, market: 'XX', locale: null } }))?.fix?.patch.market).toBe('IT')
    expect(scopeProblem(address({ scope: 'master', market: 'IT', languages: ['it'], asked: { scope: null, market: 'IT', locale: null, listing: true } }))?.fix?.patch).toEqual({ listing: undefined })
  })
})
