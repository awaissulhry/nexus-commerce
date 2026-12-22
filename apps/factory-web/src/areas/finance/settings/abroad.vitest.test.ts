import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'

/** The Italian tax office is Italy's: a company with its address in another country reads nothing of it on Finance › Settings. */
const draw = (country: string | null): string => {
  const model = structuredClone(designScreen.cases[0]!.model) as unknown as { settings: { settings: { value: { companies: { identity: { address: { country: string } | null } | null }[] } } } }
  for (const company of model.settings.settings.value.companies) if (company.identity) company.identity.address = country === null ? null : { ...(company.identity.address ?? { line1: 'x', line2: null, postalCode: '1', city: 'x', province: null }), country } as never
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(designScreen.view as never, { model })))
}
const said = ['settings.sdi.title', 'settings.archive.title'].map((key) => CATALOGUE.en['finance']![key]!)

describe('Finance › Settings of a company', () => {
  it('in Italy, and while its country is not known, says the tax office and the archive; abroad it does not', () => {
    expect(said.every(Boolean)).toBe(true)
    for (const title of said) {
      expect(draw('IT'), title).toContain(`>${title}<`)
      expect(draw(null), title).toContain(`>${title}<`)
      expect(draw('PK'), title).not.toContain(`>${title}<`)
    }
    expect(draw('PK')).not.toContain('bookkeeper sends')
  })
})
