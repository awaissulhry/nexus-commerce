import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bringFirstLook } from '../../areas/sales/orders/record/first-look'
import { askOnce, bringAnswers, forgetAsked, onWritten, PATIENCE_MS, SAME_MOMENT_MS } from './asked-once'
import { browserApi } from './browser'

/** One moment of a page costs one question for each thing, and nobody reads something old (asked-once.ts). */
const calls: string[] = []
let network: (url: string, init?: RequestInit) => Promise<Response>
const JSON_ONLY = { headers: { accept: 'application/json' } }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
const read = async (url: string, init: RequestInit = {}) => (await askOnce(url, { ...JSON_ONLY, ...init })).json() as Promise<unknown>

beforeEach(() => {
  calls.length = 0
  let count = 0
  network = async () => json({ n: ++count })
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    return network(url, init)
  }))
})
afterEach(() => {
  forgetAsked()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the same question at the same moment', () => {
  it('goes out once, and every asker gets the whole answer; a moment later it is a new question', async () => {
    vi.useFakeTimers()
    expect(await Promise.all([read('/api/a'), read('/api/a'), read('/api/b')])).toEqual([{ n: 1 }, { n: 1 }, { n: 2 }])
    expect(calls).toEqual(['GET /api/a', 'GET /api/b'])
    await vi.advanceTimersByTimeAsync(SAME_MOMENT_MS)
    expect(await read('/api/a')).toEqual({ n: 3 })
  })

  it('is another question for another company, and a file is never shared', async () => {
    await Promise.all([read('/api/a'), askOnce('/api/a', { headers: { accept: 'application/json', 'x-factory-company': 'B' } }), askOnce('/api/f', { headers: { accept: 'application/pdf, application/json' } }), askOnce('/api/f', { headers: { accept: 'application/pdf, application/json' } })])
    expect(calls).toHaveLength(4)
  })

  it('a change that the API took is told once it is there; a read, a refusal and what only marks as read are not', async () => {
    let told = 0
    const end = onWritten(() => (told += 1))
    await read('/api/a')
    await askOnce('/api/x/seen', { method: 'POST' })
    network = async () => json({}, 409)
    await askOnce('/api/write', { method: 'POST' })
    expect(told).toBe(0)
    network = async () => json({})
    await askOnce('/api/write', { method: 'PATCH' })
    expect(told).toBe(1)
    end()
    await askOnce('/api/write', { method: 'POST' })
    expect(told).toBe(1)
  })

  it('is asked anew after a write began, after it ended, and after news of the server', async () => {
    let end = (_: Response): void => undefined
    network = async (url) => (url === '/api/write' ? new Promise<Response>((resolve) => (end = resolve)) : json({ at: calls.length }))
    const before = read('/api/a')
    const write = askOnce('/api/write', { method: 'POST' })
    const during = read('/api/a')
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    end(json({}))
    await write
    const after = read('/api/a')
    forgetAsked()
    const news = read('/api/a')
    await Promise.all([before, during, after, news])
    expect(calls).toEqual(['GET /api/a', 'POST /api/write', 'GET /api/a', 'GET /api/a', 'GET /api/a'])
  })

  it('a mark "seen" and a batch of pictures change nothing beside them', async () => {
    const one = read('/api/a')
    await askOnce('/api/sales/orders/1/seen', { method: 'POST' })
    await Promise.all([one, read('/api/a')])
    expect(calls).toEqual(['GET /api/a', 'POST /api/sales/orders/1/seen'])
  })

  it('one asker may leave without taking the answer from the other; when all left, the question stops', async () => {
    let stopped = false
    network = (_url, init) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(json({ ok: true })), 20)
      init?.signal?.addEventListener('abort', () => { stopped = true; clearTimeout(timer); reject(new DOMException('', 'AbortError')) })
    })
    const [first, second] = [new AbortController(), new AbortController()]
    const leaves = read('/api/a', { signal: first.signal })
    const stays = read('/api/a', { signal: second.signal })
    first.abort()
    await expect(leaves).rejects.toMatchObject({ name: 'AbortError' })
    expect([await stays, stopped]).toEqual([{ ok: true }, false])
    const alone = new AbortController()
    forgetAsked()
    const gone = read('/api/a', { signal: alone.signal })
    alone.abort()
    await expect(gone).rejects.toMatchObject({ name: 'AbortError' })
    expect(stopped).toBe(true)
  })

  it('a failure is everybody’s, and is not kept', async () => {
    network = async () => Promise.reject(new TypeError('no network'))
    const both = await Promise.allSettled([read('/api/a'), read('/api/a')])
    expect(both.map((one) => one.status)).toEqual(['rejected', 'rejected'])
    expect(calls).toHaveLength(1)
  })
})

describe('an answer that came already', () => {
  const headers = new Headers({ accept: 'application/json' })
  it('is given once; then the question is asked', async () => {
    bringAnswers(headers, ['/api/a'], Promise.resolve(new Map([['/api/a', json({ brought: true })]])))
    expect(await read('/api/a')).toEqual({ brought: true })
    expect(await read('/api/a')).toEqual({ n: 1 })
  })
  it('that did not come, or came too late, or stands behind a change, is asked for', async () => {
    bringAnswers(headers, ['/api/a', '/api/b'], Promise.reject(new Error('down')))
    expect(await read('/api/a')).toEqual({ n: 1 })
    bringAnswers(headers, ['/api/c'], Promise.resolve(new Map([['/api/c', json({ brought: true })]])))
    await askOnce('/api/write', { method: 'POST' })
    expect(await read('/api/c')).toEqual({ n: 3 })
    vi.useFakeTimers()
    bringAnswers(headers, ['/api/d'], Promise.resolve(new Map([['/api/d', json({ brought: true })]])))
    await vi.advanceTimersByTimeAsync(10_001)
    expect(await read('/api/d')).toEqual({ n: 4 })
  })
  it('that hangs holds nobody: after a while each part asks for itself, and a part can take its question back', async () => {
    vi.useFakeTimers()
    bringAnswers(headers, ['/api/a', '/api/b'], new Promise(() => undefined))
    const own = read('/api/a')
    const stop = new AbortController()
    const left = askOnce('/api/b', { headers, signal: stop.signal }).then(() => 'answered', (error: Error) => error.name)
    stop.abort()
    expect(await left).toBe('AbortError')
    await vi.advanceTimersByTimeAsync(PATIENCE_MS)
    expect(await own).toEqual({ n: 1 })
  })
})

describe('an order’s first look', () => {
  const ORDER = '0190f0e2-7777-7000-8000-000000000001'
  it('the parts’ own questions are answered by it, a refusal as their own route would; what it left out is asked for', async () => {
    network = async (url) => (url.endsWith('/first-look') ? json({ links: { value: { links: 1 } }, depth: { refused: { status: 403, code: 'forbidden' } } }) : json({ own: url }))
    const api = browserApi({ company: 'SCA' })
    bringFirstLook(api, 'SCA', ORDER)
    expect(await api.get(`/sales/orders/${ORDER}/links`)).toEqual({ links: 1 })
    await expect(api.get(`/sales/orders/${ORDER}/depth`)).rejects.toMatchObject({ status: 403, code: 'forbidden' })
    expect(await api.get('/sales/inquiries/source', { query: { salesOrderId: ORDER } })).toEqual({ own: `/api/sales/inquiries/source?salesOrderId=${ORDER}` })
    expect(calls).toEqual([`GET /api/sales/orders/${ORDER}/first-look`, `GET /api/sales/inquiries/source?salesOrderId=${ORDER}`])
  })
})
