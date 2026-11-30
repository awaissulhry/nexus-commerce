import { createElement } from 'react'
import { defineDesignScreen } from '../../lib/design/design-screen'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { onFloor } from '../frame/fixtures'
import type { FloorChatRow, FloorMessage } from './api'
import type { ComposerModel } from './view/Composer'
import type { ConversationModel } from './view/Conversation'
import { FloorChatView, SHARED_NAMESPACES, type FloorChatViewModel } from './view/FloorChatView'

/**
 * owr-s5-3 step 4 — the floor chat in the design index (`/design/SCR-006-floor`, the floor door of S1's SCR-006 panel), made-up data
 * only (a demo site, invented basket codes and customer CODES, invented first names; pictures on example.com): the list, an empty
 * list, a basket's chat, a voice message, a photo, the @, the gate OFF, no network (a text waiting), search, Urdu right to left.
 */

export const NOW = '2026-11-30T10:30:00.000Z'
const uid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const ago = (minutes: number): string => new Date(Date.parse(NOW) - minutes * 60_000).toISOString()

export const BASKET_ID = uid(0xb0405)
export const OTHER_BASKET_ID = uid(0xb0412)

export function message(n: number, extra: Partial<FloorMessage> = {}): FloorMessage {
  return { id: uid(0xc000 + n), at: ago(60 - n), face: 'OFFICE', name: null, kind: 'TEXT', text: '', cut: false, files: [], quote: null, mention: null, erased: false, ...extra }
}

export function chatRow(kind: 'EVERYBODY' | 'BASKET', extra: Partial<FloorChatRow> = {}): FloorChatRow {
  return kind === 'EVERYBODY'
    ? { key: 'everybody', kind, title: null, sub: null, basketId: null, picture: null, last: null, lastAt: null, ...extra }
    : { key: BASKET_ID, kind, title: 'B-0405', sub: 'SEED · Race suit, front', basketId: BASKET_ID, picture: null, last: null, lastAt: null, ...extra }
}

const last = (minutes: number, extra: Partial<NonNullable<FloorChatRow['last']>> = {}): Pick<FloorChatRow, 'last' | 'lastAt'> => ({
  last: { face: 'OFFICE', name: null, kind: 'TEXT', text: 'The zips for B-0405 come at two.', mention: null, erased: false, at: ago(minutes), ...extra },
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

const composer = (extra: Partial<ComposerModel> = {}): ComposerModel => ({ text: '', mention: null, roles: false, online: true, busy: false, said: null, ...extra })

export const TALK: FloorMessage[] = [
  message(1, { at: ago(60 * 20), text: 'Please check the logo on the front before you stitch it.' }),
  message(2, { at: ago(40), face: 'WORKER', name: 'Omar Demo', text: 'The red thread is almost out.' }),
  message(3, { at: ago(35), face: 'YOU', text: 'I take the next basket after this one.' }),
  message(4, { at: ago(25), text: 'New red thread is on the shelf by the window.', quote: { id: uid(0xc002), face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', text: 'The red thread is almost out.', erased: false } }),
  message(5, { at: ago(15), face: 'WORKER', name: 'Tilde Demo', text: 'Thanks. Done with the sleeves.' }),
]

function chat(extra: Partial<ConversationModel> = {}): ConversationModel {
  return { key: BASKET_ID, state: 'ready', messages: TALK, older: false, waiting: [], mine: [], since: { at: ago(20), id: null }, find: null, composer: composer(), media: null, ...extra }
}

function page(extra: Partial<FloorChatViewModel> = {}): FloorChatViewModel {
  return { state: 'ready', rows: ROWS, seen: SEEN, counted: COUNTED, query: '', chat: null, now: NOW, ...extra }
}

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
        message(8, { face: 'WORKER', name: 'Omar Demo', kind: 'VOICE', files: [{ id: uid(0xf2), kind: 'AUDIO', src: 'https://example.com/floor-chat/voice-1.webm', expiresAt: ago(-1) }] }),
        message(9, { face: 'YOU', kind: 'VOICE', files: [{ id: uid(0xf3), kind: 'AUDIO', src: null, expiresAt: null }] }),
      ],
    }),
  }),
  photo: page({
    chat: chat({
      messages: [
        ...TALK.slice(0, 2),
        message(10, { face: 'YOU', kind: 'PHOTO', text: 'The stitch on the left sleeve', files: [{ id: uid(0xf4), kind: 'PHOTO', src: 'https://example.com/floor-chat/photo-1.jpg', expiresAt: ago(-1) }] }),
        message(11, { face: 'WORKER', name: 'Tilde Demo', kind: 'PHOTO', files: [{ id: uid(0xf5), kind: 'PHOTO', src: null, expiresAt: null }] }),
      ],
    }),
  }),
  mention: page({
    chat: chat({
      messages: [...TALK, message(12, { face: 'YOU', text: 'Is the logo on the front or on the back?', mention: 'DESIGNER' })],
      composer: composer({ roles: true, mention: 'TEAM_LEADER', text: 'The basket needs a second pair of hands.' }),
    }),
  }),
  offline: page({
    chat: chat({
      waiting: [{ clientEventId: 'demo-waiting-0001', key: BASKET_ID, text: 'Sleeves are done, the basket goes to stitching.', mention: null, at: ago(1) }],
      composer: composer({ online: false, said: { tone: 'warning', words: 'No network: the message waits on this phone and goes when the network is back.' } }),
    }),
  }),
  find: page({ chat: chat({ find: { q: 'thread', kind: 'ALL', from: null } }) }),
  off: page({ state: 'off', rows: [] }),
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
    { id: 'voice', label: 'A voice message, and one still checked (held)', model: { view: CASES.voice } },
    { id: 'photo', label: 'A photo with words, and one still checked (held)', model: { view: CASES.photo } },
    { id: 'mention', label: '@ Designer on a bubble; the @ list open, @ Team leader picked', model: { view: CASES.mention }, note: 'From a basket\'s chat the @ also sends today\'s ask; on Floor · everybody it is the chip alone.' },
    { id: 'offline', label: 'No network: a text waits on the phone; camera and microphone need the network', model: { view: CASES.offline } },
    { id: 'find', label: 'Search in this chat: "thread"', model: { view: CASES.find } },
    { id: 'gate-off', label: 'The gate OFF: a link from before says it is not on here (no tab, the basket keeps Notes)', model: { view: CASES.off } },
    { id: 'ur', label: 'Urdu: right to left — the list, the bubbles (mine on the left), the quote, the composer, the back chevron', model: { view: CASES.chat, ur: true } },
  ],
})
