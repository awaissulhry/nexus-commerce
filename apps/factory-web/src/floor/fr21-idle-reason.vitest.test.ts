import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FLOOR_IDLE_ISSUE } from '@nexus/factory-domain/auth/floor/session'
import { createApiClient } from '../lib/api/client'
import { ApiError } from '../lib/api/errors'
import { CATALOGUE, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { deviceFrame } from './frame/fixtures'
import { endedWhyOf, watchSignedOut } from './session-heartbeat'
import { SignInView, type SignInViewModel } from './sign-in/view/SignInView'
import { FLOOR_NAMESPACES } from './tasks/routes'

/**
 * Fix round 21 Dec (FR-8, research R3 F4): when the server ended a floor session for idle time, the sign-in screen said "Your sign-in
 * ended (shift end, or the office)" — untrue. Now the API's 401 carries the issue `session/IDLE` (factory-domain auth/floor/session.ts
 * `floorIdleEnded`), the floor's API client hears every 401 (`watchSignedOut`), and FloorApp's `sessionEnded` gives the sign-in screen
 * the idle words (the existing key signIn.signedOut.idle; no new words). Any other 401 keeps "shift end, or the office". Made-up data.
 */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refusal = (status: number, issues: unknown[] = []) => json(status, { error: { code: status === 401 ? 'unauthenticated' : `http_${status}`, message: 'API words', requestId: 'r1', issues } })
const IDLE_401 = () => refusal(401, [{ path: FLOOR_IDLE_ISSUE, message: 'Your sign-in ended after a time without use. Sign in again.' }])

function client(answer: () => Response | Promise<Response>) {
  const fetch = vi.fn(async () => answer())
  return createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
}

const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, element))
const words = (html: string) => html.replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
const SIGN_IN = (signedOut: SignInViewModel['signedOut']): SignInViewModel => ({ frame: deviceFrame('signIn.title'), step: { kind: 'badge' }, badgeOnly: true, roster: [], signedOut })

describe('FR-8 (F4) — a 401 for idle time says the idle words', () => {
  it('reads the reason from the 401: `session/IDLE` is idle, any other 401 is "ended"', () => {
    expect(endedWhyOf(new ApiError('signed_out', 401, 'unauthenticated', 'x', 'r1', [{ path: FLOOR_IDLE_ISSUE, message: 'x' }]))).toBe('idle')
    expect(endedWhyOf(new ApiError('signed_out', 401, 'unauthenticated', 'x', 'r1', []))).toBe('ended')
    expect(endedWhyOf(new ApiError('signed_out', 401, 'unauthenticated', 'x', 'r1', [{ path: 'stepUp', message: 'x' }]))).toBe('ended')
    // The same issue path on another status is no session end.
    expect(endedWhyOf(new ApiError('forbidden', 403, 'forbidden', 'x', 'r1', [{ path: FLOOR_IDLE_ISSUE, message: 'x' }]))).toBe('ended')
    expect(endedWhyOf(new Error('network'))).toBe('ended')
  })

  it('the floor\'s client hears every 401 before its caller, and changes nothing else', async () => {
    const seen: string[] = []
    const idle = watchSignedOut(client(IDLE_401), (why) => seen.push(why))
    const thrown = await idle.get('/floor/baskets/home').catch((error: unknown) => error)
    expect(thrown).toBeInstanceOf(ApiError)
    expect((thrown as ApiError).kind).toBe('signed_out')
    expect(seen).toEqual(['idle'])

    const revoked = watchSignedOut(client(() => refusal(401)), (why) => seen.push(why))
    await expect(revoked.post('/floor/scans', { body: {} })).rejects.toBeInstanceOf(ApiError)
    expect(seen).toEqual(['idle', 'ended'])

    // A refusal that is not a 401, and an answer, pass through unseen.
    const busy = watchSignedOut(client(() => refusal(409)), (why) => seen.push(why))
    await expect(busy.request('POST', '/floor/scans', { body: {} })).rejects.toMatchObject({ kind: 'conflict' })
    const fine = watchSignedOut(client(() => json(200, { ok: true })), (why) => seen.push(why))
    expect(await fine.get('/floor/me')).toEqual({ ok: true })
    expect(seen).toEqual(['idle', 'ended'])
  })

  it('a wrong PIN or badge (a 401 from a call that proves one) is no session end; an idle 401 there still is (review N5)', async () => {
    const seen: string[] = []
    const wrong = watchSignedOut(client(() => refusal(401)), (why) => seen.push(why))
    for (const path of ['/floor/sign-in', '/floor/switch', '/floor/pin', '/floor/step-up', '/floor/crew/join', '/floor/crew/switch']) {
      await expect(wrong.post(path, { body: {} })).rejects.toMatchObject({ kind: 'signed_out' })
    }
    expect(seen).toEqual([])
    const idle = watchSignedOut(client(IDLE_401), (why) => seen.push(why))
    await expect(idle.post('/floor/step-up', { body: {} })).rejects.toMatchObject({ kind: 'signed_out' })
    expect(seen).toEqual(['idle'])
    // Any other call's 401 is an end.
    await expect(wrong.post('/floor/crew/leave', { body: {} })).rejects.toMatchObject({ kind: 'signed_out' })
    expect(seen).toEqual(['idle', 'ended'])
  })

  it('the sign-in screen says the idle words for an idle end, and "shift end, or the office" only for another end', () => {
    const idleEn = words(draw(createElement(SignInView, { model: SIGN_IN('idle') })))
    expect(idleEn).toContain(CATALOGUE.en.floor!['signIn.signedOut.idle']!)
    expect(idleEn).not.toContain(CATALOGUE.en.floor!['signIn.signedOut.ended']!)
    const idleIt = words(draw(createElement(SignInView, { model: SIGN_IN('idle') }), 'it'))
    expect(idleIt).toContain(CATALOGUE.it.floor!['signIn.signedOut.idle']!)
    expect(idleIt).not.toContain('fine turno')
    expect(words(draw(createElement(SignInView, { model: SIGN_IN('ended') })))).toContain(CATALOGUE.en.floor!['signIn.signedOut.ended']!)
  })

  it('the floor app wraps its one client and ends a session with the 401\'s own reason, kept until the next person signs in', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/watchSignedOut\(watchServer\(browserApi\(\{ handedOn: true \}\), server\), \(why\) => \{\s*lastEnd\.current = why\s*\}\)/)
    // Review N5: a second sessionEnded (a late page's 401, after the screen already left) changes nothing, not even the words;
    // the reason is not used up — the next sign-in clears it.
    expect(app).toMatch(/const sessionEnded = useCallback\(async \(\) => \{[\s\S]*?if \(!signedInNow\.current\) return\s*signedInNow\.current = false\s*setMe\(null, lastEnd\.current \?\? 'ended'\)/)
    expect(app).toMatch(/signedInNow\.current = me !== null/)
    expect(app).toMatch(/setCrewLeft\(null\)\s*lastEnd\.current = null/)
    expect(app.match(/lastEnd\.current = null/g)).toHaveLength(1)
    // The only floor client: no other floor file makes its own (it would miss the reason).
    expect(app.match(/browserApi\(/g)).toHaveLength(1)
  })
})
