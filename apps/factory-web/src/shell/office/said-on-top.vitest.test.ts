import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TestModeBanner } from '../../areas/finance/invoices/test-mode/TestModeBanner'
import { I18nProvider } from '../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../lib/session/context'
import type { OfficeSession } from '../../lib/session/session'
import { PAGE_WAITS } from '../../lib/stand-still/page-waits'
import { allSaidOnTop, EInvoicingSaidOnTop, type SaidOnTop } from './said-on-top'

/** The strip over every page says that e-invoicing is in test mode: a page under it says it only of a company the strip does not speak for. */
const session = (...ids: string[]) => ({ permissions: ['invoices.view'], companies: ids.map((id) => ({ id, code: id, name: id })), company: null }) as unknown as OfficeSession
const page = (top: SaidOnTop | null, of: OfficeSession, props: { companyId?: string; always?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(I18nProvider, { locale: 'en', messages: {}, children: createElement(OfficeSessionProvider, { session: of, children: createElement(EInvoicingSaidOnTop.Provider, { value: top }, createElement(TestModeBanner, props)) }) }),
  )

/** The page waits for the line: it is asked. */
const ASKED = `<style>${PAGE_WAITS}</style>`

describe('the test mode of e-invoicing is said once', () => {
  it('under a strip that speaks for all the page shows, the page asks nothing and says nothing', () => {
    expect(page({ companyId: 'a' }, session('a'))).toBe('')
    expect(page({ companyId: 'a' }, session('a', 'b'), { companyId: 'a' })).toBe('')
    expect(page({ companyId: null }, session('a', 'b'))).toBe('')
  })

  it('another company is still the page’s to name, and so is everything when the strip says nothing', () => {
    expect(page({ companyId: 'a' }, session('a', 'b'))).toBe(ASKED)
    expect(page({ companyId: 'a' }, session('a', 'b'), { companyId: 'b' })).toBe(ASKED)
    expect(page(null, session('a'))).toBe(ASKED)
    expect(allSaidOnTop(null, [])).toBe(false)
  })

  it('Finance settings say who answers: always', () => {
    expect(page({ companyId: 'a' }, session('a'), { companyId: 'a', always: true })).toBe(ASKED)
  })
})
