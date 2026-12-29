import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'
import { I18nProvider } from '../lib/i18n/provider'
import { messagesFor } from '../lib/i18n/messages'
import { designScreen as documents } from './document/fixtures'
import { designScreen as tracking } from './tracking/fixtures'

/**
 * A customer never reads the office's own numbers (SO-…, SH-…): every customer shares those series, so a number of them says how much we
 * sell and ship to the others. The pages that a customer opens from a mail name the delivery by its delivery note and the order as they
 * count it. Every drawn case of each page, in both languages, with what a screen reader hears.
 */
describe('the pages of a link', () => {
  for (const [name, screen] of [['the papers of a delivery', documents], ['follow your order', tracking]] as const) {
    it(`${name}: no number of our own series`, () => {
      for (const locale of ['it', 'en'] as const) {
        for (const entry of screen.cases) {
          const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, createElement(screen.view as never, { model: entry.model })))
          expect(ourSeriesIn(html), `${entry.id} ${locale}`).toBeNull()
          expect(html, `${entry.id} ${locale}`).not.toMatch(/\{(?:named|name|number)\}|undefined/)
        }
      }
    })
  }
})
