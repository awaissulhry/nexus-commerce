import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { COMPANIES, PREFIX, SITES } from '../shared/fixtures'
import { failed, loaded, loading } from '../shared/model'
import type { CompanyWithSites } from '../shared/api'
import { designScreen as sitesScreen } from '../sites/fixtures'
import * as model from './model'
import { CompaniesView } from './view/CompaniesView'

// A window is drawn where it stands, so its fields can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** The window "New site": a site stands in its company's country until somebody says another one; nothing is Italian by itself. */

const demo = COMPANIES[0]!
/** A company of Pakistan that was made with the clock of Rome, as they were before a company took the clock of its country. */
const FAR: CompanyWithSites = { ...demo, id: '0190f0e2-7777-7000-8000-000000000001', code: 'FAR', legalName: 'Seed Leather Works (Pvt) Ltd', country: 'PK', address: { line1: '1 Seed Road', postalCode: '51310', city: 'Seedpur', country: 'PK' }, timezone: 'Europe/Rome', sites: [] }
const typed = { name: 'Plant', code: 'P1', line1: '2 Seed Road', postalCode: '51310', city: 'Seedpur' }

describe('a new site stands where its company does', () => {
  it('starts with the country of the company and the clock of that country, and is stored there', () => {
    const draft = model.blankSite(FAR)
    expect(draft).toMatchObject({ companyId: FAR.id, country: 'PK', timezone: 'Asia/Karachi' })
    expect(model.siteAddress({ ...draft, ...typed })).toEqual({ line1: '2 Seed Road', postalCode: '51310', city: 'Seedpur', province: null, country: 'PK' })
    expect(model.blankSite(demo)).toMatchObject({ country: 'IT', timezone: 'Europe/Rome' })
    // The country of the registered office counts before the one the company was made with.
    expect(model.blankSite({ ...FAR, address: { ...FAR.address!, country: 'AE' } })).toMatchObject({ country: 'AE', timezone: 'Asia/Dubai' })
  })

  it('starts at the address of the company, says so, and follows another company; what somebody typed stays', () => {
    const draft = model.blankSite(FAR)
    expect(model.siteAddress(draft)).toEqual({ line1: '1 Seed Road', postalCode: '51310', city: FAR.address!.city, province: null, country: 'PK' })
    expect(model.standsAtCompany(draft, FAR)).toBe(true)
    // Another company: its address, not the one of the company before.
    const moved = model.siteAtCompany(draft, demo, FAR)
    expect([moved.companyId, moved.line1, model.standsAtCompany(moved, demo)]).toEqual([demo.id, demo.address!.line1, true])
    const own = { ...draft, line1: '2 Seed Road' }
    expect([model.standsAtCompany(own, FAR), model.siteAtCompany(own, demo, FAR).line1]).toEqual([false, '2 Seed Road'])
    // In another country it cannot stand there; a company without an address gives none.
    const abroad = model.siteInCountry(draft, 'DE', FAR)
    expect(model.siteAddress(abroad)).toBeNull()
    // One slip in the list of countries costs nothing.
    expect(model.standsAtCompany(model.siteInCountry(abroad, 'PK', FAR), FAR)).toBe(true)
    expect(model.siteInCountry({ ...abroad, line1: 'Seedweg 2' }, 'PK', FAR).line1).toBe('Seedweg 2')
    expect(model.siteAddress(model.siteAtCompany(draft, { ...demo, address: null }, FAR))).toBeNull()
    expect(model.siteAddress(model.blankSite({ ...FAR, address: null }))).toBeNull()
  })

  it('a link that names the address leads to the first part of it that is empty', () => {
    const company = { address: { line1: 'Via Seed 1', postalCode: '40100', city: '', country: 'IT' }, reaOffice: '' }
    expect(model.fieldToType(company, 'address')).toBe('city')
    expect(model.fieldToType({ ...company, address: null }, 'address')).toBe('address')
    expect(model.fieldToType({ ...company, address: { ...company.address, city: 'Seedpur', postalCode: '' } }, 'address')).toBe('postalCode')
    expect(model.fieldToType(company, 'reaNumber')).toBe('reaOffice')
    expect(model.fieldToType({ ...company, reaOffice: 'BO' }, 'reaNumber')).toBe('reaNumber')
    expect(model.fieldToType(company, 'vatNumber')).toBe('vatNumber')
  })

  it('is also the address of a company that has none, in its own country; a company with an address keeps it', () => {
    const bare = { ...FAR, address: null }
    const draft = { ...model.blankSite(bare), ...typed }
    expect(draft.companyToo).toBe(true)
    expect(model.asksCompanyToo(draft, bare)).toBe(true)
    expect(model.asksCompanyToo({ ...draft, line1: '', postalCode: '', city: '' }, bare)).toBe(false)
    expect(model.asksCompanyToo({ ...draft, country: 'IT' }, bare)).toBe(false)
    expect(model.asksCompanyToo(draft, FAR)).toBe(false)
  })

  it('has a short code ready that no site has', () => {
    expect([model.readySiteCode([]), model.readySiteCode(['S1', 's2', 'DN1'])]).toEqual(['S1', 'S3'])
  })

  it('takes another country, and the clock follows; a country with several clocks asks for one', () => {
    const draft = { ...model.blankSite(FAR), ...typed }
    const inItaly = model.siteInCountry(draft, 'IT', FAR)
    expect(inItaly).toMatchObject({ ...typed, country: 'IT', timezone: 'Europe/Rome' })
    expect(model.siteAddress(inItaly)?.country).toBe('IT')
    const wide = model.siteInCountry(draft, 'US', FAR)
    expect(wide.timezone).toBe('')
    expect(model.newSiteProblems(wide, [], FAR)).toEqual({ timezone: 'form.required' })
    expect(model.newSiteProblems({ ...wide, timezone: 'America/New_York' }, [], FAR)).toEqual({})
    // A clock that somebody picked stays while it is one of the country's.
    expect(model.siteInCountry({ ...wide, timezone: 'America/Denver' }, 'US', FAR).timezone).toBe('America/Denver')
  })

  it('takes the country and the clock of the other company when the company is changed; what was typed stays', () => {
    expect(model.siteAtCompany({ ...model.blankSite(demo), ...typed }, FAR)).toMatchObject({ ...typed, companyId: FAR.id, country: 'PK', timezone: 'Asia/Karachi' })
  })

  it('the second line of the company’s address comes with it, and goes with it', () => {
    const office = { line1: 'Via Seed 7', line2: 'Scala B', postalCode: '40100', city: 'Seedpur', province: 'BO', country: 'IT' }
    const alone: CompanyWithSites = { ...demo, address: office }
    const first = model.blankSite(alone)
    expect(model.siteAddress(first)).toEqual(office)
    expect(model.siteAtCompany(first, FAR, alone)).toMatchObject({ line1: '1 Seed Road', line2: '', country: 'PK' })
    expect(model.siteInCountry(first, 'PK', alone)).toMatchObject({ line1: '', line2: '', city: '', country: 'PK' })
    // Another stair is another place: somebody typed it.
    expect(model.standsAtCompany({ ...first, line2: 'Scala C' }, alone)).toBe(false)
  })

  it('a postal code is asked in Italy only: some countries have none', () => {
    const draft = { line1: '9 Seed Road', line2: '', postalCode: '', city: 'Seedpur', province: '', country: 'AE' }
    expect(model.addressProblems(draft)).toEqual({})
    expect(model.addressProblems({ ...draft, country: 'IT' })).toEqual({ postalCode: 'form.required' })
    // One of four digits stops the electronic invoice weeks later: it is said here.
    expect(['0000', '2010A', ' 20121 '].map((postalCode) => model.addressProblems({ ...draft, postalCode, country: 'IT' }).postalCode)).toEqual(['form.cap', 'form.cap', undefined])
    expect(model.addressProblems({ ...draft, postalCode: '0000' })).toEqual({})
  })

  it('never drops a country that was chosen: another one than the company’s asks for the address that keeps it', () => {
    const bare = { ...model.blankSite(FAR), name: 'Plant', code: 'P1' }
    expect(model.newSiteProblems(bare, [], FAR)).toEqual({})
    expect(Object.keys(model.newSiteProblems(model.siteInCountry(bare, 'IT', FAR), [], FAR)).sort()).toEqual(['city', 'line1', 'postalCode'])
  })
})

describe('the window opened by its address', () => {
  const draw = (companies: model.CompaniesViewModel['companies'], locale: (typeof LOCALES)[number] = 'en') =>
    renderToStaticMarkup(
      createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin', 'lists', 'ds-words', 'parties']) }, createElement(CompaniesView, { model: { prefix: PREFIX, companies, asOf: null, can: { manageCompanies: true, viewSites: true, manageSites: true }, currentCompanyId: null, query: '', showArchived: false, collapsed: [], pages: 1, dialog: 'new-site', dialogCompanyId: FAR.id } } as never)),
    )

  it('waits for the companies: nothing is filled in before their country is known', () => {
    expect(model.dialogToShow('new-site', loading())).toBeNull()
    expect(model.dialogToShow('new-site', loaded([FAR]))).toBe('new-site')
    expect(draw(loading())).not.toContain('<select')
  })

  it('shows the country, and it can be changed', () => {
    for (const locale of LOCALES) {
      const html = draw(loaded([FAR, demo]), locale)
      expect(html, locale).toMatch(/<option value="PK" selected="">/)
      expect(html, locale).toMatch(/<option value="Asia\/Karachi" selected="">/)
    }
  })
})

const sitePage = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
  const View = sitesScreen.view as unknown as ComponentType<{ model: unknown }>
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin', 'lists', 'records', 'ds-words', 'parties']) }, createElement(View, { model: sitesScreen.cases.find((item) => item.id === id)!.model })))
}

describe('the address of a site on its page', () => {
  it('stands in one line with its press; a place without one says what waits for it, an office only that it has none', () => {
    expect(sitePage('structure')).toMatch(/Via Esempio 11, 00000 Demoville MI<\/span><\/span><button[^>]*>Change…/)
    expect(sitePage('structure-empty')).toMatch(/No order to a supplier can go without it\..*Write the address…/)
    expect(sitePage('structure-empty', 'it')).toMatch(/nessun ordine a un fornitore può partire\..*Scrivi l’indirizzo…/)
    expect(sitePage('no-address-office')).toContain('No address yet')
    expect(sitePage('no-address-office')).not.toContain('No order to a supplier')
    // Without the right to keep the sites it is read, and there is no dead press.
    expect(sitePage('read-only')).toContain('Via Esempio 11')
    expect(sitePage('read-only')).not.toContain('Change…')
  })

  it('its window has the address in it, or the company’s own for its only place', () => {
    expect(sitePage('address')).toMatch(/Address of Stabilimento Demo Nord.*value="Via Esempio 11"/)
    const start = sitePage('address-start')
    expect(start).toContain('The company’s address.')
    expect(start).toContain('value="Via Esempio 1"')
  })

  it('a new address takes the clock of its country with it', () => {
    const address = { line1: '2 Seed Road', postalCode: '51310', city: 'Seedpur', country: 'PK' }
    expect(model.siteWithAddress({ timezone: 'Europe/Rome' }, address)).toEqual({ address, timezone: 'Asia/Karachi' })
    expect(model.siteWithAddress({ timezone: 'Asia/Karachi' }, address)).toEqual({ address })
  })
})

describe('a site that says Italy while its company is elsewhere', () => {
  it('asks on its page, with one press for who keeps the sites', () => {
    const page = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
      const View = sitesScreen.view as unknown as ComponentType<{ model: unknown }>
      return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin', 'lists', 'records', 'ds-words']) }, createElement(View, { model: sitesScreen.cases.find((item) => item.id === id)!.model })))
    }
    expect(page('other-country')).toContain('This site says Italy, its company stands in Pakistan. Is that right?')
    expect(page('other-country')).toContain('It stands in Pakistan')
    expect(page('other-country', 'it')).toContain('La sede è in Pakistan')
    expect(page('structure')).not.toContain('Is that right?')
  })

  const site = { ...SITES[0]!, address: { line1: '2 Seed Road', postalCode: '51310', city: 'Seedpur', country: 'IT' } }

  it('is asked about, never changed by itself; one press puts it where the company is, with its clock', () => {
    expect(model.siteCountryDoubt(site, 'PK')).toEqual({ site: 'IT', company: 'PK' })
    expect(model.siteCountryDoubt(site, 'IT')).toBeNull()
    expect(model.siteCountryDoubt({ ...site, address: null }, 'PK')).toBeNull()
    expect(model.siteCountryDoubt({ ...site, address: { ...site.address, country: 'PK' } }, 'PK')).toBeNull()
    expect(model.siteMovedTo({ ...site, timezone: 'Europe/Rome' }, 'PK')).toEqual({ address: { ...site.address, country: 'PK' }, timezone: 'Asia/Karachi' })
    expect(model.siteMovedTo({ ...site, timezone: 'Asia/Karachi' }, 'PK')).toEqual({ address: { ...site.address, country: 'PK' } })
  })
})

describe('the list of companies while it is read', () => {
  const count = (companies: model.CompaniesViewModel['companies'], locale: (typeof LOCALES)[number] = 'en') => {
    const view: model.CompaniesViewModel = { prefix: PREFIX, companies, asOf: null, can: { manageCompanies: true, viewSites: true, manageSites: true, viewCalendars: false }, currentCompanyId: null, query: '', showArchived: false, collapsed: [], pages: 1, notice: null }
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin', 'lists', 'records', 'ds-words']) }, createElement(CompaniesView, { model: view })))
    return /<span class="cnt">(.*?)<\/span><(?!\/)/.exec(html)![1]!
  }
  it('its count has the room of the words that come, so the search beside it stands still; a read that failed says a dash', () => {
    expect(count(loading())).toContain('<span class="fw-kept-place" aria-hidden="true" inert="">Companies: 2 · sites: 2</span>')
    expect(count(loading(), 'it')).toContain('Società: 2 · stabilimenti: 2')
    expect(count(loaded([...COMPANIES]))).toBe(`Companies: ${COMPANIES.length} · sites: ${COMPANIES.reduce((sum, company) => sum + company.sites.length, 0)}`)
    expect(count(failed('problem.unavailable'))).toContain('—')
  })
})
