import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { CUSTOMER_PEOPLE, portalModel } from './demo'
import { portalPeopleOf, seeLevelOf } from './design'
import { LEVELS } from './limits/model'
import type { PortalAccessModel } from './model'
import { PortalAccessView } from './view/PortalAccessView'

/**
 * owr-s2-10b step 2 (O9; prototype rec.js:246-252; `LF2/look/S2.md` row C-O9) — the customer's Portal settings as the design: the four
 * cards first (Portal · What they see · Production · Asks that wait for the customer), today's cards in ONE closed "More"; a supplier's
 * Portal access unchanged. Written, not run (Owner rule: checks only at the end).
 */

const draw = (model: PortalAccessModel, face?: 'design' | 'classic', locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal-access']) }, createElement(PortalAccessView, { model, parts: ['settings', 'preview', 'limits', 'requests'], ...(face ? { face } : {}) })))

describe('O9: who the Portal card lists, the level', () => {
  it('the portal’s people but who left, Active first, then Invited, Suspended (the People card’s order)', () => {
    const people = portalPeopleOf(CUSTOMER_PEOPLE)
    expect(people.some((person) => person.status === 'DEACTIVATED')).toBe(false)
    const rank = people.map((person) => ['ACTIVE', 'INVITED', 'SUSPENDED'].indexOf(person.status))
    expect([...rank].sort((a, b) => a - b)).toEqual(rank)
  })

  it('What they see says the saved level; null while the limits read', () => {
    const limits = portalModel('customers').limits!.read!
    expect(seeLevelOf(limits)).toBe(limits.production.level)
    expect(seeLevelOf(null)).toBeNull()
    expect(LEVELS).toEqual(['STATUS', 'PROGRESS', 'GATES', 'QUALITY'])
  })

  // owr-s2-19 step 1 (moved on purpose): the card no longer groups our portal asks by record (`asksByRecordOf` is gone) — it draws
  // owr-s2-9c's per-order customer waits (./waits.vitest.test.ts pins the rows, the count, the door and the wall).
  it('the asks card reads the waits, never our portal asks grouped by record', () => {
    const view = readFileSync(new URL('./view/PortalDesignCards.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('asksByRecordOf')
    expect(view).toContain('const waits = model.waits ?? null')
    expect(readFileSync(new URL('./design.ts', import.meta.url), 'utf8')).not.toContain('asksByRecordOf')
  })
})

describe('O9: the design’s four cards first, today’s in ONE closed More', () => {
  it('Portal (Invite a person, Has a login) · What they see (four chips) · Production · Asks — before the closed More', () => {
    const html = draw(portalModel('customers'), 'design')
    const at = (words: string) => html.indexOf(words)
    for (const words of ['Invite a person', 'Has a login', 'What they see', 'This customer sees:', 'Asks that wait for the customer']) expect(html).toContain(words)
    for (const chip of ['>Status<', '>Progress<', '>Gates<', '>Quality<']) expect(html).toContain(chip)
    expect(at('id="portal-people"')).toBeLessThan(at('id="portal-see"'))
    expect(at('id="portal-see"')).toBeLessThan(at('id="portal-production"'))
    expect(at('id="portal-production"')).toBeLessThan(at('id="portal-asks"'))
    // ONE closed More (a native details, no `open`) after the cards, holding today's cards: the switch, Preview, Limits, Requests
    expect(html.match(/<details/g)).toHaveLength(1)
    expect(html).not.toMatch(/<details[^>]*\bopen\b/)
    expect(at('id="portal-asks"')).toBeLessThan(at('<details'))
    expect(at('<details')).toBeLessThan(at('Open preview'))
  })

  it('the portal off says so in one sentence; nobody yet says it', () => {
    const base = portalModel('customers')
    const off = draw({ ...base, access: { ...base.access!, people: [], settings: { ...base.access!.settings, portalOn: false } } }, 'design')
    expect(off).toContain('The portal is off for')
    const nobody = draw({ ...base, access: { ...base.access!, people: [] } }, 'design')
    expect(nobody).toContain('Nobody of this customer has a login yet.')
  })

  // owr-s2-19 step 1 (moved to the new truth): the calm line is the design's "Nothing waits for the customer." over the waits read; a failed
  // waits read has its own Try again (the rest of the tab still draws).
  it('nothing waits: the calm line; a failed waits read: its own Try again (the rest of the tab still draws)', () => {
    const base = portalModel('customers')
    expect(draw({ ...base, waits: { orders: [], problem: null, pictures: null } }, 'design')).toContain('Nothing waits for the customer.')
    const failed = draw({ ...base, waits: { orders: null, problem: 'problem.unavailable', pictures: null } }, 'design')
    expect(failed).toContain('What they see')
    expect(failed).not.toContain('Nothing waits for the customer.')
  })

  it('the classic face (a supplier’s Portal access, the default) draws no design card', () => {
    const html = draw(portalModel('customers'))
    expect(html).not.toContain('Asks that wait for the customer')
    expect(html).not.toContain('<details')
  })

  it('a chip press saves that level through the limits’ own Apply (its fresh code too), held in words without the right', () => {
    const view = readFileSync(new URL('./view/PortalDesignCards.tsx', import.meta.url), 'utf8')
    expect(view).toContain('actions?.limits?.onApply?.({ ...limitsDraftOf(read.production), level: next })')
    expect(view).toContain('heldWords(t, limitsHeld(read))')
  })

  it('the customer page asks the design face; the supplier’s Portal access does not', () => {
    const record = readFileSync(new URL('../record/CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(record).toContain('parts={PORTAL_SETTINGS_PARTS} face="design"')
    expect(readFileSync(new URL('./PortalAccess.tsx', import.meta.url), 'utf8')).toContain('face={face}')
  })
})

describe('O9: every word in en and it, the same placeholders, no "⋯"', () => {
  it('design.* of portal-access', () => {
    const en = CATALOGUE.en['portal-access'] as Record<string, string>
    const keys = Object.keys(en).filter((key) => key.startsWith('design.'))
    expect(keys.length).toBeGreaterThan(25)
    for (const level of LEVELS) expect(keys).toEqual(expect.arrayContaining([`design.see.chip.${level}`, `design.see.line.${level}`]))
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['portal-access'] as Record<string, string>
      for (const key of keys) {
        expect(words[key], `${locale} ${key}`).toBeTruthy()
        expect(words[key]).not.toContain('⋯')
        expect((words[key]!.match(/\{\w+\}/g) ?? []).sort(), key).toEqual((en[key]!.match(/\{\w+\}/g) ?? []).sort())
      }
    }
  })
})
