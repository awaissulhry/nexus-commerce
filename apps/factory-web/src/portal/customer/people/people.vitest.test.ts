import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { PORTAL_AREAS, portalNavFor } from '../../shell/nav/portal-nav'
import { designScreen as accountScreen } from '../account/fixtures'
import { fetchFactoryPeople } from './api'
import { designScreen } from './fixtures'
import { factoryRowsOf, lettersOf, roleToneOf, roleWordsOf, whatOf } from './model'
import { ChangePersonBody } from './view/ChangePersonWindow'

/**
 * owb-po4.3 — People › Your people (order workflow plan § 5 "Customer portal"; design `portalTeam`): the customer's own people from
 * today's team cards, each one's role and what it does; the factory's people for the brand only when the server's read answers;
 * Account keeps the profile, the e-mail settings, the addresses, the company data and the sessions, and its "Your team" card opens
 * Your people. Written, not run (Owner rule: checks at the end).
 */

const KEY = /\b(people|team|state|status|users|role|invite|roleDialog|raise|deactivate|receipt|held|stepUp|dialog|closed|nav|band)\.[a-zA-Z_-]+/
const inFrame = (locale: 'it' | 'en', page: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, page))
const drawPeople = (id: string, locale: 'it' | 'en' = 'en') => inFrame(locale, createElement(designScreen.view, { model: designScreen.cases.find((item) => item.id === id)!.model }))
const drawAccount = (id: string, locale: 'it' | 'en' = 'en') => inFrame(locale, createElement(accountScreen.view, { model: accountScreen.cases.find((item) => item.id === id)!.model }))

describe('owb-po4.3 — Your people', () => {
  it('has its own route and its own row in the menu (People, for every customer person who reads colleagues)', () => {
    expect(existsSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/(portal)/p/[party]/people/page.tsx'))).toBe(true)
    expect(PORTAL_AREAS.find((area) => area.id === 'people')).toMatchObject({ label: 'nav.people', href: '/people', permission: 'portal.colleagues.view', kinds: ['CUSTOMER'], built: true })
    expect(portalNavFor({ can: (permission) => permission !== 'portal.colleagues.view', kinds: ['CUSTOMER'] }).areas.map((area) => area.id)).not.toContain('people')
    for (const kind of ['SUPPLIER', 'SUBCONTRACTOR', 'GUEST'] as const) expect(portalNavFor({ can: () => true, kinds: [kind] }).areas.map((area) => area.id), kind).not.toContain('people')
  })

  // owr-s1-7 step 7.3 (R5 P17; design `portalTeam`, look row r34): the wide colleagues table moved to the design's table + the Change window.
  it('draws the design: People of your company + count — avatar · Person · Role chip · What this person does · Change (the admin)', () => {
    const html = drawPeople('admin')
    expect(html).toContain('People of your company')
    expect(html).toContain('<table class="fw-ppeople-table">')
    for (const head of ['>Person<', '>Role<', '>What this person does<']) expect(html, head).toContain(head)
    // the role chip in its group tone; what the role does (the design's words); an admin's own role
    expect(html).toMatch(/class="fw-ppeople-role fw-ppeople-t-emerald">Buyer</)
    expect(html).toContain('Orders, sees prices')
    expect(html).toMatch(/class="fw-ppeople-role fw-ppeople-t-cyan">Admin</)
    expect(html).toContain('Everything, manages the people')
    // owr-s1-11 (look r34; portal.js:148 `portalTeam`): the name alone — no "You" / "Invited" / "Paused" pill (the Change window says it),
    // no "n of m places taken" line under the table: the design shows neither
    expect(html).not.toMatch(/fw-ppeople-name">[^<]*<\/span><span class="nds-pill/)
    expect(html).not.toContain('>Invited<')
    expect(html).not.toContain('>Paused<')
    expect(html).not.toContain('fw-ppeople-seats')
    expect(html).not.toMatch(/places taken|seats? taken/i)
    // Change: in the table, named for the person. owr-s1-17 (look r34; prototype portal.js:148 `.ocards`: no Change on a phone card): the
    // phone card itself is the button that opens Change (named for the person) — one bordered card per person, the name bold, no link
    expect(html).toContain('aria-label="Change Luca Bianchi"')
    expect(html.match(/>Change</g)?.length).toBe(5)
    expect(html).toContain('class="fw-ppeople-cards"')
    expect(html).toMatch(/<button type="button" class="fw-ppeople-card is-bordered is-go" aria-label="Change Luca Bianchi"><span class="fw-cpp-face is-44 /)
    expect(html).toContain('<span class="fw-ppeople-card-name">Luca Bianchi</span>')
    // the wide columns are in the Change window now: no e-mail, no last sign-in, no ⋯ in the table
    expect(html).not.toContain('luca@brand-alpha.example')
    expect(html).not.toContain('aria-label="Row actions')
    // the factory's people as cards + count, the lock line; the tinted wall note
    expect(html).toContain('Factory people for your brand')
    expect(html).toContain('Sam Esempio')
    expect(html).toContain('Sales for your brand')
    expect(html).toContain('The factory owner decides who works for your brand. You pick from these people for a group or for an order.')
    expect(html).toContain('Nobody of another customer sees them.')
    const it_ = drawPeople('admin', 'it')
    expect(it_).toContain('Le persone della vostra azienda')
    expect(it_).toContain('Le persone della fabbrica per il vostro marchio')
    expect(it_).toContain('Vendite per il vostro marchio')
    expect(it_).toContain('Modificate')
    expect(it_).not.toContain('Factory people for your brand')
  })

  it('a colleague (not the admin): no Change, "Your admin is …"; the band says "Invite a person" with its plus', () => {
    const html = drawPeople('colleague')
    expect(html).not.toContain('aria-label="Change ')
    expect(html).toContain('Your admin is Anna Esempio')
    expect(drawPeople('admin')).toContain('Invite a person')
    expect(drawPeople('admin', 'it')).toContain('Invitate una persona')
    // owr-s1-11 (look r34): the design's big band button; on a phone in the band under the title, never the bottom bar
    expect(readFileSync(new URL('./PeoplePage.tsx', import.meta.url), 'utf8')).toContain("heldReason: people.inviteHeld, size: 'lg', phone: 'band' }")
  })

  it('the Change window holds what the wide table showed and every act of the old ⋯, each held with why (never hidden)', () => {
    const pageOf = (id: string) => {
      const built = designScreen.cases.find((item) => item.id === id)!.model('en')
      if (built.page.kind !== 'people') throw new Error('not the people page')
      return built.page.model
    }
    const body = (id: string, locale: 'en' | 'it' = 'en') => {
      const model = pageOf(id)
      const row = model.colleagues.rows.find((one) => one.id === model.change)!
      return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['portal', 'portal-account']) }, createElement(ChangePersonBody, { row, colleagues: model.colleagues })))
    }
    const luca = body('change')
    expect(luca).toContain('luca@brand-alpha.example')
    expect(luca).toContain('Kit 2027')
    for (const act of ['Change role', 'Send the invitation again', 'Withdraw the invitation', 'Pause access', 'Give access back', 'Add to a project', 'Deactivate']) expect(luca, act).toContain(act)
    // an active colleague: the invitation acts are held, with why
    expect(luca).toContain('Only for a colleague whose invitation is still open.')
    expect(luca.match(/aria-disabled="true"/g)?.length).toBeGreaterThanOrEqual(2)
    const sara = body('change-invited')
    // The same words whether the address is free or held by somebody else (the brand wall): nobody learns which.
    expect(sara).toContain('Waiting for an answer')
    expect(sara).not.toContain('Invited')
    // yourself: every act held
    const me = body('change-yourself')
    expect(me.match(/aria-disabled="true"/g)?.length).toBe(7)
    expect(me).toContain('You cannot change your own access')
    // an act closes the window and opens today's pop-up (the same handlers as the old row ⋯)
    const view = readFileSync(new URL('./view/PeopleView.tsx', import.meta.url), 'utf8')
    expect(view).toMatch(/actions\?\.onCloseChange\?\.\(\)\s*runAct\(act, row, actions\?\.colleagues\)/)
    expect(view).toContain("if (act === 'role') colleagues?.onChangeRole?.(row)")
  })

  it('the shared colleagues list stays for the supplier’s profile (untouched); Your people no longer draws it', () => {
    expect(readFileSync(new URL('../../supplier/profile/view/ProfileView.tsx', import.meta.url), 'utf8')).toContain('ColleaguesSection')
    expect(readFileSync(new URL('./view/PeopleView.tsx', import.meta.url), 'utf8')).not.toContain('<ColleaguesSection')
  })

  it('no factory card without the read (not built yet, or it failed); a read that answered with nobody says so', () => {
    expect(drawPeople('factory-not-read')).not.toContain('Factory people for your brand')
    const none = drawPeople('factory-none')
    expect(none).toContain('Factory people for your brand')
    expect(none).toContain('The factory gave nobody to your brand yet.')
  })

  it('every case draws in Italian and English with no raw key and made-up data only', () => {
    expect(designScreen.cases.length).toBeGreaterThanOrEqual(20)
    for (const locale of ['it', 'en'] as const) {
      for (const entry of designScreen.cases) {
        const html = drawPeople(entry.id, locale)
        expect(html, `${entry.id} (${locale})`).not.toMatch(KEY)
        expect(html, `${entry.id} (${locale})`).toContain('main-content')
        expect(html).not.toMatch(/@(?!example\b)[a-z0-9-]+\.(com|it|eu)\b/)
      }
    }
  })

  it('the factory people read: its own address and schema — a name, role words and a picture only (no phone, e-mail or team kept)', async () => {
    const calls: string[] = []
    const api = {
      get: async (path: string, options: { schema: { parse: (value: unknown) => unknown } }) => {
        calls.push(path)
        return options.schema.parse({
          people: [{ id: 'p1', name: 'Sam Esempio', role: { en: 'Sales for your brand', it: 'Vendite per il vostro marchio' }, picture: { kind: 'SOMETHING', icon: null, colour: 'blue' }, phone: '+39 000 000', email: 'sam@factory.example', team: 'Cutting A' }],
        })
      },
    } as unknown as ApiClient
    const answer = await fetchFactoryPeople(api)
    expect(calls).toEqual(['/portal/factory-people'])
    expect(JSON.stringify(answer)).not.toMatch(/phone|email|team|Cutting/)
    // An unknown picture kind falls back to letters, never a hole.
    expect(factoryRowsOf(answer, 'en')).toEqual([{ id: 'p1', name: 'Sam Esempio', role: 'Sales for your brand', picture: { kind: 'LETTERS', icon: null, colour: 'blue', letters: null } }])
    expect(factoryRowsOf(answer, 'it')![0]!.role).toBe('Vendite per il vostro marchio')
    expect(factoryRowsOf({ people: [{ id: 'p2', name: 'Dina', role: { en: 'Designer', it: 'Designer' } }] }, 'en')![0]!.picture).toEqual({ kind: 'LETTERS', icon: null, colour: null, letters: null })
    expect(factoryRowsOf(null, 'en')).toBeNull()
  })

  it('the words: every Your people key in both languages, the portal’s "voi" in Italian', () => {
    const keys = ['people.title', 'people.ours', 'people.factory.title', 'people.factory.none', 'people.factory.lock', 'people.wall', 'people.closed', 'people.moved', 'people.open', 'people.invite', 'people.change', 'people.changeOf', 'people.close', 'people.acts', 'people.whatAdmin', 'people.col.person', 'people.col.role', 'people.col.what', 'people.what.customer-buyer', 'people.what.customer-designer', 'people.what.customer-finance', 'people.what.customer-quality', 'people.what.customer-production', 'people.what.customer-viewer', 'people.what.customer-admin']
    for (const locale of ['it', 'en'] as const) expect(keys.filter((key) => !(key in (CATALOGUE[locale]['portal-account'] ?? {}))), locale).toEqual([])
    expect(CATALOGUE.it['portal-account']?.['people.title']).toBe('Le vostre persone')
    expect(CATALOGUE.it.portal?.['nav.people']).toBe('Persone')
  })
})

describe('owr-s1-7 — the table’s pure parts', () => {
  it('the role chip: its tone, "Buyer · Admin" for an admin on another role; what the person does; letters', () => {
    expect(roleToneOf('customer-buyer')).toBe('emerald')
    expect(roleToneOf('customer-designer')).toBe('pink')
    expect(roleToneOf('customer-finance')).toBe('blue')
    expect(roleToneOf(null)).toBe('slate')
    const names: Readonly<Record<string, string>> = { 'customer-buyer': 'Buyer', 'customer-admin': 'Admin' }
    const name = (key: string) => names[key] ?? key
    expect(roleWordsOf({ roleKey: 'customer-buyer', roleName: null, admin: true }, name, 'Admin', 'No role yet')).toBe('Buyer · Admin')
    expect(roleWordsOf({ roleKey: 'customer-admin', roleName: null, admin: true }, name, 'Admin', 'No role yet')).toBe('Admin')
    expect(roleWordsOf({ roleKey: null, roleName: 'Custom role', admin: false }, name, 'Admin', 'No role yet')).toBe('Custom role')
    // owr-gh-c-visual-p3 (V13-P25): no role at all says so in words, never a chip with "—".
    expect(roleWordsOf({ roleKey: null, roleName: null, admin: false }, name, 'Admin', 'No role yet')).toBe('No role yet')
    expect(whatOf({ roleKey: 'customer-buyer', admin: true })).toEqual({ key: 'people.what.customer-buyer', admin: true })
    expect(whatOf({ roleKey: 'customer-admin', admin: true })).toEqual({ key: 'people.what.customer-admin', admin: false })
    expect(whatOf({ roleKey: 'supplier-orders', admin: false })).toBeNull()
    expect(lettersOf('Bianca Brand')).toBe('BB')
    expect(lettersOf('dario')).toBe('D')
  })
})

describe('owb-po4.3 — Account keeps the profile, the e-mails, the addresses, the company data, the sessions; its team card opens Your people', () => {
  it('the "Your team" card points to Your people (the list itself is not on Account any more)', () => {
    const html = drawAccount('admin')
    expect(html).toContain('Your colleagues, their roles and invitations are on Your people.')
    expect(html).toMatch(/<a[^>]*href="\/p\/BRAND-ALPHA\/people"[^>]*>Open Your people<\/a>/)
    expect(html).not.toContain('What this person does')
    expect(html).not.toContain('Luca Bianchi')
    // Account keeps its own cards.
    expect(html).toContain('Delivery addresses')
    expect(html).toContain('My profile')
  })

  it('no link while Your people is not built — the words only (never a door to nowhere)', () => {
    const html = drawAccount('people-not-built')
    expect(html).toContain('Your colleagues, their roles and invitations are on Your people.')
    expect(html).not.toContain('Open Your people')
  })
})
