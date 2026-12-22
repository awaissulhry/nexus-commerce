import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApiClient } from '../api/client'
import { addressesIn, isDead, storeAddressOf } from './address'
import { FAILED_GAP_MS, freshAddress, REREAD_GAP_MS, rememberRead, resetStoreAddresses } from './fresh'
import { drawableOf, shownOf, StoreImage } from './StoreImage'

/** PR-14 (video OFF-08, fix 1): a picture never draws a signed file address that has expired. */

const NOW = Date.UTC(2026, 11, 20, 22, 20, 0)
const local = (key: string, expiresAt: number, signature = 'c2ln', disposition = 'inline; filename="Seed JKT-01 black.jpg"; filename*=UTF-8\'\'Seed%20JKT-01%20black.jpg') =>
  `/local-files?token=${Buffer.from(JSON.stringify({ m: 'GET', k: key, x: expiresAt, t: 'image/jpeg', d: disposition })).toString('base64url')}.${signature}`
const s3 = (key: string, signedAt: string, signature: string) =>
  `https://acct.r2.cloudflarestorage.com/files/${key}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=${signedAt}&X-Amz-Expires=60&X-Amz-SignedHeaders=host&response-content-type=image%2Fjpeg&X-Amz-Signature=${signature}`

afterEach(() => {
  resetStoreAddresses()
  vi.useRealTimers()
})

describe('PR-14 — a signed address read from itself', () => {
  it('the local store’s token: the file, the way it is asked, its end; a new signature of the same file has the same identity', () => {
    const first = storeAddressOf(`/api${local('t/a/2026/f1', NOW + 60_000, 'one')}`)!
    const again = storeAddressOf(local('t/a/2026/f1', NOW + 120_000, 'two'))!
    expect(first.expiresAt).toBe(NOW + 60_000)
    expect(first.identity).toBe(again.identity)
    expect(first.signature).not.toBe(again.signature)
    expect(storeAddressOf(local('t/a/2026/f2', NOW + 60_000))!.identity).not.toBe(first.identity)
    expect(storeAddressOf(local('t/a/2026/f1', NOW + 60_000, 'x', 'attachment'))!.identity).not.toBe(first.identity)
  })

  it('an R2 presigned address: signed at X-Amz-Date for X-Amz-Expires seconds', () => {
    const address = storeAddressOf(s3('t/a/f1', '20261220T222000Z', 'abc'))!
    expect(address.expiresAt).toBe(NOW + 60_000)
    expect(address.identity).toBe(storeAddressOf(s3('t/a/f1', '20261220T222500Z', 'def'))!.identity)
  })

  it('anything else is not a store address and is never dead', () => {
    for (const url of ['blob:http://localhost/1', 'data:image/png;base64,AAAA', '/api/branding/logo', 'https://example.com/a.jpg', '', null, undefined, '/local-files?token=garbage']) {
      expect(storeAddressOf(url)).toBeNull()
      expect(isDead(url, NOW)).toBe(false)
    }
  })

  it('dead a few seconds before its end; alive before that', () => {
    expect(isDead(local('k/1', NOW + 60_000), NOW)).toBe(false)
    expect(isDead(local('k/1', NOW + 3_000), NOW)).toBe(true)
    expect(isDead(local('k/1', NOW - 1), NOW)).toBe(true)
  })

  it('finds every signed address of an answer at any depth', () => {
    const a = local('k/a', NOW)
    const b = s3('k/b', '20261220T222000Z', 'b')
    expect(addressesIn({ order: { lines: [{ picture: { small: { url: a } } }, { picture: null }], files: [b, 'plain'] } })).toEqual([a, b])
  })
})

describe('PR-14 — the fresh address of a file: the read that named it, asked again once for every picture of it', () => {
  const answerOf = (round: number) => ({ order: { lines: [{ picture: { small: { url: local('k/black', NOW + round * 60_000, `black${round}`) } } }, { picture: { small: { url: local('k/red', NOW + round * 60_000, `red${round}`) } } }] } })

  it('OFF-08: the order read 68 s ago; both line pictures dead; ONE GET of the same order answers fresh addresses (as this browser asks them)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    let round = 1
    const fetch = vi.fn(async () => new Response(JSON.stringify(answerOf(round++)), { status: 200, headers: { 'content-type': 'application/json' } }))
    const api = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, company: 'DEMO', rememberAddresses: true })
    const first = (await api.get('/sales/orders/o1')) as ReturnType<typeof answerOf>
    expect(fetch).toHaveBeenCalledTimes(1)
    const black = `/api${first.order.lines[0]!.picture.small.url}`
    const red = `/api${first.order.lines[1]!.picture.small.url}`
    const later = NOW + 68_000
    const [freshBlack, freshRed] = await Promise.all([freshAddress(black, false, later), freshAddress(red, false, later)])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect((fetch.mock.calls[1] as unknown as [string])[0]).toBe('/api/sales/orders/o1')
    expect(freshBlack).toBe(`/api${local('k/black', NOW + 120_000, 'black2')}`)
    expect(freshRed).toBe(`/api${local('k/red', NOW + 120_000, 'red2')}`)
    // Another picture of the same file, drawn again later with the page's old address: the newest one, no request.
    expect(await freshAddress(black, false, later + 1_000)).toBe(freshBlack)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a POST, a server client and an answer without addresses are never remembered', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(answerOf(1)), { status: 200 }))
    await createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, rememberAddresses: true }).post('/sales/orders/pictures', { body: {} })
    await createApiClient({ baseUrl: 'http://127.0.0.1:8190', fetch: fetch as unknown as typeof globalThis.fetch }).get('/sales/orders/o1')
    expect(await freshAddress(`/api${local('k/black', NOW + 60_000, 'black1')}`, true, NOW + 70_000)).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a POST that only reads (a batch of pictures, thumbnails, previews) is remembered when it says so, and asked again with the same body', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    let round = 1
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(answerOf(round++)), { status: 200 }))
    const api = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1', rememberAddresses: true })
    await api.post('/chat/thumbnails', { body: { fileIds: ['f1'] }, reread: true })
    const fresh = await freshAddress(`/api${local('k/black', NOW + 60_000, 'black1')}`, false, NOW + 70_000)
    expect(fresh).toBe(`/api${local('k/black', NOW + 120_000, 'black2')}`)
    expect(fetch).toHaveBeenCalledTimes(2)
    const again = fetch.mock.calls[1]!
    expect(again[0]).toBe('/api/chat/thumbnails')
    expect(again[1].method).toBe('POST')
    expect(again[1].body).toBe(JSON.stringify({ fileIds: ['f1'] }))
  })

  it('never a loop: a read that just answered is not asked again for an address that only looks dead (a clock set wrong)', async () => {
    const again = vi.fn(async () => undefined)
    const url = local('k/skew', NOW - 1_000, 's1')
    rememberRead('r1', { url }, again, '/api', NOW)
    expect(await freshAddress(`/api${url}`, false, NOW + REREAD_GAP_MS - 1)).toBeNull()
    expect(again).not.toHaveBeenCalled()
  })

  it('PR-19 never a loop: a read asked again whose answer names no signed address counts as answered — the next picture of that file asks nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const url = local('k/removed', NOW - 1_000, 'r1')
    const again = vi.fn(async () => rememberRead('r3', { picture: null }, again, '/api'))
    rememberRead('r3', { picture: url }, again, '/api', NOW - 20_000)
    expect(await freshAddress(`/api${url}`, false, NOW)).toBeNull()
    expect(again).toHaveBeenCalledTimes(1)
    // A new mount of the same dead picture a second later: the read just answered, so it is not asked again (it was, every mount).
    expect(await freshAddress(`/api${url}`, false, NOW + 1_000)).toBeNull()
    expect(again).toHaveBeenCalledTimes(1)
    expect(await freshAddress(`/api${url}`, false, NOW + REREAD_GAP_MS + 1)).toBeNull()
    expect(again).toHaveBeenCalledTimes(2)
  })

  it('never a loop: a picture that fails asks its read again at most once a minute per file (a removed file)', async () => {
    const url = local('k/gone', NOW + 60_000, 'g1')
    const again = vi.fn(async () => rememberRead('r2', { url }, again, '/api', NOW))
    rememberRead('r2', { url }, again, '/api', NOW)
    expect(await freshAddress(`/api${url}`, true, NOW + 1_000)).toBeNull()
    expect(again).toHaveBeenCalledTimes(1)
    expect(await freshAddress(`/api${url}`, true, NOW + 2_000)).toBeNull()
    expect(again).toHaveBeenCalledTimes(1)
    await freshAddress(`/api${url}`, true, NOW + 1_000 + FAILED_GAP_MS + 1)
    expect(again).toHaveBeenCalledTimes(2)
  })
})

describe('PR-14 — StoreImage: the ONE picture of a stored file', () => {
  const draw = (src: string, fallback?: string) => renderToStaticMarkup(createElement(StoreImage, { src, alt: 'Seed leather jacket · Black', loading: 'lazy', ...(fallback ? { fallback: createElement('i', null, fallback) } : {}) }))

  it('an address that lives is drawn as a plain <img>, every attribute kept in its order; any other address too', () => {
    const live = `/api${local('k/1', Date.now() + 60_000)}`
    expect(draw(live)).toBe(`<img src="${live}" alt="Seed leather jacket · Black" loading="lazy"/>`)
    expect(draw('blob:http://localhost/1')).toContain('src="blob:http://localhost/1"')
  })

  it('the local store’s bare path (a read that did not prefix it) is drawn through this app’s /api', () => {
    const bare = local('k/1', Date.now() + 60_000)
    expect(draw(bare)).toContain(`src="/api${bare}"`)
    expect(drawableOf(`/api${bare}`)).toBe(`/api${bare}`)
    expect(drawableOf('https://acct.r2.cloudflarestorage.com/x')).toBe('https://acct.r2.cloudflarestorage.com/x')
  })

  it('an address already over is never asked of the store: the fallback (or nothing) while a fresh one is read', () => {
    const dead = `/api${local('k/1', Date.now() - 60_000)}`
    expect(draw(dead, 'shirt')).toBe('<i>shirt</i>')
    expect(draw(dead)).toBe('')
    expect(shownOf(dead).phase).toBe('asking')
    expect(shownOf(`/api${local('k/1', Date.now() + 60_000)}`).phase).toBe('draw')
  })
})
