import { readFileSync } from 'node:fs'
import { createElement, useContext, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { OfficeChatStateContext, type OfficeChatState } from '../../areas/_shared/chat-panel/state'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { OfficeSessionProvider, useOfficeSession } from '../../lib/session/context'
import { companyPrefix, companyPrefixOf, type OfficeSession } from '../../lib/session/session'
import { useRecordThread, type RecordThreadHost } from '../../areas/_shared/record-thread/use-record-thread'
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
    // owr-b-37: the docked window's own links read the thread's ONE prefix (the record's company), never the address's again
    expect(docked).toContain('prefix: base.prefix, // owr-b-37: the record\'s company')
    expect(docked).not.toContain('companyPrefix(')
    const thread = read('../../areas/_shared/record-thread/use-record-thread.ts')
    expect(thread).toContain("const pagePrefix = companyPrefix(session.company?.code ?? '')")
    expect(thread).toContain('const prefix = companyPrefixOf(host.record.companyId, session.company ? [session.company, ...session.companies] : session.companies, pagePrefix) ?? pagePrefix')
  })
})

/** owr-b-37: the prefix the thread hook hands the docked window (`base.prefix`) and builds its cards' links with, for a host on a page. */
const thread: { prefix: string | null } = { prefix: null }
function ThreadProbe({ host }: { host: RecordThreadHost }): ReactElement {
  const { base } = useRecordThread(host)
  thread.prefix = base.prefix
  return createElement('p', { children: 'thread' })
}
function threadPrefixAt(session: OfficeSession, host: RecordThreadHost): string | null {
  thread.prefix = null
  stubFetch()
  renderToStaticMarkup(
    createElement(I18nProvider, {
      locale: 'en',
      messages: messagesFor('en', ['shell', 'ds-words', 'record-thread']),
      children: createElement(OfficeSessionProvider, { session, children: createElement(ThreadProbe, { host }) }),
    }),
  )
  return thread.prefix
}
const ORDER = { type: 'SalesOrder', id: '0190f0e2-5555-7000-8000-0000000000a1' }

describe('owr-b-37 — a docked thread links to ITS record\'s company, not the address\'s', () => {
  it('a company-ALPHA order docked on a /w/BETA page: the thread\'s links are /w/ALPHA/… (place, files, in-project, a task, Mail to sort)', () => {
    expect(threadPrefixAt(AT_BETA, { record: { ...ORDER, companyId: COMPANY_A.id }, title: 'SO-1', recordLabel: 'SO-1' })).toBe('/w/ALPHA')
  })

  it('the page\'s own record (company BETA) and a record of no company: the page\'s address, as before', () => {
    expect(threadPrefixAt(AT_BETA, { record: { ...ORDER, companyId: COMPANY_B.id }, title: 'SO-2', recordLabel: 'SO-2' })).toBe('/w/BETA')
    expect(threadPrefixAt(AT_BETA, { record: { ...ORDER, companyId: null }, title: 'SO-3', recordLabel: 'SO-3' })).toBe('/w/BETA')
  })

  it('the page\'s company counts even when the grants list only another one (the page\'s own record keeps its address)', () => {
    const onlyAlpha: OfficeSession = { ...AT_BETA, companies: [COMPANY_A] }
    expect(threadPrefixAt(onlyAlpha, { record: { ...ORDER, companyId: COMPANY_B.id }, title: 'SO-4', recordLabel: 'SO-4' })).toBe('/w/BETA')
  })

  it('companyPrefixOf: the company\'s code among the person\'s; no company → the given prefix; an unknown company → null (no link)', () => {
    expect(companyPrefixOf(COMPANY_A.id, [COMPANY_A, COMPANY_B], '/w/BETA')).toBe('/w/ALPHA')
    expect(companyPrefixOf(null, [COMPANY_A, COMPANY_B], '/w/BETA')).toBe('/w/BETA')
    expect(companyPrefixOf('c-unknown', [COMPANY_A, COMPANY_B], '/w/BETA')).toBeNull()
  })
})
