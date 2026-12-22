import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'

/**
 * The Italian tax office is Italy's: a company with its address in another country reads nothing of it on Finance › Settings, neither as a
 * topic of the list nor when an old address asks for that topic. Which country it is, the topics' answer says (GET of the topics: `inItaly`).
 */
const draw = (id: 'finance' | 'abroad'): string => {
  const model = structuredClone(designScreen.cases.find((entry) => entry.id === id)!.model) as { settings: { topic: string } }
  model.settings.topic = 'taxOffice'
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view as never, { model })))
}
const said = ['settings.sdi.title', 'settings.archive.title'].map((key) => CATALOGUE.en['finance']![key]!)

describe('Finance › Settings of a company', () => {
  it('in Italy the topic says the tax office and the archive; abroad neither stands there, also when it is asked for', () => {
    expect(said.every(Boolean)).toBe(true)
    const [italy, abroad] = [draw('finance'), draw('abroad')]
    for (const title of said) {
      expect(italy, title).toContain(`>${title}<`)
      expect(abroad, title).not.toContain(`>${title}<`)
    }
    expect(abroad).not.toContain('bookkeeper sends')
  })
})
