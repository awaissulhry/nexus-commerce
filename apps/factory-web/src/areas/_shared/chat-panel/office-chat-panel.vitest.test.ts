import { readFileSync } from 'node:fs'
import { createElement, useContext } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OFFICE_ROWS } from '../../../lib/chat-panel/fixtures'
import { chatCountOf } from '../../../lib/chat-panel/model'
import { ChatPeopleHostContext, NO_PEOPLE_HOST } from '../../../lib/chat-panel/profile/host' // PR-23
import { peopleByCustomerHref } from '../../../lib/chat-panel/profile/model' // owr-s1-19
import { ChatPanelContext } from '../../../lib/record-frame/chat-panel' // PR-23
import { PanelHostContext } from '../../../lib/record-thread/head/panel-place' // PR-23
import { OfficeSessionProvider } from '../../../lib/session/context' // PR-23
import { splitOfficePath, type OfficeSession } from '../../../lib/session/session' // owr-s1-19; PR-23: OfficeSession
import { chatPrefixOf, hostOf, openHrefOf, rowOf } from './host' // owr-b-33: chatPrefixOf, rowOf
import { OfficeChatPanel, OfficeChatPanelHost } from './OfficeChatPanel'
import { chatReadsOf, OfficeChatStateContext } from './state' // gh-b-17; PR-23: OfficeChatStateContext

/**
 * owr-s1-4 step 4.3 — the office's chat panel: a list row → the docked thread's host (record, words, customer, company); General =
 * `Party` + the customer's party; the page's own record goes to the record host (the frame portals its thread: never a second thread);
 * the count null → no number; no session → no context (every frame keeps today's dock).
 */
const source = ['./OfficeChatPanel.tsx', './OfficePanel.tsx'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('')

// owr-b-33: hostOf takes the person's companies (a row opens in ITS company); the address's company here, so every case reads as before.
const COMPANY_A = { id: 'c1', code: 'DEMO', name: 'Demo company' }

describe('a row → its thread host', () => {
  it('an order: SalesOrder + id + company; recordLabel = title.ref; its customer; Open the order = the order page', () => {
    const row = OFFICE_ROWS[1]!
    const host = hostOf(row, { type: 'SalesOrder', id: 'so-0107', label: 'SEED-SO-0107' }, 'SEED-SO-0107 · Race suits 2027', '/w/DEMO', [COMPANY_A])
    expect(host.record).toEqual({ type: 'SalesOrder', id: 'so-0107', companyId: 'c1' })
    expect(host.recordLabel).toBe('SEED-SO-0107')
    expect(host.party).toEqual({ id: 'p1', name: 'Seed Racing' })
    expect(host.recordHref).toBe('/w/DEMO/sales/orders/so-0107')
  })
  it('General = the customer\'s own thread (Party + its party id); no Open the order', () => {
    const row = OFFICE_ROWS[3]!
    const host = hostOf(row, { type: 'Party', id: 'p1', label: 'Seed Racing · General' }, 'Seed Racing · General', '/w/DEMO', [COMPANY_A])
    expect(host.record.type).toBe('Party')
    expect(host.record.id).toBe(row.party!.id)
    expect(host.recordHref).toBeUndefined()
    expect(openHrefOf({ type: 'ChatGroup', id: 'g1' }, '/w/DEMO')).toBeNull()
  })
  it('a chat the list does not hold: its key and words only (no company, no customer)', () => {
    const host = hostOf(null, { type: 'ChatGroup', id: 'g9', label: 'Samples 2028' }, 'Samples 2028', '/w/DEMO', [COMPANY_A])
    // An older chat the list does not hold: the office can write to its customer all the same.
    expect(hostOf(null, { type: 'Party', id: 'p9', label: 'Seed Studio' }, 'Seed Studio', '/w/DEMO', [COMPANY_A], { id: 'p9', name: 'Seed Studio' }).party).toEqual({ id: 'p9', name: 'Seed Studio' })
    expect(host).toMatchObject({ record: { type: 'ChatGroup', id: 'g9', companyId: null }, title: 'Samples 2028', recordLabel: 'Samples 2028', party: null })
  })
})

describe('the page\'s record goes to the record host — never a second thread', () => {
  it('the shown chat that is the offered record draws the host element; any other chat a docked thread', () => {
    expect(source).toContain('<div ref={setHost} className="fw-cp-record" data-record={keyOf(target)} />')
    // owr-b-33 (moved pin): the docked thread's host also gets the person's companies (its Open the order: the row's company).
    expect(source).toContain('<OfficeRecordThread key={keyOf(target)} docked {...hostOf(row, target, title, prefix, companies, found?.party ?? null)} />')
    expect(source).toContain('const pageRecord = target && offered && sameTarget(target, offered)')
    // the frame portals only while `showing` is its record, into `recordHost`
    expect(source).toContain('recordHost: showing ? host : null')
  })
  it('the top bar\'s Chat opens at the page\'s record (app.js :100), else the list; an open panel follows the page (C2, app.js :131)', () => {
    expect(source).toContain('else if (offeredRef.current) now.openAt(targetOf(offeredRef.current))')
    expect(source).toContain('else now.openList()')
    expect(source).toContain('if (now.isOpen && lastOffered.current !== key) now.openAt(targetOf(record))')
  })
  it('live: re-read on thread changes (debounced 1 s) and on reconnect', () => {
    // gh-b-17 (moved pin): the read-again decides what it reads when it starts (see the gh-b-17 block below).
    expect(source).toContain('timer.current = setTimeout(readAgain, 1000)')
    expect(source).toContain('onReconnect: readAgain }, enabled)')
  })
})

// ---- gh-b-17 (glitch hunt 12-07, S4's speed sweep row 8 "Shell"): a CLOSED panel keeps only its count fresh — GET /chat/count, not the
// conversations (GET /chat/conversations, 21 queries) on every chat hint; the conversations when it opens and on the hints while open ----
describe('gh-b-17 — a closed panel reads only its count; an open one the conversations too', () => {
  const core = readFileSync(new URL('../../../lib/chat-panel/use-chat-panel.ts', import.meta.url), 'utf8')

  it('closed: a chat hint, the reconnect, the tab\'s fallback poll read the count only', () => {
    expect(chatReadsOf(false)).toEqual({ count: true, conversations: false })
  })

  it('open: the count and the conversations, as before', () => {
    expect(chatReadsOf(true)).toEqual({ count: true, conversations: true })
  })

  it('the host asks it when the read starts (the panel opened during a hint\'s 1 s wait: the list too); opening the panel reads the conversations', () => {
    expect(source).toMatch(/const readAgain = useCallback\(\(\) => \{\s*const now = coreRef\.current\s*if \(chatReadsOf\(now\.isOpen\)\.conversations\) now\.refresh\(\)\s*else now\.refreshCount\(\)\s*\}, \[\]\)/)
    // the core: the count alone (the top bar's), the list on open and on each tab while open, and refresh = both (the panel's Retry)
    expect(core).toContain('const refreshCount = useCallback(() => void readCount(), [readCount])')
    expect(core).toContain('if (isOpen) void readList()')
    expect(core).toMatch(/const refresh = useCallback\(\(\) => \{\s*void readCount\(\)\s*void readList\(\)/)
    // the top bar's number is the count's, never the list's
    expect(readFileSync(new URL('./state.ts', import.meta.url), 'utf8')).toContain('return useContext(OfficeChatStateContext)?.core.topCount ?? null')
    expect(core).toContain('topCount: chatCountOf(count)')
  })
})

describe('the count and no session', () => {
  it('null → no number (never a made-up 0)', () => {
    expect(chatCountOf(null)).toBeNull()
  })
  it('no session (a design case, a unit render): no context, no panel — the children only', () => {
    expect(renderToStaticMarkup(createElement(OfficeChatPanel))).toBe('')
    expect(renderToStaticMarkup(createElement(OfficeChatPanelHost, { prefix: '/w/DEMO', children: createElement('p', null, 'the office') }))).toBe('<p>the office</p>')
  })
  it('drafts are never listed (the office list is the server\'s: no draft has an office chat) — the panel adds no row of its own', () => {
    expect(source).not.toMatch(/DRAFT/)
  })
})

// ---- PR-23 (video helper at 3231b090ce): the first recovery codes on My profile vanished — the refresh after the authenticator's code
// brought threads.read in, the host went from a bare fragment to <Host> around the page, and the page MOUNTED again (areas/me
// first-codes-stay.vitest.test.ts runs that flow). Now ONE host whatever the person may read; without threads.read it gives no context. ----
describe('PR-23 — one host around the page with or without threads.read', () => {
  const SESSION: OfficeSession = {
    user: { id: 'u1', email: 'alex.demo@example.com', displayName: 'Alex Demo', locale: 'en-GB' },
    tenant: { id: 't1', slug: 'demo', name: 'Officina Demo' },
    company: COMPANY_A,
    companies: [COMPANY_A],
    sites: [],
    permissions: ['home.view'],
    mfa: { enabled: true, required: true, satisfied: true },
  }
  // What a page under the host sees: the frame's panel, the shell's chat state, the panel's host place, the people's host extras.
  const seen = (permissions: readonly string[]) => {
    let read: unknown[] = []
    function Probe() {
      read = [useContext(ChatPanelContext), useContext(OfficeChatStateContext), useContext(PanelHostContext), useContext(ChatPeopleHostContext)]
      return null
    }
    renderToStaticMarkup(createElement(OfficeSessionProvider, { session: { ...SESSION, permissions } }, createElement(OfficeChatPanelHost, { prefix: '/w/DEMO', children: createElement(Probe) })))
    return read
  }

  it('without threads.read: no context at all — no panel, no top-bar Chat, every frame keeps today\'s dock (as before)', () => {
    expect(seen(['home.view'])).toEqual([null, null, null, NO_PEOPLE_HOST])
  })
  it('with threads.read: the host\'s panel, state and place', () => {
    const [panel, state, place] = seen(['home.view', 'threads.read'])
    expect(panel).not.toBeNull()
    expect(state).not.toBeNull()
    expect(place).not.toBeNull()
  })
  it('the same host either way (another wrapper around the page would mount the page afresh); without threads.read it reads nothing', () => {
    expect(source).toContain("<Host session={session} prefix={prefix} reads={session.permissions.includes('threads.read')}>")
    expect(source).not.toContain("if (!session.permissions.includes('threads.read')) return <>{children}</>")
    expect(source).toContain('const enabled = reads //')
    expect(source).toContain('<OfficeChatStateContext.Provider value={reads ? state : null}>')
  })
})

// ---- owr-s1-19 (F42, look r23; prototype chat.js:156 "…the owner gave to this customer." + the owner's link "People by customer") ----
describe('owr-s1-19 F42 — the owner\'s "People by customer" link names the ADDRESS\'s company', () => {
  it('the host reads the company of `prefix` (/w/<code>), the session\'s only when the address names none', () => {
    expect(source).toContain('const pageCompany = splitOfficePath(prefix).company ?? company')
    expect(source).toContain("chatPeopleHostOf({ door: 'office', permissions: session.permissions, companyCode: pageCompany, client })")
    expect(source).not.toContain('companyCode: company,')
  })
  it('the cause: above the company layout the session has no company in a tenant of several — no link; the address gives it back', () => {
    // the session the host reads (the office layout's): company null → no link (what look r23 saw)
    expect(peopleByCustomerHref(null, ['roles.assign'])).toBeNull()
    // the address's company → the owner's link to /w/<code>/people/by-customer (areas/people/nav.ts, roles.assign)
    expect(peopleByCustomerHref(splitOfficePath('/w/SCA').company, ['roles.assign'])).toBe('/w/SCA/people/by-customer')
    expect(peopleByCustomerHref(splitOfficePath('/w/SCA').company, ['threads.groups.manage'])).toBeNull()
    // owr-b-33 (moved pin): the pages still see the company session — now from the provider around the whole shell (host included).
    const shell = readFileSync(new URL('../../../shell/office/OfficeShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('{/* The pages see the company session (`useOfficeSession`, `useOfficeApi` with its x-factory-company): the provider around the shell. */}')
    expect(shell.indexOf('<OfficeSessionProvider session={session}>')).toBeLessThan(shell.indexOf('<OfficeShellView'))
  })
})

// ---- owr-b-33 (the lead's decision: the list stays ACROSS the companies the person's grants reach): "Open the order" of a row of ANOTHER
// company opens in THAT company (`row.companyId` → its code among the person's companies), never the address's ----
describe('owr-b-33 — two companies: a chat row opens in ITS company, never the address\'s', () => {
  const COMPANY_B = { id: 'c2', code: 'BETA', name: 'Beta works' }
  const COMPANIES = [COMPANY_A, COMPANY_B]
  const ORDER = { type: 'SalesOrder', id: 'so-0107', label: 'SEED-SO-0107' } as const
  const rowOfB = { ...OFFICE_ROWS[1]!, companyId: 'c2' }

  it('a row of company B on a page of company A: Open the order = /w/BETA/…, the docked thread keeps company B', () => {
    const host = hostOf(rowOfB, ORDER, 'SEED-SO-0107 · Race suits 2027', '/w/DEMO', COMPANIES)
    expect(host.recordHref).toBe('/w/BETA/sales/orders/so-0107')
    expect(host.record.companyId).toBe('c2')
    expect(openHrefOf(ORDER, chatPrefixOf(rowOfB, COMPANIES, '/w/DEMO'))).toBe('/w/BETA/sales/orders/so-0107')
    expect(openHrefOf(ORDER, chatPrefixOf(rowOfB, COMPANIES, '/w/DEMO'))).not.toContain('/w/DEMO')
  })

  it('a row of the address\'s company: its own address, as before', () => {
    expect(chatPrefixOf(OFFICE_ROWS[1]!, COMPANIES, '/w/DEMO')).toBe('/w/DEMO')
    expect(hostOf(OFFICE_ROWS[1]!, ORDER, 'SEED-SO-0107', '/w/DEMO', COMPANIES).recordHref).toBe('/w/DEMO/sales/orders/so-0107')
  })

  it('no row, or a row of no company: the page\'s address; a company the person cannot switch to: no link (never the wrong company)', () => {
    expect(chatPrefixOf(null, COMPANIES, '/w/DEMO')).toBe('/w/DEMO')
    expect(chatPrefixOf({ companyId: null }, COMPANIES, '/w/DEMO')).toBe('/w/DEMO')
    const elsewhere = { ...OFFICE_ROWS[1]!, companyId: 'c9' }
    expect(chatPrefixOf(elsewhere, COMPANIES, '/w/DEMO')).toBeNull()
    expect(openHrefOf(ORDER, null)).toBeNull()
    expect(hostOf(elsewhere, ORDER, 'SEED-SO-0107', '/w/DEMO', COMPANIES).recordHref).toBeUndefined()
  })

  it('the list\'s row of a chat: found by its key; none while the list is not read or for a chat it does not hold', () => {
    expect(rowOf(OFFICE_ROWS, { type: 'SalesOrder', id: 'so-0107' })).toBe(OFFICE_ROWS[1])
    expect(rowOf(null, { type: 'SalesOrder', id: 'so-0107' })).toBeNull()
    expect(rowOf(OFFICE_ROWS, { type: 'SalesOrder', id: 'so-9999' })).toBeNull()
  })

  it('the panel: Open the order and the docked thread read the row\'s company with the person\'s companies (the session\'s)', () => {
    expect(source).toContain('const openHref = useCallback((chat: ChatTarget) => openHrefOf(chat, chatPrefixOf(rowOf(rows, chat), companies, prefix)), [rows, companies, prefix])')
    expect(source).toContain('const companies = session.companies')
    expect(source).toContain('const row = target ? rowOf(rows, target) : null')
    expect(source).not.toContain('openHrefOf(chat, prefix)')
  })
})

describe('the place of the open panel while its program comes', () => {
  it('stands where the panel will stand: the same frame, the same room in the page (it stood under the page, off the screen)', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    for (const file of ['./PanelComes.tsx', '../../../lib/chat-panel/view/ChatPanel.tsx']) expect(read(file), file).toMatch(/usePanelRoom\((?:panel, core\.layout|aside, layout)\)/)
    expect(read('./PanelComes.tsx')).toContain('className={`fw-cp is-office is-${core.layout}`}')
  })
})

describe('big: the office alone has it, and it makes room for a page', () => {
  it('the office offers it; another page, and "Open the order" also of the page under it, put the chat beside the page', () => {
    // The host and the open panel (the whole file's `source`).
    expect(source).toContain('offersBig: true')
    expect(source).toMatch(/lastPath\.current = path\s*coreRef\.current\.makeRoom\(\)/)
    expect(source).toMatch(/\(href: string\) => \{\s*makeRoom\(\)\s*router\.push\(href\)/)
    const portal = readFileSync(new URL('../../../portal/shell/chat/PortalChatPanel.tsx', import.meta.url), 'utf8')
    expect(portal).not.toContain('big={')
  })
})
