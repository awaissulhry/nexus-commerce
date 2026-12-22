import { createElement } from 'react'
import { bridgeKeyOf } from '@nexus/factory-domain/threads/chat/floor-bridge' // session 5 N23
import { teamKeyOf } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { defineDesignScreen } from '../../lib/design/design-screen'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { onFloor } from '../frame/fixtures'
import type { FloorChatRow, FloorMessage, SearchResult } from './api'
import { NO_FIND } from './model'
import { searchKeyOf } from './search'
import type { ComposerModel } from './view/Composer'
import type { ConversationModel } from './view/Conversation'
import { FloorChatView, SHARED_NAMESPACES, type FloorChatViewModel } from './view/FloorChatView'

/**
 * owr-s5-3 step 4 — the floor chat in the design index (`/design/SCR-006-floor`, the floor door of S1's SCR-006 panel), made-up data
 * only (a demo site, invented basket codes and customer CODES, invented first names; pictures on example.com): the list, an empty
 * list, a basket's chat, a voice message, a photo, the @, the gate OFF, no network (a text waiting), search, Urdu right to left; the
 * rest: the recording strip (prototype chat.js:140), the search over every chat (:198), the pinned line (:204). owr-s5-8: a photo hit
 * draws its photo, a voice hit the voice mark and "Voice" (chat.js:89-90 hitRow); a chat with older messages (read at the feed's top).
 * Session 5 of the Owner round 2026-12-17 (N23 N24; design floor-chats, floor-bridge): the list in three parts, a chat with the brand
 * (the banner, "Bianca · Customer", "Office · Sam", Update · Question, a paper that waits for the office), a reply, the team's room.
 * owr-s5-9: a voice hit says its length, "Voice · 0:06" (chat.js:90), and a voice bubble the length the store kept (chat.js:56).
 */

export const NOW = '2026-11-30T10:30:00.000Z'
const uid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const ago = (minutes: number): string => new Date(Date.parse(NOW) - minutes * 60_000).toISOString()

export const BASKET_ID = uid(0xb0405)
export const OTHER_BASKET_ID = uid(0xb0412)
export const BRIDGE_KEY = bridgeKeyOf(uid(0xc4a7))
export const CLOSED_BRIDGE_KEY = bridgeKeyOf(uid(0xc4a8))
export const TEAM_KEY = teamKeyOf(uid(0x7ea1))

export function message(n: number, extra: Partial<FloorMessage> = {}): FloorMessage {
  return { id: uid(0xc000 + n), at: ago(60 - n), face: 'OFFICE', name: null, department: null, kind: 'TEXT', text: '', cut: false, files: [], quote: null, mention: null, erased: false, floorKind: null, ...extra }
}

export function chatRow(kind: FloorChatRow['kind'], extra: Partial<FloorChatRow> = {}): FloorChatRow {
  if (kind === 'BRIDGE') return { key: BRIDGE_KEY, kind, title: 'Knee sliders 2027 — floor', sub: 'SEED-C1 · SEED-SO-0100', basketId: null, picture: null, last: null, lastAt: null, ...extra }
  if (kind === 'TEAM') return { key: TEAM_KEY, kind, title: 'Team Tilde', sub: null, basketId: null, picture: null, last: null, lastAt: null, ...extra }
  return kind === 'EVERYBODY'
    ? { key: 'everybody', kind, title: null, sub: null, basketId: null, picture: null, last: null, lastAt: null, ...extra }
    : { key: BASKET_ID, kind, title: 'B-0405', sub: 'SEED · Race suit, front', basketId: BASKET_ID, picture: null, last: null, lastAt: null, ...extra }
}

const last = (minutes: number, extra: Partial<NonNullable<FloorChatRow['last']>> = {}): Pick<FloorChatRow, 'last' | 'lastAt'> => ({
  last: { face: 'OFFICE', name: null, kind: 'TEXT', text: 'The zips for B-0405 come at two.', mention: null, erased: false, at: ago(minutes), floorKind: null, ...extra },
  lastAt: ago(minutes),
})

export const ROWS: FloorChatRow[] = [
  chatRow('BASKET', { ...last(4, { face: 'WORKER', name: 'Omar Demo', kind: 'VOICE', text: '' }) }),
  chatRow('EVERYBODY', { ...last(12, { text: 'Lunch is at half past twelve today.' }) }),
  chatRow('BASKET', { key: OTHER_BASKET_ID, title: 'B-0412', sub: 'MOTO · Jacket, sleeve', basketId: OTHER_BASKET_ID, picture: { fileId: uid(0xf1), src: 'https://example.com/floor-chat/b-0412.png', expiresAt: null } }),
]

/** Two new on "everybody", one on B-0405 (the device's own count: seen marks and counts as the host keeps them). */
const SEEN = { everybody: { at: ago(30), id: null }, [BASKET_ID]: { at: ago(20), id: null } }
const COUNTED = { everybody: { lastAt: ago(12), count: 2 }, [BASKET_ID]: { lastAt: ago(4), count: 1 } }

const composer = (extra: Partial<ComposerModel> = {}): ComposerModel => ({ text: '', replyTo: null, online: true, busy: false, said: null, ...extra })

/** Session 5 (design floor-chats): two chats with the brand (one the office closed), the team's room, the factory's. */
export const ALL_ROWS: FloorChatRow[] = [
  chatRow('BRIDGE', { ...last(3, { face: 'CUSTOMER', name: 'Bianca Demo', text: 'Can you send a photo of the logo?' }) }),
  chatRow('BRIDGE', { key: CLOSED_BRIDGE_KEY, title: 'all orders', sub: 'SEED-C1', closed: true, ...last(60 * 48, { name: 'Sam', text: 'Closed on 15/12' }) }),
  chatRow('TEAM', { ...last(18, { face: 'WORKER', name: 'Omar Demo', text: 'Molding is free now' }) }),
  ...ROWS,
]

/** Session 5 (design floor-bridge): the brand, the office and the floor in one chat. */
export const BRAND_TALK: FloorMessage[] = [
  message(30, { at: ago(50), face: 'CUSTOMER', name: 'Bianca Demo', text: 'Can you send a photo of the logo on the first pair?' }),
  message(31, { at: ago(44), name: 'Sam', text: 'Tilde, can you take it today?' }),
  message(32, { at: ago(30), face: 'YOU', kind: 'PHOTO', text: 'The first pair is done.', floorKind: 'UPDATE', files: [{ id: uid(0xe1), kind: 'PHOTO', src: 'https://example.com/floor-chat/logo.jpg', expiresAt: ago(-1), seconds: null, type: null }] }),
  message(33, { at: ago(28), face: 'YOU', text: 'Is the logo 40 mm or 45 mm wide?', floorKind: 'QUESTION' }),
  message(34, { at: ago(20), face: 'CUSTOMER', name: 'Bianca Demo', fileWaits: true }),
  message(35, { at: ago(10), face: 'YOU', kind: 'FILE', files: [{ id: uid(0xe2), kind: 'FILE', src: 'https://example.com/floor-chat/sizes.pdf', expiresAt: ago(-1), seconds: null, type: 'PDF', waitsForOffice: true }] }),
]

export const TALK: FloorMessage[] = [
  message(1, { at: ago(60 * 20), text: 'Please check the logo on the front before you stitch it.' }),
  message(2, { at: ago(40), face: 'WORKER', name: 'Omar Demo', text: 'The red thread is almost out.' }),
  message(3, { at: ago(35), face: 'YOU', text: 'I take the next basket after this one.' }),
  message(4, { at: ago(25), text: 'New red thread is on the shelf by the window.', quote: { id: uid(0xc002), face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', text: 'The red thread is almost out.', erased: false } }),
  message(5, { at: ago(15), face: 'WORKER', name: 'Tilde Demo', text: 'Thanks. Done with the sleeves.' }),
]

function chat(extra: Partial<ConversationModel> = {}): ConversationModel {
  return { key: BASKET_ID, state: 'ready', messages: TALK, older: false, waiting: [], mine: [], since: { at: ago(20), id: null }, find: null, search: null, composer: composer(), media: null, pinned: null, ...extra }
}

function page(extra: Partial<FloorChatViewModel> = {}): FloorChatViewModel {
  return { state: 'ready', rows: ROWS, seen: SEEN, counted: COUNTED, mine: [], find: NO_FIND, search: null, chat: null, now: NOW, ...extra }
}

/**
 * What owr-s5-7's search answers (made up): a message found as the server cuts it, newest first; owr-s5-8 `file` (a photo hit's photo);
 * owr-s5-9 `seconds` (a voice hit's length).
 */
export function result(n: number, extra: Partial<SearchResult> = {}): SearchResult {
  return { key: BASKET_ID, messageId: uid(0xc000 + n), text: '', face: 'OFFICE', name: null, kind: 'TEXT', at: ago(60 - n), file: null, seconds: null, ...extra }
}

/** owr-s5-8: a photo hit's photo, as the search gives it (a short link on example.com); owr-s5-9: a photo keeps no length. */
export const HIT_PHOTO = { id: uid(0xf6), kind: 'PHOTO' as const, src: 'https://example.com/floor-chat/photo-2.jpg', expiresAt: ago(-1), seconds: null, type: null }

/** The list's search "B-04": two chats by their name, two messages over every chat (a text on everybody, a photo on B-0405 — drawn). */
export const FOUND: SearchResult[] = [
  result(20, { key: BASKET_ID, face: 'WORKER', name: 'Omar Demo', kind: 'PHOTO', text: 'B-0405 sleeves are on the table', at: ago(6), file: HIT_PHOTO }),
  result(21, { key: 'everybody', text: 'The zips for B-0405 come at two.', at: ago(12) }),
]

/**
 * owr-s5-8: Find in Voice in this chat — a voice message (the mark, "Voice"). owr-s5-9: with its length, "Voice · 0:06" (chat.js:90); an
 * older one kept before owr-s5-9 says the word alone (no length is made up).
 */
export const FOUND_VOICE: SearchResult[] = [
  result(22, { face: 'WORKER', name: 'Omar Demo', kind: 'VOICE', at: ago(8), seconds: 6 }),
  result(23, { face: 'OFFICE', kind: 'VOICE', at: ago(60 * 26) }),
]

/** Search in this chat "thread": the two messages of TALK that hold it (the server's answer with `key`). */
const FOUND_IN_CHAT: SearchResult[] = [
  result(4, { text: TALK[3]!.text, at: TALK[3]!.at }),
  result(2, { face: 'WORKER', name: 'Omar Demo', text: TALK[1]!.text, at: TALK[1]!.at }),
]

export interface FloorChatCase {
  readonly view: FloorChatViewModel
  /** Urdu: the floor's own words, right to left (the floor app sets the page's direction; here a box does). */
  readonly ur?: boolean
}

function FloorChatCaseView({ model }: { model: FloorChatCase }) {
  const view = createElement(FloorChatView, { model: model.view, onAction: () => undefined })
  if (!model.ur) return view
  return createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', ['floor', 'floor-chat', 'floor-help2', 'floor-machine', ...SHARED_NAMESPACES]) }, createElement('div', { dir: 'rtl', lang: 'ur' }, view))
}

/** The team leader asks for something: the newest message is somebody else's. */
const ASKED: FloorMessage[] = [...TALK, message(13, { at: ago(1), face: 'WORKER', name: 'Tilde Demo', text: 'Finish it first, please. It leaves today.' })]

export const CASES = {
  list: page(),
  empty: page({ rows: [chatRow('EVERYBODY')], seen: {}, counted: {} }),
  loading: page({ state: 'loading', rows: [] }),
  chat: page({ chat: chat() }),
  everybody: page({ chat: chat({ key: 'everybody', messages: [message(6, { text: 'Lunch is at half past twelve today.' }), message(7, { face: 'WORKER', name: 'Tilde Demo', text: 'Who has the spare scissors?' })], since: null }) }),
  voice: page({
    chat: chat({
      messages: [
        ...TALK.slice(0, 2),
        message(8, { face: 'WORKER', name: 'Omar Demo', kind: 'VOICE', files: [{ id: uid(0xf2), kind: 'AUDIO', src: 'https://example.com/floor-chat/voice-1.webm', expiresAt: ago(-1), seconds: 6, type: null }] }),
        message(9, { face: 'YOU', kind: 'VOICE', files: [{ id: uid(0xf3), kind: 'AUDIO', src: null, expiresAt: null, seconds: null, type: null }] }),
      ],
    }),
  }),
  photo: page({
    chat: chat({
      messages: [
        ...TALK.slice(0, 2),
        message(10, { face: 'YOU', kind: 'PHOTO', text: 'The stitch on the left sleeve', files: [{ id: uid(0xf4), kind: 'PHOTO', src: 'https://example.com/floor-chat/photo-1.jpg', expiresAt: ago(-1), seconds: null, type: null }] }),
        message(11, { face: 'WORKER', name: 'Tilde Demo', kind: 'PHOTO', files: [{ id: uid(0xf5), kind: 'PHOTO', src: null, expiresAt: null, seconds: null, type: null }] }),
      ],
    }),
  }),
  mention: page({
    chat: chat({
      messages: [...TALK, message(12, { face: 'YOU', text: 'Is the logo on the front or on the back?', mention: 'DESIGNER' })],
      composer: composer({ text: 'The basket needs a second pair of hands.' }),
    }),
  }),
  // Somebody else spoke last: OK · Later · Problem; then "You said OK." with Undo, and one's own message asked about before it is deleted.
  answers: page({ chat: chat({ messages: ASKED, since: null }) }),
  saidOk: page({ chat: chat({ messages: ASKED.map((one) => (one.id === ASKED[ASKED.length - 1]!.id ? { ...one, oks: { ok: 2, later: 1, mine: 'OK' as const } } : one)), since: null, composer: composer({ said: { tone: 'success', words: 'You said OK.', undoOk: ASKED[ASKED.length - 1]!.id } }) }) }),
  deleting: page({ chat: chat({ since: null, composer: composer({ deleting: TALK[TALK.length - 1]!.id }) }) }),
  offline: page({
    chat: chat({
      waiting: [{ clientEventId: 'demo-waiting-0001', key: BASKET_ID, text: 'Sleeves are done, the basket goes to stitching.', mention: null, at: ago(1) }],
      composer: composer({ online: false, said: { tone: 'warning', words: 'No network: the message waits on this phone and goes when the network is back.' } }),
    }),
  }),
  find: page({ chat: chat({ find: { q: 'thread', kind: 'ALL', from: null }, search: { for: searchKeyOf({ q: 'thread', kind: 'ALL' }, BASKET_ID), state: 'ready', results: FOUND_IN_CHAT } }) }),
  off: page({ state: 'off', rows: [] }),
  recording: page({ chat: chat({ composer: composer({ drawRecording: true }) }) }),
  pinned: page({ chat: chat({ pinned: { messageId: TALK[1]!.id, text: TALK[1]!.text, face: 'WORKER', name: 'Omar Demo', kind: 'TEXT' } }) }),
  listSearch: page({ find: { q: 'B-04', kind: 'ALL', from: null }, search: { for: searchKeyOf({ q: 'B-04', kind: 'ALL' }, null), state: 'ready', results: FOUND } }),
  listSearching: page({ find: { q: 'zips', kind: 'ALL', from: null }, search: { for: searchKeyOf({ q: 'zips', kind: 'ALL' }, null), state: 'reading', results: [] } }),
  listSearchOffline: page({ find: { q: 'B-04', kind: 'VOICE', from: null }, search: { for: searchKeyOf({ q: 'B-04', kind: 'VOICE' }, null), state: 'offline', results: [] } }),
  // owr-s5-8: older messages exist above the newest page — no line about them; the feed reads them at its top (prototype holds all).
  older: page({ chat: chat({ older: true }) }),
  findVoice: page({ chat: chat({ find: { q: '', kind: 'VOICE', from: null }, search: { for: searchKeyOf({ q: '', kind: 'VOICE' }, BASKET_ID), state: 'ready', results: FOUND_VOICE } }) }),
  // Session 5 (N23 N24)
  parts: page({ rows: ALL_ROWS, seen: { ...SEEN, [BRIDGE_KEY]: { at: ago(30), id: null } }, counted: { ...COUNTED, [BRIDGE_KEY]: { lastAt: ago(3), count: 2 } } }),
  brand: page({ rows: ALL_ROWS, chat: chat({ key: BRIDGE_KEY, messages: BRAND_TALK, since: null, composer: composer() }) }),
  brandReply: page({ rows: ALL_ROWS, chat: chat({ key: BRIDGE_KEY, messages: BRAND_TALK, since: null, composer: composer({ text: 'On the left side too?', replyTo: { id: BRAND_TALK[0]!.id, face: 'CUSTOMER', name: 'Bianca Demo', text: BRAND_TALK[0]!.text } }) }) }),
  brandClosed: page({ rows: ALL_ROWS, chat: chat({ key: CLOSED_BRIDGE_KEY, messages: BRAND_TALK.slice(0, 2), since: null }) }),
  team: page({ rows: ALL_ROWS, chat: chat({ key: TEAM_KEY, messages: [message(40, { at: ago(40), face: 'YOU', text: 'Line 2 starts with the small sizes.', floorKind: 'UPDATE' }), message(41, { at: ago(18), face: 'WORKER', name: 'Omar Demo', text: 'Molding is free now' })], since: null }) }),
} satisfies Record<string, FloorChatViewModel>

export const designScreen = defineDesignScreen<FloorChatCase>({
  screen: 'SCR-006-floor',
  title: 'Floor · Chat (owr-s5-3)',
  view: onFloor(FloorChatCaseView),
  cases: [
    { id: 'list', label: 'The list: Floor · everybody first, then the baskets (unread on the device)', model: { view: CASES.list }, note: 'Phone: the list alone; tablet / PC: the list and "Pick a chat". A basket with no message shows its sub, muted.' },
    { id: 'empty', label: 'An empty list: Floor · everybody, no message yet', model: { view: CASES.empty } },
    { id: 'loading', label: 'Reading the chats', model: { view: CASES.loading } },
    { id: 'chat', label: 'A basket\'s chat: day lines, "1 unread message", a quote, mine on the end side', model: { view: CASES.chat }, note: 'Head: back · picture + B-0405 + "SEED · Race suit, front" · Search · Open the basket. Phone: the chat alone with its back arrow.' },
    { id: 'everybody', label: 'Floor · everybody: no Open the basket', model: { view: CASES.everybody } },
    { id: 'voice', label: 'A voice message (its length, 0:06), and one still checked (held)', model: { view: CASES.voice }, note: 'owr-s5-9: the bubble says the length the store kept until the sound loads its own (prototype chat.js:56).' },
    { id: 'photo', label: 'A photo with words, and one still checked (held)', model: { view: CASES.photo } },
    { id: 'mention', label: '@ Designer on an older bubble; words in the box: Send stands where the voice stood', model: { view: CASES.mention } },
    { id: 'answers', label: 'Somebody else spoke last: OK · Later · Problem, one tap each', model: { view: CASES.answers } },
    { id: 'said-ok', label: '"You said OK." with Undo; "OK · 2" and "Later" under the bubble, nobody named', model: { view: CASES.saidOk } },
    { id: 'deleting', label: 'One\'s own message: asked before it is deleted for everyone', model: { view: CASES.deleting } },
    { id: 'offline', label: 'No network: a text waits on the phone; the camera is held (needs the network), the microphone says so on a tap', model: { view: CASES.offline } },
    { id: 'find', label: 'Search in this chat: "thread" (the server finds over the whole chat)', model: { view: CASES.find } },
    { id: 'recording', label: 'A voice message records: the strip in the row\'s place (red dot, Recording…, bars, ×, Send)', model: { view: CASES.recording }, note: 'Prototype chat.js:140. 2 taps: the microphone, then Send. × or Esc deletes it.' },
    { id: 'pinned', label: 'The pinned line under the head (the office pinned it); a tap goes to the message', model: { view: CASES.pinned } },
    { id: 'list-search', label: 'Search over every chat: "B-04" — Chats · 2, Messages · 2 (the photo hit draws its photo)', model: { view: CASES.listSearch }, note: 'Prototype chat.js:198 chatResults, :89 hitRow. A message found opens its chat at that message (older ones are read first).' },
    { id: 'list-searching', label: 'Search over every chat: being asked', model: { view: CASES.listSearching } },
    { id: 'list-search-offline', label: 'Search over every chat with no network: the chats named still show; the messages need the network', model: { view: CASES.listSearchOffline } },
    { id: 'find-voice', label: 'Search in this chat, Find in Voice: the voice mark and "Voice · 0:06"', model: { view: CASES.findVoice }, note: 'Prototype chat.js:90 "Voice · 0:06" (owr-s5-9: the store keeps the length the device said). A voice kept before owr-s5-9 says "Voice" alone.' },
    { id: 'older', label: 'A chat with older messages: no line about them; scrolling to the top reads them, the place stays', model: { view: CASES.older }, note: 'owr-s5-8: GET …/messages?before=. A jump to an old message reads older pages until it is there (at most 10).' },
    { id: 'gate-off', label: 'The gate OFF: a link from before says it is not on here (no tab, the basket keeps Notes)', model: { view: CASES.off } },
    { id: 'parts', label: 'Session 5: the list in three parts — brand chats (one closed), my team, the factory', model: { view: CASES.parts }, note: 'Design floor-chats. A chat with the brand says the customer CODE, never the name.' },
    { id: 'brand', label: 'Session 5: a chat with the brand — the banner, a paper in the hand\'s place, a paper waits for the office', model: { view: CASES.brand }, note: 'Design floor-bridge. The brand\'s paper says only that there is one until the office shares it.' },
    { id: 'brand-reply', label: 'Session 5: a reply in a chat with the brand', model: { view: CASES.brandReply } },
    { id: 'brand-closed', label: 'Session 5: a chat the office closed: read, not written in', model: { view: CASES.brandClosed } },
    { id: 'team', label: 'Session 5: the team\'s room (a paper in the hand\'s place)', model: { view: CASES.team } },
    { id: 'ur-brand', label: 'Session 5, Urdu: a chat with the brand, right to left', model: { view: CASES.brand, ur: true } },
    { id: 'ur-parts', label: 'Session 5, Urdu: the list in three parts', model: { view: CASES.parts, ur: true } },
    { id: 'ur', label: 'Urdu: right to left — the list, the bubbles (mine on the left), the quote, the composer, the back chevron', model: { view: CASES.chat, ur: true } },
    { id: 'ur-answers', label: 'Urdu: the three big answers and the box, right to left', model: { view: CASES.answers, ur: true } },
    { id: 'ur-recording', label: 'Urdu: the recording strip in the floor\'s words, right to left', model: { view: CASES.recording, ur: true } },
  ],
})
