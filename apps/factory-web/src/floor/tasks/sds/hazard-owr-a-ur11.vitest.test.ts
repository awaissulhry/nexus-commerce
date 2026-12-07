import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { baseLocaleOf, type FloorLocale } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../routes'
import { designScreen } from './fixtures'

/**
 * owr-a-ur11 (the floor in Urdu; lead 43: the words a worker must understand at once): the cabinet reader's signal word (Danger /
 * Warning) and the GHS pictograms' names (their accessible name and title; "No pictogram" shows) came from the office's
 * plant-chemicals, which has no Urdu. They are a floor catalogue now, `floor-hazard` (the same 12 keys, the same Italian and English);
 * the office keeps plant-chemicals. Units and the sheet's language name stay the office's.
 */

const KEYS = ['signal.DANGER', 'signal.WARNING', 'ghs.none', 'ghs.GHS01', 'ghs.GHS02', 'ghs.GHS03', 'ghs.GHS04', 'ghs.GHS05', 'ghs.GHS06', 'ghs.GHS07', 'ghs.GHS08', 'ghs.GHS09']

function onFloor(spoken: FloorLocale): string {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  const model = designScreen.cases.find((entry) => entry.id === 'cabinet')!.model
  const tree: ReactElement = createElement(I18nProvider, { locale: baseLocaleOf(spoken), messages: messagesFor(spoken, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: spoken }, createElement(View, { model })))
  return renderToString(tree)
}

describe('owr-a-ur11 — the hazard words in the floor\'s languages', () => {
  it('floor-hazard is a floor catalogue: the 12 keys, Italian and English the same as the office\'s, every one in Urdu', () => {
    expect(FLOOR_NAMESPACES).toContain('floor-hazard')
    for (const locale of ['it', 'en'] as const) {
      expect(Object.keys(CATALOGUE[locale]['floor-hazard']!).sort(), locale).toEqual([...KEYS].sort())
      for (const key of KEYS) expect(CATALOGUE[locale]['floor-hazard']![key], `${locale} ${key}`).toBe(CATALOGUE[locale]['plant-chemicals']![key])
    }
    for (const key of KEYS) expect(URDU['floor-hazard']![key], key).toMatch(/[\u0600-\u06FF]/)
  })

  it('on the floor in Urdu the cabinet reader says the signal word and names the pictograms in Urdu; in English as before', () => {
    const ur = onFloor('ur')
    expect(ur).toContain(URDU['floor-hazard']!['signal.DANGER'])
    expect(ur).toContain(URDU['floor-hazard']!['signal.WARNING'])
    expect(ur).toContain(`GHS02 · ${URDU['floor-hazard']!['ghs.GHS02']}`)
    expect(ur).not.toContain('>Danger<')
    const en = onFloor('en')
    expect(en).toContain('>Danger<')
    expect(en).toContain('GHS02 · Flame')
  })

  it('the reader takes them from floor-hazard (source)', () => {
    const view = readFileSync(new URL('./view/SdsView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("const hazard = useT('floor-hazard')")
    expect(view).toContain('<SignalWord word={chemical.signalWord} say={hazard} />')
    expect(view).toContain('<GhsMarks codes={chemical.ghsPictograms} say={hazard} big />')
  })
})
