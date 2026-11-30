import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { FLOOR_PAGES } from '../moves'
import { basketRead, FRAME } from '../basket/fixtures'
import { HELP_READY } from '../basket/help'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf } from '../basket/model'
import { BasketPageView, type BasketPageViewModel } from '../basket/page/view/BasketPageView'
import { STEPS_READY } from '../basket/steps'
import { chatRowSchema, listSchema, messageSchema, messagesSchema, pinnedSchema, searchResultSchema } from './api'
import { readAll, sendWaiting } from './FloorChatHost'
import { BASKET_ID, CASES, designScreen, ROWS } from './fixtures'
import { EMPTY_BOOK } from './seen'
import { chatTabOf, floorChat } from './store'
import { SHARED_NAMESPACES } from './view/FloorChatView'

/**
 * owr-s5-3 (written, not run — Owner rule) — the floor Chat page drawn: every design case in it and en (and Urdu) with no key left;
 * the walls (the page's own shapes keep no person id, no customer name, no price; nothing drawn shows one); the gate OFF hides the
 * tab and the basket's Chat tile (today's four tiles), ON shows both; right to left by logical CSS only; the host reads the gate first,
 * counts only chats with new talk, sends a waiting text again under its own id.
 */

afterEach(() => floorChat.reset())

const NAMESPACES = ['floor', 'floor-chat', 'floor-help2', 'floor-machine', 'floor-basket', ...SHARED_NAMESPACES]
const draw = (model: unknown, locale: (typeof LOCALES)[number]) => {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, createElement(View, { model })))
}
const TOP = Object.keys(CATALOGUE.en['floor-chat'] ?? {}).map((key) => key.split('.')[0]!)
const LEFT_KEY = new RegExp(`(?:^|[\\s>"])(?:${[...new Set(TOP)].join('|')})\\.[a-zA-Z]+(?:\\.[a-zA-Z_]+)*`)

describe('every floor chat design case draws in it and en, Urdu right to left', () => {
  it('the catalogue: it and en hold the same keys; Urdu only keys English has; the floor loads it', () => {
    expect(Object.keys(CATALOGUE.it['floor-chat'] ?? {}).sort()).toEqual(Object.keys(CATALOGUE.en['floor-chat'] ?? {}).sort())
    for (const key of Object.keys(URDU['floor-chat'] ?? {})) expect(CATALOGUE.en['floor-chat'], key).toHaveProperty([key])
    expect(FLOOR_NAMESPACES).toContain('floor-chat')
    expect(FLOOR_PAGES).toContain('/floor/chat')
    expect(CATALOGUE.it['floor-chat']!['head.openBasket']).toBe('Apri il cesto')
  })

  for (const locale of LOCALES) {
    it(`SCR-006-floor in ${locale}: ${designScreen.cases.length} cases, no key left, no money`, () => {
      for (const item of designScreen.cases) {
        const html = draw(item.model, locale)
        expect(html.length, item.id).toBeGreaterThan(300)
        expect(html.match(LEFT_KEY)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
        expect(html.replace(/<[^>]+>/g, ' ').match(/€|EUR\s?\d|\$\s?\d/)?.[0] ?? null, item.id).toBeNull()
      }
    })
  }

  it('the list: Floor · everybody first, then the baskets; the device\'s unread; a quiet basket shows its sub', () => {
    const html = draw({ view: CASES.list }, 'en')
    const at = ['Floor · everybody', 'B-0405', 'B-0412'].map((words) => html.indexOf(words))
    expect(at.every((index) => index > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).toContain('2 new messages')
    expect(html).toContain('MOTO · Jacket, sleeve')
    expect(html).toContain('Pick a chat')
    expect(html).not.toContain('fw-fchat has-thread')
  })

  it('a basket\'s chat: S1\'s ONE head row (back, Search, Open the basket), the unread line, the composer; everybody: no Open the basket', () => {
    const html = draw({ view: CASES.chat }, 'en')
    expect(html).toContain('fw-fchat has-thread')
    expect(html).toContain('fw-cp-head is-chat')
    expect(html).toContain('aria-label="Open the basket"')
    expect(html).toContain('href="/floor/basket/B-0405"')
    expect(html).toContain('1 unread message')
    expect(html).toContain('placeholder="Write a message"')
    expect(html).toContain('aria-label="Send a photo"')
    expect(html).toContain('aria-label="Record a voice message"')
    // The mic stands where Send stands while the box is empty (prototype v2.css :549); typing shows Send.
    expect(html).toContain('fw-rt-cx-mic')
    expect(html).not.toContain('aria-label="Send"')
    expect(html).not.toContain('aria-label="Close')
    const everybody = draw({ view: CASES.everybody }, 'en')
    expect(everybody).not.toContain('aria-label="Open the basket"')
    expect(everybody).toContain('Floor · everybody')
  })

  it('a voice message plays from its short link; one still checked is held; a photo the same', () => {
    const voice = draw({ view: CASES.voice }, 'en')
    expect(voice).toContain('src="https://example.com/floor-chat/voice-1.webm"')
    expect(voice).toContain('aria-label="Play the voice message"')
    expect(voice).toContain('The voice message is not ready yet.')
    const photo = draw({ view: CASES.photo }, 'en')
    expect(photo).toContain('src="https://example.com/floor-chat/photo-1.jpg"')
    expect(photo).toContain('The photo is not ready yet.')
  })

  it('the @: the flag on a bubble, the role list (Designer · Team leader), the picked @ as ONE bar', () => {
    const html = draw({ view: CASES.mention }, 'en')
    expect(html).toContain('@ Designer')
    expect(html).toContain('@ Team leader')
    expect(html).toContain('fw-fchat-at')
    expect(html).toContain('aria-label="No mention"')
    expect(html).toContain('aria-label="Send"')
    expect(html).not.toContain('fw-rt-cx-mic')
  })

  it('no network: the waiting text as the reader\'s own, "Waiting"; the camera held with why; the microphone still there (a tap says why)', () => {
    const html = draw({ view: CASES.offline }, 'en')
    expect(html).toContain('Sleeves are done, the basket goes to stitching.')
    expect(html).toContain('Waiting')
    expect(html).toContain('Needs the network')
    expect(html).toContain('aria-label="Record a voice message"')
  })

  it('Urdu: right to left, the floor\'s own words', () => {
    const html = draw({ view: CASES.chat, ur: true }, 'en')
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('placeholder="پیغام لکھیں"')
    expect(html).toContain('ٹوکری کھولیں')
  })
})

describe('the rest (prototype chat.js:140, :198, :204): the recording strip, the search over every chat, the pinned line', () => {
  it('the voice records in the composer\'s row (2 taps: the microphone, Send): S1\'s strip with the floor\'s words, round buttons 56', () => {
    const html = draw({ view: CASES.recording }, 'en')
    expect(html).toContain('fw-rt-voicebar is-floor')
    expect(html).toContain('fw-rt-cx-row is-recording')
    expect(html).toContain('Recording…')
    expect(html).toContain('aria-label="Stop and delete the recording"')
    expect(html).toContain('aria-label="Send the voice message"')
    expect(html).not.toContain('placeholder="Write a message"')
    // No voice window any more: the floor's window opens for the camera only.
    expect(html).not.toContain('A voice message for')
  })

  it('Urdu: the strip says the floor\'s own words (P/core.js:114 recording), right to left', () => {
    const html = draw({ view: CASES.recording, ur: true }, 'en')
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('ریکارڈنگ…')
    expect(html).toContain('aria-label="آواز کا پیغام بھیجیں"')
    expect(html).not.toContain('Recording…')
  })

  it('the pinned line under the head: S1\'s ONE pinned bar, who in the floor\'s words, the words; none without a pin', () => {
    const html = draw({ view: CASES.pinned }, 'en')
    expect(html).toContain('fw-rt-pinbar')
    expect(html).toMatch(/<b>Omar Demo(?:<!-- -->)?: <\/b>The red thread is almost out\./)
    expect(html.indexOf('fw-rt-pinbar')).toBeLessThan(html.indexOf('fw-fchat-feed'))
    expect(draw({ view: CASES.chat }, 'en')).not.toContain('fw-rt-pinbar')
  })

  it('search over every chat: Chats · n by their name, then Messages · n with the chat\'s name and "Who: words" marked', () => {
    const html = draw({ view: CASES.listSearch }, 'en')
    expect(html).toContain('Chats · 2')
    expect(html).toContain('Messages · 2')
    expect(html.indexOf('Chats · 2')).toBeLessThan(html.indexOf('Messages · 2'))
    expect(html).toContain('<mark>B-04</mark>')
    expect(html).toContain('<b>Omar: </b>')
    expect(html).toContain('<b>Office: </b>')
    // The rows give way to the results (prototype chatSearching): no unread number, no "Pick a chat" row list.
    expect(html).not.toContain('2 new messages')
  })

  it('search over every chat being asked, and with no network (the chats named still show)', () => {
    expect(draw({ view: CASES.listSearching }, 'en')).toContain('Searching…')
    const offline = draw({ view: CASES.listSearchOffline }, 'en')
    expect(offline).toContain('Searching the messages needs the network.')
    expect(offline).toContain('Chats · 2')
  })

  it('search in this chat: what the server found in the whole chat, newest first, the words marked', () => {
    const html = draw({ view: CASES.find }, 'en')
    expect(html).toContain('Found · 2')
    expect(html).toContain('<mark>thread</mark>')
    expect(html.indexOf('is on the shelf by the window.')).toBeLessThan(html.indexOf('is almost out.'))
  })
})

describe('walls: no person id, no customer name, no price in what the page reads or draws', () => {
  it('the page\'s own shapes keep only their fields (an id, a name or a price the server might add is dropped)', () => {
    const row = chatRowSchema.parse({ ...ROWS[0], customerName: 'Brand Alpha', partyId: 'p-1', price: 120 })
    expect(row).not.toHaveProperty('customerName')
    expect(row).not.toHaveProperty('partyId')
    expect(row).not.toHaveProperty('price')
    const message = messageSchema.parse({ id: 'm1', at: '2026-11-30T10:00:00.000Z', face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', text: 'Hi', cut: false, files: [], quote: null, mention: null, erased: false, authorId: 'w-1', userId: 'u-1', amount: 3 })
    expect(Object.keys(message).sort()).toEqual(['at', 'cut', 'erased', 'face', 'files', 'id', 'kind', 'mention', 'name', 'quote', 'text'])
    expect(listSchema.parse({ chats: [] })).toEqual({ chats: [] })
  })

  it('owr-s5-7\'s search and pinned shapes keep only their fields (exact, every field required)', () => {
    const found = searchResultSchema.parse({ key: BASKET_ID, messageId: 'm1', text: 'Hi', face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', at: '2026-11-30T10:00:00.000Z', customerName: 'Brand Alpha', workerId: 'w-1', price: 9 })
    expect(Object.keys(found).sort()).toEqual(['at', 'face', 'key', 'kind', 'messageId', 'name', 'text'])
    expect(() => searchResultSchema.parse({ key: BASKET_ID, messageId: 'm1', text: 'Hi', face: 'WORKER', kind: 'TEXT', at: '2026-11-30T10:00:00.000Z' })).toThrow()
    const pin = pinnedSchema.parse({ messageId: 'm1', text: 'Hi', face: 'OFFICE', name: null, kind: 'TEXT', authorId: 'u-1' })
    expect(Object.keys(pin).sort()).toEqual(['face', 'kind', 'messageId', 'name', 'text'])
    // A server before owr-s5-7: no `pinned` = no pin (the chat still reads).
    expect(messagesSchema.parse({ key: BASKET_ID, messages: [], more: false }).pinned).toBeNull()
  })

  it('nothing drawn names a person id or a customer: the list shows the customer CODE only', () => {
    for (const item of designScreen.cases) {
      const html = draw(item.model, 'en')
      expect(html, item.id).not.toMatch(/Brand Alpha|Seed Racing|userId|workerId|personId|customerName/)
    }
  })
})

describe('the gate: OFF = no tab and today\'s four basket tiles (Notes); ON = the Chat tab and the Chat tile', () => {
  const pageModel = (): BasketPageViewModel => {
    const read = basketRead()
    const v = viewOf(read)!
    const quality = qualityOf(v.quality, v.quality?.steps ?? [])
    const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality })
    return {
      frame: { ...FRAME, title: 'Basket B-0431' },
      state: 'ready',
      refusal: null,
      read,
      view: v,
      bar: stepBarOf(v, 'en'),
      readAt: 0,
      speechLang: 'en-GB',
      scanned: false,
      leader: false,
      stepsReady: STEPS_READY,
      helpReady: HELP_READY,
      designWords: null,
      designPending: false,
      elsewhere: elsewhereOf(v),
      dock: { dock, next: deptOf(v.next.department, 'en'), here: null, canAsk: HELP_READY, busy: false, problem: null },
      qc: null,
      stepsOpen: false,
      askOpen: false,
      photo: null,
      online: true,
    }
  }
  const drawBasket = () => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-help2', 'floor-chat']) }, createElement(BasketPageView, { model: pageModel(), onAction: () => undefined })))

  it('OFF (and not read yet): Problem · Ask · Photo · Notes, no Chat; the tab is gone', () => {
    for (const on of [null, false] as const) {
      floorChat.reset({ on })
      const row = drawBasket()
      expect(row).toContain('>Notes<')
      expect(row).not.toContain('>Chat<')
      expect(chatTabOf({ on, rows: null, counted: {}, book: EMPTY_BOOK })).toBeNull()
    }
  })

  it('ON: Problem · Ask · Photo · Chat (P/floor.js:70), still four; the tab with the device\'s unread', () => {
    floorChat.reset({ on: true })
    const row = drawBasket()
    expect(row).toContain('>Chat<')
    expect(row).not.toContain('>Notes<')
    expect(row.match(/fw-h2-tile/g)?.length).toBe(4)
    expect(chatTabOf({ on: true, rows: null, counted: {}, book: EMPTY_BOOK })).toBe(0)
    const seen = { everybody: { at: '2026-11-30T09:00:00.000Z', id: null }, [BASKET_ID]: { at: '2026-11-30T09:00:00.000Z', id: null } }
    expect(chatTabOf({ on: true, rows: ROWS, counted: { everybody: { lastAt: ROWS[1]!.lastAt!, count: 2 } }, book: { ...EMPTY_BOOK, seen } })).toBe(2)
  })

  it('the tile opens the basket\'s chat through the floor\'s moves', () => {
    const went: string[] = []
    floorChat.navigate = (path) => void went.push(path)
    floorChat.open(BASKET_ID)
    floorChat.navigate = null
    expect(went).toEqual([`/floor/chat?key=${BASKET_ID}`])
  })
})

describe('right to left: logical properties only; the back chevron flips', () => {
  it('the page\'s CSS has no left / right, no raw colour; the chevron rule stands', () => {
    const css = readFileSync(new URL('./chat.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/\b(?:left|right)\b|margin-left|padding-right|text-align:\s*(?:left|right)/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d|hsla?\(/i)
    expect(css).toContain("[dir='rtl'] .fw-fchat .fw-cp-head.is-chat > .fw-cp-hbtn:first-child svg {\n  transform: scaleX(-1);")
  })

  it('nothing to tap under 48 px: the round buttons 56, the row 84 (S1), chips and search 48', () => {
    const css = readFileSync(new URL('./chat.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-fchat-play \{[^}]*inline-size: 56px;[^}]*block-size: 56px;/)
    expect(css).toMatch(/\.fw-fchat-chip,\n\.fw-fchat-from \{\n {2}min-block-size: 48px;/)
    expect(css).toMatch(/\.fw-fchat-atr \{[^}]*min-block-size: 56px;/)
    expect(css).toMatch(/\.fw-fchat-q \{\n {2}min-block-size: 48px;/)
    expect(css).toMatch(/\.fw-fchat \.fw-rt-pinbar \{\n {2}min-block-size: 48px;/)
    expect(css).toMatch(/\.fw-fchat \.fw-rt-cx-row\.is-recording \{\n {2}min-block-size: 56px;/)
  })
})

describe('the host: the gate first, counts only new talk, a waiting text goes again under its own id', () => {
  interface Call {
    readonly method: string
    readonly path: string
    readonly body?: unknown
    readonly idempotencyKey?: string
  }
  function fakeApi(answers: Record<string, unknown | (() => unknown)>): ApiClient & { readonly calls: Call[] } {
    const calls: Call[] = []
    const answer = (key: string, schema?: { parse: (value: unknown) => unknown }) => {
      const found = answers[key]
      if (found === undefined) throw new ApiError('not_found', 404, 'not_found', key)
      const value = typeof found === 'function' ? (found as () => unknown)() : found
      return schema ? schema.parse(value) : value
    }
    return {
      calls,
      get: async (path: string, options?: { query?: Record<string, unknown>; schema?: { parse: (value: unknown) => unknown } }) => {
        if (path === '/auth/csrf') return undefined
        calls.push({ method: 'GET', path: options?.query?.after ? `${path}?after=${String(options.query.after)}` : path })
        return answer(`GET ${path}`, options?.schema)
      },
      request: async (method: string, path: string, options: { body?: unknown; schema?: { parse: (value: unknown) => unknown }; idempotencyKey?: string }) => {
        calls.push({ method, path, body: options.body, ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}) })
        return answer(`${method} ${path}`, options.schema)
      },
    } as unknown as ApiClient & { readonly calls: Call[] }
  }

  it('the gate OFF: no list is read, the tab and the tile stay away', async () => {
    floorChat.reset({ person: 'w-1' })
    const api = fakeApi({ 'GET /floor/chat/state': { on: false } })
    await readAll(api, async () => undefined)
    expect(floorChat.getSnapshot()).toMatchObject({ on: false, rows: null })
    expect(api.calls.map((call) => call.path)).toEqual(['/floor/chat/state'])
  })

  it('the gate ON, a new phone: the first list counts as seen, nothing is counted, nothing is written to the server', async () => {
    floorChat.reset({ person: 'w-1' })
    const api = fakeApi({ 'GET /floor/chat/state': { on: true }, 'GET /floor/chat': { chats: ROWS } })
    await readAll(api, async () => undefined)
    expect(floorChat.getSnapshot()).toMatchObject({ on: true, rows: ROWS, counted: {} })
    expect(floorChat.getSnapshot().book.started).toBe(true)
    expect(api.calls.every((call) => call.method === 'GET')).toBe(true)
    expect(chatTabOf(floorChat.getSnapshot())).toBe(0)
  })

  it('new talk since the mark: that chat alone is counted (after the seen message)', async () => {
    const seen = { everybody: { at: ROWS[1]!.lastAt!, id: 'm-old' }, [BASKET_ID]: { at: '2026-11-30T09:00:00.000Z', id: 'm-seen' } }
    floorChat.reset({ person: 'w-1', book: { ...EMPTY_BOOK, started: true, seen } })
    const message = (n: number) => ({ id: `m-${n}`, at: `2026-11-30T10:2${n}:00.000Z`, face: 'WORKER', name: null, kind: 'TEXT', text: 'x', cut: false, files: [], quote: null, mention: null, erased: false })
    const api = fakeApi({ 'GET /floor/chat/state': { on: true }, 'GET /floor/chat': { chats: ROWS }, [`GET /floor/chat/${BASKET_ID}/messages`]: { key: BASKET_ID, messages: [message(1), message(2)], more: false } })
    await readAll(api, async () => undefined)
    expect(api.calls.map((call) => call.path)).toEqual(['/floor/chat/state', '/floor/chat', `/floor/chat/${BASKET_ID}/messages?after=m-seen`])
    expect(chatTabOf(floorChat.getSnapshot())).toBe(2)
  })

  it('a waiting text goes again with its own clientEventId (one message); the network gone keeps it; a refusal drops it and says why', async () => {
    const waiting = { clientEventId: 'demo-waiting-0001', key: BASKET_ID, text: 'Sleeves done', mention: null, at: '2026-11-30T10:00:00.000Z' }
    floorChat.reset({ person: 'w-1', book: { ...EMPTY_BOOK, waiting: [waiting] } })
    const offline = fakeApi({ [`POST /floor/chat/${BASKET_ID}/messages`]: () => { throw new ApiError('unavailable', 0, 'network', 'offline') } })
    await sendWaiting(offline)
    expect(floorChat.getSnapshot().book.waiting).toHaveLength(1)

    const api = fakeApi({ [`POST /floor/chat/${BASKET_ID}/messages`]: { key: BASKET_ID, messageId: 'm-9', at: waiting.at, ask: null } })
    await sendWaiting(api)
    expect(api.calls).toEqual([{ method: 'POST', path: `/floor/chat/${BASKET_ID}/messages`, body: { clientEventId: waiting.clientEventId, text: 'Sleeves done', occurredAt: waiting.at }, idempotencyKey: waiting.clientEventId }])
    expect(floorChat.getSnapshot().book).toMatchObject({ waiting: [], mine: ['m-9'] })

    floorChat.reset({ person: 'w-1', book: { ...EMPTY_BOOK, waiting: [waiting] } })
    const refused = fakeApi({
      [`POST /floor/chat/${BASKET_ID}/messages`]: () => {
        throw new ApiError('conflict', 409, 'conflict', 'held', null, [
          { path: 'refusal/FLOOR_PRICE', message: 'held' },
          { path: 'fix', message: 'take it out' },
        ])
      },
    })
    await sendWaiting(refused)
    expect(floorChat.getSnapshot().book.waiting).toEqual([])
    expect(floorChat.getSnapshot().refused).toEqual([{ key: BASKET_ID, text: 'Sleeves done', code: 'FLOOR_PRICE' }])
  })
})
