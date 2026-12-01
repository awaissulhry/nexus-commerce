import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OFFICE_ROWS } from '../../../lib/chat-panel/fixtures'
import { chatCountOf } from '../../../lib/chat-panel/model'
import { peopleByCustomerHref } from '../../../lib/chat-panel/profile/model' // owr-s1-19
import { splitOfficePath } from '../../../lib/session/session' // owr-s1-19
import { chatPrefixOf, hostOf, openHrefOf, rowOf } from './host' // owr-b-33: chatPrefixOf, rowOf
import { OfficeChatPanel, OfficeChatPanelHost } from './OfficeChatPanel'

/**
 * owr-s1-4 step 4.3 — the office's chat panel: a list row → the docked thread's host (record, words, customer, company); General =
 * `Party` + the customer's party; the page's own record goes to the record host (the frame portals its thread: never a second thread);
 * the count null → no number; no session → no context (every frame keeps today's dock).
 */
const source = readFileSync(new URL('./OfficeChatPanel.tsx', import.meta.url), 'utf8')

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
    expect(host).toMatchObject({ record: { type: 'ChatGroup', id: 'g9', companyId: null }, title: 'Samples 2028', recordLabel: 'Samples 2028', party: null })
  })
})

describe('the page\'s record goes to the record host — never a second thread', () => {
  it('the shown chat that is the offered record draws the host element; any other chat a docked thread', () => {
    expect(source).toContain('<div ref={setHost} className="fw-cp-record" data-record={keyOf(target)} />')
    // owr-b-33 (moved pin): the docked thread's host also gets the person's companies (its Open the order: the row's company).
    expect(source).toContain('<OfficeRecordThread key={keyOf(target)} docked {...hostOf(row, target, title, prefix, companies)} />')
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
    expect(source).toContain('timer.current = setTimeout(() => coreRef.current.refresh(), 1000)')
    expect(source).toContain('onReconnect: () => coreRef.current.refresh()')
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
