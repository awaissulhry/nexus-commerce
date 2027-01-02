import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { NO_TEST_MODES, type TestModeNotices } from './test-mode'
import { rememberSeen, RESTS_DAYS, restsNow, whatIsSaid } from './test-mode-rest'
import { OfficeShellView } from './view/OfficeShellView'

/** The TEST MODE strip comes once in a while and has a cross (made-up people, companies and sites). */
const anna = { tenantId: 't1', userId: 'anna' }
const bruno = { tenantId: 't1', userId: 'bruno' }
const notices: TestModeNotices = { carrierSites: [{ siteId: 's2', name: 'Plant B' }, { siteId: 's1', name: 'Plant A' }], eInvoicingCompanies: [{ companyId: 'c1', name: 'Company One' }] }
const NOW = Date.UTC(2027, 0, 2, 9)
const DAY = 86_400_000

describe('the TEST MODE strip rests for a week once it was read (test-mode-rest.ts)', () => {
  it('rests for the person who read it, for seven days, and then comes again', () => {
    const what = whatIsSaid(anna, 'c1', notices)!
    expect(restsNow(undefined, what, NOW)).toBe(false)
    const cookie = rememberSeen(undefined, what, NOW)
    for (const days of [0, 1, RESTS_DAYS - 0.01]) expect(restsNow(cookie, what, NOW + days * DAY), String(days)).toBe(true)
    expect(restsNow(cookie, what, NOW + (RESTS_DAYS + 0.01) * DAY)).toBe(false)
    expect(restsNow(cookie, whatIsSaid(bruno, 'c1', notices), NOW)).toBe(false)
    expect(restsNow(cookie, whatIsSaid(anna, 'c2', notices), NOW)).toBe(false)
  })

  it('comes at once when something else is in test mode; in another order it is the same', () => {
    const what = whatIsSaid(anna, 'c1', notices)!
    const cookie = rememberSeen(null, what, NOW)
    expect(whatIsSaid(anna, 'c1', { ...notices, carrierSites: [...notices.carrierSites].reverse() })).toBe(what)
    expect(restsNow(cookie, whatIsSaid(anna, 'c1', { ...notices, carrierSites: [] }), NOW)).toBe(false)
    expect(restsNow(cookie, whatIsSaid(anna, 'c1', { ...notices, eInvoicingCompanies: [...notices.eInvoicingCompanies, { companyId: 'c2', name: 'Company Two' }] }), NOW)).toBe(false)
    // Nothing in test mode: nothing to rest.
    expect(whatIsSaid(anna, 'c1', NO_TEST_MODES)).toBeNull()
    expect(restsNow(cookie, null, NOW)).toBe(false)
  })

  it('keeps a short cookie without names or ids: each one once, the old ones gone, twelve at the most', () => {
    let cookie = rememberSeen('', whatIsSaid(anna, 'c1', notices)!, NOW - 8 * DAY)
    for (let i = 0; i < 20; i += 1) cookie = rememberSeen(cookie, whatIsSaid({ tenantId: 't1', userId: `u${i}` }, 'c1', notices)!, NOW + i * 1000)
    expect(cookie.split('_')).toHaveLength(12)
    expect(cookie).toMatch(/^[0-9a-z_-]+$/)
    expect(cookie.length).toBeLessThan(200)
    expect(rememberSeen(cookie, whatIsSaid({ tenantId: 't1', userId: 'u19' }, 'c1', notices)!, NOW + 60_000).split('_')).toHaveLength(12)
    expect(cookie).not.toMatch(/anna|t1|Company/)
  })

  it('a cookie that cannot be read, or one of a clock that was set back, hides nothing', () => {
    const what = whatIsSaid(anna, 'c1', notices)!
    for (const raw of ['x', '[]', '_-_', '%%%', `${what}`, `${what}-`, `${what}-zzzzzzzzz`]) expect(restsNow(raw, what, NOW), raw).toBe(false)
    expect(restsNow(rememberSeen('', what, NOW + 2 * DAY), what, NOW)).toBe(false)
    expect(restsNow(`broken_${rememberSeen('', what, NOW)}`, what, NOW)).toBe(true)
  })

  it('has a cross that says for how long it goes, in both languages', () => {
    const { model } = designScreen.cases.find((entry) => entry.id === 'test-mode')!
    for (const [locale, words] of [['en', 'Hide for a week'], ['it', 'Nascondi per una settimana']] as const) {
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(OfficeShellView, { model })))
      expect(html.match(new RegExp(`aria-label="${words}"`, 'g')), locale).toHaveLength(1)
    }
    expect(LOCALES.every((locale) => typeof CATALOGUE[locale].shell?.['banner.testMode.hide'] === 'string')).toBe(true)
  })

  it('the server knows it while it makes the page: nothing is drawn and taken away', () => {
    const layout = readFileSync(new URL('../../app/(office)/w/[company]/layout.tsx', import.meta.url), 'utf8')
    expect(layout).toContain('restsNow(jar.get(TEST_MODE_COOKIE)?.value, whatIsSaid(person, load.session.company?.id ?? null, notices.testModes), Date.now())')
    expect(layout).toContain('testModeRests={testModeRests}')
  })
})
