import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { permissionCheck } from '../../../lib/session/session'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { FACTORY_RULES, RULE_IDS, type RuleId } from '@nexus/factory-domain/org/rules'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { PageOnly, RuleCard, ShowOneCard } from '../../../lib/one-card/OneCard'
import { addressAsks, ruleHref } from '../../../lib/rule-address/rule-address'
import { navPages, officeNavFor } from '../../../shell/nav/office-nav'
import { findAmong, SETTINGS, settingsFor } from '../../../shell/palette/find-list'
import { findTexts } from '../../../shell/palette/find-words'
import { RULES_OPENED_BY } from '../nav'
import { cardOf, changedBySetting, RULE_PAGES } from './cards'
import { demoFacts, designScreen } from './fixtures'
import { ALWAYS, answersOf, answerWords, asksWords, changedRows, historyOf, NOTHING, rowsOf, shownOf, tabsOf, ZERO } from './model'
import { sums } from '../../../lib/testing/sums'

const words = (locale: 'en' | 'it') => ({ t: createTranslator(locale, CATALOGUE[locale]['rules-list']!), f: createTranslator(locale, CATALOGUE[locale]['find']!) })
/** Every answer a rule with words of its own can have, from the code that keeps it. */
const CHOICES: Partial<Record<RuleId, readonly (string | boolean)[]>> = {
  cancelUntil: ['CONFIRMED', 'IN_PRODUCTION', 'READY'], changeUntil: ['CONFIRMED', 'IN_PRODUCTION', 'READY'],
  returnFreight: ['CUSTOMER', 'COMPANY', 'BY_CAUSE'], tooMany: ['FREE', 'WARN', 'STRICT'], stepSkipped: ['FREE', 'WARN', 'STRICT'], noSkill: ['FREE', 'WARN', 'STRICT'], oneShade: ['ORDER', 'GARMENT', 'OFF'],
  bundleCodes: ['ONE_CODE', 'COUPON_PER_OPERATION'], whoReleases: ['WHEN_REQUIRED', 'ALWAYS'], whoLetsGo: [true, false], materialMore: ['MATCH', 'MAY_DIFFER', 'WARN_ABOVE'], countYes: [true, false], receiveYes: [true, false],
  carriedBy: ['SENDER', 'RECIPIENT', 'CARRIER'], sizeRuns: ['ONE_GRID', 'SIZE_GROUPS'], earlyIn: [true, false], leatherReport: ['SUPPLIER_REPORT_ACCEPTED', 'LOT_REPORT_REQUIRED'],
}

describe('each rule', () => {
  it('has its question, its headings and every answer in words, in both languages', () => {
    for (const locale of LOCALES) {
      const { t, f } = words(locale)
      const own = CATALOGUE[locale]['rules-list']!
      const said = (text: string, id: string) => expect(text, `${locale} ${id}`).not.toMatch(/^$|rules-list|^(is|none|zero|unit|group|tab|always)\./)
      for (const rule of FACTORY_RULES) {
        expect(f(`setting.${rule.id}`).endsWith('?'), `${locale} ${rule.id}`).toBe(true)
        said(t(`group.${rule.group}`), rule.group)
        said(t(`tab.${rule.tab}`), rule.tab)
        said(answerWords(rule.id, null, t, locale), rule.id)
        for (const value of CHOICES[rule.id] ?? []) said(answerWords(rule.id, value, t, locale), `${rule.id} ${value}`)
        expect(Object.keys(own).filter((key) => key.startsWith(`is.${rule.id}.`)).sort(), rule.id).toEqual((CHOICES[rule.id] ?? []).map((value) => `is.${rule.id}.${value}`).sort())
      }
      for (const id of NOTHING) said(t(`none.${id}`), id)
      for (const id of ZERO) said(t(`zero.${id}`), id)
      for (const id of ALWAYS) said(t(`always.${id}`), id)
      for (const fact of demoFacts()) for (const text of Object.values(answersOf(fact, t, locale))) said(text, fact.id)
    }
  })

  it('says figures with their unit, an amount as money, nothing set in words', () => {
    const { t } = words('en')
    expect([answerWords('scrapLimit', 3, t, 'en'), answerWords('scrapLimit', null, t, 'en'), answerWords('quoteDiscount', '15.0000', t, 'en'), answerWords('backDays', 0, t, 'en'), answerWords('basketsAtPrint', false, t, 'en'), answerWords('smallestRest', '10 DM2', t, 'en')]).toEqual(['3 pieces', 'No limit', '15 %', 'None', 'No', '10 dm²'])
    expect(answersOf(demoFacts().find((fact) => fact.id === 'adjustYes')!, t, 'en')).toEqual({ now: sums('Above € 500'), usual: 'None' })
  })

  it('is changed on a card its settings page really marks, with a right that exists', () => {
    const files: Record<string, string> = { sales: 'sales/settings/view', purchasing: 'purchasing/settings/view', production: 'production/settings/view', quality: 'quality/settings/view', products: 'products/settings/view', plant: 'plant/settings/view', warehouse: 'warehouse/settings/view', shipping: 'warehouse/shipping/view', planning: 'planning/settings/params', people: 'people/settings/view' }
    const area = (path: string) => join(process.cwd(), 'src/areas', path)
    const text = Object.fromEntries(Object.entries(files).map(([page, path]) => [page, readdirSync(area(path)).filter((name) => name.endsWith('.tsx')).map((name) => readFileSync(join(area(path), name), 'utf8')).join('\n')]))
    for (const id of RULE_IDS) {
      const card = cardOf(id)
      expect(/^money\.(cost|margin|price)$/.test(card.needs) || FACTORY_PERMISSIONS.isDeclared(card.needs), card.needs).toBe(true)
      expect(RULE_PAGES).toContain(card.page)
      expect(SETTINGS.some((entry) => entry.id === card.setting && entry.listed !== false), card.setting).toBe(true)
      // One card is a component of its own (Finance), and two are a whole tab (the plan's horizon, the leather report).
      // Some cards are the list's own (./own): no settings page has them.
      if (['orders', 'invoices', 'leather'].includes(card.page) || card.page === 'finance' || card.page === 'compliance' || card.card === 'horizon') continue
      expect(text[card.page], `${card.page} ${card.card}`).toMatch(new RegExp(`<RuleCard id=(?:"${card.card}"|\\{[^}]*'${card.card}'[^}]*\\})`))
    }
  })
})

describe('one card alone', () => {
  const page = createElement('div', null, createElement(PageOnly, null, 'head'), createElement(RuleCard, { id: 'a', children: 'card a' }), createElement(RuleCard, { id: 'b', children: 'card b' }))
  it('the page draws everything; the window draws the one card and nothing else of the page', () => {
    expect(renderToStaticMarkup(page)).toBe('<div>headcard acard b</div>')
    expect(renderToStaticMarkup(createElement(ShowOneCard, { card: 'b', children: page }))).toBe('<div>card b</div>')
  })
})

describe('what the list shows', () => {
  const rows = rowsOf(demoFacts())
  const { f } = words('en')
  const ids = (shown: ReturnType<typeof shownOf>) => shown.groups.map((group) => [group.key, group.rows.map((row) => row.id)])

  it('a tab by its headings, the technician’s rules apart; the numbers of the tabs are all rules', () => {
    const making = shownOf(rows, { tab: 'making', show: 'all', query: '' }, f)
    expect(making.groups.map((group) => group.key)).toEqual(['group.floor', 'group.quality', 'group.products', 'group.machines'])
    expect(making.technical.map((row) => row.id)).toEqual(['bundleCodes', 'bundleStuck', 'smallestRest', 'checkUndo'])
    expect(tabsOf(rows).reduce((sum, tab) => sum + tab.count, 0)).toBe(RULE_IDS.length)
  })

  it('"Changed by us" is every changed rule over all tabs, also a technician’s; finding looks everywhere too', () => {
    const changed = shownOf(rows, { tab: 'making', show: 'changed', query: '' }, f)
    expect(changed.groups.flatMap((group) => group.rows).map((row) => row.id).sort()).toEqual(rows.filter((row) => row.changed).map((row) => row.id).sort())
    expect(ids(shownOf(rows, { tab: 'people', show: 'all', query: 'scrap' }, f))).toEqual([['tab.making', ['scrapLimit']]])
    expect(ids(shownOf(rows, { tab: 'people', show: 'all', query: 'scarto' }, f))).toEqual([['tab.making', ['scrapLimit']]])
    expect(shownOf(rows, { tab: 'people', show: 'changed', query: 'discount' }, f).groups).toEqual([])
  })

  it('a tab without a rule for this person is not there', () => {
    expect(tabsOf(rows.filter((row) => row.tab === 'people')).map((tab) => tab.id)).toEqual(['people'])
  })

  it('Settings counts the changed ones beside the page they stand on', () => {
    expect(changedBySetting(['scrapLimit', 'noSkill', 'quoteDays'])).toEqual({ floorRules: 2, quotes: 1 })
  })
})

describe('who finds the page and its rules', () => {
  const rights = (key: string) => {
    const role = ROLE_TEMPLATES.find((entry) => entry.key === key)!
    return permissionCheck([...role.permissions, ...role.grains.map((grain) => `money.${grain}`)])
  }
  const opens = (can: (right: string) => boolean) => navPages(officeNavFor(can)).some((page) => page.href === '/admin/rules')

  it('stands in the menu of who may change a rule, and only theirs', () => {
    for (const right of RULES_OPENED_BY) expect(FACTORY_PERMISSIONS.isDeclared(right), right).toBe(true)
    const may = ROLE_TEMPLATES.filter((role) => role.audience === 'office' && opens(rights(role.key))).map((role) => role.key)
    expect(may).toEqual(['owner', 'admin', 'finance', 'planner', 'warehouse', 'production_manager', 'maintenance', 'hr'])
  })

  it('the search offers a rule only with the right its own page asks to read it', () => {
    for (const role of ROLE_TEMPLATES.filter((entry) => entry.audience === 'office')) {
      const can = rights(role.key)
      const found = settingsFor(can, null).filter((entry) => entry.place === 'rules' && entry.id !== 'rules')
      if (!opens(can)) expect(found, role.key).toEqual([])
      for (const entry of found) expect(can(cardOf(entry.id as RuleId).needs), `${role.key} ${entry.id}`).toBe(true)
      const grains = role.grains as readonly string[]
      if (!grains.includes('margin')) expect(found.map((entry) => entry.id), role.key).not.toContain('quoteMargin')
      if (!grains.includes('cost')) expect(found.map((entry) => entry.id), role.key).not.toContain('adjustYes')
    }
  })

  it.each([['discount', 'quoteDiscount'], ['sconto', 'quoteDiscount'], ['deposit', 'quoteDeposit'], ['cut off time', 'cutOff'], ['breaks', 'fixedBreaks'], ['pause', 'fixedBreaks'], ['how many thrown away', 'scrapLimit']])('"%s" finds it, in English and in Italian', (query, id) => {
    for (const locale of LOCALES) expect(findAmong(query, settingsFor(rights('owner'), null), (entry) => findTexts(entry, words(locale as 'en' | 'it').f)).map((entry) => entry.id)).toContain(id)
  })
})

describe('back to the usual, in the row', () => {
  const draw = (id: string) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view, { model: designScreen.cases.find((entry) => entry.id === id)!.model })))
  const rowOf = (html: string, question: string) => html.split('<tr').find((row) => row.includes(`>${question}<`)) ?? ''
  const { f } = words('en')
  it('stands only where one press can do it; after it the same place says Undo; a refusal is said in the row', () => {
    const list = draw('rules-changed')
    expect(rowOf(list, f('setting.scrapLimit'))).toContain(`aria-label="Back to the usual answer: ${f('setting.scrapLimit')}"`)
    // An amount is changed on its card, and a usual answer has nothing to go back to.
    expect(rowOf(list, f('setting.adjustYes'))).not.toContain('Back to the usual')
    expect(rowOf(draw('rules-making'), f('setting.bundleSize'))).not.toContain('Back to the usual')
    const after = draw('rules-back')
    expect(rowOf(after, f('setting.noSkill'))).toContain(`aria-label="Undo: ${f('setting.noSkill')}"`)
    expect(rowOf(after, f('setting.scrapLimit'))).toMatch(/role="alert"[^>]*>Somebody changed it just now/)
    expect(draw('rules-look')).not.toContain('Back to the usual')
  })
})

describe('changed by us', () => {
  const fact = (id: RuleId, over: object) => ({ ...demoFacts(true, {}).find((entry) => entry.id === id)!, ...over })
  const rows = rowsOf([
    fact('quoteDays', { changed: true, times: 1, changedAt: '2026-12-03T10:00:00Z', mineAt: null }),
    fact('scrapLimit', { changed: false, times: 2, changedAt: '2026-12-12T10:00:00Z', mineAt: '2026-12-12T10:00:00Z' }),
    fact('bundleSize', { changed: true, times: 2, changedAt: '2026-12-20T10:00:00Z', mineAt: '2026-11-02T10:00:00Z' }),
    fact('lowStock', { changed: false, times: 0, changedAt: null, mineAt: null }),
  ] as never)
  const ids = (only: Parameters<typeof changedRows>[1]) => changedRows(rows, only).map((row) => row.id)
  it('shows what is changed now; "by me" and "this month" also what was put back, by the time of the change', () => {
    const since = '2026-11-30T23:00:00.000Z'
    expect(ids({ mine: false, since: null })).toEqual(['quoteDays', 'bundleSize'])
    expect(ids({ mine: true, since: null })).toEqual(['scrapLimit', 'bundleSize'])
    expect(ids({ mine: false, since })).toEqual(['quoteDays', 'scrapLimit', 'bundleSize'])
    expect(ids({ mine: true, since })).toEqual(['scrapLimit'])
  })
  it('says how often and by whom, also when it is usual again, and never "changed" of what nobody changed', () => {
    const { t } = words('en')
    const by = { id: 'u', name: 'Finn Demo' }
    expect(historyOf({ changed: false, times: 2, changedAt: '2026-12-12T10:00:00Z', changedBy: by }, t, 'en')).toBe('As usual · changed 2 times, last by Finn Demo on 12/12/2026')
    expect(historyOf({ changed: true, times: 1, changedAt: '2026-12-12T10:00:00Z', changedBy: by }, t, 'en')).toBe('Finn Demo · 12/12/2026')
    expect(historyOf({ changed: false, fromStart: true, times: 0, changedAt: null, changedBy: null }, t, 'en')).toBe('So from the start')
    expect(historyOf({ changed: false, times: 0, changedAt: null, changedBy: null }, t, 'en')).toBe('Never changed')
  })
})

describe('a rule that gets softer', () => {
  it('asks why in its row: the person’s own words; the button waits for them', () => {
    const base = designScreen.cases.find((entry) => entry.id === 'rules-changed')!.model
    const draw = (asks: { id: string; undo: boolean } | null) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view, { model: { ...base, back: { undoable: new Set<string>(), busy: null, problem: null, asks } } })))
    expect(draw({ id: 'backDays', undo: false })).toContain('This makes the rule softer. Why?')
    expect(draw(null)).not.toContain('This makes the rule softer. Why?')
    expect(asksWords(new ApiError('invalid', 400, 'validation', 'A looser rule needs the reason.', 'r', [{ path: 'body/reason', message: 'Say why.' }]))).toBe(true)
    expect(asksWords(new ApiError('conflict', 409, 'conflict', 'Changed meanwhile.', 'r', []))).toBe(false)
  })
})

describe('the address of a question', () => {
  it('has a word of its own: the pages in its window read `?rule=` as a rule of theirs, and warned that it is gone', () => {
    expect(ruleHref('machineHazard')).toBe('/admin/rules?question=machineHazard')
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    const page = read('./RulesListPage.tsx')
    expect(page).toContain('terms.set(RULE_TERM, next.rule)')
    // A link of before still opens the window; the page inside waits until the old word is gone from the address.
    expect(page).toContain("params?.get(RULE_TERM) ?? params?.get('rule')")
    expect(read('./RuleWindow.tsx')).toContain("&& !params?.get('rule')")
    // The two pages that read it: should one stop, this word is free again.
    expect(read('../../plant/settings/use-depth.ts')).toContain("params.get('rule')")
  })

  it('a question that comes while the list stands open opens its window; what the page wrote itself does not', () => {
    const address = addressAsks(null)
    expect(address.asks('holiday')).toBe(true) // the search
    address.wrote('holiday')
    address.wrote(null) // closed
    expect(address.asks(null)).toBe(false)
    expect(address.asks('holiday')).toBe(true) // and searched once more
    address.wrote('holiday')
    // Opened by a press and closed before the address had followed: the old word comes back to the page once, and is no question.
    address.wrote('countYes')
    address.wrote(null)
    expect(address.asks('countYes')).toBe(false)
    expect(address.asks(null)).toBe(false)
    expect(address.asks('countYes')).toBe(true)
    // Over the open window of another rule: that one closes first, and says what is not saved.
    expect(readFileSync(new URL('./RulesListPage.tsx', import.meta.url), 'utf8')).toContain('leaving={next !== null}')
    expect(readFileSync(new URL('./RuleWindow.tsx', import.meta.url), 'utf8')).toMatch(/if \(!leaving\) return\s+if \(unsaved\(\)\) setWarned\(true\)/)
    // The size of a basket has its own Save button and no bar: it says itself that it is not saved.
    expect(readFileSync(new URL('../../production/settings/view/FloorRulesView.tsx', import.meta.url), 'utf8')).toContain('aria-labelledby="fr-bundle" data-unsaved={value !== saved || undefined}')
    expect(readFileSync(new URL('./RuleWindow.tsx', import.meta.url), 'utf8')).toContain("querySelector('.nds-actionbar, [data-unsaved]')")
    // The bell's "what was changed", with the page open already.
    expect(readFileSync(new URL('./RulesListPage.tsx', import.meta.url), 'utf8')).toMatch(/if \(open\) return after\(changed\)\s+showChanged\(changed\)/)
  })
})
