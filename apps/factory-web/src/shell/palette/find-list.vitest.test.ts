import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../lib/i18n/messages'
import { navPages, OFFICE_NAV, officeNavFor } from '../nav/office-nav'
import { ACTS, actsFor, CARDS, findAmong, findScore, foldWords, GROUPS, oneTypo, SETTINGS, settingsFor, type Findable } from './find-list'
import { findTexts } from './find-words'

/** Settings found by plain words, in both languages, and only by who may open them. */

const everything = settingsFor(() => true, 'c1')
const find = (query: string, locale: (typeof LOCALES)[number] = 'en', entries: readonly Findable[] = everything): string[] => findAmong(query, entries, (entry) => findTexts(entry, createTranslator(locale, CATALOGUE[locale]['find']!))).map((entry) => entry.id)
const officeRoles = ROLE_TEMPLATES.filter((role) => role.audience === 'office')
const rightsOf = (key: string) => {
  const role = officeRoles.find((entry) => entry.key === key)!
  return (right: string) => (role.permissions as readonly string[]).includes(right)
}

describe('the list', () => {
  it('names each setting once, on a page the menu has, with a right that exists', () => {
    expect(new Set(SETTINGS.map((entry) => entry.id)).size).toBe(SETTINGS.length)
    const pages = new Set(navPages(OFFICE_NAV).map((page) => page.href))
    for (const entry of SETTINGS) {
      expect(pages.has(entry.page), `${entry.id}: ${entry.page}`).toBe(true)
      // A rule about money needs the right to see that money (a grain of the person's roles, not a permission).
      if (entry.needs) expect(/^money\.(cost|margin)$/.test(entry.needs) || FACTORY_PERMISSIONS.isDeclared(entry.needs), entry.needs).toBe(true)
      expect([...CARDS, ...GROUPS, 'rules'] as string[]).toContain(entry.place)
    }
  })

  it('every setting page of the menu is in it', () => {
    const listed = new Set(SETTINGS.map((entry) => entry.page))
    const own = navPages(OFFICE_NAV).map((page) => page.href).filter((href) => href.startsWith('/admin') || /\/settings$/.test(href))
    expect(own.filter((href) => !listed.has(href))).toEqual([])
  })

  it('has its name, its place and its words in both languages', () => {
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['find']!
      for (const entry of SETTINGS) for (const key of [`setting.${entry.id}`, `words.${entry.id}`, `place.${entry.place}`]) expect(words[key]?.trim(), `${locale} ${key}`).toBeTruthy()
    }
  })
})

describe('found by plain words', () => {
  it.each([
    ['vat', 'vatNumber'], ['customer login', 'logins'], ['holiday', 'holidays'], ['logo', 'looks'], ['next invoice number', 'numbers'], ['who may do what', 'roles'], ['iban', 'bank'], ['badge', 'floorPeople'],
    ['excel', 'import'], ['courier', 'sending'], ['tablet', 'devices'], ['gmail', 'mail'], ['backup', 'security'], ['urdu', 'languages'], ['dollar', 'exchangeRates'],
  ])('"%s" finds %s', (query, id) => expect(find(query)).toContain(id))
  it.each([
    ['ferie', 'holidays'], ['accesso cliente', 'logins'], ['partita iva', 'vatNumber'], ['conto', 'bank'], ['ruolo', 'roles'], ['etichette', 'printers'], ['chi ha fatto', 'audit'], ['solleciti', 'money'],
  ])('in Italian "%s" finds %s, also while the office speaks English', (query, id) => {
    expect(find(query, 'it')).toContain(id)
    expect(find(query, 'en')).toContain(id)
  })

  it('a word begins a word: "vat" is not in "private"; the name counts before the other words; every word is needed', () => {
    expect(findScore('vat', { label: 'Private things', more: 'innovation' })).toBeNull()
    expect(find('vat')[0]).toMatch(/^vat/)
    expect(find('languages')[0]).toBe('languages')
    expect(findScore('bank holiday iban', { label: 'Bank account', more: 'iban' })).toBeNull()
    expect(find('')).toEqual([])
  })

  it('one typo in a long word still finds it, in a short one it does not', () => {
    expect(find('calender')).toContain('holidays')
    expect(find('langauges')[0]).toBe('languages')
    expect(find('vst')).toEqual([])
    expect([oneTypo('abcd', 'abce'), oneTypo('abcd', 'abc'), oneTypo('abcd', 'abdc'), oneTypo('abcd', 'axyd')]).toEqual([true, true, true, false])
    expect(foldWords('Società  dell’Est, n. 4')).toEqual(['societa', 'dell', 'est', 'n', '4'])
  })
})

describe('only what the person may open', () => {
  it('each role finds a setting exactly when its page is in the menu of the role', () => {
    for (const role of officeRoles) {
      const can = rightsOf(role.key)
      const open = new Set(navPages(officeNavFor(can)).map((page) => page.href))
      const found = settingsFor(can, 'c1').map((entry) => entry.id)
      expect(found, role.key).toEqual(SETTINGS.filter((entry) => open.has(entry.page) && (!entry.needs || can(entry.needs))).map((entry) => entry.id))
    }
  })

  it('sales finds no roles and no security; the doctor finds nothing of the office; an entry of one company needs the company', () => {
    const sales = settingsFor(rightsOf('sales'), 'c1').map((entry) => entry.id)
    expect(sales).toContain('logins')
    for (const id of ['roles', 'security', 'connections', 'officePeople', 'bank']) expect(sales, id).not.toContain(id)
    expect(settingsFor(rightsOf('company_doctor'), 'c1').some((entry) => ['roles', 'money', 'logins', 'companies'].includes(entry.id))).toBe(false)
    expect(settingsFor(() => true, null).find((entry) => entry.id === 'holidays')?.href).toBe('/admin/companies')
    expect(everything.find((entry) => entry.id === 'holidays')?.href).toBe('/admin/companies/c1?tab=calendars')
  })
})

describe('what can be started', () => {
  const acts = actsFor(() => true)
  it('each act once, on a page the menu has, with rights that exist and its words in both languages', () => {
    const pages = new Set(navPages(OFFICE_NAV).map((page) => page.href))
    expect(new Set([...ACTS, ...SETTINGS].map((entry) => entry.id)).size).toBe(ACTS.length + SETTINGS.length)
    for (const act of ACTS) {
      expect(pages.has(act.page), act.page).toBe(true)
      expect(act.href.startsWith(`${act.page}?`), act.href).toBe(true)
      expect(act.needs.length).toBeGreaterThan(0)
      for (const right of act.needs) expect(FACTORY_PERMISSIONS.isDeclared(right), right).toBe(true)
      for (const locale of LOCALES) for (const key of [`act.${act.id}`, `does.${act.id}`, `words.${act.id}`]) expect(CATALOGUE[locale]['find']![key]?.trim(), `${locale} ${key}`).toBeTruthy()
    }
  })

  it.each([
    ['new customer', 'newBrand'], ['new brand', 'newBrand'], ['new order', 'newOrder'], ['customer login', 'giveLogin'], ['forgot pin', 'newPin'], ['new worker', 'addWorker'], ['add people', 'addWorker'], ['sick', 'newAbsence'], ['holiday', 'newAbsence'],
    ['new company', 'newCompany'], ['money came in', 'newPayment'], ['leather', 'newMaterial'],
    ['nuovo cliente', 'newBrand'], ['nuova società', 'newCompany'], ['ferie', 'newAbsence'], ['accesso cliente', 'giveLogin'], ['nuovo ordine', 'newOrder'], ['operaio', 'addWorker'],
  ])('"%s" finds %s, in English and in Italian', (query, id) => {
    expect(find(query, 'en', acts)).toContain(id)
    expect(find(query, 'it', acts)).toContain(id)
  })

  it.each([
    ['new customer', 'newBrand'], ['add a customer', 'newBrand'], ['create a customer', 'newBrand'], ['new order', 'newOrder'], ['customer login', 'giveLogin'], ['new link', 'giveLogin'], ['new user', 'inviteOffice'], ['new worker', 'addWorker'], ['forgot pin', 'newPin'],
    ['nuovo cliente', 'newBrand'], ['nuova società', 'newCompany'], ['nuovo utente', 'inviteOffice'], ['nuovo ordine', 'newOrder'],
  ])('"%s" and Enter starts %s: a phrase people type counts before words that only happen to be there', (query, id) => {
    expect(find(query, 'en', acts)[0]).toBe(id)
    expect(find(query, 'it', acts)[0]).toBe(id)
  })

  it('each of the roles is offered only acts whose page it opens and whose every right it holds; who may only read is offered none', () => {
    expect(officeRoles.length).toBeGreaterThanOrEqual(16)
    for (const role of officeRoles) {
      const can = rightsOf(role.key)
      const open = new Set(navPages(officeNavFor(can)).map((page) => page.href))
      for (const act of actsFor(can)) {
        const entry = ACTS.find((one) => one.id === act.id)!
        expect(open.has(entry.page), `${role.key} ${act.id}`).toBe(true)
        expect(entry.needs.every(can), `${role.key} ${act.id}`).toBe(true)
      }
    }
    expect(actsFor(rightsOf('read_only'))).toEqual([])
    expect(actsFor(() => false)).toEqual([])
  })
})
