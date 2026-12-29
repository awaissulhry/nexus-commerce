import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pickLanguage } from '@nexus/factory-domain/privacy/notices'
import { createApiClient } from '../../lib/api/client'
import { acknowledgeNotice, fetchNotice } from '../api'

/**
 * owr-a-gh-notice-language (glitch hunt, the Urdu walk; lead 43: P1, the legal record): the worker notice is asked in the FLOOR's
 * language. Under Urdu the page's locale is Urdu's base, English, and the notice was asked in it: an Urdu worker read — and the
 * acknowledgement recorded the fingerprint of — the English text even when the company published an Urdu one. The API still picks
 * ur → it → en (`pickLanguage`), and the acknowledgement still sends the language and fingerprint of the text SHOWN.
 */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function api(route: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; method: string; body: unknown }[] = []
  const fetch = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
    return route(url, init)
  }
  return { client: createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' }), calls }
}

describe('owr-a-gh-notice-language — the notice in the floor language', () => {
  it('the page asks the notice in the floor language, and again when it changes', () => {
    const page = readFileSync(new URL('./Notice.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const answer = await fetchNotice(api, language ?? floorLocale)')
    expect(page).toMatch(/useEffect\(\(\) => \{\s*void open\(\)[\s\S]*?\}, \[floorLocale, noJob\]\)/)
    expect(page).not.toMatch(/fetchNotice\(api, language \?\? locale\)/)
  })

  it('the API picks Urdu when the version has an Urdu text, else Italian, else English', () => {
    expect(pickLanguage(['en', 'it', 'ur'], 'ur')).toBe('ur')
    expect(pickLanguage(['en', 'it'], 'ur')).toBe('it')
    expect(pickLanguage(['en'], 'ur')).toBe('en')
  })

  it('it is asked with ?locale=ur, and acknowledged with the language and fingerprint of the text shown (Urdu, or the fallback)', async () => {
    const { client, calls } = api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : json(200, { acknowledged: true, changed: true, gate: { noticeId: 'n1', label: 'v2', acknowledged: true, due: false, blocksScans: false } })))
    await fetchNotice(client, 'ur').catch(() => null)
    expect(calls.find((call) => call.method === 'GET' && call.url.includes('/privacy/floor/notice'))?.url).toContain('locale=ur')
    await acknowledgeNotice(client, { id: 'n1', locale: 'ur', sha256: 'f'.repeat(64) })
    expect(calls.filter((call) => call.method === 'POST').at(-1)!.body).toMatchObject({ noticeId: 'n1', locale: 'ur', sha256: 'f'.repeat(64) })
    await acknowledgeNotice(client, { id: 'n1', locale: 'it', sha256: 'e'.repeat(64) })
    expect(calls.filter((call) => call.method === 'POST').at(-1)!.body).toMatchObject({ noticeId: 'n1', locale: 'it', sha256: 'e'.repeat(64) })
  })
})
