/** A double press never adds or blocks twice: every add of these pages goes out with a key, and no keyed route goes out without one. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ADDS, sendAdd } from './adds'

afterEach(() => vi.unstubAllGlobals())
const seen = (answer: () => Promise<Response>) => {
  const keys: Array<string | null> = []
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => { keys.push(new Headers(init.headers).get('Idempotency-Key')); return answer() }))
  return keys
}
const ok = () => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

describe('one press, one add', () => {
  it('the same block pressed twice at once carries one key; a later press is a new one', async () => {
    const keys = seen(ok), block = { add: 'blockWord' as const, body: { keywordText: 'boots', externalCampaignId: '900' } }
    await Promise.all([sendAdd(block), sendAdd(block)])
    await sendAdd(block)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })
  it('a press whose answer was lost keeps its key; another word has its own', async () => {
    const keys = seen(() => Promise.reject(new TypeError('Failed to fetch'))), of = (word: string) => ({ add: 'keyword' as const, body: { adGroupId: 'g', keywordText: word } })
    await sendAdd(of('lost')); await sendAdd(of('lost')); await sendAdd(of('other'))
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })
})

/** The routes that take a key, from the API itself, against every file of these pages. */
describe('no way around the key', () => {
  const root = join(__dirname, '../../../../../../../..'), here = join(__dirname, '..')
  const scopes = readFileSync(join(root, 'apps/api/src/lib/command-idempotency.ts'), 'utf8')
  const keyed = [...scopes.matchAll(/^ {2}'(?:[A-Z]+ )?(\/api\/(?:advertising|ebay-ads|saved-views)[^']*)':/gm)].map((m) => m[1]!)
  const files = ['_manager', '_one'].flatMap((d) => (readdirSync(join(here, d), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).map((f) => join(d, f)))
  it('a route that takes a key is only written beside adsAdd', () => {
    expect(keyed.length).toBeGreaterThan(15)
    const tail = (route: string) => new RegExp(`${route.replace(/^\/api\/[^/]+/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[a-zA-Z]+/g, '\\$\\{[^}]+\\}')}(?=['"\`?])`)
    const found = files.flatMap((f) => readFileSync(join(here, f), 'utf8').split('\n').flatMap((line) => keyed.filter((r) => tail(r).test(line)).map((r) => ({ f, r, keyed: /\badsAdd\(/.test(line) }))))
    expect(new Set(found.map((x) => x.r)).size).toBeGreaterThanOrEqual(Object.keys(ADDS).length + 2)
    expect(found.filter((x) => !x.keyed)).toEqual([])
  })
})
