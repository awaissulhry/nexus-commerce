import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from '../../app/push-sw.js/route'
import { FLOOR_LOCALES, baseLocaleOf } from '../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { KEEPING_WORKER_SOURCE, NO_NETWORK_PAGE, NO_NETWORK_STORE, PUSH_WORKER_SOURCE } from '../../sw/push'
import { wordsForDevice } from '../frame/device-words'
import { floorVersionResponse } from '../install'
import { keepNoNetworkPage } from './keep'
import { noNetworkPage, noNetworkWords } from './page'

/** A page of the floor is loaded and no server answers: one small page of this device, and nothing else of the app. */

type Listener = (event: unknown) => void

/** A worker as the browser runs it: its registration, the pages kept on the device, and a network that answers or not. */
function worker(source: string, given: { scope?: string; kept?: boolean; network?: () => Promise<unknown> } = {}) {
  const heard = new Map<string, Listener>()
  const stores = new Map<string, Map<string, unknown>>(given.kept === false ? [] : [[NO_NETWORK_STORE, new Map([[NO_NETWORK_PAGE, 'the kept page']])]])
  const did: string[] = []
  const scope = {
    addEventListener: (type: string, listener: Listener) => void heard.set(type, listener),
    registration: {
      scope: given.scope ?? 'https://factory.example.com/floor',
      showNotification: async () => undefined,
      unregister: async () => void did.push('unregistered'),
    },
    caches: {
      match: async (path: string) => [...stores.values()].find((store) => store.has(path))?.get(path),
      delete: async (name: string) => stores.delete(name),
    },
    clients: { matchAll: async () => [], openWindow: async () => undefined, claim: async () => undefined },
    location: { origin: 'https://factory.example.com' },
    fetch: given.network ?? (async () => 'the server'),
    skipWaiting: async () => undefined,
  }
  new Function('self', source)(scope)
  return {
    hears: [...heard.keys()],
    stores,
    did,
    /** What the browser gets: undefined when the worker leaves the request alone. */
    load: (request: Partial<{ mode: string; method: string; url: string }> = {}): Promise<unknown> | undefined => {
      let answer: Promise<unknown> | undefined
      heard.get('fetch')?.({ request: { mode: 'navigate', method: 'GET', url: 'https://factory.example.com/floor/jobs', ...request }, respondWith: (one: Promise<unknown>) => void (answer = one) })
      return answer
    },
    /** What the browser is told to send past the worker; `can`: it knows how, refuses it, or does not know it. */
    install: async (can: 'yes' | 'refuses' | 'no') => {
      const routes: unknown[] = []
      let work: Promise<unknown> = Promise.resolve()
      heard.get('install')!({ waitUntil: (one: Promise<unknown>) => void (work = one), ...(can === 'no' ? {} : { addRoutes: async (route: unknown) => (can === 'refuses' ? Promise.reject(new TypeError('not known')) : void routes.push(route)) }) })
      await work
      return routes
    },
    activate: async () => {
      const work: Promise<unknown>[] = []
      heard.get('activate')!({ waitUntil: (one: Promise<unknown>) => void work.push(one) })
      await Promise.all(work)
    },
  }
}
const down = () => Promise.reject(new TypeError('Failed to fetch'))

afterEach(() => vi.unstubAllEnvs())

describe('the worker of the floor', () => {
  it('the network goes first and its answer is the answer, whatever it says; only a load that got none shows the kept page', async () => {
    expect(await worker(KEEPING_WORKER_SOURCE).load()).toBe('the server')
    for (const status of [0, 200, 307, 401, 404, 429, 500, 501, 505]) expect(await worker(KEEPING_WORKER_SOURCE, { network: async () => ({ status }) }).load()).toEqual({ status })
    expect(await worker(KEEPING_WORKER_SOURCE, { network: down }).load()).toBe('the kept page')
  })

  it('502, 503 and 504 say that the app does not answer: nobody can call for help with "Bad gateway"; without a kept page they stay what they are', async () => {
    for (const status of [502, 503, 504]) {
      expect(await worker(KEEPING_WORKER_SOURCE, { network: async () => ({ status }) }).load(), String(status)).toBe('the kept page')
      expect(await worker(KEEPING_WORKER_SOURCE, { network: async () => ({ status }), kept: false }).load()).toEqual({ status })
    }
  })

  it('it waits for nothing of its own: a network that has not answered yet shows nothing yet', async () => {
    vi.useFakeTimers()
    try {
      let shown: unknown = 'nothing yet'
      void worker(KEEPING_WORKER_SOURCE, { network: () => new Promise(() => undefined) }).load()!.then((one) => (shown = one))
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(shown).toBe('nothing yet')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('it touches a full page load of the floor and nothing else: no data, no script, no send, and nothing of the office', () => {
    const floor = worker(KEEPING_WORKER_SOURCE, { network: down })
    for (const request of [{ mode: 'cors' }, { mode: 'same-origin' }, { mode: 'no-cors' }, { method: 'POST' }]) expect(floor.load(request), JSON.stringify(request)).toBeUndefined()
    expect(worker(KEEPING_WORKER_SOURCE, { scope: 'https://factory.example.com/' }).hears).toEqual(['install', 'activate', 'push', 'notificationclick'])
  })

  it('every other request goes past it where the browser can; one that refuses or does not know that is no harm', async () => {
    expect(await worker(KEEPING_WORKER_SOURCE).install('yes')).toEqual([{ condition: { or: [{ requestMode: 'cors' }, { requestMode: 'no-cors' }, { requestMode: 'same-origin' }] }, source: 'network' }])
    expect(await worker(KEEPING_WORKER_SOURCE).install('refuses')).toEqual([])
    expect(await worker(KEEPING_WORKER_SOURCE).install('no')).toEqual([])
    // The office's, and one that is switched off, hear no request at all.
    expect(await worker(KEEPING_WORKER_SOURCE, { scope: 'https://factory.example.com/' }).install('yes')).toEqual([])
    expect(await worker(PUSH_WORKER_SOURCE).install('yes')).toEqual([])
  })

  it('no kept page, or a device that cannot read it: the browser says it, as without a worker', async () => {
    await expect(worker(KEEPING_WORKER_SOURCE, { network: down, kept: false }).load()).rejects.toThrow('Failed to fetch')
  })
})

describe('the server switches it off', () => {
  const served = async () => (await GET()).text()

  it('off: the worker it sends takes no page load, and the open app is told not to keep the page', async () => {
    expect(await served()).toBe(KEEPING_WORKER_SOURCE)
    expect(await floorVersionResponse().json()).toMatchObject({ noNetworkPage: true })
    vi.stubEnv('FACTORY_FLOOR_NO_NETWORK_PAGE', 'off')
    expect(await served()).toBe(PUSH_WORKER_SOURCE)
    expect(await floorVersionResponse().json()).toMatchObject({ noNetworkPage: false })
    expect(worker(await served()).hears).not.toContain('fetch')
  })

  it('off: the page goes and no request is heard any more; the worker never takes itself out, for an alarm may be on its way to a new address', async () => {
    const one = worker(PUSH_WORKER_SOURCE)
    await one.activate()
    expect([one.stores.size, one.did]).toEqual([0, []])
    expect(one.hears).toEqual(['install', 'activate', 'push', 'notificationclick'])
    expect(PUSH_WORKER_SOURCE).not.toContain('unregister')
  })

  it('on: it stays, with its page', async () => {
    const one = worker(KEEPING_WORKER_SOURCE)
    await one.activate()
    expect([one.stores.size, one.did]).toEqual([1, []])
  })
})

describe('the page', () => {
  const page = (locale: (typeof FLOOR_LOCALES)[number], number = '118', waits = false) => {
    const messages = messagesFor(locale, ['floor', 'floor-help', 'floor-incident', 'floor-calls'])
    return noNetworkPage({ locale, number, words: noNetworkWords((namespace) => createTranslator(baseLocaleOf(locale), messages[namespace] ?? {}), number, waits)! })
  }

  it('says no network, the number of this site, shout, try again: in the language of the screen', () => {
    const text = page('en').replace(/<style>[^]*<\/style>|<script>[^]*<\/script>|<title>[^]*<\/title>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map((one) => one.trim()).filter(Boolean)
    expect(text).toEqual(['No network now', 'Someone badly hurt?', 'Shout for help now, and call 118.', '118', 'Try again'])
    expect(page('en')).toContain('href="tel:118"')
    expect(page('it')).toContain('<html lang="it" dir="ltr">')
    expect(page('ur')).toContain('<html lang="ur" dir="rtl">')
    for (const locale of FLOOR_LOCALES) expect(page(locale), locale).not.toMatch(/>[a-z]+\.[a-zA-Z.]+</)
  })

  it('while reports wait on this device it says that they are safe, in every language; else not a word of it', () => {
    const saved = { en: 'Your work is saved on this device.', it: 'Il tuo lavoro è salvato su questo dispositivo.', ur: 'آپ کا کام اس ڈیوائس میں محفوظ ہے۔' }
    for (const locale of FLOOR_LOCALES) {
      expect(page(locale, '118', true), locale).toContain(`</h1>\n<p>${saved[locale]}</p>`)
      expect(page(locale), locale).not.toContain(saved[locale])
      // The floor names the device in the hand.
      expect(wordsForDevice({ 'floor-help': { 'noNetwork.saved': saved[locale] } }, locale, 'tablet')['floor-help']!['noNetwork.saved'], locale).toMatch(/tablet|ٹیبلٹ/)
      expect(wordsForDevice({ 'floor-help': { 'noNetwork.saved': saved[locale] } }, locale, 'phone')['floor-help']!['noNetwork.saved'], locale).toMatch(/phone|telefono|فون/)
    }
    // A call for a person hurt that waits is no work that is safe: nobody knows of it.
    expect(readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')).toMatch(/reportsWait = queuedCount\(queueSnapshot\.items\.filter\(\(item\) => !isHurt\(item\)\)\) \+ keptSnapshot\.waiting \+ pressesNow\.waiting\.length > 0/)
  })

  it('a word that is not on this device yet: no page at all, never one that shows a key', () => {
    const messages = messagesFor('it', ['floor', 'floor-help', 'floor-incident', 'floor-calls'])
    const say = (without: string) => (namespace: string) => createTranslator('it', namespace === without ? {} : (messages[namespace] ?? {}))
    expect(noNetworkWords(say(''), '118', true)).not.toBeNull()
    for (const namespace of Object.keys(messages)) expect(noNetworkWords(say(namespace), '118', true), namespace).toBeNull()
  })

  it('needs nothing from anywhere, and a number is only ever text', () => {
    expect(page('en')).not.toMatch(/\ssrc=|<link|url\(|@import/)
    expect(page('en', '1"><img src=x>')).not.toContain('<img')
  })

  it('opens the app by itself once the server answers, so a call that waits on this device goes out; never for an answer that is an error', async () => {
    const script = /<script>([^]*)<\/script>/.exec(page('en'))![1]!
    vi.useFakeTimers()
    try {
      const reload = vi.fn()
      const heard = new Map<string, () => void>()
      let network: () => Promise<{ ok: boolean }> = down
      const asked: string[] = []
      new Function('window', 'location', 'addEventListener', 'fetch', script)({ AbortController }, { reload }, (type: string, listener: () => void) => void heard.set(type, listener), (path: string) => (asked.push(path), network()))
      await vi.advanceTimersByTimeAsync(5_000)
      network = async () => ({ ok: false })
      await vi.advanceTimersByTimeAsync(5_000)
      expect([asked, reload.mock.calls.length]).toEqual([['/floor/version', '/floor/version'], 0])
      network = async () => ({ ok: true })
      heard.get('online')!()
      await vi.advanceTimersByTimeAsync(1)
      expect(reload).toHaveBeenCalledTimes(1)
      // A server that has just started takes long for its first page: a second load would throw away the first one, for ever.
      const before = asked.length
      await vi.advanceTimersByTimeAsync(50_000)
      heard.get('online')!()
      await vi.advanceTimersByTimeAsync(1)
      expect([reload.mock.calls.length, asked.length]).toEqual([1, before])
      // That load never answered: after a minute it asks again.
      await vi.advanceTimersByTimeAsync(15_000)
      expect(reload).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the app puts it there', () => {
  const browser = (over: object = {}) => {
    const did: string[] = []
    return { did, by: { wanted: async () => true, has: async () => false, put: async (html: string) => void did.push(`page ${html}`), remove: async () => void did.push('removed'), install: async () => void did.push('worker'), ...over } }
  }
  it('two at the same moment, first the number of every phone and then the one of the site: the last one is on the device, however slow the first is', async () => {
    const slow = browser({ wanted: () => new Promise((done) => setTimeout(() => done(true), 30)) })
    const did: string[] = []
    const put = async (html: string) => void did.push(html)
    const [first, , last] = await Promise.all([keepNoNetworkPage('112', { ...slow.by, put }), keepNoNetworkPage('between', { ...slow.by, put }), keepNoNetworkPage('118', { ...slow.by, wanted: async () => true, put })])
    expect(did.at(-1)).toBe('118')
    expect(did).not.toContain('between')
    expect([first, last]).toEqual([false, true])
  })

  it('first the page, then the worker; a server that does not want it, or a browser that cannot, changes nothing', async () => {
    const good = browser()
    expect(await keepNoNetworkPage('one', good.by)).toBe(true)
    expect(good.did).toEqual(['page one', 'worker'])
    for (const over of [{ wanted: down }, { put: down }]) {
      const none = browser(over)
      expect(await keepNoNetworkPage('one', none.by)).toBe(false)
      expect(none.did).toEqual([])
    }
  })

  it('reports begin to wait when the network is gone: where the page is already the new one takes its place without the server; where it is not, nothing is put', async () => {
    const there = browser({ has: async () => true, wanted: down })
    expect(await keepNoNetworkPage('your work is saved', there.by)).toBe(false)
    expect(there.did).toEqual(['page your work is saved'])
    // A server that hangs holds up nobody: the next page is written at once.
    const hangs = browser({ has: async () => true, wanted: () => new Promise(() => undefined) })
    void keepNoNetworkPage('one', hangs.by)
    void keepNoNetworkPage('two', hangs.by)
    await vi.waitFor(() => expect(hangs.did.at(-1)).toBe('page two'))
  })

  it('the server does not want it any more: the page goes', async () => {
    const off = browser({ has: async () => true, wanted: async () => false })
    expect(await keepNoNetworkPage('one', off.by)).toBe(false)
    expect(off.did.at(-1)).toBe('removed')
  })
})
