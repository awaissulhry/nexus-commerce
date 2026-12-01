import { readFileSync } from 'node:fs'
import { createElement, useContext, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { OfficeChatStateContext, type OfficeChatState } from '../../areas/_shared/chat-panel/state'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { OfficeSessionProvider, useOfficeSession } from '../../lib/session/context'
import { companyPrefix, type OfficeSession } from '../../lib/session/session'
import { OfficeChatPanelHost } from './chat/OfficeChatPanel'
import { OfficeShell } from './OfficeShell'

/**
 * owr-b-33 (research Q3; the lead's decision: the chat list stays ACROSS companies by grants) — the office chat host gets the ADDRESS's
 * company: the company session sits around the whole shell (OfficeShell.tsx), so S1's chat host, the top bar's Chat, the panel and its
 * docked threads read it — the host's client sends `x-factory-company`, the threads' links are `/w/<company>/…` (never `/w//…`). Above it
 * sits the office layout's session, whose company is null in a tenant of several companies. One provider, one host, one page.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/w/BETA/sales/orders',
  useSearchParams: () => new URLSearchParams(''),
}))

const COMPANY_A = { id: 'c-a', code: 'ALPHA', name: 'Brand Alpha works' }
const COMPANY_B = { id: 'c-b', code: 'BETA', name: 'Beta works' }
/** The office layout's session (app/(office)/layout.tsx): a tenant of two companies starts in none. */
const OFFICE_LAYOUT: OfficeSession = {
  user: { id: 'u-sam', email: 'sam@example.com', displayName: 'Sam Sales', locale: 'en' },
  tenant: { id: '0190f0e2-c0c0-7000-8000-0000000000b3', slug: 'demo', name: 'Demo tenant' },
  company: null,
  companies: [COMPANY_A, COMPANY_B],
  sites: [],
  allSites: false,
  permissions: [...new Set([...templateOf('owner')!.permissions, 'threads.read'])],
  mfa: { enabled: false, required: false, satisfied: true },
}
/** The company layout's session for `/w/BETA/…` (w/[company]/layout.tsx): the same person, the address's company. */
const AT_BETA: OfficeSession = { ...OFFICE_LAYOUT, company: COMPANY_B }

const seen: { state: OfficeChatState | null; prefix: string | null } = { state: null, prefix: null }
/** Sits where the page sits (inside the chat host): the host's state, and the prefix the docked threads build from the session. */
function Probe(): ReactElement {
  seen.state = useContext(OfficeChatStateContext)
  seen.prefix = companyPrefix(useOfficeSession().company?.code ?? '')
  return createElement('p', { className: 'owr-b-33-probe', children: 'the page' })
}

/** The API clients are made while the tree renders (they keep the fetch of that moment): stub first, then render. */
function stubFetch(): { url: string; headers: Headers }[] {
  const calls: { url: string; headers: Headers }[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) })
    return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })
  })
  return calls
}
/** The host's client asks for the top bar's count: the headers it sent. */
async function countHeaders(calls: { url: string; headers: Headers }[]): Promise<Headers | undefined> {
  await seen.state!.api.count().catch(() => undefined)
  return calls.find((call) => call.url.includes('/chat/count'))?.headers
}
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

afterEach(() => {
  vi.unstubAllGlobals()
  seen.state = null
  seen.prefix = null
})

describe('owr-b-33 — the office chat host gets the address\'s company', () => {
  it('the live shell at /w/BETA under the office layout\'s company-less session: the host\'s client sends x-factory-company BETA', async () => {
    const calls = stubFetch()
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        locale: 'en',
        messages: messagesFor('en', ['shell', 'ds-words']),
        children: createElement(OfficeSessionProvider, { session: OFFICE_LAYOUT, children: createElement(OfficeShell, { session: AT_BETA, company: 'BETA', children: createElement(Probe) }) }),
      }),
    )
    // one page, one host (no double mount): the page drawn once, inside the host
    expect(html.split('owr-b-33-probe').length - 1).toBe(1)
    expect(seen.state).not.toBeNull()
    expect(seen.state!.prefix).toBe('/w/BETA')
    // the person's companies ride along: a row of the other company opens in ITS company (host.ts chatPrefixOf)
    expect(seen.state!.companies).toEqual([COMPANY_A, COMPANY_B])
    const headers = await countHeaders(calls)
    expect(headers).toBeDefined()
    expect(headers!.get('x-factory-company')).toBe('BETA')
    // the docked threads' links (DockedOfficeThread, use-record-thread): /w/BETA/…, never /w//…
    expect(seen.prefix).toBe('/w/BETA')
  })

  it('the cause (before owr-b-33): a host under the office layout\'s session alone sends no company and its threads link /w//…', async () => {
    const calls = stubFetch()
    renderToStaticMarkup(createElement(OfficeSessionProvider, { session: OFFICE_LAYOUT, children: createElement(OfficeChatPanelHost, { prefix: '/w/BETA', children: createElement(Probe) }) }))
    const headers = await countHeaders(calls)
    expect(headers).toBeDefined()
    expect(headers!.get('x-factory-company')).toBeNull()
    expect(seen.prefix).toBe('/w/')
  })

  it('one provider around the whole shell (the host inside it), one host; the docked threads build their links from that session', () => {
    const shell = read('./OfficeShell.tsx')
    expect(shell.match(/<OfficeSessionProvider\b/g)).toHaveLength(1)
    expect(shell.indexOf('<OfficeSessionProvider session={session}>')).toBeLessThan(shell.indexOf('<OfficeShellView'))
    expect(shell.indexOf('</OfficeShellView>')).toBeLessThan(shell.indexOf('</OfficeSessionProvider>'))
    const view = read('./view/OfficeShellView.tsx')
    expect(view.match(/<OfficeChatPanelHost\b/g)).toHaveLength(1)
    const docked = read('../../areas/_shared/record-thread/DockedOfficeThread.tsx')
    expect(docked).toContain('const session = useOfficeSession()')
    expect(docked).toContain("prefix: companyPrefix(session.company?.code ?? ''),")
    const thread = read('../../areas/_shared/record-thread/use-record-thread.ts')
    expect(thread).toContain("const prefix = companyPrefix(session.company?.code ?? '')")
  })
})
