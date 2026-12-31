import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { baseLocaleOf, type FloorLocale } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider, useT } from '../lib/i18n/provider'
import { WithMessages } from '../record-panels/i18n'
import { designScreen as sdsScreen } from './tasks/sds/fixtures'
import { FLOOR_NAMESPACES } from './tasks/routes'

/**
 * owr-a-gh12 (glitch hunt, the floor in Urdu): a floor screen that brings its own catalogues (`WithMessages`: Safety data sheets,
 * Subcontract kits, Receive a return, and the reason tiles of Line view, Training, My day, Incident, Machine) read them in the page's
 * locale — on the floor in Urdu that is Urdu's BASE, English — and spread them OVER the floor app's Urdu, so the screen spoke English.
 * Now, on the floor in Urdu (`useFloorLanguage() === 'ur'`), WithMessages reads Urdu over English, as the floor app does; off the floor
 * (null) and in Italian or English nothing changes.
 */

const RTL = /[\u0600-\u06FF]/

/** The floor app's frame (FloorApp.tsx): the words' base locale + the floor language's catalogues, and the floor language below. */
function onFloor(spoken: FloorLocale, child: ReactNode): ReactElement {
  return createElement(I18nProvider, { locale: baseLocaleOf(spoken), messages: messagesFor(spoken, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: spoken }, child))
}

/** The 'floor' catalogue's first key whose Urdu differs from its English. */
const KEY = Object.keys(URDU.floor ?? {}).find((key) => URDU.floor![key] !== CATALOGUE.en.floor?.[key])!

function Says(): ReactNode {
  return createElement('p', null, useT('floor')(KEY))
}

const said = (tree: ReactElement) => renderToString(tree)

describe('owr-a-gh12 — WithMessages keeps the floor\'s Urdu', () => {
  it('on the floor in Urdu, a screen\'s own catalogue reads Urdu (Urdu over English)', () => {
    expect(KEY).toBeDefined()
    const html = said(onFloor('ur', createElement(WithMessages, { namespaces: ['floor'] }, createElement(Says))))
    expect(html).toContain(URDU.floor![KEY])
  })

  it('on the floor in English or Italian, and off the floor, nothing changes', () => {
    expect(said(onFloor('en', createElement(WithMessages, { namespaces: ['floor'] }, createElement(Says))))).toContain(CATALOGUE.en.floor![KEY])
    expect(said(onFloor('it', createElement(WithMessages, { namespaces: ['floor'] }, createElement(Says))))).toContain(CATALOGUE.it.floor![KEY])
    const office = createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(WithMessages, { namespaces: ['floor'] }, createElement(Says)))
    expect(said(office)).toContain(CATALOGUE.en.floor![KEY])
  })

  it('a real screen: Safety data sheets (its frame inside its own WithMessages) speaks Urdu on the floor in Urdu, not in English', () => {
    const View = sdsScreen.view as ComponentType<{ model: unknown }>
    const model = sdsScreen.cases.find((entry) => entry.id === 'cabinet')!.model
    expect(said(onFloor('ur', createElement(View, { model })))).toMatch(RTL)
    expect(said(onFloor('en', createElement(View, { model })))).not.toMatch(RTL)
  })

  it('the loader reads the floor language (source)', () => {
    const source = readFileSync(new URL('../record-panels/i18n.tsx', import.meta.url), 'utf8')
    expect(source).toMatch(/const words = useFloorLanguage\(\) === 'ur' \? 'ur' : locale/)
    expect(source).toContain('const here = useListsHere(words, lists, { alone: useContext(WordsAround) })')
    expect(source).toContain('(here ? messagesFor(words, lists) : said.current), [here, words, lists]')
  })
})
