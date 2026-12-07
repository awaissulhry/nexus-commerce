import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../../../orders/record/flow-words'
import { FactoryPeopleCard } from '../view/people/FactoryPeopleCard'
import { factoryPeopleOf, mayKeepPeopleByCustomer, mayReadFactoryPeople, readFactoryPeople, type FactoryPeopleRead } from './factory-people'
import type { ApiClient } from '../../../../../lib/api/client'

/**
 * owb-of7 step 3 — the customer page parts: the card "Factory people" lists the people given to THIS customer; the door to People by
 * customer only for who keeps it (owner / admin: `roles.assign`) — none for sales; the base's CustomerStructurePart stays where the base
 * mounted it (Terms & requirements). owb-of-f1c (F1, the lead's brief): the card reads the server's ONE-customer read
 * `GET /people/by-customer/:partyId` → `{ people: { userId, name }[] }` (owb-of-f1a; sales may read it), so no row is kept in the browser
 * by a customer's id, and the door comes from the reader's right (the read has no `may`).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders', 'stock']) }, node))
const READ: FactoryPeopleRead = { people: [{ userId: 'u-2', name: 'Dario Prova' }, { userId: 'u-1', name: 'Bea Esempio' }, { userId: 'u-1', name: 'Bea Esempio' }] }

describe('owb-of7 step 3: the card lists the given people; no door for sales', () => {
  it('the read names THIS customer in its path (the server keeps its rows); the card lists them by name, once each', async () => {
    const calls: string[] = []
    const api = { get: async (path: string) => (calls.push(path), READ) } as unknown as ApiClient
    await readFactoryPeople(api, 'p/1')
    expect(calls).toEqual(['/people/by-customer/p%2F1'])
    expect(factoryPeopleOf(READ, false).people.map((person) => person.name)).toEqual(['Bea Esempio', 'Dario Prova'])
    expect(factoryPeopleOf({ people: [] }, false).people).toEqual([])
    expect(read('./factory-people.ts')).not.toMatch(/\.filter\(|partyId\s*[!=]==/)
  })
  it('gh-c C17: the read goes only with its own right (parties.view) — a planner sends none (no 403 on every open)', () => {
    expect(mayReadFactoryPeople(['parties.view', 'orders.view'])).toBe(true)
    expect(mayReadFactoryPeople(['orders.view', 'planning.view'])).toBe(false)
    expect(mayReadFactoryPeople([])).toBe(false)
  })
  it('sales (no roles.assign): the names, no door; the owner / admin: the door to People by customer', () => {
    expect(mayKeepPeopleByCustomer(['parties.view', 'orders.manage'])).toBe(false)
    expect(mayKeepPeopleByCustomer(['parties.view', 'roles.assign'])).toBe(true)
    const sales = html(createElement(FactoryPeopleCard, { card: factoryPeopleOf(READ, false), prefix: '/w/demo' }))
    expect(sales).toContain('Bea Esempio')
    expect(sales).toContain('Dario Prova')
    expect(sales).not.toContain('/people/by-customer')
    const admin = html(createElement(FactoryPeopleCard, { card: factoryPeopleOf(READ, true), prefix: '/w/demo' }))
    expect(admin).toContain('/w/demo/people/by-customer')
    expect(html(createElement(FactoryPeopleCard, { card: { people: [], door: false }, prefix: '/w/demo' }))).toContain('Nobody of the factory is given to this customer yet.')
  })
  it('the People tab draws it after People; the base\'s structure part stays on Terms; words in English and Italian', () => {
    expect(read('../view/people/PeopleTab.tsx')).toContain('{factory}')
    // owr-s2-32 step 3 (pin moved): read on every tab — the People & addresses tab counts the factory's people too (faces.ts peopleCountOf).
    expect(read('../CustomerRecord.tsx')).toContain('const factoryPeople = useFactoryPeople(api, partyId, mayReadFactoryPeople(session.permissions), mayKeepPeopleByCustomer(session.permissions))')
    expect(read('../view/terms/TermsTab.tsx')).toContain('<CustomerStructurePart ')
    for (const locale of LOCALES) for (const key of ['factoryPeople.title', 'factoryPeople.count_one', 'factoryPeople.count_other', 'factoryPeople.door', 'factoryPeople.info', 'factoryPeople.none']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
