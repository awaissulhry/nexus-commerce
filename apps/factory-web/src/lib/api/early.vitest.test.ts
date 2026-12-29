import { afterEach, describe, expect, it, vi } from 'vitest'
import { askOnce, forgetAsked } from './asked-once'
import { EARLY_FOR_MS, earlyLine, takeEarly } from './early'

const PLAIN = { headers: { accept: 'application/json' } }
const LINE = earlyLine('/api/device', { when: 'signedIn', url: '/api/me' })
/** The page with this line, and a server that answers `device`. */
const page = (device: object) => {
  const asked: string[] = []
  const answer = vi.fn(async (url: string) => (asked.push(url), new Response(JSON.stringify(url === '/api/device' ? device : { name: 'Omar' }))))
  vi.stubGlobal('fetch', answer)
  new Function('self', 'fetch', LINE)(globalThis, answer)
  return asked
}
const settled = () => new Promise((done) => setTimeout(done, 5))

describe('a question the page asks before its programs are here', () => {
  afterEach(() => {
    forgetAsked()
    vi.unstubAllGlobals()
  })

  it('is asked once: the part finds its answer, and the next time it asks anew', async () => {
    const asked = page({ signedIn: true })
    await settled()
    expect(asked).toEqual(['/api/device', '/api/me'])
    expect(await (await askOnce('/api/device', PLAIN)).json()).toEqual({ signedIn: true })
    expect(await (await askOnce('/api/me', PLAIN)).json()).toEqual({ name: 'Omar' })
    expect(asked).toHaveLength(2)
    await askOnce('/api/device', PLAIN)
    expect(asked).toHaveLength(3)
  })
  it('nobody signed in: the second question is not asked at all', async () => {
    const asked = page({ signedIn: false })
    await settled()
    expect(asked).toEqual(['/api/device'])
  })
  it('after a change it says nothing about now, and an old one neither', async () => {
    const asked = page({ signedIn: false })
    await askOnce('/api/device/enrol', { method: 'POST' })
    await askOnce('/api/device', PLAIN)
    expect(asked).toEqual(['/api/device', '/api/device/enrol', '/api/device'])
    page({ signedIn: false })
    expect(takeEarly('/api/device', new Headers(PLAIN.headers), () => EARLY_FOR_MS)).toBeUndefined()
  })
  it('a question for a company, or by a link, is another one', () => {
    page({ signedIn: false })
    expect(takeEarly('/api/device', new Headers({ ...PLAIN.headers, 'x-factory-company': 'SCA' }), () => 0)).toBeUndefined()
    expect(takeEarly('/api/device', new Headers(PLAIN.headers), () => 0)).toBeDefined()
  })
  it('one that did not come is asked by the part itself', async () => {
    let tries = 0
    const answer = vi.fn(async () => {
      if (tries++ === 0) throw new TypeError('no network')
      return new Response('{}')
    })
    vi.stubGlobal('fetch', answer)
    new Function('self', 'fetch', LINE)(globalThis, answer)
    expect((await askOnce('/api/device', PLAIN)).ok).toBe(true)
    expect(tries).toBe(2)
  })
})
