import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { dsWordsFor, dsWordsForFloorUrdu, useDsWords } from '../lib/i18n/ds-parts'
import { relativeTime } from '../lib/i18n/ds-labels'
import { CATALOGUE, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { FLOOR_NAMESPACES } from './tasks/routes'

/**
 * owr-a-gh-floor-words-2 (glitch hunt, the Urdu walk W6–W9; lead 43): the floor shows its own words in the floor's language —
 * W6: the basket page says its refusal when drawn (it fixed the words at its first read, before the person's language was known: an
 * Urdu worker read the Italian "Nessun cesto…"); W7–W9: the design system's words the floor shows (a help call's status, durations,
 * "Read aloud") come from the floor catalogue `floor-ds` in Urdu, the "ago" ladder in Urdu; the office and an Italian or English floor
 * read `ds-words` as before.
 */

const flat = (o: object, p = ''): [string, unknown][] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, unknown]]))

describe('owr-a-gh-floor-words-2', () => {
  it('W6: the basket page keeps how to say its refusal, and says it when drawn', () => {
    const page = readFileSync(new URL('./basket/page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("{ readonly state: 'refused'; readonly say: (t: Translate) => string }")
    expect(page).toContain("say: (t) => t('page.notFound')")
    expect(page).toContain('refusal: load.state === \'refused\' ? load.say(tb) : null')
    expect(page).not.toMatch(/state: 'refused', words: /)
  })

  it('floor-ds is a floor catalogue: the ds-words keys the floor shows, it and en word for word, every one in Urdu', () => {
    expect(FLOOR_NAMESPACES).toContain('floor-ds')
    for (const locale of ['it', 'en'] as const) {
      const ds = CATALOGUE[locale]['ds-words']!
      for (const [key, value] of Object.entries(CATALOGUE[locale]['floor-ds']!)) expect(value, `${locale} ${key}`).toBe(ds[key])
    }
    expect(Object.keys(URDU['floor-ds']!).sort()).toEqual(Object.keys(CATALOGUE.en['floor-ds']!).sort())
    expect(flat(CATALOGUE.en['floor-ds']!).length).toBe(81)
  })

  it('W7–W9: on the floor in Urdu the DS words are Urdu (call status, durations, read aloud), the "ago" ladder too; else as before', () => {
    const ur = dsWordsForFloorUrdu()
    const en = dsWordsFor('en')
    expect(ur.floorCard.status).toBe(URDU['floor-ds']!['floorCard.status'])
    expect(ur.timeline.notYet).toBe(URDU['floor-ds']!['timeline.notYet'])
    expect(ur.readAloud.read).toBe(URDU['floor-ds']!['readAloud.read'])
    expect(en.floorCard.status).toBe('Status')
    expect(relativeTime('2026-11-17T08:00:00.000Z', Date.parse('2026-11-17T08:00:00.000Z'), 'en', 'ur-PK')).toMatch(/[\u0600-\u06FF]/)
    expect(relativeTime('2026-11-17T08:00:00.000Z', Date.parse('2026-11-17T08:00:00.000Z'), 'en')).toMatch(/now/)
    function Says(): ReactElement {
      return createElement('p', null, useDsWords().floorCard.status)
    }
    const onFloor = (spoken: 'ur' | 'en'): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(FloorWordsProvider, { locale: spoken }, createElement(Says))))
    expect(onFloor('ur')).toContain(URDU['floor-ds']!['floorCard.status'])
    expect(onFloor('en')).toContain('Status')
    expect(renderToString(createElement(I18nProvider, { locale: 'it', messages: {} }, createElement(Says)))).toContain(CATALOGUE.it['ds-words']!['floorCard.status'])
  })
})
