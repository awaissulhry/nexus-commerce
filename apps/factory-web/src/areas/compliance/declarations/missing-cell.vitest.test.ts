import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { COVERAGE } from './_demo/fixtures'
import { Missing } from './view/DeclarationsView'

/** The "Missing" cell as it is drawn: the grid draws its cells only in a browser, so the page's own tests never see it. */
const draw = (row: Parameters<typeof Missing>[0]['row'], locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['compliance-declarations', 'ds-words']) }, createElement(Missing, { row })))

describe('the "Missing" cell', () => {
  const signed = COVERAGE.rows[2]!
  it('says "None" only when the final check lets the goods go', () => {
    expect(draw(signed)).toContain('None')
  })
  it('says that the paper itself is missing, also where no country asks a language', () => {
    const nowhere = { ...signed, open: { none: true, languages: [] } }
    expect(draw(nowhere)).toContain('The whole paper')
    expect(draw(nowhere)).not.toContain('None')
    expect(draw(nowhere, 'it')).toContain('Tutto il documento')
  })
  it('names each language it is open in', () => {
    const html = draw({ ...signed, open: { none: false, languages: ['de'] } })
    expect(html).toContain('DE')
    expect(html).not.toContain('The whole paper')
  })
})
