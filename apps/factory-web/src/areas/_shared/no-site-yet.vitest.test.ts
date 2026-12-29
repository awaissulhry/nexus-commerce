import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { catalogueFor, createTranslator } from '../../lib/i18n/messages'
import { noSiteYet } from './no-site-yet'

/** A page that is kept per site, before there is one: who makes the sites is never told that their role reaches none. */
describe('no site yet', () => {
  const pages = [['floor-rules', 'fr'], ['warehouse-locations', 'lc']] as const

  it('who may make a site reads that there is none, with the button to the first one', () => {
    for (const locale of LOCALES)
      for (const [catalogue, of] of pages) {
        const says = noSiteYet('/w/DEMO', true, createTranslator(locale, catalogueFor(locale, catalogue, 'office')), of, 'company-b')
        expect([says.title, says.description].join(' '), `${locale} ${catalogue}`).not.toMatch(/ruolo|role|noSites/)
        expect(renderToStaticMarkup(createElement('div', null, says.action))).toContain('href="/w/DEMO/admin/companies?new=site&amp;company=company-b"')
      }
  })

  it('everybody else reads both reasons, and no button', () => {
    const it = createTranslator('it', catalogueFor('it', 'floor-rules', 'office'))
    const says = noSiteYet('/w/DEMO', false, it, 'fr', 'company-b')
    expect(says.description).toBe('Questa società non ha ancora uno stabilimento, oppure il tuo ruolo non ne raggiunge nessuno.')
    expect(says.action).toBeUndefined()
  })
})
