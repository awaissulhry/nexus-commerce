import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { customerPickHeld, FIELDS_NS } from './model'

/**
 * gh-b-11 (glitch hunt 2026-12-07, BASE B22): an Administrator without the customers' right (parties.view) picked "For one customer
 * only" in Admin › Fields › New field: the customer search (GET /parties, parties.view in factory-api modules/parties/manifest.ts)
 * was answered 403 and Add field waited for a customer for ever. Now the choice is held with the words saying why, and the page
 * searches nothing. Made-up rights.
 */

// The DS Modal opens only after hydration: drawn in place here (as fields.vitest.test.ts does), so the dialog's choice is drawn.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), subtitle as never, children as never, footer as never) : null
  return { ...actual, Modal }
})

const page = readFileSync(new URL('./FieldsPage.tsx', import.meta.url), 'utf8')
const View = designScreen.view as ComponentType<{ model: unknown }>
const addField = designScreen.cases.find((item) => item.id === 'add-field')!.model
const draw = (model: unknown, locale: (typeof LOCALES)[number]) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
const html = (text: string) => text.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;')
const ONE_HELD = /<input(?=[^>]*name="fw-flds-customer")(?=[^>]*value="one")(?=[^>]*disabled="")[^>]*>/

describe('gh-b-11 — "For one customer only" is held without the customers\' right, and nothing is searched', () => {
  it('held without parties.view (the right GET /parties asks), open with it', () => {
    expect(customerPickHeld(['fields.view', 'fields.manage'])).toBe('customer.cannotSearch')
    expect(customerPickHeld([])).toBe('customer.cannotSearch')
    expect(customerPickHeld(['fields.view', 'fields.manage', 'parties.view'])).toBeNull()
  })

  it('the page searches the customers only when the choice is not held, and hands the reason to the dialog', () => {
    expect(page).toMatch(/const customerHeld = customerPickHeld\(session\.permissions\)/)
    expect(page).toMatch(/const picking = !customerHeld && dialog\?\.kind === 'field' && dialog\.mode === 'new' && dialog\.draft\.forCustomer === 'one'/)
    expect(page).toMatch(/if \(!picking\) \{\s*setCustomerFound\(null\)\s*return\s*\}/)
    expect(page).toMatch(/customerHeld, \/\/ gh-b-11/)
  })

  for (const locale of LOCALES) {
    it(`the dialog draws "One customer only" held with the words saying why (${locale}); with the right it is offered`, () => {
      const why = CATALOGUE[locale][FIELDS_NS]!['customer.cannotSearch']!
      const hint = CATALOGUE[locale][FIELDS_NS]!['customer.oneHint']!
      expect(why.length).toBeGreaterThan(20)
      const held = draw({ ...(addField as object), customerHeld: 'customer.cannotSearch' }, locale)
      expect(held).toMatch(ONE_HELD)
      expect(held).toContain(html(why))
      const open = draw(addField, locale)
      expect(open).not.toMatch(ONE_HELD)
      expect(open).not.toContain(html(why))
      expect(open).toContain(html(hint.slice(0, hint.indexOf('{'))))
    })
  }
})
