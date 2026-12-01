import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { cookieValue } from '../cookies'
import { linkTokenFromHash } from '../links/token'
import { apiUrl, createApiClient, requestHeaders, type ApiClientOptions } from './client'
import { ApiError, apiErrorFrom, errorKindFor, issuePath, retryAfterMsOf } from './errors'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function client(answer: Response | Error, options: Partial<ApiClientOptions> = {}) {
  const fetch = vi.fn(async () => {
    if (answer instanceof Error) throw answer
    return answer
  })
  return { api: createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1', ...options }), fetch }
}

describe('the API client', () => {
  it('reaches only its base: the API route under /api (browser) or FACTORY_API_URL (server)', () => {
    expect(apiUrl('/api', '/auth/office/me')).toBe('/api/auth/office/me')
    expect(apiUrl('http://127.0.0.1:8190/', '/links', { recordType: 'Quote', recordId: 'x', empty: undefined })).toBe('http://127.0.0.1:8190/links?recordType=Quote&recordId=x')
    expect(() => apiUrl('/api', 'https://elsewhere.example/x')).toThrow()
    expect(() => apiUrl('/api', '//elsewhere.example/x')).toThrow()
  })

  it('sends the CSRF token on unsafe methods only', () => {
    const options: ApiClientOptions = { baseUrl: '/api', csrfToken: () => 'csrf-1' }
    expect(requestHeaders(options, 'POST', { body: {} }).get('x-csrf-token')).toBe('csrf-1')
    expect(requestHeaders(options, 'DELETE', {}).get('x-csrf-token')).toBe('csrf-1')
    expect(requestHeaders(options, 'GET', {}).get('x-csrf-token')).toBeNull()
  })

  it('names the company, the link and the idempotency key in their headers', () => {
    const headers = requestHeaders({ baseUrl: '/api', company: 'DEMO', linkToken: 'a.b.c.d', cookie: '__Host-factory_session=s' }, 'POST', { body: {}, idempotencyKey: 'k1' })
    expect(headers.get('x-factory-company')).toBe('DEMO')
    expect(headers.get('x-factory-link')).toBe('a.b.c.d')
    expect(headers.get('idempotency-key')).toBe('k1')
    expect(headers.get('cookie')).toBe('__Host-factory_session=s')
    expect(headers.get('content-type')).toBe('application/json')
  })

  // B-W2b-F57: a server render names the browser, not the web.
  it("sends a server render's X-Forwarded-For, and none without one", () => {
    expect(requestHeaders({ baseUrl: 'http://127.0.0.1:8190', forwardedFor: '198.51.100.7, 100.64.3.4' }, 'GET', {}).get('x-forwarded-for')).toBe('198.51.100.7, 100.64.3.4')
    expect(requestHeaders({ baseUrl: '/api' }, 'GET', {}).get('x-forwarded-for')).toBeNull()
    expect(requestHeaders({ baseUrl: '/api', forwardedFor: null }, 'GET', {}).get('x-forwarded-for')).toBeNull()
  })

  it('validates an answer against its schema', async () => {
    const { api, fetch } = client(json(200, { ok: true, extra: 1 }))
    await expect(api.get('/x', { schema: z.object({ ok: z.boolean() }) })).resolves.toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledWith('/api/x', expect.objectContaining({ method: 'GET', credentials: 'same-origin', cache: 'no-store' }))
    await expect(client(json(200, { ok: 'yes' })).api.get('/x', { schema: z.object({ ok: z.boolean() }) })).rejects.toMatchObject({ kind: 'contract' })
  })

  it('reads a step-up refusal as the API sends it', async () => {
    const answer = json(403, { error: { code: 'forbidden', message: 'm', issues: [{ path: 'stepUp', message: 'Required.' }] } })
    await expect(client(answer).api.post('/auth/users/x/suspend', { body: {} })).rejects.toMatchObject({ kind: 'step_up', status: 403 })
  })

  it('maps error answers to what a screen does', async () => {
    await expect(client(json(401, { error: { code: 'unauthenticated', message: 'm', requestId: 'r1' } })).api.get('/x')).rejects.toMatchObject({ kind: 'signed_out', status: 401, requestId: 'r1' })
    await expect(client(json(404, { error: { code: 'LINK_UNAVAILABLE', message: 'm' } })).api.post('/link/open', { body: {} })).rejects.toMatchObject({ kind: 'not_found', code: 'LINK_UNAVAILABLE' })
    await expect(client(new TypeError('fetch failed')).api.get('/x')).rejects.toMatchObject({ kind: 'unavailable', code: 'network' })
    await expect(client(new Response('<html>', { status: 502 })).api.get('/x')).rejects.toMatchObject({ kind: 'unavailable', status: 502 })
  })

  it('an answer cut inside its body is a network failure: the headers came, the rest died (B-W2b-77)', async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError('network error'))
      },
    })
    await expect(client(new Response(broken, { status: 201 })).api.post('/x', { body: {} })).rejects.toMatchObject({ kind: 'unavailable', code: 'network' })
  })

  // B-W2b-383 (XF8:05): a file's answer headers reach the caller (the bin labels PDF's count of places without a label).
  it('hands a file’s own answer headers to the caller beside its bytes, on a good answer only', async () => {
    const seen: (string | null)[] = []
    const pdf = new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { 'content-type': 'application/pdf', 'x-labels-refused': '2' } })
    const bytes = await client(pdf).api.bytes('/inventory/locations/labels/pdf', { method: 'POST', body: { locationIds: [] }, onHeaders: (headers) => seen.push(headers.get('x-labels-refused')) })
    expect([...bytes]).toEqual([37, 80, 68, 70])
    expect(seen).toEqual(['2'])
    const refused = client(json(400, { error: { code: 'validation_failed', message: 'm' } })).api.bytes('/x', { onHeaders: (headers) => seen.push(headers.get('x-labels-refused')) })
    await expect(refused).rejects.toMatchObject({ kind: 'invalid' })
    expect(seen).toEqual(['2'])
  })

  it('tells a step-up request from a plain refusal', () => {
    // The API's shape: `{ path: 'stepUp' }` (apps/factory-api office/account.ts StepUpRequiredError); a list is read too.
    expect(errorKindFor(403, [{ path: 'stepUp', message: 'Required.' }])).toBe('step_up')
    expect(errorKindFor(403, [{ path: ['stepUp'] }])).toBe('step_up')
    expect(errorKindFor(403, [{ path: 'stepUpUntil' }])).toBe('forbidden')
    expect(errorKindFor(403)).toBe('forbidden')
    expect(issuePath({ path: 'lines.0.qty' })).toBe('lines.0.qty')
    expect(issuePath({ path: ['lines', 0, 'qty'] })).toBe('lines.0.qty')
    expect(issuePath({})).toBe('')
    expect(errorKindFor(409)).toBe('conflict')
    expect(errorKindFor(422)).toBe('invalid')
    expect(errorKindFor(429)).toBe('rate_limited')
    expect(errorKindFor(500)).toBe('internal')
    expect(apiErrorFrom(500, 'not an envelope')).toBeInstanceOf(ApiError)
  })

  // owr-s4-29 (F1, named by owr-f1-b): the answer's Retry-After stays on the error (the API sends whole seconds on a 429 and a busy 503).
  it('keeps the answer\'s Retry-After on the error, in ms (seconds or an HTTP date); none or unreadable: null', async () => {
    const now = Date.parse('2026-12-01T20:00:00Z')
    expect(retryAfterMsOf('3', now)).toBe(3000)
    expect(retryAfterMsOf(' 0 ', now)).toBe(0)
    expect(retryAfterMsOf('Tue, 01 Dec 2026 20:00:05 GMT', now)).toBe(5000)
    expect(retryAfterMsOf('Tue, 01 Dec 2026 19:59:00 GMT', now)).toBe(0)
    for (const odd of [null, undefined, '', '-1', '1.5', '12abc!', 'soon?x']) expect(retryAfterMsOf(odd, now), String(odd)).toBeNull()
    const limited = new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests.' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '4' } })
    const { api } = client(limited)
    await expect(api.get('/product/styles')).rejects.toMatchObject({ kind: 'rate_limited', status: 429, retryAfterMs: 4000 })
    const bytes = client(new Response('{}', { status: 503, headers: { 'retry-after': '2' } }))
    await expect(bytes.api.bytes('/x.pdf')).rejects.toMatchObject({ kind: 'unavailable', retryAfterMs: 2000 })
    await expect(client(json(429, { error: { code: 'rate_limited', message: 'Too many.' } })).api.get('/x')).rejects.toMatchObject({ retryAfterMs: null })
    expect(apiErrorFrom(429, {}).retryAfterMs).toBeNull()
  })
})

describe('a link token travels from the fragment into a header, never a URL', () => {
  const token = '0190f0e2-1111-7000-8000-000000000001.0190f0e2-1111-7000-8000-000000000002.0190f0e2-1111-7000-8000-000000000003.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd'

  it('reads #token=… and refuses anything that is not a token', () => {
    expect(linkTokenFromHash(`#token=${token}`)).toBe(token)
    expect(linkTokenFromHash(`token=${token}`)).toBe(token)
    expect(linkTokenFromHash('#token=nope')).toBeNull()
    expect(linkTokenFromHash('#token=a.b.c.d<script>')).toBeNull()
    expect(linkTokenFromHash('')).toBeNull()
  })

  it('reads a cookie from a Cookie header', () => {
    expect(cookieValue('a=1; __Host-factory_csrf=tok%3D; b=2', '__Host-factory_csrf')).toBe('tok=')
    expect(cookieValue('a=1', 'b')).toBeUndefined()
  })
})
