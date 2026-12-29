import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { waLink } from '../../../../lib/whatsapp'
import { actsFor } from '../../../../shell/palette/find-list'
import { designScreen, DRAFT, GIVE, READY } from './fixtures'
import { asksCode, blankDraft, bodyOf, draftProblems, givesLogin, languageFor, LOGIN_ROLES, linkOf, loginStop, mailWords, messageOf, missingOf, pressProblem } from './model'

// The windows draw in the page's body: here in place, so their words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** "New brand": what is asked, what is sent, what the window says; every design case in both languages. */

const draw = (id: string, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) } as never, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((item) => item.id === id)!.model })))

describe('what is asked', () => {
  it('a name is enough for the brand; a login needs a name and an e-mail, the rules, and the right', () => {
    expect(draftProblems({ ...blankDraft(), name: 'Seed Moto' }, null, READY)).toEqual({})
    expect(givesLogin({ ...blankDraft(), name: 'Seed Moto' }, READY)).toBe(false)
    expect(givesLogin(DRAFT, READY)).toBe(true)
    expect(givesLogin({ ...DRAFT, login: false }, READY)).toBe(false)
    expect(loginStop({ ...READY, rulesPublished: false })).toBe('rules')
    expect(loginStop({ ...READY, mayInvite: false })).toBe('right')
    expect(givesLogin(DRAFT, { ...READY, rulesPublished: false })).toBe(false)
  })
  it('one code at most: only for a login, and only when the last one is old', () => {
    const now = Date.parse('2026-12-22T10:00:00Z')
    expect(asksCode(DRAFT, READY, now)).toBe(true)
    expect(asksCode(DRAFT, { ...READY, codeUntil: '2026-12-22T10:04:00Z' }, now)).toBe(false)
    expect(asksCode(DRAFT, { ...READY, codeUntil: '2026-12-22T10:00:05Z' }, now)).toBe(true)
    expect(asksCode({ ...DRAFT, login: false }, READY, now)).toBe(false)
  })
  it('an address that is a login already stops the login, never the brand without one', () => {
    const look = { parties: [], address: 'OTHER_CUSTOMER' as const }
    expect(draftProblems(DRAFT, look, READY)['person.email']).toEqual({ key: 'problem.taken' })
    expect(draftProblems({ ...DRAFT, login: false }, look, READY)).toEqual({})
  })
  it('names the first thing that is missing, the code last', () => {
    const missing = (draft: typeof DRAFT, code = '', look: Parameters<typeof missingOf>[1] = null, ready = READY) => missingOf(draft, look, ready, asksCode(draft, ready), code)
    expect(missing(blankDraft())).toBe('missing.name.BRAND')
    expect(missing({ ...blankDraft(), type: 'RIDER' })).toBe('missing.name.RIDER')
    expect(missing({ ...DRAFT, person: { ...DRAFT.person, name: '' } })).toBe('missing.personName')
    expect(missing({ ...DRAFT, person: { ...DRAFT.person, email: 'paolo@' } })).toBe('missing.email')
    expect(missing(DRAFT, '481926', { parties: [], address: 'OTHER_CUSTOMER' })).toBe('missing.taken')
    expect(missing({ ...DRAFT, person: { ...DRAFT.person, phone: '12' } })).toBe('missing.phone')
    expect(missing({ ...DRAFT, address: { ...DRAFT.address, city: 'Milano' } })).toBe('missing.fold')
    expect(missing(DRAFT, '4819')).toBe('missing.code')
    expect(missing(DRAFT, '481926')).toBeNull()
    // The brand alone needs its name only.
    expect(missing({ ...blankDraft(), name: 'Seed Moto' })).toBeNull()
    expect(missing({ ...DRAFT, login: false })).toBeNull()
  })
  it('the language of the person follows the country', () => {
    expect([languageFor('IT'), languageFor('SM'), languageFor('DE')]).toEqual(['it', 'it', 'en'])
  })
})

describe('what is sent', () => {
  it('only what was typed; the login with its role; one rider orders for themselves', () => {
    expect(bodyOf(DRAFT, READY, 1)).toEqual({ type: 'BRAND', name: 'Seed Moto', country: 'IT', person: { name: 'Paolo Prova', email: 'paolo@seed-moto.example.com', phone: '+39 333 555 0100', language: 'it' }, login: { roleKey: 'customer-admin' } })
    expect(bodyOf({ ...blankDraft(), name: ' Seed Moto ' }, READY, 1)).toEqual({ type: 'BRAND', name: 'Seed Moto', country: 'IT' })
    expect(bodyOf({ ...blankDraft(), name: 'Seed Moto' }, READY, 2)).toHaveProperty('companyId', null)
    expect(bodyOf({ ...DRAFT, type: 'RIDER', name: 'Rita Esempio', person: { ...DRAFT.person, name: '' } }, READY, 1).person?.name).toBe('Rita Esempio')
  })
  it('the first role is the admin; every other role of the customer portal can be picked', () => {
    expect(LOGIN_ROLES[0]).toBe('customer-admin')
    expect(new Set(LOGIN_ROLES).size).toBe(LOGIN_ROLES.length)
    expect(LOGIN_ROLES).toContain('customer-buyer')
  })
  it('a refusal stands at its field, in this app’s words', () => {
    const refused = (kind: string, status: number, path: string) => new ApiError(kind as never, status, 'x', 'words of the server', null, [{ path, message: 'x' }])
    expect(pressProblem(refused('conflict', 409, 'email'))).toEqual({ field: 'person.email', key: 'problem.taken' })
    expect(pressProblem(refused('invalid', 400, 'body/person/phone'))).toEqual({ field: 'person.phone', key: 'problem.phone' })
    expect(pressProblem(new Error('x'))).toEqual({ field: null, key: 'problem.unavailable' })
    // A lost answer may come after the brand was made: the words never say that nothing was.
    expect(createTranslator('en', CATALOGUE.en['new-brand'] ?? {})('problem.unavailable')).toBe('No answer came: we do not know if it was made. Press again without changing anything: it is never made twice.')
  })
})

describe('the link', () => {
  it('is what the answer held, once; the message is in the person’s language and opens WhatsApp with their number', () => {
    const made = { party: { id: 'p1', code: 'SEED-MOTO', name: 'Seed Moto', version: 1 }, login: { userId: 'u1', displayName: 'Paolo Prova', email: DRAFT.person.email, expiresAt: GIVE.expiresAt, version: 1, delivery: 'link' as const, link: GIVE.link! } }
    expect(linkOf(made, DRAFT)).toEqual(GIVE)
    expect(linkOf({ ...made, login: null }, DRAFT)).toBeNull()
    const words = messageOf(GIVE, 'Sam Sales', 'Seed Factory A')
    expect(words).toContain('Buongiorno Paolo, sono Sam di Seed Factory A.')
    expect(waLink(GIVE.phone, words)).toMatch(/^https:\/\/wa\.me\/393335550100\?text=Buongiorno%20Paolo/)
    expect(messageOf({ ...GIVE, link: null }, 'Sam', 'A')).toBe('')
    expect([mailWords('link'), mailWords('sent'), mailWords('not_sent')]).toEqual(['mailOff', 'mailSent', 'mailFailed'])
  })
})

describe('the window', () => {
  it('draws every case in both languages, without a missing word', () => {
    for (const locale of LOCALES) for (const item of designScreen.cases) expect(draw(item.id, locale), `${locale} ${item.id}`).not.toMatch(/new-brand\.|problem\.|\{name\}|\{brand\}/)
  })
  it('says who gets what before the press, and what is missing with the button that solves it', () => {
    const filled = draw('filled')
    expect(filled).toContain('Give Paolo a login')
    expect(filled).toContain('Paolo sees only Seed Moto, with its prices, and can add colleagues.')
    expect(filled).toContain('Paolo gets nothing before you send the link.')
    expect(filled).toContain('Make brand and login')
    expect(draw('fresh-code')).toContain('Paolo gets the link by e-mail now. You get it too.')
    expect(draw('fresh-code')).not.toContain('From the authenticator app')
    expect(draw('rules-ask')).toContain('Ask Otto Owner')
    expect(draw('rules-ask')).toContain('Make the brand')
    expect(draw('rules-publish')).toContain('Read and publish…')
    expect(draw('rules-publish')).toContain('write=PORTAL_TERMS')
    // Said before anything is typed.
    for (const id of ['rules-ask', 'rules-publish']) expect(draw(id).indexOf('the portal rules are not published'), id).toBeLessThan(draw(id).indexOf('Name of the brand'))
    expect(draw('rules-asked')).toContain('Otto Owner has a task now.')
    expect(draw('rules-asked')).not.toContain('Ask Otto Owner')
    expect(draw('known')).toContain('Volta Riders is here already')
    expect(filled).not.toContain('Type your code')
    expect(filled.match(/Your code/g)).toHaveLength(1)
    expect(draw('rider')).toMatch(/role="status"[^>]*>Type your code</)
    expect(draw('rider', 'it')).toContain('Scrivi il tuo codice')
    expect(draw('blank')).toContain('Type the name of the brand')
    expect(draw('known')).toContain('Type another e-mail: this one is a login already')
    expect(draw('known')).toContain('This address signs in for another customer')
  })
  it('the address may wait, and the window says until when: before the first order is confirmed', () => {
    const first = designScreen.cases[0]!.id
    expect(draw(first)).toContain('later is fine. You need the address before you confirm the first order, and the tax details before their first invoice')
    expect(draw(first, 'it')).toContain('L’indirizzo serve prima di confermare il primo ordine, i dati fiscali prima della prima fattura')
  })

  it('gives the link once: WhatsApp, copy, stop; a repeated press says it was shown', () => {
    const link = draw('link')
    for (const words of ['Seed Moto is ready', 'Send by WhatsApp', 'Copy the link', 'Stop the link', 'Works for 7 days, until 29/12/2026.', 'Works one time, for Paolo only.', 'You hear it when Paolo comes in.']) expect(link).toContain(words)
    expect(draw('link-gone')).toContain('The link was shown one time only.')
    expect(draw('link-gone')).not.toContain('Send by WhatsApp')
  })
})

describe('the doors', () => {
  it('the search starts it for a person who may make customers, and for nobody else', () => {
    const offered = (...rights: string[]) => actsFor((permission) => rights.includes(permission)).some((act) => act.id === 'newBrand')
    expect(offered('parties.view', 'parties.manage')).toBe(true)
    expect(offered('parties.view')).toBe(false)
    expect(offered('parties.manage')).toBe(false)
  })
})
