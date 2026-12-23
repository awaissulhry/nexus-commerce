import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { moneyReachIssues } from '@nexus/factory-domain/auth/roles/money-reach'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { problemOf } from '../../../people/everybody/model'
import { saveProblem } from '../../roles/save-role/model'
import type { Assignment, Role, StillShows } from '../../shared/api'
import { ASSIGNMENTS, COMPANIES, ROLES } from '../../shared/fixtures'
import { EVERYWHERE, problemKey, problemNotice, type Notice } from '../../shared/model'
import { NoticeBanner } from '../../shared/view/parts'
import { designScreen } from './fixtures'
import { moneyFurther, type GiveRoleDraft } from './model'

/** Two roles of one person that together show money further than it was given: said while the role is picked, on their page, and in the refusals. */

const NOW = new Date('2026-11-02T08:00:00Z')
const role = (id: string, grains: string[]): Role => ({ ...ROLES[0]!, id, key: `custom.${id}`, name: id, permissions: ['orders.view'], grains: grains as Role['grains'], requireMfa: false })
const [prices, reader, costs] = [role('prices', ['price']), role('reader', []), role('costs', ['price', 'cost'])]
const ALL = [prices, reader, costs]
const companies = [{ id: 'a', name: 'A', sites: [{ id: 'a1', name: 'A1' }, { id: 'a2', name: 'A2' }] }, { id: 'b', name: 'B', sites: [] }]
const held = (id: string, roleId: string, scope: Partial<Assignment> = {}): Assignment => ({ ...ASSIGNMENTS[0]!, id, roleId, roleKey: `custom.${roleId}`, roleName: roleId, allCompanies: true, companyIds: [], siteIds: [], partyIds: [], validFrom: '2026-01-01T00:00:00.000Z', validTo: null, endedAt: null, live: true, ...scope })
const draft = (roleId: string, over: Partial<GiveRoleDraft> = {}): GiveRoleDraft => ({ roleId, scope: EVERYWHERE, validFrom: '', validTo: '', ...over })
const said = (assignments: Assignment[], picked: GiveRoleDraft | null = null) => {
  const found = moneyFurther(assignments, ALL, companies, NOW, picked)
  return found && [found.grains.join(' '), found.limited.name, found.wider.name]
}
const ofA = { allCompanies: false, companyIds: ['a'] }

describe('the two roles, found on the page as the server finds them', () => {
  it('while a role is picked: whichever comes first, and not when it stays inside', () => {
    expect(said([held('1', 'prices', ofA)], draft('reader'))).toEqual(['price', 'prices', 'reader'])
    expect(said([held('1', 'reader')], draft('costs', { scope: { allCompanies: false, companyIds: ['a'], siteIds: [] } }))).toEqual(['price cost', 'costs', 'reader'])
    expect(said([held('1', 'prices', ofA)], draft('reader', { scope: { allCompanies: false, companyIds: ['a'], siteIds: ['a2'] } }))).toBeNull()
    expect(said([held('1', 'reader')], draft('prices'))).toBeNull()
    expect(said([held('1', 'prices', { partyIds: ['p1'] })], draft('reader'))).toEqual(['price', 'prices', 'reader'])
  })

  it('a role that ended says nothing; one from a later day does; another pair of theirs is not said about this one', () => {
    expect(said([held('1', 'prices', { ...ofA, endedAt: '2026-10-01T00:00:00.000Z', live: false })], draft('reader'))).toBeNull()
    expect(said([held('1', 'prices', { ...ofA, validFrom: '2027-01-01T00:00:00.000Z', live: false })], draft('reader'))).toEqual(['price', 'prices', 'reader'])
    const legacy = [held('1', 'prices', ofA), held('2', 'reader')]
    expect(said(legacy)).toEqual(['price', 'prices', 'reader'])
    expect(said(legacy, draft('reader', { scope: { allCompanies: false, companyIds: ['a'], siteIds: [] } }))).toBeNull()
  })
})

describe('the words', () => {
  const drawn = (id: string, locale: (typeof LOCALES)[number]) => {
    const found = designScreen.cases.find((entry) => entry.id === id)!
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin', 'admin-security-depth', 'record-thread']) }, createElement(designScreen.view, { model: found.model })))
  }
  it('on the person’s page: that they see more than they should, the two roles and the two ways out, in both languages', () => {
    expect(drawn('roles-money-further', 'en')).toMatch(/sees more than they should: two roles do not go together/)
    expect(drawn('roles-money-further', 'it')).toMatch(/vede più di quanto dovrebbe: due ruoli non vanno insieme/)
    expect(drawn('roles', 'en')).not.toMatch(/do not go together/)
    for (const locale of LOCALES) expect(drawn('roles-money-further', locale)).not.toMatch(/user\.further/)
  })

  const refusal = (path: string, person?: string) =>
    new ApiError('conflict', 409, 'conflict', 'x', null, moneyReachIssues(path, { grains: ['price'], limited: { key: 'custom.some', name: 'Prices of some' }, wider: { key: 'read_only', name: 'Read only' }, person }, 2))

  it('of the server’s refusal: never "somebody changed it" or "invited already"', () => {
    expect([problemKey(refusal('roleId')), problemNotice(refusal('roles/1/roleId')).key, problemOf(refusal('roles/0/roleId'))]).toEqual(['user.held.moneyFurther', 'user.held.moneyFurther', 'problem.moneyFurther'])
    expect(problemKey(new ApiError('conflict', 409, 'conflict', 'x'))).toBe('problem.conflict')
    const saved = saveProblem(refusal('body', 'Made-up Nina'))
    expect(saved).toMatchObject({ key: 'saveRole.problem.refused', paths: ['body/moneyReachesFurther'], money: { person: 'Made-up Nina', more: 2, limited: { name: 'Prices of some' }, wider: { key: 'read_only' } } })
    for (const locale of LOCALES) {
      const [admin, depth, people] = [messagesFor(locale, ['admin']).admin!, messagesFor(locale, ['admin-security-depth'])['admin-security-depth']!, messagesFor(locale, ['people-everybody'])['people-everybody']!] as Record<string, string>[]
      for (const text of [admin!['user.held.moneyFurther'], admin!['user.further.why'], admin!['user.further.do'], admin!['user.further.held'], depth!['saveRole.refusal.moneyFurther'], depth!['saveRole.refusal.moneyFurtherMore_one'], people!['problem.moneyFurther']]) expect(text).toEqual(expect.any(String))
    }
  })
  it('of what is left after something was taken away: who, which money, because of what, and for how many more', () => {
    const still: StillShows = { grains: ['price'], limited: { key: 'custom.some', name: 'Prices of some' }, wider: { key: 'custom.reader', name: 'Reads every order' }, person: 'Made-up Nina', more: 2 }
    const banner = (notice: Notice, locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['admin', 'shell']) }, createElement(NoticeBanner, { notice }))).replace(/<!-- -->/g, '')
    const done = { key: 'user.bulk.done.end', tone: 'success', params: { count: 1 } } as const
    expect(banner({ ...done, still })).toContain('Made-up Nina still sees money (price) everywhere “Reads every order” reaches, because of “Prices of some”.')
    expect(banner({ ...done, still })).toContain('2 more people still see more money than they were given.')
    expect(banner({ ...done, still: { ...still, more: 0 } })).not.toMatch(/more people|more person/)
    // Who may not read people with their roles is told that it is one person, never who.
    expect(banner({ ...done, still: { ...still, person: null } })).toContain('One person still sees money (price) everywhere “Reads every order” reaches, because of “Prices of some”.')
    expect(banner({ ...done, still: { ...still, person: null } }, 'it')).toContain('Una persona vede ancora i soldi')
    expect(banner({ ...done, still }, 'it')).toContain('Made-up Nina vede ancora i soldi (prezzi) ovunque arriva “Reads every order”, per via di “Prices of some”.')
    expect(banner({ ...done, still: null })).not.toMatch(/still sees/)
    for (const locale of LOCALES) expect((messagesFor(locale, ['people-by-customer'])['people-by-customer'] as Record<string, string>)['refused.moneyFurther']).toEqual(expect.any(String))
  })
  it('the made-up companies of the design pages stand', () => expect(COMPANIES.length).toBeGreaterThan(0))
})
