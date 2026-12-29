import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { brand, login, MOTO, PAOLO, VERA } from '../../sales/customers/logins/fixtures'
import { BARE, contextOf, designScreen, EMPTY_SETUP, FULL_SETUP, LOGINS, RUNNING } from '../overview/fixtures'
import { PAPER_FIELDS, type Read } from '../overview/model'
import { COMPANIES, DEVICES, NOW, PREFIX, PRINTERS, WORKERS } from '../shared/fixtures'
import { CARD_RIGHTS, cardsFor, companiesCard, connectionsCard, floorCard, loginsCard, outsideFilesRow, papersCard, peopleCard, type CardFacts, type CardModel, type CardRow } from './cards'

/** The six cards of Settings: every row says a fact that was read, and has a button only where this person can do something about it. */

const ok = <T,>(value: T): Read<T> => ({ state: 'ok', value })
const [first, second] = [COMPANIES[0]!, COMPANIES[1]!]
const FACTS: CardFacts = { companies: ok([first]), setup: ok(FULL_SETUP), more: ok({ ...BARE, bank: [{ companyId: first.id, name: 'Officina Demo', set: true, may: true }] }), devices: ok(DEVICES), printers: ok(PRINTERS), workers: ok(WORKERS), accounts: ok([]) }
const facts = (over: Partial<CardFacts>): CardFacts => ({ ...FACTS, ...over })
const owner = contextOf()
const only = (...rights: string[]) => contextOf((right) => rights.includes(right))
const row = (card: CardModel, id: string): CardRow | undefined => card.rows.find((entry) => entry.id === id)
const words = (entry: CardRow | undefined) => [entry?.state, entry?.detail.key, entry?.action?.label ?? null]
const goes = (entry: CardRow | undefined) => (entry?.action && 'href' in entry.action ? entry.action.href : entry?.action && 'act' in entry.action ? entry.action.act.kind : null)

describe('who sees which card', () => {
  it('a card only for who may change something on it; the owner all six, who only looks none', () => {
    const cards = Object.fromEntries(ROLE_TEMPLATES.filter((role) => role.audience === 'office').map((role) => [role.key, cardsFor((right) => (role.permissions as readonly string[]).includes(right))]))
    expect(cards['owner']).toEqual(['companies', 'logins', 'people', 'connections', 'papers', 'floor'])
    expect(cards['admin']).toEqual(['companies', 'logins', 'people', 'connections', 'papers', 'floor'])
    expect(cards['sales']).toEqual(['logins'])
    expect(cards['buyer']).toEqual(['logins'])
    expect(cards['floor_supervisor']).toEqual(['people', 'floor'])
    expect(cards['production_manager']).toContain('floor')
    for (const looker of ['read_only', 'company_doctor', 'designer']) expect(cards[looker], looker).toEqual([])
  })
})

describe('"Customers and suppliers may send files", under the logins', () => {
  const said = (over: Partial<NonNullable<(typeof RUNNING)['outsideFiles']>> | null, context = owner) => {
    const [entry] = outsideFilesRow(ok({ ...RUNNING, outsideFiles: over && { ...RUNNING.outsideFiles!, ...over } }), context)
    return entry && [...words(entry), entry.action && 'act' in entry.action ? entry.action.act : null]
  }

  it('is off until the Owner presses "Allow", with what it means; one press stops it again', () => {
    expect(said({})).toEqual(['plain', 'files.no', 'allow', { kind: 'outsideFiles', allowed: true }])
    expect(said({ allowed: true, since: NOW })).toEqual(['ok', 'files.yes', 'stop', { kind: 'outsideFiles', allowed: false }])
    // The two short sentences stand where the press is.
    for (const locale of ['en', 'it'] as const) expect(String((CATALOGUE[locale]['settings-page'] as unknown as Record<string, string>)['files.no']).split('. '), locale).toHaveLength(3)
  })

  it('without a virus scanner that works there is nothing to allow, and a yes from before waits', () => {
    expect(said({ scanner: 'SILENT' })).toEqual(['plain', 'files.noScanner', null, null])
    expect(said({ scanner: 'SILENT', allowed: true, since: NOW })).toEqual(['warn', 'files.waits', 'stop', { kind: 'outsideFiles', allowed: false }])
    // It answers, and its list of viruses is old.
    expect(said({ scanner: 'OLD' })).toEqual(['plain', 'files.oldList', null, null])
    expect(said({ scanner: 'OLD', allowed: true, since: NOW })).toEqual(['warn', 'files.waitsList', 'stop', { kind: 'outsideFiles', allowed: false }])
    // The same when the disk of the server is nearly full.
    expect(said({ room: false, allowed: true, since: NOW })).toEqual(['warn', 'files.noRoom', 'stop', { kind: 'outsideFiles', allowed: false }])
  })

  it('who is not the Owner reads it and has no button; who may not read it, and a practice machine, have no row', () => {
    expect(said({ may: false })).toEqual(['plain', 'files.noNotMine', null, null])
    expect(said({ may: false, allowed: true, since: NOW })).toEqual(['ok', 'files.yes', null, null])
    expect(said(null)).toBeUndefined()
  })

  it('its name leads to its history, once there is one and for who may open it', () => {
    const [none] = outsideFilesRow(ok(RUNNING), owner)
    const [some] = outsideFilesRow(ok({ ...RUNNING, outsideFiles: { ...RUNNING.outsideFiles!, allowed: true, since: NOW } }), owner)
    expect([none?.href, some?.href]).toEqual([undefined, `${PREFIX}/admin/audit?type=SecuritySettings&record=seed-factory`])
  })
})

describe('my companies', () => {
  it('one company: its address and number stand on the card; the bank account too, never its number', () => {
    const card = companiesCard(FACTS, owner)
    expect(card.count).toBeNull()
    expect(card.rows.map((entry) => entry.id)).toEqual([`company:${first.id}`, 'address', 'vat', 'bank'])
    expect(words(card.rows[0])).toEqual(['ok', 'companies.ready', null])
    expect(words(row(card, 'bank'))).toEqual(['ok', 'bank.set', 'change'])
    expect(companiesCard(facts({ companies: ok([{ ...first, vatNumber: null }]) }), owner).rows.find((entry) => entry.id === 'vat')?.detail.key).toBe('companies.vatNone')
  })

  it('what is missing is said in the row that lacks it, first: the address, then the site, then the numbers', () => {
    const bare = companiesCard(facts({ companies: ok([first, { ...second, address: null }]) }), owner)
    expect([bare.count?.params, words(bare.rows[0]), goes(bare.rows[0])]).toEqual([{ count: 2 }, ['warn', 'companies.noAddress', 'add'], `${PREFIX}/admin/companies/${second.id}?tab=legal`])
    expect(words(companiesCard(facts({ companies: ok([{ ...first, sites: [] }]) }), owner).rows[0])).toEqual(['warn', 'companies.noSite', 'add'])
    const numbers = (may: boolean) => ok({ ...EMPTY_SETUP, numbers: { companies: [{ ...EMPTY_SETUP.numbers!.companies[0]!, may }] } })
    const mine = companiesCard(facts({ setup: numbers(true) }), owner).rows[0]
    expect([words(mine), goes(mine)]).toEqual([['warn', 'companies.noNumbers', 'fillIn'], 'fill'])
    expect(words(companiesCard(facts({ setup: numbers(false) }), owner).rows[0])).toEqual(['warn', 'companies.noNumbersNotMine', null])
  })

  it('is not ready while its papers lack something: the same rule as "Get the factory ready", and the press opens the very field', () => {
    const lacking = (over: Partial<typeof first>, person = owner) => companiesCard(facts({ companies: ok([{ ...first, ...over }]) }), person).rows[0]
    const register = lacking({ reaNumber: null })
    expect([words(register), goes(register)]).toEqual([['warn', 'companies.lacks.register', 'add'], `${PREFIX}/admin/companies/${first.id}?tab=legal&field=reaNumber`])
    expect(words(lacking({ fiscalCode: null }))).toEqual(['warn', 'companies.lacks.fiscalCode', 'add'])
    const two = lacking({ fiscalCode: null, reaOffice: null })
    expect([words(two), two?.detail.params?.missing]).toEqual([['warn', 'companies.lacksMany', 'add'], 2])
    // Who may not change a company reads it, without the button.
    expect(words(lacking({ reaNumber: null }, only('companies.view')))).toEqual(['warn', 'companies.lacks.register', null])
    // Every word the rule can say stands in both languages.
    for (const locale of LOCALES) for (const field of PAPER_FIELDS) expect(CATALOGUE[locale]?.['settings-page']?.[`companies.lacks.${field}`] ?? '', `${locale} ${field}`).toContain('{country}')
  })

  it('"ready to take orders" is only said when the numbers were read', () => {
    expect(words(companiesCard(facts({ setup: ok({ ...FULL_SETUP, numbers: null }) }), owner).rows[0])).toEqual(['ok', 'companies.set', null])
  })

  it('no button to a page the person cannot open, and none for what they may not change', () => {
    const card = companiesCard(facts({ companies: ok([{ ...first, address: null }]) }), only('companies.view', 'companies.bank.manage'))
    expect([words(card.rows[0]), card.foot.add]).toEqual([['warn', 'companies.noAddress', null], null])
    // The account has its window on this page: no other page is needed for it.
    expect(row(card, 'bank')?.action).toEqual({ label: 'change', act: { kind: 'bank', companyId: first.id, name: 'Officina Demo' } })
  })

  it('a read that failed or runs says so; a hidden one draws nothing', () => {
    expect(companiesCard(facts({ companies: { state: 'failed', problem: 'x' } }), owner).rows.map((entry) => entry.detail.key)).toEqual(['failed'])
    expect(companiesCard(facts({ companies: { state: 'checking' } }), owner).rows[0]?.state).toBe('checking')
    expect(companiesCard(facts({ companies: { state: 'no-right', need: 'companies.view' } }), owner).rows).toEqual([])
  })
})

describe("customers' logins", () => {
  const card = (brands: (typeof LOGINS)['brands'], rules: 'there' | 'missing' | 'unknown' = 'there', context = { ...owner, now: new Date('2026-12-22T09:30:00.000Z') }) => loginsCard(ok({ ...LOGINS, brands }), rules, context)

  it('trouble first: who asks, whose link waits, where nobody can sign in, then who works; each with its own act', () => {
    const asking = brand('p9', 'Seed Vries', [VERA])
    const made = card([...LOGINS.brands, asking])
    expect(made.count?.params).toEqual({ done: 1, total: 4 })
    expect(made.rows.map((entry) => [words(entry), goes(entry)])).toEqual([
      [['warn', 'logins.asks', 'newLink'], 'login'],
      [['waits', 'logins.waits', 'newLink'], 'login'],
      [['bad', 'logins.nobody', 'invite'], 'login'],
    ])
    expect(card([LOGINS.brands[0]!]).rows[0]).toMatchObject({ state: 'ok', detail: { key: 'logins.in', params: { count: 2 } } })
  })

  it('a brand whose one person works is fine, also when another link waits', () => {
    expect(card([{ ...MOTO, people: [PAOLO, login({ id: 'x', displayName: 'Seed Person' })] }]).rows[0]?.state).toBe('ok')
  })

  it('missing rules stand first, with the button only for who may publish them; suppliers are no customers; no brand says how to begin', () => {
    expect(card(LOGINS.brands, 'missing').rows[0]).toMatchObject({ id: 'rules', state: 'bad', action: { label: 'read', main: true } })
    expect(card(LOGINS.brands, 'missing', only('partners.view', 'partners.invite')).rows[0]?.action).toBeUndefined()
    expect(card([{ ...LOGINS.brands[0]!, customer: false }]).rows[0]?.id).toBe('none')
  })

  it('who may not invite gets no button', () => {
    const locked = LOGINS.brands.map((entry) => ({ ...entry, may: { invite: false, manage: false, preview: false } }))
    expect(card(locked).rows.every((entry) => entry.action === undefined)).toBe(true)
  })
})

describe('my people', () => {
  it('the office, the floor, the roles; a worker without badge and PIN cannot sign in', () => {
    const card = peopleCard(facts({ more: ok(RUNNING) }), owner)
    expect(card.count?.params).toEqual({ count: 6 + WORKERS.filter((worker) => worker.status === 'ACTIVE').length })
    expect(card.rows.map(words)).toEqual([['ok', 'people.officeAll', null], ['warn', 'people.floorShut', 'look'], ['plain', 'people.rolesUsual', null]])
    expect(row(card, 'floor')?.detail.params).toMatchObject({ count: 1 })
    expect(words(peopleCard(facts({ more: ok({ ...RUNNING, office: { people: 6, thisWeek: 4, waiting: 1 } }) }), owner).rows[0])).toEqual(['waits', 'people.officeWaiting', 'look'])
  })

  it('the floor supervisor reads only the floor', () => {
    const card = peopleCard(facts({ more: ok({ ...RUNNING, office: null, roles: null }) }), only('workers.view', 'workers.manage'))
    expect(card.rows.map((entry) => entry.id)).toEqual(['floor'])
  })
})

describe('connections: never one that is not there', () => {
  const mail = (...states: Array<'WORKS' | 'TEST' | 'PAUSED' | 'STOPPED' | 'NONE'>) => facts({ companies: ok([first, second]), more: ok({ ...RUNNING, mail: states.map((state, index) => ({ companyId: String(index), name: `Seed ${index}`, state })) }) })

  it('mail works only when it leaves for every company', () => {
    expect(row(connectionsCard(mail('WORKS', 'WORKS'), owner), 'mail')).toMatchObject({ state: 'ok', title: { key: 'mail.works' } })
    expect(row(connectionsCard(mail('WORKS', 'NONE'), owner), 'mail')).toMatchObject({ state: 'warn', title: { key: 'mail.some' }, detail: { params: { good: 'Seed 0', none: 'Seed 1' } } })
    // Practice: the same words as on Connections (it works, and nothing leaves).
    expect(row(connectionsCard(mail('TEST', 'TEST'), owner), 'mail')).toMatchObject({ state: 'ok', title: { key: 'mail.works' }, detail: { key: 'mail.practice' } })
    expect(row(connectionsCard(mail('TEST', 'NONE'), owner), 'mail')).toMatchObject({ state: 'warn', title: { key: 'mail.some' }, detail: { params: { good: 'Seed 0', none: 'Seed 1' } } })
    expect(row(connectionsCard(mail('NONE', 'NONE'), owner), 'mail')).toMatchObject({ state: 'bad', title: { key: 'mail.none' } })
    // Connected, and no mail goes: never "not connected".
    expect(row(connectionsCard(mail('PAUSED', 'PAUSED'), owner), 'mail')).toMatchObject({ state: 'bad', title: { key: 'mail.paused' } })
    expect(row(connectionsCard(mail('STOPPED', 'STOPPED'), owner), 'mail')).toMatchObject({ state: 'bad', title: { key: 'mail.stopped' } })
  })

  it('a test or paused account is not a connection; the tax office shows only for a company in Italy', () => {
    const sdi = (mode: string, status: string) => facts({ accounts: ok([{ provider: 'SDI', companyId: first.id, mode, status }]) })
    expect(row(connectionsCard(sdi('LIVE', 'ACTIVE'), owner), 'tax')?.state).toBe('ok')
    expect(row(connectionsCard(sdi('LIVE', 'PAUSED'), owner), 'tax')).toMatchObject({ state: 'warn', title: { key: 'tax.none' } })
    expect(row(connectionsCard(sdi('FAKE', 'ACTIVE'), owner), 'tax')).toMatchObject({ state: 'warn', title: { key: 'tax.none' } })
    expect(row(connectionsCard(FACTS, owner), 'tax')).toMatchObject({ title: { key: 'tax.none' } })
    expect(row(connectionsCard(facts({ companies: ok([{ ...first, country: 'PK' }]) }), owner), 'tax')).toBeUndefined()
    expect(connectionsCard(FACTS, owner).count?.params).toEqual({ done: 0, total: 3 })
  })

  it('no button says "Connect": it opens the page that says how it is done', () => {
    for (const entry of connectionsCard(mail('NONE', 'NONE'), owner).rows) expect(entry.action?.label, entry.id).toBe('look')
  })
})

describe('papers and floor', () => {
  it('papers: plain is no fault; missing numbers are', () => {
    expect(papersCard(FACTS, owner).rows.map(words)).toEqual([['plain', 'papers.lookPlain', 'change'], ['ok', 'papers.numbersAll', 'look'], ['ok', 'papers.languagesBoth', 'change']])
    expect(words(row(papersCard(facts({ setup: ok(EMPTY_SETUP) }), owner), 'numbers'))).toEqual(['warn', 'papers.numbersOpen', 'fillIn'])
    expect(row(papersCard(facts({ more: ok(RUNNING) }), owner), 'languages')?.detail.params).toEqual({ office: 'English and Italian', floor: 'English, Italian, and Urdu' })
  })

  it('the floor: departments, tablets not seen for a day by name, prints that did not come out', () => {
    const card = floorCard(facts({ more: ok(RUNNING) }), owner)
    expect(words(row(card, 'departments'))).toEqual(['ok', 'floor.spanOn', 'change'])
    expect(goes(row(card, 'departments'))).toBe('points')
    expect(row(card, 'devices')?.state).toBe('warn')
    expect(floorCard(facts({ devices: ok([{ name: 'Seed bench', status: 'ACTIVE', lastSeenAt: null }]) }), owner).rows.find((entry) => entry.id === 'devices')?.detail).toEqual({ key: 'floor.silentOne', params: { name: 'Seed bench' } })
    expect(row(card, 'printer')).toMatchObject({ state: 'ok', detail: { key: 'floor.printLast', times: { at: NOW } } })
    expect(row(floorCard(facts({ more: ok({ ...RUNNING, prints: { lastAt: NOW, failed: 2 } }) }), owner), 'printer')).toMatchObject({ state: 'warn', action: { label: 'look' } })
    expect(words(row(floorCard(facts({ setup: ok({ ...FULL_SETUP, baskets: { sites: [{ siteId: 's', companyId: 'c', name: 'Seed plant', on: false, may: true }] } }) }), owner), 'departments'))).toEqual(['warn', 'floor.spanOff', 'change'])
    expect(words(row(floorCard(facts({ setup: ok(EMPTY_SETUP), devices: ok([]), printers: ok([]) }), owner), 'departments'))).toEqual(['warn', 'floor.departmentsAsk', 'change'])
  })
})

describe('the words', () => {
  it('every row a rule can make has its words, and no design case leaves a key or a placeholder on the screen', () => {
    const left = /\b(?:companies|bank|logins|people|connections|mail|tax|carrier|papers|floor|other|attention|ready|act|state|setting|place|words)\.[a-z][a-zA-Z]*\b/
    const View = designScreen.view as ComponentType<{ model: unknown }>
    for (const locale of LOCALES) {
      for (const item of designScreen.cases) {
        const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: item.model }))).replace(/href="[^"]*"/g, '')
        expect(html.match(left)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
        expect(html.match(/\{[a-z]+\}/)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
      }
    }
    expect(Object.keys(CATALOGUE.en['settings-page']!).length).toBeGreaterThan(120)
    expect(Object.values(CARD_RIGHTS).every((rights) => rights.length > 0)).toBe(true)
  })
})
