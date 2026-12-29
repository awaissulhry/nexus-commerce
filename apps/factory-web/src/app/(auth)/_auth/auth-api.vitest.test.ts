import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createApiClient } from '../../../lib/api/client'
import { pickLocale } from '../../../lib/i18n/locales'
import { rememberScope } from '../../../lib/session/scope-memory'
import { REQUEST_PATH_HEADER } from '../../../lib/session/session'
import { acceptInvitation, chooseRequiredPassword, confirmReset, previewInvitation, requestReset, sessionPlaces, signIn } from './auth-api'

/**
 * SCR-001's flows against a scripted API: each route answers what the factory API answers (apps/factory-api
 * platform/auth), and the test reads every request the page made — the CSRF cookie asked first, the header on each
 * write, a token only ever in a body.
 */

type Reply = { status: number; body?: unknown }
type Script = Record<string, Reply | Reply[]>

const TENANT = '0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10'
const USER = '0190f0e2-3333-7000-8000-000000000001'
const TOKEN = `${TENANT}.${USER}.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde`
const ME = (mfa: { enabled: boolean; required: boolean; satisfied: boolean }) => ({
  user: { id: USER, email: 'alex.demo@example.com', displayName: 'Alex Demo', locale: 'it' },
  tenant: { id: TENANT, slug: 'demo', name: 'Officina Demo' },
  company: { id: '0190f0e2-1111-7000-8000-000000000001', code: 'DEMO', name: 'Officina Demo S.r.l.' },
  session: { id: '0190f0e2-5555-7000-8000-000000000001', createdAt: '2026-10-28T08:00:00.000Z', idleExpiresAt: '2026-10-28T16:00:00.000Z', absoluteExpiresAt: '2026-11-04T08:00:00.000Z', stepUpUntil: null },
  mfa: { ...mfa, recoveryCodesLeft: mfa.enabled ? 10 : 0 },
  permissions: [],
})
const refused = (status: number, code: string, issues?: { path: string; message: string }[]) => ({ status, body: { error: { code, message: 'English for the logs', requestId: 'r1', ...(issues ? { issues } : {}) } } })

/** A client on a scripted fetch; `calls` holds what the page sent. */
function scripted(script: Script) {
  const calls: { method: string; url: string; csrf: string | null; body: unknown }[] = []
  const used = new Map<string, number>()
  const fetch = async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    const headers = new Headers(init.headers)
    calls.push({ method, url, csrf: headers.get('x-csrf-token'), body: init.body ? JSON.parse(String(init.body)) : undefined })
    const key = `${method} ${url.replace(/^\/api/, '')}`
    const entry = script[key]
    if (!entry) return new Response(JSON.stringify({ error: { code: 'route_not_found', message: key } }), { status: 404 })
    const index = used.get(key) ?? 0
    used.set(key, index + 1)
    const reply = Array.isArray(entry) ? entry[Math.min(index, entry.length - 1)]! : entry
    return new Response(reply.body === undefined ? '' : JSON.stringify(reply.body), { status: reply.status })
  }
  const api = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
  return { api, calls }
}

const CSRF: Script = { 'GET /auth/csrf': { status: 200, body: { csrfToken: 'csrf-1' } } }

describe('sign-in (PLT-047, PLT-048)', () => {
  it('opens the company\'s office entry, after asking for the CSRF cookie and sending its header', async () => {
    const { api, calls } = scripted({
      ...CSRF,
      'POST /auth/office/sign-in': { status: 200, body: { status: 'signed_in', csrfToken: 'csrf-1' } },
      'GET /auth/office/me': { status: 200, body: ME({ enabled: false, required: false, satisfied: true }) },
    })
    const outcome = await signIn(api, { company: ' Demo ', email: ' alex.demo@example.com ', password: 'calm-meadow-river-91' })
    expect(outcome).toMatchObject({ kind: 'open', to: '/w/DEMO', tenantSlug: 'demo', mfaRequired: false })
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(['GET /api/auth/csrf', 'POST /api/auth/office/sign-in', 'GET /api/auth/office/me'])
    expect(calls[1]).toMatchObject({ csrf: 'csrf-1', body: { tenant: 'Demo', email: 'alex.demo@example.com', password: 'calm-meadow-river-91' } })
    expect(calls[1]!.body).not.toHaveProperty('code')
  })

  it('knows the first page from the answer that is here: Today, the page they chose, or My profile; in another company the entry finds it', async () => {
    const answers = (me: object): Script => ({ ...CSRF, 'POST /auth/office/sign-in': { status: 200, body: { status: 'signed_in', csrfToken: 'csrf-1' } }, 'GET /auth/office/me': { status: 200, body: me } })
    const input = { company: 'demo', email: 'alex.demo@example.com', password: 'calm-meadow-river-91' }
    const me = ME({ enabled: true, required: true, satisfied: true })
    const start = async (more: object, scope?: string) => ((await signIn(scripted(answers({ ...me, ...more })).api, input, scope)) as { start?: string }).start
    expect(await start({ permissions: ['home.view', 'orders.view'] })).toBe('/w/DEMO/home/today')
    expect(await start({ permissions: ['home.view', 'orders.view'], startPage: '/sales/orders' })).toBe('/w/DEMO/sales/orders')
    // The page they chose is not theirs any more.
    expect(await start({ permissions: ['home.view'], startPage: '/sales/orders' })).toBe('/w/DEMO/home/today')
    expect(await start({})).toBe('/w/DEMO/me')
    const elsewhere = rememberScope(null, { tenantId: TENANT, userId: USER }, { company: 'ESEMPIO', site: null })
    expect(await start({ permissions: ['home.view'], companies: [{ id: USER, code: 'DEMO', name: 'D' }, { id: TENANT, code: 'ESEMPIO', name: 'E' }] }, elsewhere)).toBeUndefined()
  })

  it('what was asked while the person typed the code is not asked again; when it did not come, it is', async () => {
    const script: Script = { ...CSRF, 'POST /auth/office/sign-in': { status: 200, body: { status: 'signed_in', csrfToken: 'csrf-1' } }, 'GET /auth/office/me': { status: 200, body: ME({ enabled: true, required: true, satisfied: true }) } }
    const input = { company: 'demo', email: 'alex.demo@example.com', password: 'calm-meadow-river-91', code: '123456' }
    const asked = async (ready: Promise<unknown>) => {
      const { api, calls } = scripted(script)
      await signIn(api, input, null, ready)
      return calls.map((call) => call.url)
    }
    expect(await asked(Promise.resolve({}))).toEqual(['/api/auth/office/sign-in', '/api/auth/office/me'])
    const missed = Promise.reject(new Error('no network'))
    missed.catch(() => undefined)
    expect(await asked(missed)).toEqual(['/api/auth/csrf', '/api/auth/office/sign-in', '/api/auth/office/me'])
  })

  it('asks for the code, then sends it with the same password; a wrong code names no part', async () => {
    const { api, calls } = scripted({
      ...CSRF,
      'POST /auth/office/sign-in': [{ status: 200, body: { status: 'totp_required' } }, refused(401, 'unauthenticated'), { status: 200, body: { status: 'signed_in', csrfToken: 'c' } }],
      'GET /auth/office/me': { status: 200, body: ME({ enabled: true, required: true, satisfied: true }) },
    })
    const input = { company: 'demo', email: 'alex.demo@example.com', password: 'calm-meadow-river-91' }
    expect(await signIn(api, input)).toEqual({ kind: 'code' })
    expect(await signIn(api, { ...input, code: '123456' })).toEqual({ kind: 'problem', problem: 'wrongCode' })
    expect(await signIn(api, { ...input, code: 'ABCDE23456' })).toMatchObject({ kind: 'open', to: '/w/DEMO' })
    expect(calls.filter((call) => call.url.endsWith('/sign-in')).map((call) => (call.body as { code?: string }).code)).toEqual([undefined, '123456', 'ABCDE23456'])
  })

  it('answers wrong credentials, a lock, a suspension, too many tries and an API away in its own words', async () => {
    const input = { company: 'demo', email: 'alex.demo@example.com', password: 'wrong' }
    const answer = async (reply: Reply) => signIn(scripted({ ...CSRF, 'POST /auth/office/sign-in': reply }).api, input)
    expect(await answer(refused(401, 'unauthenticated'))).toEqual({ kind: 'problem', problem: 'wrongCredentials' })
    expect(await answer(refused(403, 'forbidden'))).toEqual({ kind: 'problem', problem: 'suspended' })
    expect(await answer(refused(429, 'rate_limited'))).toEqual({ kind: 'problem', problem: 'rateLimited' })
    expect(await answer({ status: 502 })).toEqual({ kind: 'problem', problem: 'unavailable' })
    expect(await answer({ status: 200, body: { status: 'something new' } })).toEqual({ kind: 'problem', problem: 'unavailable' })
  })

  it('a person whose role needs two-factor they have not set up opens on the authenticator set-up', async () => {
    const { api } = scripted({
      ...CSRF,
      'POST /auth/office/sign-in': { status: 200, body: { status: 'signed_in' } },
      'GET /auth/office/me': { status: 200, body: ME({ enabled: false, required: true, satisfied: false }) },
    })
    expect(await signIn(api, { company: 'demo', email: 'alex.demo@example.com', password: 'p' })).toMatchObject({ to: '/w/DEMO/me?setup=1#authenticator', entry: '/w/DEMO' })
  })

  it('opens the company this person last worked in on this device, else the session\'s, else the first their roles reach', () => {
    const me = ME({ enabled: false, required: false, satisfied: true })
    const two = { ...me, company: null, companies: [{ code: 'DEMO' }, { code: 'ESEMPIO' }] }
    const remembered = rememberScope(undefined, { tenantId: TENANT, userId: USER }, { company: 'ESEMPIO', site: null })
    expect(sessionPlaces(me, undefined)).toMatchObject({ to: '/w/DEMO' })
    expect(sessionPlaces(two, remembered)).toMatchObject({ to: '/w/ESEMPIO' })
    expect(sessionPlaces(two, undefined)).toMatchObject({ to: '/w/DEMO' })
    // A remembered company the roles no longer reach is not opened.
    expect(sessionPlaces({ ...two, companies: [{ code: 'DEMO' }] }, remembered)).toMatchObject({ to: '/w/DEMO' })
    expect(sessionPlaces({ ...me, company: null, companies: [] }, undefined)).toEqual({ kind: 'problem', problem: 'noCompany' })
  })
})

describe('a new password an administrator required (PLT-070)', () => {
  it('sets it with the sign-in\'s token, then signs in with it at once', async () => {
    const { api, calls } = scripted({
      ...CSRF,
      'POST /auth/office/sign-in': [{ status: 200, body: { status: 'password_change_required', resetToken: TOKEN, expiresAt: '2026-10-28T09:15:00.000Z' } }, { status: 200, body: { status: 'totp_required' } }],
      'POST /auth/office/password/reset': { status: 200, body: { status: 'password_set' } },
    })
    const first = await signIn(api, { company: 'demo', email: 'alex.demo@example.com', password: 'old-password-1' })
    expect(first).toEqual({ kind: 'change', resetToken: TOKEN })
    const next = await chooseRequiredPassword(api, { resetToken: TOKEN, company: 'demo', email: 'alex.demo@example.com', password: 'calm-meadow-river-91' })
    expect(next).toEqual({ kind: 'code' })
    expect(calls.find((call) => call.url.endsWith('/password/reset'))).toMatchObject({ csrf: 'csrf-1', body: { token: TOKEN, password: 'calm-meadow-river-91' } })
    expect(calls.filter((call) => call.url.endsWith('/sign-in')).at(-1)!.body).toMatchObject({ password: 'calm-meadow-river-91' })
  })

  it('sends the person back to sign-in when its time ran out', async () => {
    const { api } = scripted({ ...CSRF, 'POST /auth/office/password/reset': refused(404, 'not_found') })
    expect(await chooseRequiredPassword(api, { resetToken: TOKEN, company: 'demo', email: 'a@example.com', password: 'calm-meadow-river-91' })).toEqual({ kind: 'problem', problem: 'changeExpired' })
  })
})

describe('a forgotten password (PLT-070)', () => {
  it('asks for a link and answers "sent" whatever the address', async () => {
    const { api, calls } = scripted({ ...CSRF, 'POST /auth/office/password/reset-request': { status: 200, body: { status: 'requested' } } })
    expect(await requestReset(api, { company: ' demo ', email: 'nobody@example.com ' })).toEqual({ kind: 'sent' })
    expect(calls.at(-1)!.body).toEqual({ tenant: 'demo', email: 'nobody@example.com' })
    expect(await requestReset(scripted({ ...CSRF, 'POST /auth/office/password/reset-request': refused(429, 'rate_limited') }).api, { company: 'd', email: 'a@example.com' })).toEqual({
      kind: 'problem',
      problem: 'rateLimited',
    })
  })

  it('sets the new password from the mailed link; a used or expired link says so; a well-known password is refused', async () => {
    const reset = (reply: Reply) => confirmReset(scripted({ ...CSRF, 'POST /auth/office/password/reset': reply }).api, { token: TOKEN, password: 'calm-meadow-river-91' })
    expect(await reset({ status: 200, body: { status: 'password_set' } })).toEqual({ kind: 'done' })
    expect(await reset(refused(404, 'not_found'))).toEqual({ kind: 'link-invalid' })
    expect(await reset(refused(400, 'validation_failed', [{ path: 'password', message: 'This password is too common; choose another.' }]))).toEqual({ kind: 'problem', problem: 'passwordRefused' })
  })
})

describe('an invitation (PLT-015)', () => {
  it('shows what the link opens, or one answer for used, expired, withdrawn or unknown', async () => {
    const preview = { tenant: { name: 'Officina Demo' }, email: 'new.person@example.com', displayName: 'New Person', expiresAt: '2026-11-04T09:00:00.000Z' }
    const { api, calls } = scripted({ 'POST /auth/invitations/preview': { status: 200, body: preview } })
    expect(await previewInvitation(api, TOKEN)).toEqual({ kind: 'invitation', invitation: { ...preview, asksCode: false } })
    expect(await previewInvitation(scripted({ 'POST /auth/invitations/preview': { status: 200, body: { ...preview, asksCode: true } } }).api, TOKEN)).toMatchObject({ invitation: { asksCode: true } })
    expect(calls[0]).toMatchObject({ url: '/api/auth/invitations/preview', body: { token: TOKEN } })
    expect(await previewInvitation(scripted({ 'POST /auth/invitations/preview': refused(404, 'not_found') }).api, TOKEN)).toEqual({ kind: 'link-invalid' })
  })

  it('accepting sets the password, opens a session and offers the authenticator', async () => {
    const { api, calls } = scripted({
      ...CSRF,
      'POST /auth/invitations/accept': { status: 200, body: { status: 'signed_in' } },
      'GET /auth/office/me': { status: 200, body: ME({ enabled: false, required: false, satisfied: true }) },
    })
    const outcome = await acceptInvitation(api, { token: TOKEN, displayName: ' New Person ', password: 'calm-meadow-river-91' })
    expect(outcome).toMatchObject({ kind: 'open', entry: '/w/DEMO', authenticator: '/w/DEMO/me?setup=1#authenticator', mfaRequired: false })
    expect(calls.find((call) => call.url.endsWith('/accept'))).toMatchObject({ csrf: 'csrf-1', body: { token: TOKEN, displayName: 'New Person', password: 'calm-meadow-river-91' } })
  })

  it('never puts a token in an address', async () => {
    const { api, calls } = scripted({ ...CSRF, 'POST /auth/invitations/preview': refused(404, 'not_found'), 'POST /auth/invitations/accept': refused(404, 'not_found'), 'POST /auth/office/password/reset': refused(404, 'not_found') })
    await previewInvitation(api, TOKEN)
    await acceptInvitation(api, { token: TOKEN, displayName: 'x', password: 'calm-meadow-river-91' })
    await confirmReset(api, { token: TOKEN, password: 'calm-meadow-river-91' })
    for (const call of calls) expect(call.url).not.toContain(TOKEN.split('.')[2]!)
  })
})

// ---- owr-b-14 (14.3; BASE look B-1): the first office page after sign-in speaks the reader's language ----
describe('owr-b-14 14.3 — the sign-in carries the person\'s own language into the first office page', () => {
  it('the open session names the person\'s language, picked as the office layout picks it (the person\'s, else Italian)', () => {
    const me = ME({ enabled: false, required: false, satisfied: true })
    expect(sessionPlaces(me, undefined)).toMatchObject({ kind: 'open', locale: 'it' })
    expect(sessionPlaces({ ...me, user: { ...me.user, locale: 'en' } }, undefined)).toMatchObject({ locale: 'en' })
    expect(sessionPlaces({ ...me, user: { ...me.user, locale: 'en-GB' } }, undefined)).toMatchObject({ locale: 'en' })
    // a language the office does not speak: Italian, as the office layout (pickLocale with the person alone)
    expect(sessionPlaces({ ...me, user: { ...me.user, locale: 'de' } }, undefined)).toMatchObject({ locale: pickLocale({ person: 'de' }) })
    expect(pickLocale({ person: 'de' })).toBe('it')
    const layout = readFileSync(new URL('../../(office)/layout.tsx', import.meta.url), 'utf8')
    expect(layout).toContain('const locale = pickLocale({ person: load.session.user.locale })')
  })

  it('signing in writes it into the language cookie, then loads the first page fresh (the root layout reads the cookie)', async () => {
    const { api } = scripted({
      ...CSRF,
      'POST /auth/office/sign-in': { status: 200, body: { status: 'signed_in' } },
      'GET /auth/office/me': { status: 200, body: { ...ME({ enabled: false, required: false, satisfied: true }), user: { id: USER, email: 'alex.demo@example.com', displayName: 'Alex Demo', locale: 'en' } } },
    })
    expect(await signIn(api, { company: 'demo', email: 'alex.demo@example.com', password: 'p' })).toMatchObject({ kind: 'open', locale: 'en' })
    const auth = readFileSync(new URL('./OfficeAuth.tsx', import.meta.url), 'utf8')
    const enter = auth.slice(auth.indexOf('const enter = useCallback('), auth.indexOf('const follow = useCallback('))
    expect(enter).toContain('writeCookie(LOCALE_COOKIE, opened.locale)')
    expect(enter).toContain('window.location.replace(to)')
    expect(enter.indexOf('writeCookie(LOCALE_COOKIE, opened.locale)')).toBeLessThan(enter.indexOf('window.location.replace(to)'))
    // a client-side replace kept the sign-in page's root layout (its skip link and <html lang>) on the first office page
    expect(auth).not.toContain('router.replace(')
    expect(auth).not.toContain('useRouter')
    // the root layout's skip link and <html lang> are the request's language: the cookie first (lib/i18n/server.ts)
    const server = readFileSync(new URL('../../../lib/i18n/server.ts', import.meta.url), 'utf8')
    expect(server).toContain('cookie: jar.get(LOCALE_COOKIE)?.value')
    const root = readFileSync(new URL('../../layout.tsx', import.meta.url), 'utf8')
    expect(root).toContain('const locale = await requestLocale()')
    expect(root).toContain("{t('a11y.skipToContent')}")
  })
})

// ---- glitch hunt gh-b-9 (B24 B25 B31): the sign-in pages never strand a person ----
describe('gh-b-9 B24 — an invitation read that failed in passing can be asked again', () => {
  const preview = (reply: Reply) => previewInvitation(scripted({ 'POST /auth/invitations/preview': reply }).api, TOKEN)

  it('the API away, restarting or busy, a network blip: a problem the page offers Try again for; a 404 keeps its own words', async () => {
    expect(await preview({ status: 502 })).toEqual({ kind: 'problem', problem: 'unavailable' })
    expect(await preview({ status: 503 })).toEqual({ kind: 'problem', problem: 'unavailable' })
    expect(await preview({ status: 500 })).toEqual({ kind: 'problem', problem: 'unavailable' })
    expect(await preview(refused(429, 'rate_limited'))).toEqual({ kind: 'problem', problem: 'rateLimited' })
    const offline = createApiClient({ baseUrl: '/api', fetch: (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
    expect(await previewInvitation(offline, TOKEN)).toEqual({ kind: 'problem', problem: 'unavailable' })
    expect(await preview(refused(404, 'not_found'))).toEqual({ kind: 'link-invalid' })
    expect(await preview(refused(400, 'validation_failed'))).toEqual({ kind: 'link-invalid' })
  })

  it('the page keeps the token in memory and reads again with it; the address never gets it back', () => {
    const auth = readFileSync(new URL('./OfficeAuth.tsx', import.meta.url), 'utf8')
    const retry = auth.slice(auth.indexOf("case 'retry': {"), auth.indexOf("case 'accept': {"))
    expect(retry).toContain('const token = held.current.linkToken')
    expect(retry).toContain('return readInvitation(token)')
    expect(retry).not.toContain('location')
    expect(retry).not.toContain('history')
    const view = readFileSync(new URL('./view/OfficeAuthView.tsx', import.meta.url), 'utf8')
    const checking = view.slice(view.indexOf("case 'invite-checking':"), view.indexOf("case 'invite-done':"))
    expect(checking).toContain("onAction?.({ type: 'retry' })")
    expect(checking).toContain("t('invite.retry')")
  })
})

describe('gh-b-9 B31 — accepted, but the read after it failed: "You joined", never the form again', () => {
  const accept = (me: Reply | Reply[]) =>
    acceptInvitation(scripted({ ...CSRF, 'POST /auth/invitations/accept': { status: 200, body: { status: 'signed_in' } }, 'GET /auth/office/me': me }).api, { token: TOKEN, displayName: 'New Person', password: 'calm-meadow-river-91' })

  it('the accept went through and only GET /me failed: joined (the link is used now)', async () => {
    expect(await accept({ status: 502 })).toEqual({ kind: 'joined' })
    expect(await accept({ status: 500 })).toEqual({ kind: 'joined' })
    expect(await accept(refused(401, 'unauthenticated'))).toEqual({ kind: 'joined' })
    expect(await accept({ status: 200, body: { something: 'else' } })).toEqual({ kind: 'joined' })
  })

  it('the accept itself refused, or joined without a company: as before', async () => {
    expect(await accept({ status: 200, body: { ...ME({ enabled: false, required: false, satisfied: true }), company: null, companies: [] } })).toEqual({ kind: 'problem', problem: 'noCompany' })
    const refusedAccept = (reply: Reply) => acceptInvitation(scripted({ ...CSRF, 'POST /auth/invitations/accept': reply }).api, { token: TOKEN, displayName: 'x', password: 'calm-meadow-river-91' })
    expect(await refusedAccept(refused(404, 'not_found'))).toEqual({ kind: 'link-invalid' })
    expect(await refusedAccept({ status: 502 })).toEqual({ kind: 'problem', problem: 'unavailable' })
  })

  it('the page shows the joined screen, whose Sign in opens the office when the new session holds, else the sign-in', () => {
    const auth = readFileSync(new URL('./OfficeAuth.tsx', import.meta.url), 'utf8')
    expect(auth).toContain("if (answer.kind === 'joined') {")
    expect(auth).toContain("return show({ kind: 'invite-joined' })")
    const view = readFileSync(new URL('./view/OfficeAuthView.tsx', import.meta.url), 'utf8')
    const joined = view.slice(view.indexOf("case 'invite-joined':"), view.indexOf("case 'link-invalid':"))
    // ds-controls 2026-12-19: the joined end is the DS EndState; its one action still opens the bare address.
    expect(joined).toContain("actions={[{ label: t('inviteJoined.action'), href: '/', variant: 'primary' }]}")
  })
})

describe('gh-b-9 B25 — a signed-out office page sends the person to the sign-in with next, and the sign-in returns there', () => {
  it('src/proxy.ts names a page request\'s path and query (never on the /api proxy; a browser\'s own copy dropped)', async () => {
    const { NextRequest } = await import('next/server')
    const { proxy } = await import('../../../proxy')
    const page = proxy(new NextRequest('http://localhost:3200/w/DEMO/sales/orders/SO-1?tab=lines', { headers: { [REQUEST_PATH_HEADER]: '//evil.example' } }))
    expect(page.headers.get(`x-middleware-request-${REQUEST_PATH_HEADER}`)).toBe('/w/DEMO/sales/orders/SO-1?tab=lines')
    const api = proxy(new NextRequest('http://localhost:3200/api/auth/office/me', { headers: { [REQUEST_PATH_HEADER]: '/w/DEMO' } }))
    expect(api.headers.get(`x-middleware-request-${REQUEST_PATH_HEADER}`)).toBeNull()
    expect(api.headers.get('x-middleware-override-headers')?.split(',') ?? []).not.toContain(REQUEST_PATH_HEADER)
  })

  it('both office layouts redirect a signed-out person with it; the sign-in page passes on only an office address', () => {
    for (const file of ['../../(office)/layout.tsx', '../../(office)/w/[company]/layout.tsx']) {
      const layout = readFileSync(new URL(file, import.meta.url), 'utf8')
      expect(layout, file).toContain("if (load.kind === 'signed_out') redirect(signInHref((await headers()).get(REQUEST_PATH_HEADER)))")
      expect(layout, file).not.toContain('redirect(SIGN_IN_PATH)')
    }
    const page = readFileSync(new URL('../sign-in/page.tsx', import.meta.url), 'utf8')
    expect(page).toContain("next={officeNext(typeof next === 'string' ? next : null)}")
    const auth = readFileSync(new URL('./OfficeAuth.tsx', import.meta.url), 'utf8')
    const follow = auth.slice(auth.indexOf('const follow = useCallback('), auth.indexOf('const readInvitation = useCallback('))
    expect(follow).toContain("case 'open':\n          return enter(outcome, signedInDestination(outcome, next))")
  })
})
