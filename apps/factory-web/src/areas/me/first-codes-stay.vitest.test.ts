import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OfficeMe } from '../../lib/api/office'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../lib/session/context'
import type { OfficeSession } from '../../lib/session/session'
import { OfficeChatPanelHost } from '../_shared/chat-panel/OfficeChatPanel'
import type { MyProfileViewProps } from './view/MyProfileView'
import { MyProfile } from './MyProfile'

/**
 * PR-23 (video helper at 3231b090ce): a person switches the authenticator on for the first time → the first recovery codes show → the
 * page's router.refresh() brings the roles in (permissions wait for two-factor until now: factory-api sessions/grants.ts) → the office's
 * chat host appears around the page (threads.read, OfficeChatPanelHost) → before the fix the page MOUNTED AGAIN and the codes vanished.
 * Here the live page runs under the live chat host in React's client renderer (a bare node "DOM": the view is replaced by a probe that keeps
 * what the page hands it, so no element is drawn), the refresh draws the server's new answer, and the codes stay until "I have saved them".
 */

const h = vi.hoisted(() => {
  const codes = ['ABCD-EFGH-1234', 'JKLM-NPQR-5678', 'STUV-WXYZ-9012']
  // Every place a secret could be written down: the two storages, the cookie jar, the address bar.
  const written: string[] = []
  const storage = () => {
    const kept = new Map<string, string>()
    return {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => {
        written.push(`${key}=${value}`)
        kept.set(key, String(value))
      },
      removeItem: (key: string) => void kept.delete(key),
      clear: () => kept.clear(),
      key: () => null,
      get length() {
        return kept.size
      },
    }
  }
  // The few parts of a DOM React's client renderer touches when nothing is drawn: a container, a document, a window.
  class Node {
    childNodes: Node[] = []
    parentNode: Node | null = null
    textContent = ''
    namespaceURI = 'http://www.w3.org/1999/xhtml'
    constructor(
      readonly nodeType: number,
      readonly nodeName: string,
      readonly ownerDocument: unknown,
    ) {}
    get tagName() {
      return this.nodeName
    }
    get firstChild() {
      return this.childNodes[0] ?? null
    }
    appendChild(child: Node) {
      this.childNodes.push(child)
      child.parentNode = this
      return child
    }
    removeChild(child: Node) {
      this.childNodes = this.childNodes.filter((node) => node !== child)
      return child
    }
    insertBefore(child: Node) {
      return this.appendChild(child)
    }
    addEventListener() {}
    removeEventListener() {}
  }
  let jar = ''
  const doc = {
    nodeType: 9,
    nodeName: '#document',
    activeElement: null,
    body: null as Node | null,
    defaultView: null as unknown,
    addEventListener() {},
    removeEventListener() {},
    getElementById: () => null,
    get cookie() {
      return jar
    },
    set cookie(value: string) {
      written.push(`cookie:${value}`)
      jar = value
    },
  }
  doc.body = new Node(1, 'BODY', doc)
  const record = (what: string) => (_state: unknown, _title: string, url?: string | URL | null) => void written.push(`${what}:${String(url ?? '')}`)
  const win = {
    document: doc,
    HTMLIFrameElement: class {},
    innerWidth: 1440,
    localStorage: storage(),
    sessionStorage: storage(),
    history: { pushState: record('push'), replaceState: record('replace') },
    location: { href: 'http://localhost/w/DEMO/me', pathname: '/w/DEMO/me', search: '', hash: '' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
  }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, localStorage: win.localStorage, sessionStorage: win.sessionStorage, history: win.history, IS_REACT_ACT_ENVIRONMENT: true })
  return { codes, written, container: () => new Node(1, 'DIV', doc), views: [] as unknown[], refresh: null as null | (() => void), navigated: [] as string[], query: '', started: 0, cancelled: 0, cancelling: null as null | Promise<void> }
})

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => h.refresh?.(), replace: (href: string) => void h.navigated.push(href), push: (href: string) => void h.navigated.push(href) }),
  usePathname: () => '/w/DEMO/me',
  useSearchParams: () => new URLSearchParams(h.query),
}))
// The view draws nothing here: the probe keeps the model and the action door the page hands it (the real view is drawn below, as text).
vi.mock('./view/MyProfileView', () => ({ MyProfileView: (props: unknown) => (h.views.push(props), null) }))
vi.mock('../../lib/i18n/ds-parts', async (actual) => ({ ...(await actual<object>()), StepUpModal: () => null }))
vi.mock('./me-api', async (actual) => ({
  ...(await actual<object>()),
  // Each start makes another key, as the server does.
  startTotpSetup: async () => ((h.started += 1), { ok: true, value: { secret: `JBSWY3DPEHPK3PX${'PQRS'[h.started % 4]}`, otpauthUri: `otpauth://totp/Factory:alex?secret=JBSWY3DPEHPK3PX${'PQRS'[h.started % 4]}` } }),
  cancelTotpSetup: async () => {
    h.cancelled += 1
    await h.cancelling
    return { ok: true, value: { status: 'cancelled' } }
  },
  confirmTotp: async () => ({ ok: true, value: { recoveryCodes: h.codes } }),
}))

const COMPANY = { id: '0190f0e2-1111-7000-8000-000000000001', code: 'DEMO', name: 'Officina Demo S.r.l.' }
const USER = { id: '0190f0e2-3333-7000-8000-000000000001', email: 'alex.demo@example.com', displayName: 'Alex Demo', locale: 'en-GB' }
const TENANT = { id: '0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10', slug: 'demo', name: 'Officina Demo' }
// The roles wait for two-factor: no permission yet (factory-api sessions/grants.ts sessionGrants) …
const WAITING: OfficeSession = { user: USER, tenant: TENANT, company: COMPANY, companies: [COMPANY], sites: [], permissions: [], mfa: { enabled: false, required: true, satisfied: false } }
// … and once the code is proved, the roles open (their Chat among them).
const PROVED: OfficeSession = { ...WAITING, permissions: ['home.view', 'threads.read'], mfa: { enabled: true, required: true, satisfied: true } }
const SESSION = { id: '0190f0e2-5555-7000-8000-000000000001', createdAt: '2026-10-28T08:00:00.000Z', idleExpiresAt: '2026-10-28T16:00:00.000Z', absoluteExpiresAt: '2026-11-04T08:00:00.000Z', stepUpUntil: null }
const meOf = (session: OfficeSession, recoveryCodesLeft: number): OfficeMe => ({
  user: USER,
  tenant: TENANT,
  company: COMPANY,
  companies: [COMPANY],
  session: SESSION,
  mfa: { ...session.mfa, recoveryCodesLeft },
  permissions: [...session.permissions],
})

/** The office around the page, as OfficeShellView draws it (the company session, the chat host), and the page as MePage draws it. */
const office = (session: OfficeSession, me: OfficeMe): ReactElement =>
  createElement(
    OfficeSessionProvider,
    { session },
    createElement(OfficeChatPanelHost, { prefix: '/w/DEMO', children: createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['me']) }, createElement(MyProfile, { me })) }),
  )

const shown = () => h.views.at(-1) as MyProfileViewProps
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
const press = async (action: Parameters<NonNullable<MyProfileViewProps['onAction']>>[0]) => {
  await act(async () => shown().onAction?.(action))
  await settle()
}

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
  h.refresh = null
  h.views.length = 0
  h.query = ''
  h.started = 0
  h.cancelled = 0
  h.cancelling = null
  sessionStorage.removeItem('nexus-authenticator-setup')
  vi.unstubAllGlobals()
})

describe('the first recovery codes stay until the person says "I have saved them" (PR-23)', () => {
  it('switch on → the refresh brings the roles (and the chat host) in → the codes and "I have saved them" still show; after it they are gone', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('no network in this test')
    })
    root = createRoot(h.container() as unknown as Element)
    await act(async () => root!.render(office(WAITING, meOf(WAITING, 0))))
    // router.refresh() = the server's pages again: the session now proved, its roles open, ten codes left.
    let refreshed = 0
    h.refresh = () => {
      refreshed += 1
      root!.render(office(PROVED, meOf(PROVED, h.codes.length)))
    }
    expect(shown().model.authenticator.state).toBe('off')
    expect(shown().model.authenticatorFirst).toBe(true)

    await press({ type: 'totp-setup' })
    expect(shown().model.authenticator.state).toBe('setup')
    await press({ type: 'totp-confirm', code: '123456' })

    expect(refreshed).toBe(1)
    expect(shown().model.authenticator).toEqual({ state: 'codes', recoveryCodes: h.codes })
    // The card stays first for the visit (B-W2b-F58): it does not jump away while the codes show.
    expect(shown().model.authenticatorFirst).toBe(true)
    // The real view draws the codes and the one door away from them.
    const { MyProfileView } = await vi.importActual<typeof import('./view/MyProfileView')>('./view/MyProfileView')
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['me']) }, createElement(MyProfileView, { model: shown().model })))
    expect(html).toContain('fw-omine-codes')
    for (const code of h.codes) expect(html).toContain(code)
    expect(html).toContain('I have saved them')

    await press({ type: 'codes-saved' })
    expect(shown().model.authenticator).toEqual({ state: 'on', required: true, recoveryCodesLeft: h.codes.length, turnedOn: true })
    const after = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['me']) }, createElement(MyProfileView, { model: shown().model })))
    expect(after).not.toContain('fw-omine-codes')
    expect(after).not.toContain('I have saved them')
    for (const code of h.codes) expect(after).not.toContain(code)

    // The codes were never written down: no storage, no cookie, no address.
    for (const code of h.codes) {
      expect(h.written.filter((line) => line.includes(code))).toEqual([])
      expect(h.navigated.filter((href) => href.includes(code))).toEqual([])
    }
  })
})

describe('the set-up of the authenticator on the phone it is set up for', () => {
  // As the server says it: a set-up waits once one was started.
  const open = async () => {
    const me = meOf(WAITING, 0)
    root = createRoot(h.container() as unknown as Element)
    await act(async () => root!.render(office(WAITING, { ...me, mfa: { ...me.mfa, setupWaits: h.started > 0 } })))
    await settle()
  }
  const reload = async () => {
    act(() => root?.unmount())
    h.query = ''
    await open()
  }

  it('a door that says "set it up" begins it: one press; the page opened without it waits', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('no network in this test')
    })
    h.query = 'setup=1'
    await open()
    expect([shown().model.authenticator.state, h.started]).toEqual(['setup', 1])
    await press({ type: 'totp-cancel' })
    await reload()
    // The server hears it too: the key that waited is gone there.
    expect([shown().model.authenticator.state, h.started, h.cancelled]).toEqual(['off', 1, 1])
  })

  it('Cancel on a slow phone: the card rests only when the server has said that the key is gone, and the page is read again', async () => {
    let answered = () => {}
    let read = 0
    h.refresh = () => void (read += 1)
    await open()
    await press({ type: 'totp-setup' })
    h.cancelling = new Promise((resolve) => (answered = resolve))
    await press({ type: 'totp-cancel' })
    expect(shown().model.authenticator).toMatchObject({ state: 'setup', busy: true })
    expect(read).toBe(0)
    await act(async () => answered())
    await settle()
    expect([shown().model.authenticator.state, h.cancelled, read]).toEqual(['off', 1, 1])
    // "Cancel" of "Turn off" is another one: nothing was begun, and nothing goes to the server.
    await press({ type: 'totp-disable-open' })
    await press({ type: 'totp-cancel' })
    expect([shown().model.authenticator.state, h.cancelled]).toEqual(['off', 1])
  })

  it('"Open in my app" took the phone away and the page is read again: the same key waits for its code, no new one; accepted, it is forgotten', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('no network in this test')
    })
    h.query = 'setup=1'
    await open()
    const { secret } = (shown().model.authenticator as { key: { secret: string } }).key
    await reload()
    // The code is asked, the key is not shown a second time, and it never stood in the browser's memory.
    expect(shown().model.authenticator).toEqual({ state: 'setup', key: null })
    expect(h.started).toBe(1)
    expect([sessionStorage.getItem('nexus-authenticator-setup')!, ...h.written].filter((text) => text.includes(secret) || text.includes('otpauth:'))).toEqual([])
    // No key in the app yet: a new one.
    await press({ type: 'totp-setup' })
    expect([(shown().model.authenticator as { key: { secret: string } | null }).key === null, h.started]).toEqual([false, 2])
    await reload()
    await press({ type: 'totp-confirm', code: '123456' })
    expect(shown().model.authenticator.state).toBe('codes')
    expect(sessionStorage.getItem('nexus-authenticator-setup')).toBeNull()
  })

  it('a door that says "set it up" makes no new key while one waits: begun on the computer, opened on the phone, the page asks', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('no network in this test')
    })
    h.started = 1
    h.query = 'setup=1'
    await open()
    expect([shown().model.authenticator, h.started]).toEqual([{ state: 'setup', key: null }, 1])
    await press({ type: 'totp-setup' })
    expect([(shown().model.authenticator as { key: unknown }).key === null, h.started]).toEqual([false, 2])
  })
})
