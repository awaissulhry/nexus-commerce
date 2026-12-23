import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, catalogueFor, createTranslator, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { FLOOR_PAGES } from '../moves'
import { basketRead, FRAME } from '../basket/fixtures'
import { HELP_READY } from '../basket/help'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf } from '../basket/model'
import { BasketPageView, type BasketPageViewModel } from '../basket/page/view/BasketPageView'
import { STEPS_READY } from '../basket/steps'
import { chatRowSchema, listSchema, messageSchema, messagesSchema, pinnedSchema, readOlderMessages, searchResultSchema } from './api'
import { readAll, sendWaiting } from './FloorChatHost'
import { BASKET_ID, BRIDGE_KEY, CASES, designScreen, FOUND_VOICE, HIT_PHOTO, ROWS, TALK } from './fixtures'
import { jumpStepOf, JUMP_PAGES, voiceLengthOf } from './model'
import { EMPTY_BOOK } from './seen'
import { chatTabOf, floorChat } from './store'
import { feedPlaceOf } from './view/Conversation'
import { SHARED_NAMESPACES } from './view/FloorChatView'
import { HitThumb, HitWords } from './view/parts'

// owr-s5-17 (S5 lead, for lead 14: two reds on main): the page is drawn for real here, and fl8's ProblemCard and AskCard containers read the
// floor app (useFloor) — drawn alone, their places stay empty, as basket.vitest does; the real tiles stay (Problem · Ask · Photo · Chat).
vi.mock('../basket/help', async (importOriginal) => ({ ...(await importOriginal<typeof import('../basket/help')>()), ProblemCard: () => null, AskCard: () => null }))
// The real page mounts its own (closed) windows — Help (HelpWindow), Photo, Notes — which read the floor app too: a still
// store stands in for it (a server render runs no effect: nothing is read or sent, and a closed window draws nothing).
vi.mock('../FloorApp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../FloorApp')>()),
  useFloor: () => ({ api: {}, queue: {}, queueSnapshot: { items: [] }, online: true, me: null, locale: 'en', sessionEnded: () => undefined }),
  useFloorRouter: () => ({ push: () => undefined, replace: () => undefined }),
}))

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
    // Pin moved (session 5 of the round 12-17, design floor-bridge): the box says "Write…"; a screen reader still hears "Write a message".
    expect(html).toContain('placeholder="Write…"')
    expect(html).toContain('aria-label="Write a message"')
    expect(html).toContain('aria-label="Ask for help"')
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

  it('four controls: the camera, the words, the hand, the voice; Send once something is written; no kind to choose first', () => {
    const html = draw({ view: CASES.chat }, 'en')
    for (const label of ['Send a photo', 'Ask for help', 'Record a voice message']) expect(html).toContain(`aria-label="${label}"`)
    expect(html).not.toContain('aria-label="Send a file"')
    expect(html).not.toContain('fw-fchat-kinds')
    const typed = draw({ view: CASES.mention }, 'en')
    expect(typed).toContain('@ Designer') // an older message that called the designer still says so
    expect(typed).toContain('aria-label="Send"')
    expect(typed).not.toContain('fw-rt-cx-mic')
    // A chat that calls nobody: a paper goes from the hand's place.
    const team = draw({ view: CASES.team }, 'en')
    expect(team).toContain('aria-label="Send a file"')
    expect(team).not.toContain('aria-label="Ask for help"')
  })

  it('somebody else spoke last: OK · Later · Problem; answered, or while something is written: they are gone', () => {
    const html = draw({ view: CASES.answers }, 'en')
    expect(html.match(/fw-fchat-answer /g)).toHaveLength(3)
    expect(html).toContain('aria-label="Answer with one tap"')
    const said = draw({ view: CASES.saidOk }, 'en')
    expect(said).not.toContain('fw-fchat-answer ')
    expect(said).toContain('You said OK.')
    expect(said).toContain('Undo')
    expect(said).toContain('OK · 2')
    // Counted, never who.
    expect(said).toContain('aria-label="You said OK. Press to take it back · 2 said OK"')
    expect(draw({ view: CASES.mention }, 'en')).not.toContain('fw-fchat-answer ')
    // The chat with the brand and the team's room call nobody: no Problem there.
    expect(draw({ view: CASES.team }, 'en').match(/fw-fchat-answer /g)).toHaveLength(2)
    expect(draw({ view: CASES.brandClosed }, 'en')).not.toContain('fw-fchat-answer ')
    expect(draw({ view: CASES.answers, ur: true }, 'en')).toContain('بعد میں')
  })

  it('one’s own message has the bin; it is asked before it is deleted for everyone', () => {
    const html = draw({ view: CASES.deleting }, 'en')
    expect(html).toContain('Delete your message for everyone?')
    expect(html).toContain('Keep it')
    expect(html).toContain('fw-rt-quick is-bin')
  })

  it('no network: what waits is the reader\'s own with "Waiting", its photo too; the camera and the microphone work, a paper says that it needs the network', () => {
    const html = draw({ view: CASES.offline }, 'en')
    expect(html).toContain('Sleeves are done, the basket goes to stitching.')
    expect(html).toContain('Waiting')
expect(html).not.toContain('Needs the network')
    const waits = { clientEventId: 'demo-waiting-0002', key: BASKET_ID, text: '', mention: null, at: '2026-11-30T10:29:00.000Z', media: { kind: 'PHOTO' as const, name: 'B-0405-photo.jpg', seconds: null }, src: 'blob:made-up' }
    const photo = draw({ view: { ...CASES.offline, chat: { ...CASES.offline.chat!, waiting: [waits] } } }, 'en')
    expect(photo).toContain('src="blob:made-up"')
    expect(photo).toContain('Waiting')
    expect(draw({ view: { ...CASES.team, chat: { ...CASES.team.chat!, composer: { ...CASES.team.chat!.composer, online: false } } } }, 'en')).toContain('No network: a file needs the network.')
    expect(html).toContain('aria-label="Record a voice message"')
  })

  it('Urdu: right to left, the floor\'s own words', () => {
    const html = draw({ view: CASES.chat, ur: true }, 'en')
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('placeholder="لکھیں…"')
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
    expect(html).not.toContain('placeholder="Write…"')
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

  it('owr-s5-16 (look S5-3b): search in this chat before anything is typed — the bar alone, never "Nothing found"; the heads in capitals', () => {
    const html = draw({ view: { ...CASES.find, chat: { ...CASES.find.chat!, find: { q: '', kind: 'ALL' as const, from: null }, search: null } } }, 'en')
    expect(html).toContain('fw-fchat-find')
    expect(html).not.toContain('Nothing found')
    expect(html).not.toContain('Found ·')
    // Something typed and nothing found: it says so.
    const none = draw({ view: { ...CASES.find, chat: { ...CASES.find.chat!, search: { ...CASES.find.chat!.search!, results: [] } } } }, 'en')
    expect(none).toContain('Nothing found')
    // P css v2 :694 `.cd-sech`: "CHATS · 2", "MESSAGES · 2", "FOUND · 2" — the words stay as they are, the capitals are the head's look.
    const sheet = readFileSync(new URL('./chat.css', import.meta.url), 'utf8')
    const head = sheet.slice(sheet.indexOf('.fw-fchat-sech {'), sheet.indexOf('}', sheet.indexOf('.fw-fchat-sech {')))
    expect(head).toContain('text-transform: uppercase;')
    expect(head).toContain('letter-spacing: 0.06em;')
    expect(head).toContain('font-weight: 800;')
  })

  it('owr-s5-16 (look S5-3a; P css v2 :644 `.fl .rbtn .ic` 24): the floor\'s round buttons draw 24 px icons — camera, @, microphone, Send, the strip\'s × and Send', () => {
    const sheet = readFileSync(new URL('./chat.css', import.meta.url), 'utf8')
    expect(sheet).toContain('.fw-fchat .fw-rt-composer .fw-rt-cx-send.nds-btn svg,')
    expect(sheet).toContain('.fw-fchat .fw-rt-voicebar .fw-rt-roundbtn.nds-btn svg {\n  inline-size: 24px;\n  block-size: 24px;\n}')
  })
})

describe('walls: no person id, no customer name, no price in what the page reads or draws', () => {
  it('the page\'s own shapes keep only their fields (an id, a name or a price the server might add is dropped)', () => {
    const row = chatRowSchema.parse({ ...ROWS[0], customerName: 'Brand Alpha', partyId: 'p-1', price: 120 })
    expect(row).not.toHaveProperty('customerName')
    expect(row).not.toHaveProperty('partyId')
    expect(row).not.toHaveProperty('price')
    const message = messageSchema.parse({ id: 'm1', at: '2026-11-30T10:00:00.000Z', face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', text: 'Hi', cut: false, files: [], quote: null, mention: null, erased: false, authorId: 'w-1', userId: 'u-1', amount: 3 })
    // Pin moved (owr-s5-20 step 9, to the new truth): and `department` (a named worker's; null here: a server before it).
    // Pin moved (session 5 N24, to the new truth): and `floorKind` (Update · Question; null here: a server before it).
    expect(Object.keys(message).sort()).toEqual(['at', 'cut', 'department', 'erased', 'face', 'files', 'floorKind', 'id', 'kind', 'mention', 'name', 'quote', 'text'])
    expect(message.department).toBeNull()
    expect(listSchema.parse({ chats: [] })).toEqual({ chats: [] })
  })

  // Pin moved (owr-s5-8 step 3, to the new truth): a result carries `file` (a photo hit's photo; null for words and voice).
  // Pin moved (owr-s5-9 step 3, to the new truth): and `seconds` (a voice hit's length; null for words and photos).
  it('owr-s5-7\'s search and pinned shapes keep only their fields (exact, every field required; owr-s5-8 `file`, owr-s5-9 `seconds` too)', () => {
    const found = searchResultSchema.parse({ key: BASKET_ID, messageId: 'm1', text: 'Hi', face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', at: '2026-11-30T10:00:00.000Z', file: null, seconds: null, customerName: 'Brand Alpha', workerId: 'w-1', price: 9 })
    expect(Object.keys(found).sort()).toEqual(['at', 'face', 'file', 'key', 'kind', 'messageId', 'name', 'seconds', 'text'])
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

  it('OFF (and not read yet): Photo · Notes, no Chat; the tab is gone', () => {
    for (const on of [null, false] as const) {
      floorChat.reset({ on })
      const row = drawBasket()
      expect(row).toContain('>Notes<')
      expect(row).not.toContain('>Chat<')
      expect(chatTabOf({ on, rows: null, counted: {}, book: EMPTY_BOOK })).toBeNull()
    }
  })

  it('ON: Photo · Chat, two (every trouble goes through the head\'s one Help); the tab with the device\'s unread', () => {
    floorChat.reset({ on: true })
    const row = drawBasket()
    expect(row).toContain('>Chat<')
    expect(row).not.toContain('>Notes<')
    expect(row.match(/fw-h2-tile/g)?.length).toBe(2)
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

// ---- session 5 of the Owner round 2026-12-17 (N23 N24; design floor-chats, floor-bridge) --------------------------------------------
describe('session 5 — the list in three parts, a chat with the brand, Update · Question, a paper, a reply', () => {
  it('the three parts in the design\'s order, each with its heading; the customer CODE names the brand\'s chat; a closed one says so', () => {
    const html = draw({ view: CASES.parts }, 'en').replaceAll('<!-- -->', '')
    const at = ['Brand chats (the office is in them)', 'SEED-C1 · Knee sliders 2027', 'My team', 'Team Tilde', 'Factory</h3>', 'Floor · everybody'].map((words) => html.indexOf(words))
    expect(at.every((index) => index > 0), at.join()).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).toContain('fw-cp-tone-violet')
    expect(html).toContain('fw-cp-tone-pink')
    expect(html).toContain('<b>Customer:</b> Can you send a photo of the logo?')
    expect(html).toContain('<b>Office · Sam:</b> Closed on 15/12')
    expect(html).toMatch(/is-dashed[^>]*>Closed</)
    // No brand chat and no team room: the rows alone, no heading (as before).
    expect(draw({ view: CASES.list }, 'en')).not.toContain('fw-fchat-part')
  })

  it('a chat with the brand: the banner, who in words, a paper by its type and what waits; it calls nobody', () => {
    const html = draw({ view: CASES.brand }, 'en')
    expect(html).toContain('The office opened this chat and reads all of it. No prices here.')
    expect(html).toContain('Bianca · Customer')
    expect(html).toContain('Office · Sam')
    expect(html).not.toContain('Bianca Demo')
    expect(html.match(/Waits for the office/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Open the file: PDF"')
    expect(html).toContain('Customer · Office · you')
    expect(html).not.toContain('aria-label="Ask for help"')
    // Reply on every message, the bin on one's own two.
    expect(html.match(/class="fw-rt-quick" aria-label="Reply/g)!.length).toBe(6)
    expect(html).not.toContain('fw-rt-msg-more')
  })

  it('a reply stands above the box with who and what, × lets it go; a closed chat has no composer and no Reply', () => {
    const reply = draw({ view: CASES.brandReply }, 'en')
    expect(reply).toContain('aria-label="Reply to Bianca · Customer"')
    expect(reply).toContain('aria-label="Do not reply to it"')
    const closed = draw({ view: CASES.brandClosed }, 'en')
    expect(closed).toContain('The office closed this chat. You can still read it.')
    expect(closed).not.toContain('<textarea')
    expect(closed).not.toContain('fw-rt-quick')
  })

  it('a text that waited goes with what it is and what it answers (no network: the act is queued)', async () => {
    const bodies: unknown[] = []
    const api = {
      get: async () => undefined,
      request: async (_method: string, _path: string, options: { body?: unknown; schema?: { parse: (value: unknown) => unknown } }) => {
        bodies.push(options.body)
        const answer = { key: BRIDGE_KEY, messageId: 'm-1', at: '2026-11-30T10:00:00.000Z', ask: null }
        return options.schema ? options.schema.parse(answer) : answer
      },
    } as unknown as ApiClient
    const waiting = { clientEventId: 'demo-waiting-0009', key: BRIDGE_KEY, text: 'On the left side too?', mention: null, floorKind: 'QUESTION' as const, replyTo: { id: TALK[0]!.id, face: 'CUSTOMER' as const, name: 'Bianca Demo', text: 'x' }, at: '2026-11-30T10:00:00.000Z' }
    floorChat.reset({ person: 'w-1', book: { ...EMPTY_BOOK, waiting: [waiting] } })
    await sendWaiting(api)
    expect(bodies).toEqual([{ clientEventId: waiting.clientEventId, text: waiting.text, floorKind: 'QUESTION', replyToMessageId: TALK[0]!.id, occurredAt: waiting.at }])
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
    expect(css).toMatch(/\.fw-fchat-answers \.fw-fchat-answer \{[^}]*min-block-size: 56px;/)
    expect(css).toMatch(/\.fw-fchat-said \.nds-btn,\n\.fw-fchat-sure \.nds-btn \{\n {2}min-block-size: 48px;/)
    // Session 5: the paper's row and the Reply button 48
    expect(css).toMatch(/\.fw-fchat-paper-open \{[^}]*min-block-size: 48px;/)
    expect(css).toMatch(/@media \(hover: hover\) \{[^@]*\.fw-fchat \.fw-rt-tools \.fw-rt-quick \{[^}]*inline-size: 48px;\n {4}block-size: 48px;/)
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

// ---- owr-s5-8 (prototype chat.js:89-90 hitRow; chatFind / chatJump hold the whole chat) -------------------------------------------
describe('owr-s5-8 — older messages, and search hits as the design draws them', () => {
  /** The words of a found message's line (the `fw-cp-prev` span of the first hit after `from`). */
  const lineOf = (html: string, from: string): string => html.slice(html.indexOf(from)).match(/fw-cp-prev">(.*?)<\/span>/)?.[1] ?? ''

  it('a photo hit draws its photo from the search\'s short link (the floor\'s round picture); its line keeps the words', () => {
    const html = draw({ view: CASES.listSearch }, 'en')
    const hits = html.slice(html.indexOf('Messages · 2'))
    expect(hits).toContain(`<span class="fw-cp-pic fw-fchat-pic" aria-hidden="true"><img src="${HIT_PHOTO.src}"`)
    expect(lineOf(html, 'Messages · 2')).toContain('sleeves are on the table')
    expect(lineOf(html, 'Messages · 2')).toContain('<svg')
  })

  it('a photo hit with no link (still checked, or a server before owr-s5-8) shows the camera mark; a voice hit the mic on success-soft', () => {
    const held = renderToString(createElement(HitThumb, { kind: 'PHOTO', file: { ...HIT_PHOTO, src: null, expiresAt: null } }))
    expect(held).not.toContain('<img')
    expect(held).toContain('<svg')
    expect(renderToString(createElement(HitThumb, { kind: 'PHOTO', file: null }))).not.toContain('<img')
    expect(renderToString(createElement(HitThumb, { kind: 'PHOTO', file: HIT_PHOTO }))).toContain(`<img src="${HIT_PHOTO.src}"`)
    expect(renderToString(createElement(HitThumb, { kind: 'VOICE', file: null }))).toContain('fw-cp-pic fw-fchat-pic is-voice')
    const css = readFileSync(new URL('./chat.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-fchat-pic\.is-voice \{\n {2}background: var\(--nds-success-soft\);\n {2}color: var\(--nds-success-text\);/)
  })

  // Pin moved (owr-s5-9 step 3, to the new truth): the store keeps a voice note's length now, so the hit says it as the prototype.
  it('a voice hit says the floor door\'s word and its length as the prototype (chat.js:90): "Voice · 0:06", "Vocale · 0:06", "آواز · 0:06"', () => {
    for (const [locale, word] of [['en', 'Voice'], ['it', 'Vocale']] as const) {
      const html = draw({ view: CASES.findVoice }, locale)
      expect(html.slice(html.indexOf('fw-fchat-hits')), locale).toContain('fw-fchat-pic is-voice')
      expect(lineOf(html, 'fw-fchat-hits'), locale).toMatch(new RegExp(`>${word} · 0:06$`))
    }
    expect(lineOf(draw({ view: CASES.findVoice }, 'en'), 'fw-fchat-hits')).not.toContain('Voice message')
    expect(lineOf(draw({ view: CASES.findVoice, ur: true }, 'en'), 'fw-fchat-hits')).toMatch(/>آواز · 0:06$/)
  })

  it('the in-chat hit row is the list\'s (the same parts): a photo found in this chat draws its photo too', () => {
    const html = draw({ view: { ...CASES.find, chat: { ...CASES.find.chat!, search: { ...CASES.find.chat!.search!, results: [{ ...CASES.listSearch.search!.results[0]!, key: BASKET_ID }] } } } }, 'en')
    expect(html.slice(html.indexOf('fw-fchat-hits'))).toContain(`<img src="${HIT_PHOTO.src}"`)
  })

  it('older messages: no line says they stay in the office (the floor reads them now); the old word is gone from every catalogue', () => {
    const html = draw({ view: CASES.older }, 'en')
    expect(html).toContain('fw-fchat-feed')
    expect(html).not.toContain('Older messages stay in the office.')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['floor-chat'], locale).not.toHaveProperty(['feed.older'])
    expect(URDU['floor-chat']).not.toHaveProperty(['feed.older'])
  })

  it('the feed\'s place: the end on opening, on another chat and on a new message; the same place when older messages come above', () => {
    expect(feedPlaceOf(null, { key: 'k', first: null, last: null }, 900)).toBe(900)
    const was = { key: 'k', first: 'm-50', last: 'm-99', fromEnd: 400 }
    expect(feedPlaceOf(was, { key: 'k', first: 'm-1', last: 'm-99' }, 2400)).toBe(2000)
    expect(feedPlaceOf(was, { key: 'k', first: 'm-50', last: 'm-100' }, 1000)).toBe(1000)
    expect(feedPlaceOf(was, { key: 'other', first: 'x', last: 'y' }, 700)).toBe(700)
    expect(feedPlaceOf(was, { key: 'k', first: 'm-50', last: 'm-99' }, 1000)).toBeNull()
    // The first messages after "Reading…": the end.
    expect(feedPlaceOf({ key: 'k', first: null, last: null, fromEnd: 0 }, { key: 'k', first: 'm-1', last: 'm-50' }, 1200)).toBe(1200)
  })

  it('a jump to a message: shown once read; else older pages, one at a time, at most 10; then the chat stays at its end', () => {
    const read = (ids: readonly string[], older: boolean, state: 'ready' | 'failed' = 'ready') => ({ state, messages: ids.map((id) => ({ id })), older })
    expect(jumpStepOf({ id: 'm-3', pages: 0 }, read(['m-3', 'm-4'], true), false)).toBe('show')
    expect(jumpStepOf({ id: 'm-3', pages: JUMP_PAGES }, read(['m-3'], false), false)).toBe('show')
    expect(jumpStepOf({ id: 'm-1', pages: 0 }, read(['m-3', 'm-4'], true), false)).toBe('older')
    expect(jumpStepOf({ id: 'm-1', pages: 0 }, read(['m-3', 'm-4'], true), true)).toBe('wait')
    expect(jumpStepOf({ id: 'm-1', pages: JUMP_PAGES - 1 }, read(['m-3'], true), false)).toBe('older')
    expect(jumpStepOf({ id: 'm-1', pages: JUMP_PAGES }, read(['m-3'], true), false)).toBe('stop')
    expect(jumpStepOf({ id: 'm-1', pages: 0 }, read(['m-3'], false), false)).toBe('stop')
    expect(jumpStepOf({ id: 'm-1', pages: 0 }, read([], true, 'failed'), false)).toBe('stop')
    expect(JUMP_PAGES).toBe(10)
  })

  it('the older page is ONE GET with `before` (the oldest message read), its answer in the newest page\'s shape', async () => {
    const calls: { path: string; query: unknown }[] = []
    const api = {
      get: async (path: string, options: { query?: unknown; schema: { parse: (value: unknown) => unknown } }) => {
        calls.push({ path, query: options.query })
        return options.schema.parse({ key: BASKET_ID, messages: [], more: true, pinned: null })
      },
    } as unknown as ApiClient
    expect(await readOlderMessages(api, BASKET_ID, 'm-1')).toEqual({ ok: true, value: { key: BASKET_ID, messages: [], more: true, pinned: null } })
    expect(calls).toEqual([{ path: `/floor/chat/${BASKET_ID}/messages`, query: { before: 'm-1' } }])
  })

  // Pin moved (owr-s5-9 step 3, to the new truth): a file carries its length too (`seconds`, null for a photo).
  it('a hit\'s file keeps only its fields (never an uploaded name, never a store key); a server before owr-s5-8 reads as no photo', () => {
    const base = { key: BASKET_ID, messageId: 'm1', text: 'Hi', face: 'OFFICE', name: null, kind: 'PHOTO', at: '2026-11-30T10:00:00.000Z' }
    const found = searchResultSchema.parse({ ...base, file: { ...HIT_PHOTO, originalName: 'Made-up Mario.jpg', storageKey: 't/x', durationSeconds: 6 } })
    expect(Object.keys(found.file!).sort()).toEqual(['expiresAt', 'id', 'kind', 'seconds', 'src', 'type']) // session 5 N24: and what a paper is (PDF …)
    expect(searchResultSchema.parse(base).file).toBeNull()
  })
})
// ---- end owr-s5-8

// ---- owr-s5-9 step 3 (prototype chat.js:90 hitRow "Voice · 0:06", :56 the bubble's `0:${pad2(m.secs)}`) ----------------------------
describe('owr-s5-9 — a voice message says its length', () => {
  const lineOf = (html: string, from: string, nth = 0): string => [...html.slice(html.indexOf(from)).matchAll(/fw-cp-prev">(.*?)<\/span>/g)][nth]?.[1] ?? ''
  const t = createTranslator('en', catalogueFor('en', 'floor-chat', 'office'))

  it('the length as the floor says it: minutes, a colon, two digits of seconds (one formatter for the hit and the bubble)', () => {
    expect(voiceLengthOf(6)).toBe('0:06')
    expect(voiceLengthOf(59)).toBe('0:59')
    expect(voiceLengthOf(60)).toBe('1:00')
    expect(voiceLengthOf(75)).toBe('1:15')
    expect(voiceLengthOf(120)).toBe('2:00')
  })

  it('Find in Voice: the hit with a kept length says "Voice · 0:06"; a voice kept before owr-s5-9 says "Voice" alone (nothing made up)', () => {
    const html = draw({ view: CASES.findVoice }, 'en')
    expect(html).toContain('Found · 2')
    expect(lineOf(html, 'fw-fchat-hits', 0)).toMatch(/>Voice · 0:06$/)
    expect(lineOf(html, 'fw-fchat-hits', 1)).toMatch(/>Voice$/)
    expect(FOUND_VOICE.map((result) => result.seconds)).toEqual([6, null])
  })

  it('the hit\'s words: the length only on a voice hit; words and photos as before', () => {
    const words = (kind: 'TEXT' | 'PHOTO' | 'VOICE', seconds: number | null, text = '') => renderToString(createElement(HitWords, { kind, text, q: '', seconds, t })).replace(/<svg[\s\S]*?<\/svg>/g, '')
    expect(words('VOICE', 6)).toBe('Voice · 0:06')
    expect(words('VOICE', 75)).toBe('Voice · 1:15')
    expect(words('VOICE', null)).toBe('Voice')
    expect(words('PHOTO', 6)).toBe('Photo')
    expect(words('TEXT', 6, 'Made-up words')).toContain('Made-up words')
    expect(words('TEXT', 6, 'Made-up words')).not.toMatch(/\d:\d\d/)
  })

  it('the list\'s search draws the same words for a voice hit (the ONE pair of hit parts)', () => {
    const view = { ...CASES.listSearch, find: { q: '', kind: 'VOICE' as const, from: null }, search: { ...CASES.listSearch.search!, results: [FOUND_VOICE[0]!] } }
    const html = draw({ view }, 'en')
    expect(html.slice(html.indexOf('Messages · 1'))).toMatch(/fw-cp-prev"><b>Omar: <\/b>(<svg[\s\S]*?<\/svg>)?Voice · 0:06<\/span>/)
  })

  it('the voice bubble says the length the store kept until the sound loads its own (the sound\'s own is kept as before); none kept: the word', () => {
    const voice = draw({ view: CASES.voice }, 'en')
    expect(voice).toContain('<span class="fw-fchat-sec">0:06</span>')
    const unsaid = { ...CASES.voice, chat: { ...CASES.voice.chat!, messages: CASES.voice.chat!.messages.map((message) => ({ ...message, files: message.files.map((file) => ({ ...file, seconds: null })) })) } }
    expect(draw({ view: unsaid }, 'en')).toContain('<span class="fw-fchat-sec">Voice message</span>')
  })

  it('a server before owr-s5-9: no `seconds` reads as none (the word alone), on a result and on a file; a wrong one too', () => {
    const base = { key: BASKET_ID, messageId: 'm1', text: '', face: 'OFFICE', name: null, kind: 'VOICE', at: '2026-11-30T10:00:00.000Z', file: null }
    expect(searchResultSchema.parse(base).seconds).toBeNull()
    expect(searchResultSchema.parse({ ...base, seconds: 6 }).seconds).toBe(6)
    for (const wrong of [0, -1, 6.5, '6']) expect(searchResultSchema.parse({ ...base, seconds: wrong }).seconds, String(wrong)).toBeNull()
    const message = messageSchema.parse({ id: 'm1', at: '2026-11-30T10:00:00.000Z', face: 'OFFICE', name: null, kind: 'VOICE', text: '', cut: false, files: [{ id: 'f', kind: 'AUDIO', src: null, expiresAt: null }], quote: null, mention: null, erased: false })
    expect(message.files[0]!.seconds).toBeNull()
  })
})
// ---- end owr-s5-9 step 3
