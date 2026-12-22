import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { isPartOn, PARTS } from '@nexus/factory-domain/org/parts'
import { FACTORY_RULES, RULE_TABS } from '@nexus/factory-domain/org/rules'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { usesPart } from '../../../lib/session/session'
import { settingsFor } from '../../../shell/palette/find-list'
import { placeWords } from '../../../shell/palette/find-words'
import { takeAway } from '../new-company/PutAway'
import { demoFacts } from '../rules/fixtures'
import { rowsOf, shownOf, tabsOf } from '../rules/model'
import { designScreen } from './fixtures'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

describe('the parts of the app', () => {
  it('each has its name and one sentence, in both languages, and no word for builders', () => {
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['company-parts']!
      for (const part of PARTS) for (const key of [`part.${part}`, `does.${part}`]) expect(words[key]?.trim(), `${locale} ${key}`).toBeTruthy()
      expect(Object.values(words).join(' ')).not.toMatch(/module|switchboard|flag|later/i)
    }
  })

  it('a choice wins; while nobody chose the records decide; what is not known hides nothing', () => {
    expect([isPartOn(null, true), isPartOn(null, false), isPartOn(false, true), isPartOn(true, false), isPartOn(undefined, true)]).toEqual([true, false, false, true, true])
    expect([usesPart({ partsOn: ['clock'] }, 'clock'), usesPart({ partsOn: ['clock'] }, 'chains'), usesPart({ partsOn: null }, 'chains'), usesPart({}, 'chains')]).toEqual([true, false, true, true])
  })
})

describe('a part that is off is not shown', () => {
  const none = () => false
  const f = createTranslator('en', CATALOGUE.en['find']!)
  it('in the rules: no tab shows its rules, unless somebody changed one; "Find a rule…" finds them and says why', () => {
    const facts = demoFacts(true, { lateMinutes: { now: 5, by: null, at: '2026-12-02T09:00:00.000Z' } })
    const rows = rowsOf(facts, none)
    const shown = RULE_TABS.flatMap((tab) => { const { groups, technical } = shownOf(rows, { tab, show: 'all', query: '' }, f); return [...groups.flatMap((group) => group.rows), ...technical].map((row) => row.id) })
    expect(FACTORY_RULES.filter((rule) => 'part' in rule && rule.part).map((rule) => rule.id).filter((id) => shown.includes(id))).toEqual(['lateMinutes'])
    expect(shown.length).toBe(FACTORY_RULES.filter((rule) => !('part' in rule && rule.part)).length + 1)
    expect(tabsOf(rows).reduce((sum, tab) => sum + tab.count, 0)).toBe(shown.length)
    // It may have to be set before the part is used (the minutes too late, before the first clock-in).
    const found = shownOf(rows, { tab: 'selling', show: 'all', query: 'overtime' }, f).groups.flatMap((group) => group.rows)
    expect(found.map((row) => [row.id, row.off])).toContainEqual(['overtimeSteps', 'clock'])
    expect(rows.length).toBe(FACTORY_RULES.length)
    expect(rowsOf(facts).some((row) => row.off)).toBe(false)
  })

  it('switched off by hand while work of it is open: its row says how much', () => {
    const base = designScreen.cases[0]!.model
    const draw = (open: number) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view, { model: { ...base, parts: base.parts.map((fact) => (fact.part === 'clock' ? { ...fact, inUse: true, open } : fact)) } })))
    expect(draw(3)).toContain('3 jobs of it are still open: the search finds them')
    expect(draw(0)).toContain('its records are kept')
  })

  it('the Undo of a switch stands in its own row: a message under an open window cannot be pressed', () => {
    const row = (undo: 'clock' | null, mayChange = true) => {
      const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view, { model: { ...designScreen.cases[0]!.model, undo, mayChange } })))
      return html.slice(html.indexOf('data-part="clock"')).split('</li>')[0]!
    }
    expect(row('clock')).toContain('Undo')
    expect(row(null)).not.toContain('Undo')
    expect(row('clock', false)).not.toContain('Undo')
    expect(readFileSync(new URL('./PartsWindow.tsx', import.meta.url), 'utf8')).not.toContain('doneWithUndo')
  })

  it('the search finds a setting of it and says that it is not used yet; "Parts we use" itself is always found', () => {
    const few = settingsFor(() => true, null, none)
    expect(settingsFor(() => true, null).some((entry) => entry.off)).toBe(false)
    expect(few.filter((entry) => entry.off).map((entry) => entry.id)).toEqual(expect.arrayContaining(['inspectionPlans', 'fixedBreaks']))
    expect(few.find((entry) => entry.id === 'parts')?.off).toBeUndefined()
    expect(placeWords(few.find((entry) => entry.id === 'fixedBreaks')!, f)).toBe('Belongs to: Clock, shifts and skills, not used yet')
    for (const locale of LOCALES) for (const part of PARTS) expect(CATALOGUE[locale]['find']![`part.${part}`], part).toBe(CATALOGUE[locale]['company-parts']![`part.${part}`])
  })
})

describe('the way back after the company one worked in was put away', () => {
  const store = new Map<string, string>()
  const session = { getItem: (key: string) => store.get(key) ?? null, removeItem: (key: string) => void store.delete(key), setItem: (key: string, value: string) => void store.set(key, value) }
  const keep = (value: unknown) => store.set('factory:company-put-away', typeof value === 'string' ? value : JSON.stringify(value))

  it('comes along once, for ten minutes, and never from something that is not it', () => {
    vi.stubGlobal('window', { sessionStorage: session })
    const away = { id: 'c1', version: 4, name: 'Seed B' }
    keep({ ...away, at: 1000 })
    expect(takeAway(2000)).toEqual(away)
    expect(takeAway(2000)).toBeNull()
    keep({ ...away, at: 1000 })
    expect(takeAway(1000 + 10 * 60_000 + 1)).toBeNull()
    for (const wrong of ['{', { id: 'c1' }, { ...away, version: '4', at: 1 }]) {
      keep(wrong)
      expect(takeAway(2)).toBeNull()
    }
    vi.stubGlobal('window', { get sessionStorage(): never { throw new Error('blocked') } })
    expect(takeAway()).toBeNull()
    vi.unstubAllGlobals()
  })
})
