import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EbayDescriptionStudio } from './EbayDescriptionStudio'

describe('shared theme editor embedded in Product Presentation', () => {
  it('exposes shared saving and preview without listing-update controls', () => {
    const html = renderToStaticMarkup(createElement(EbayDescriptionStudio, { open: true, embedded: true, marketplace: 'IT', accountId: 'account-b', aliasKey: 'alternate', allowPublish: false, onClose: () => {} }))
    expect(html).toContain('A change here changes every listing that uses the theme')
    expect(html).toContain('Save the theme')
    expect(html).toContain('Market')
    expect(html).not.toContain('Send to eBay')
    expect(html).not.toContain('description-push-button')
    expect(html).not.toContain('Tick a product to send')
  })
})

