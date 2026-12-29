import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'

const drawn = (id: string, over: object = {}): string => {
  const { model } = designScreen.cases.find((entry) => entry.id === id)!
  const View = designScreen.view as unknown as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell', 'admin', 'lists']) }, createElement(View, { model: { ...(model as object), ...over } })))
}

describe('a new site says what it needs', () => {
  it('a warehouse leads to its places, a plant to its lines', () => {
    const warehouse = drawn('warehouse-empty')
    expect(warehouse).toContain('Un magazzino è fatto di posti, non di linee')
    // Its own company's page, whatever company one works in: the page shows only that company's warehouses.
    const { model } = designScreen.cases.find((entry) => entry.id === 'warehouse-empty')! as unknown as { model: { structure: { company: { code: string }; site: { id: string } } } }
    expect(warehouse).toContain(`href="/w/${model.structure.company.code}/warehouse/locations?site=${model.structure.site.id}"`)
    expect(drawn('warehouse-empty', { prefix: '/w/OTHER' })).toContain(`href="/w/${model.structure.company.code}/warehouse/locations`)
    expect(warehouse).not.toContain('non ha ancora linee')
    expect(drawn('structure-empty')).toContain('non ha ancora linee')
  })

  it('who may not make places reads it without the button', () => {
    const { model } = designScreen.cases.find((entry) => entry.id === 'warehouse-empty')!
    expect(drawn('warehouse-empty', { can: { ...(model as { can: object }).can, places: false } })).not.toContain('/warehouse/locations?site=')
  })
})
