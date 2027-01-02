import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WordLists } from '../../../../lib/i18n/lists'
import { LOCALES } from '../../../../lib/i18n/locales'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { DRAFTS_NAMESPACES } from './drafts/view/CustomerDraftsList'
import { designScreen as quotesScreen, type QuotesTabCase } from './quotes-tab/fixtures'
import { INCOMING_LIST_WORDS, QUOTES_LIST_WORDS, QUOTES_TAB_WORDS } from './quotes-tab/words'
import { TAB_WORDS } from './tab-words'

/** The server's page writes down which word lists it drew with (lib/i18n/lists.tsx): here the tab is drawn that way, and its lists are read from there. */
const page = vi.hoisted(() => ({ line: null as (() => unknown) | null }))
vi.mock('next/navigation', async (actual) => ({ ...(await actual<object>()), useServerInsertedHTML: (make: () => unknown) => void (page.line = make) }))

const drawnWith = (id: string): readonly string[] => {
  const model = quotesScreen.cases.find((item) => item.id === id)!.model
  const view = createElement(quotesScreen.view as ComponentType<{ model: QuotesTabCase }>, { model })
  const draw = () => {
    renderToString(createElement(WordLists, { version: 'v1', children: createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, view) }))
    return renderToString(page.line!() as never)
  }
  // What a program reads once for good is the page's, not the tab's: the second drawing does not read it.
  draw()
  return [...new Set([...draw().matchAll(/en\/([\w-]+)/g)].map((found) => found[1]!))]
}

describe('the words of a tab are asked for while the customer is still read', () => {
  it('Quotes & incoming: every list it draws with is named', () => {
    for (const id of ['busy', 'role-sales', 'role-production', 'phone', 'drafts-only', 'door-writing', 'all-closed']) {
      const lists = drawnWith(id)
      expect(lists, id).toContain('before-order')
      for (const list of lists) expect(QUOTES_TAB_WORDS, `${id}: ${list}`).toContain(list)
    }
    for (const list of [...INCOMING_LIST_WORDS, ...QUOTES_LIST_WORDS]) expect(QUOTES_TAB_WORDS).toContain(list)
  })

  it('each list alone names what it draws with: what stands under it waits for these', () => {
    const around = ['before-order', ...DRAFTS_NAMESPACES]
    // Production reads the requests and no quote, Finance the quotes and no request.
    for (const list of drawnWith('role-production')) expect([...INCOMING_LIST_WORDS, ...around], list).toContain(list)
    for (const list of drawnWith('role-finance')) expect([...QUOTES_LIST_WORDS, ...around], list).toContain(list)
  })

  it('each of them is a list there is, in each language', () => {
    for (const lists of Object.values(TAB_WORDS)) for (const list of lists) for (const locale of LOCALES) expect(Object.keys(messagesFor(locale, [list])[list] ?? {}).length, `${locale}/${list}`).toBeGreaterThan(0)
  })

  it('the page asks for the lists of the tab it shows, also of one that is opened by a press', () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(source('./CustomerRecord.tsx')).toContain('useTabWords(tab)')
    expect(source('./tab-words.ts')).toContain('[language, tab]')
  })
})
