import { describe, expect, it } from 'vitest'
import { firstName, welcomeMessage } from '../auth/partners/welcome-message'
import { mintPortalToken, parsePortalToken } from '../auth/portal/token'
import { partnerTemplateOf } from '../auth/roles/templates'
import { codeChoices, FIRST_PERSON_ROLE, languageOfCountry, loginProblems, NEW_CUSTOMER_MAKES, NEW_CUSTOMER_TYPES, suggestPartyCode } from './new-customer'
import { PARTY_CODE } from './rules'

/** A new customer from one window: the short code, what each choice makes, what a login needs, the words that go with the link. */

describe('the short code of a name', () => {
  it('takes the words, without accents and the legal form, 24 characters at most', () => {
    expect(suggestPartyCode('Seed Moto S.r.l.')).toBe('SEED-MOTO')
    expect(suggestPartyCode('Pelletteria Èsempio')).toBe('PELLETTERIA-ESEMPIO')
    expect(suggestPartyCode('X'.repeat(40))).toBe('X'.repeat(24))
    expect(suggestPartyCode('示例')).toBe('')
  })
  it('counts on when it is taken, always a code the party rules take', () => {
    expect(codeChoices('Seed Moto', 'BRAND').slice(0, 3)).toEqual(['SEED-MOTO', 'SEED-MOTO-2', 'SEED-MOTO-3'])
    expect(codeChoices('示例', 'SHOP')[0]).toBe('SHOP')
    for (const code of codeChoices('Una ragione sociale lunga', 'BRAND')) expect(code).toMatch(PARTY_CODE)
    for (const code of codeChoices('X'.repeat(40), 'BRAND')) expect(code).toMatch(PARTY_CODE)
  })
})

describe('what is made', () => {
  it('a brand is customer and brand; a shop and a rider a customer; the first person is their own admin', () => {
    expect(NEW_CUSTOMER_TYPES.map((type) => NEW_CUSTOMER_MAKES[type])).toEqual([
      { roles: ['CUSTOMER', 'BRAND'], kind: 'ORGANISATION' },
      { roles: ['CUSTOMER'], kind: 'ORGANISATION' },
      { roles: ['CUSTOMER'], kind: 'PERSON' },
    ])
    expect(partnerTemplateOf(FIRST_PERSON_ROLE)).toMatchObject({ kind: 'CUSTOMER', admin: true })
  })
  it('a login needs a name and an e-mail; a phone alone is a contact', () => {
    expect(loginProblems({ name: 'Paolo Prova', email: 'paolo@seed-moto.example.com' })).toEqual([])
    expect(loginProblems({ name: 'Paolo Prova' }).map((issue) => issue.path)).toEqual(['body/person/email'])
    expect(loginProblems(null).map((issue) => issue.path)).toEqual(['body/person/name', 'body/person/email'])
  })
})

describe('the language proposed', () => {
  it('is Italian where it is spoken, else English', () => {
    expect(['IT', 'SM', 'VA', 'DE', 'FR', null].map(languageOfCountry)).toEqual(['it', 'it', 'it', 'en', 'en', 'it'])
  })
})

describe('the link', () => {
  const ids = { tenantId: '0190f0e2-1640-7000-8000-000000000001', scopeId: '0190f0e2-1640-7000-8000-000000000002', userId: '0190f0e2-1640-7000-8000-000000000003' }
  it('of an invitation is a token of its own kind: a sign-in link never passes for it, nor the other way', () => {
    const invite = mintPortalToken('invite', ids)
    expect(invite.value.startsWith('pi1.')).toBe(true)
    expect(parsePortalToken('invite', invite.value)).toEqual(invite)
    expect(parsePortalToken('link', invite.value)).toBeNull()
    expect(parsePortalToken('session', invite.value)).toBeNull()
  })
  it('goes with a few words in the person’s language: on its own line, once, until when, not to pass on', () => {
    const base = { name: 'Paolo Prova', from: 'Sam Sales', factory: 'Seed Factory A', link: 'https://factory.example.com/p/welcome#token=x', expiresAt: new Date('2026-12-29T10:00:00Z') }
    expect(firstName('  Paolo   Prova ')).toBe('Paolo')
    const en = welcomeMessage({ ...base, locale: 'en' })
    expect(en.split('\n')[1]).toBe(base.link)
    expect(en).toContain('Hello Paolo, this is Sam from Seed Factory A.')
    expect(en).toContain('It works once, until 29 December.')
    const it = welcomeMessage({ ...base, locale: 'it' })
    expect(it).toContain('Funziona una volta sola, fino al 29 dicembre.')
    // What they come for is theirs: a supplier's or a workshop's person sends no orders, an accountant reads our books.
    expect(en).toContain('Here you send us orders, see your designs')
    expect(welcomeMessage({ ...base, locale: 'en', kind: 'SUPPLIER' })).toContain('Here you read our orders, tell us when the goods leave and write to us:')
    expect(welcomeMessage({ ...base, locale: 'it', kind: 'SUBCONTRACTOR' })).toContain('Qui leggete i nostri ordini, ci dite quando parte la merce e ci scrivete:')
    expect(welcomeMessage({ ...base, locale: 'en', kind: 'GUEST' })).toContain('Here you find our accounting files and write to us:')
    expect(welcomeMessage({ ...base, locale: 'en', kind: null })).toBe(en)
    expect(welcomeMessage({ ...base, locale: 'en', again: true })).toContain('you choose a new password')
    expect(welcomeMessage({ ...base, locale: 'en', again: true, signIn: true })).toContain('It works once, for 15 minutes.')
  })
})
