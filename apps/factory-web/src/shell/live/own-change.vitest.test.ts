import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { actMark } from '@nexus/factory-domain/events/act-mark'
import { createApiClient, newIdempotencyKey } from '../../lib/api/client'
import { MAYBE_OWN_MS, WAITS_AT_MOST_MS } from '../../lib/api/own-acts'
import { SamePress } from '../../lib/api/same-press'
import { createLiveBus, type LiveChange, type LiveSource } from './bus'

/**
 * "Somebody else changed this" is never said of a person's own save: the one client of all pages, the tab's one live line, and the pages that warn. Made-up data.
 */

/** The live line of a server that tells of a change. */
function line() {
  const hears = new Map<string, (event: MessageEvent<string>) => void>()
  const source: LiveSource = { readyState: 1, addEventListener: (type, hear) => void hears.set(type, hear), removeEventListener: () => undefined, close: () => undefined }
  const bus = createLiveBus({ open: () => source })
  const heard: LiveChange[] = []
  const stop = bus.subscribe({ onChange: (change) => heard.push(change) })
  const says = (type: string, request?: string) => hears.get('change')!({ data: JSON.stringify({ type, fields: {}, companyId: null, siteId: null, ...(request ? { act: actMark(request) } : {}) }) } as MessageEvent<string>)
  return { heard, says, stop, told: () => heard.map((change) => `${change.type}${change.own ? ' own' : ''}`) }
}

/** The client of a page. Each act waits for `answer`: a request's number, or that the answer is lost. */
function page(options: { readonly askDone?: boolean } = {}) {
  const waits: ((answer: string | null) => void)[] = []
  const fetch = (() =>
    new Promise<Response>((done, lost) =>
      waits.push((number) => (number === null ? lost(new TypeError('network')) : done(new Response('{}', { status: 200, headers: { 'x-request-id': number } })))),
    )) as unknown as typeof globalThis.fetch
  const api = createApiClient({ baseUrl: '/api', fetch, samePress: new SamePress(), ...options })
  const save = () => api.request('PUT', '/settings', { body: { version: 1 }, idempotencyKey: newIdempotencyKey() }).then(() => 'saved', () => 'no answer')
  const answer = async (number: string | null) => {
    waits.shift()!(number)
    await vi.advanceTimersByTimeAsync(1)
  }
  return { api, save, answer }
}

let live: ReturnType<typeof line>
// Every story begins long after the one before it: nothing of that is remembered.
let day = 0
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2030, 0, (day += 1)) })
  live = line()
})
afterEach(() => {
  live.stop()
  vi.useRealTimers()
})

describe('a change of the live line, and whose it is', () => {
  it('the hint comes before the answer: it waits for it, and then it is the page’s own', async () => {
    const { save, answer } = page()
    const saved = save()
    live.says('settings.changed', 'r-1')
    await vi.advanceTimersByTimeAsync(800)
    expect(live.told()).toEqual([])
    await answer('r-1')
    expect([await saved, live.told()]).toEqual(['saved', ['settings.changed own']])
  })

  it('it comes a second after the answer, when the person already types the next thing: still the page’s own; what somebody else did is not', async () => {
    const { save, answer } = page()
    const saved = save()
    await answer('r-2')
    await saved
    await vi.advanceTimersByTimeAsync(1_000)
    live.says('settings.changed', 'r-2')
    live.says('settings.changed', 'r-of-a-colleague')
    live.says('settings.changed')
    expect(live.told()).toEqual(['settings.changed own', 'settings.changed', 'settings.changed'])
    // The mark is the bus's own affair.
    expect(live.heard[0]).not.toHaveProperty('act')
  })

  it('the answer was lost, and the program asked what was done: the page knows the number of the request that did it', async () => {
    const { save, answer } = page({ askDone: true })
    const saved = save()
    await answer(null)
    live.says('settings.changed', 'r-3')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(live.told()).toEqual([])
    await answer('r-3')
    expect([await saved, live.told()]).toEqual(['saved', ['settings.changed own']])
    // It was found, so nothing is in doubt: a colleague's change of the next moment is a colleague's.
    live.says('settings.changed', 'r-of-a-colleague')
    expect(live.told()).toEqual(['settings.changed own', 'settings.changed'])
  })

  it('nobody knows whether it was done: for some seconds a change may be the page’s own, and the page does not say that it was somebody else', async () => {
    const { save, answer } = page()
    const saved = save()
    await answer(null)
    expect(await saved).toBe('no answer')
    live.says('settings.changed', 'r-4')
    await vi.advanceTimersByTimeAsync(MAYBE_OWN_MS)
    live.says('settings.changed', 'r-5')
    expect(live.told()).toEqual(['settings.changed own', 'settings.changed'])
  })

  it('others are heard in their order after the answer, never later than a few seconds; a call for help never waits', async () => {
    const { save, answer } = page()
    void save()
    live.says('a.changed', 'x')
    live.says('b.changed', 'y')
    live.says('help_call.opened', 'z')
    expect(live.told()).toEqual(['help_call.opened'])
    await vi.advanceTimersByTimeAsync(WAITS_AT_MOST_MS - 1)
    expect(live.told()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    // The act is still on its way: they may be its own, so nobody is named.
    expect(live.told()).toEqual(['help_call.opened', 'a.changed own', 'b.changed own'])
    // A long act (a file, a big print) holds nothing up any more.
    live.says('c.changed', 'x')
    expect(live.told()).toHaveLength(4)
    await answer('r-6')
    // Two at once: the line goes on when the last one is answered.
    void save()
    void save()
    live.says('d.changed', 'x')
    await answer('r-7')
    expect(live.told()).toHaveLength(4)
    await answer('r-8')
    expect(live.told().at(-1)).toBe('d.changed')
  })

  it('a list of acts, one after the other: a colleague’s change is told in a few seconds, as a colleague’s; a call for help at once', async () => {
    const { save, answer } = page()
    const began = Date.now()
    const at: Record<string, number> = {}
    const seen = () => live.heard.forEach((change) => (at[change.type] ??= Date.now() - began))
    // As a page does it: the next one is out before anything else has its turn.
    const list = (async () => {
      for (let act = 0; act < 40; act += 1) await save()
    })()
    for (let act = 0; act < 40; act += 1) {
      if (act === 1) live.says('settings.changed', 'r-of-a-colleague')
      if (act === 10) live.says('help_call.opened', 'r-of-the-floor')
      seen()
      await vi.advanceTimersByTimeAsync(299)
      seen()
      await answer(`r-list-${act}`)
    }
    await list
    await vi.advanceTimersByTimeAsync(5)
    seen()
    expect(at['settings.changed']).toBeLessThanOrEqual(WAITS_AT_MOST_MS + 700)
    expect(at['help_call.opened']).toBe(3_000)
    expect(live.told()).toEqual(['help_call.opened', 'settings.changed'])
  })

  it('a page that falls over takes nobody else’s hint with it, and its fault is seen', async () => {
    const seen: unknown[] = []
    const catches = (error: unknown) => void seen.push(error)
    process.on('uncaughtException', catches)
    const falls = line()
    let first = true
    falls.stop()
    const source = new Map<string, (event: MessageEvent<string>) => void>()
    const bus = createLiveBus({ open: () => ({ readyState: 1, addEventListener: (type, hear) => void source.set(type, hear), removeEventListener: () => undefined, close: () => undefined }) })
    const heard: string[] = []
    const stop = bus.subscribe({
      onChange: (change) => {
        heard.push(change.type)
        if (first) {
          first = false
          throw new Error('made-up: a page fell over')
        }
      },
    })
    const { save, answer } = page()
    void save()
    for (const type of ['a', 'b', 'c']) source.get('change')!({ data: JSON.stringify({ type, fields: {} }) } as MessageEvent<string>)
    let thrown: unknown = null
    try {
      await answer('r-10')
      await vi.advanceTimersByTimeAsync(5)
    } catch (error) {
      thrown = error
    }
    await vi.advanceTimersByTimeAsync(5)
    stop()
    process.off('uncaughtException', catches)
    expect(heard).toEqual(['a', 'b', 'c'])
    expect([thrown, ...seen].some((error) => (error as Error | null)?.message === 'made-up: a page fell over')).toBe(true)
  })

  it('a question holds nothing up', async () => {
    const { api, answer } = page()
    void api.get('/settings')
    live.says('settings.changed', 'x')
    expect(live.told()).toEqual(['settings.changed'])
    await answer('r-9')
    live.says('settings.changed', 'r-9')
    expect(live.told()).toEqual(['settings.changed', 'settings.changed'])
  })
})

describe('the pages that warn', () => {
  /** What a live handler calls to say that something changed elsewhere. */
  const WARNS = /\bset\w*(?:Elsewhere|Stale|Moved|Changed|Newer|Outdated|Behind)\w*\(/g
  const src = new URL('../../', import.meta.url)
  const closes = (text: string, from: number): number => {
    let deep = 1
    let at = from
    for (; at < text.length && deep > 0; at += 1) deep += text[at] === '(' ? 1 : text[at] === ')' ? -1 : 0
    return at
  }

  it('each asks first whose change it was', () => {
    let warn = 0
    const silent: string[] = []
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || file.includes('.test.')) continue
      const text = readFileSync(new URL(file, src), 'utf8')
      for (const hook of text.matchAll(/\buse\w*Live\w*\(/g)) {
        const handler = text.slice(hook.index + hook[0].length, closes(text, hook.index + hook[0].length))
        for (const call of handler.matchAll(WARNS)) {
          warn += 1
          if (!/change\.own/.test(handler.slice(handler.lastIndexOf('\n', call.index), call.index))) silent.push(`${file}: ${call[0]}`)
        }
      }
    }
    expect(silent, 'a page that says "somebody else changed this" asks change.own first').toEqual([])
    expect(warn).toBeGreaterThan(50)
  })

  it('a record that the program goes on with by itself says that it changed, not that a person did it', () => {
    // An order goes when the time for "Undo" is over, an invoice of the tax office is read in, a pack is built, a lot is held or let go.
    const says = ['buying record', 'subcontract-order record', 'finance-payables record', 'compliance-techfiles record', 'warehouse-lots rec']
    for (const place of says) {
      const [list, group] = place.split(' ') as [string, string]
      for (const locale of ['en', 'it']) {
        const words = JSON.parse(readFileSync(new URL(`../messages/${locale}/${list}.json`, src), 'utf8'))[group].changed as string
        expect(words, `${locale} ${place}`).toContain('{time}')
        expect(words, `${locale} ${place}`).not.toMatch(/someone else|somebody|qualcun|altra persona|da un altro/i)
      }
    }
  })
})
