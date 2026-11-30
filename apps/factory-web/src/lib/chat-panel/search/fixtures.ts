import { createElement, type ReactElement } from 'react'
import { defineDesignScreen } from '../../design/design-screen'
import type { ConversationRow, Face } from '../model'
import { DEMO_PEOPLE, HIDDEN } from '../profile/fixtures'
import { NO_SEARCH, type SearchCriteria, type SearchHit } from './model'
import type { SearchRun } from './use-chat-search'
import { ChatSearchView, type ChatSearchModel } from './view/ChatSearch'

/**
 * SCR-006-search — owr-s1-7 step 7.1: the chat SEARCH in the list and in one chat (prototype chat.js:77-103; walk 22: "airbag", Files,
 * "From anybody"; look rows r24 r25 r26). Made-up data only: the prototype's invented people and titles. Nothing of Brand Alpha appears.
 */

const id = (n: number) => `0190f0e2-7070-7000-8000-${String(n).padStart(12, '0')}`
const ORDER = { recordType: 'SalesOrder' as const, recordId: id(1) }
const GROUP = { recordType: 'ChatGroup' as const, recordId: id(2) }
const orderTitle = { ref: null, customerSeq: 14, subject: 'Race suits 2027', groupName: null, customerName: null, companyName: null }
const groupTitle = { ref: null, customerSeq: null, subject: null, groupName: 'New model 2028 — airbag suit', customerName: null, companyName: null }
const orderPicture = { kind: 'ORDER' as const, recordType: 'SalesOrder' as const, recordId: id(1), fileId: null }
const groupPicture = { kind: 'GROUP' as const, tone: 'violet' as const, icon: 'flag' as const, photoFileId: null }

const hit = (n: number, key: SearchHit['key'], author: Face, kind: SearchHit['message']['kind'], excerpt: string, at: string, file: SearchHit['message']['file'] = null): SearchHit => ({
  key,
  title: key.recordType === 'ChatGroup' ? groupTitle : orderTitle,
  picture: key.recordType === 'ChatGroup' ? groupPicture : orderPicture,
  message: { id: id(100 + n), at, author, kind, excerpt, file },
})
const file = (n: number, name: string, contentType: string, locked?: 'PRICED') => ({ id: id(200 + n), kind: contentType.startsWith('image/') ? 'PHOTO' : 'DOCUMENT', originalName: locked ? '' : name, contentType, sizeBytes: 1_200_000, status: 'AVAILABLE', ...(locked ? { locked } : {}) })

const HITS: SearchHit[] = [
  hit(1, GROUP, DEMO_PEOPLE.sam, 'TEXT', '@Bianca @Rico can you send the logo files for the new airbag suit by Friday?', '2026-11-30T07:40:00.000Z'),
  hit(2, ORDER, DEMO_PEOPLE.dina, 'PHOTO', 'The airbag pocket, front view', '2026-11-29T15:10:00.000Z', file(2, 'airbag-front.jpg', 'image/jpeg')),
  hit(3, GROUP, DEMO_PEOPLE.sam, 'FILE', 'Airbag-sizes-2028.pdf', '2026-11-27T09:05:00.000Z', file(3, 'Airbag-sizes-2028.pdf', 'application/pdf')),
  hit(4, ORDER, { ...DEMO_PEOPLE.bianca, you: true }, 'VOICE', '', '2026-11-30T06:12:00.000Z', file(4, 'voice.webm', 'audio/webm')),
  hit(5, ORDER, DEMO_PEOPLE.sam, 'FILE', '', '2026-11-26T10:00:00.000Z', file(5, 'Price list.xlsx', 'application/vnd.ms-excel', 'PRICED')),
  hit(6, ORDER, HIDDEN, 'TEXT', 'The airbag test passed. We start the cutting on Monday.', '2026-11-25T08:00:00.000Z'),
]
const CHATS: ConversationRow[] = [
  { key: GROUP, threadId: id(3), kind: 'GROUP', title: groupTitle, picture: groupPicture, life: null, memberCount: 3, last: null, unread: 0, mentioned: false },
]

const run = (more: Partial<SearchRun> = {}): SearchRun => ({ state: 'ready', chats: [], hits: [], from: [DEMO_PEOPLE.sam, DEMO_PEOPLE.dina, DEMO_PEOPLE.bianca, HIDDEN], capped: false, cursor: null, loadingMore: false, ...more })
const criteria = (more: Partial<SearchCriteria> = {}): SearchCriteria => ({ ...NO_SEARCH, ...more })
const model = (more: Partial<ChatSearchModel> = {}): ChatSearchModel => ({
  door: 'portal',
  inChat: false,
  criteria: NO_SEARCH,
  fromOptions: [
    { key: DEMO_PEOPLE.sam.key, name: 'Sam Sales' },
    { key: DEMO_PEOPLE.dina.key, name: 'Dina Designer' },
    { key: HIDDEN.key, name: 'The factory' },
  ],
  run: run({ state: 'idle', from: [] }),
  thumbs: {},
  today: '2026-11-30',
  focus: false,
  ...more,
})

function SearchDesign({ model: value }: { readonly model: ChatSearchModel }): ReactElement {
  return createElement('div', { style: { inlineSize: 'min(400px, 100%)', border: '1px solid var(--nds-border-subtle)' } }, createElement(ChatSearchView, { model: value }))
}

export const designScreen = defineDesignScreen<ChatSearchModel>({
  screen: 'SCR-006-search',
  title: 'Chat search: in the list and in one chat',
  view: SearchDesign,
  part: true,
  cases: [
    { id: 'list-bar', label: 'The list’s search bar, nothing typed', model: model() },
    {
      id: 'list-words',
      label: 'The list: "airbag" — Chats · 1 and Messages (r24)',
      model: model({ criteria: criteria({ q: 'airbag' }), run: run({ chats: CHATS, hits: HITS }) }),
      note: 'The words marked; a photo, a file (PDF tag), a voice note, a locked priced file ("A locked file"), "The factory" for a person not given to the brand.',
    },
    { id: 'list-mentions', label: 'Find in "@ You" (r25)', model: model({ criteria: criteria({ kind: 'MENTIONS' }), run: run({ hits: HITS.slice(0, 1) }) }) },
    { id: 'list-from', label: 'From one person (the profile’s "All messages of Sam")', model: model({ criteria: criteria({ from: { key: DEMO_PEOPLE.sam.key, name: 'Sam Sales' } }), run: run({ hits: [HITS[0]!, HITS[2]!] }) }) },
    { id: 'list-none', label: 'Nothing found', model: model({ criteria: criteria({ q: 'kangaroo' }), run: run({ hits: [] }) }) },
    { id: 'list-short', label: 'One letter: the hint, no search', model: model({ criteria: criteria({ q: 'a' }) }) },
    { id: 'list-reading', label: 'Searching', model: model({ criteria: criteria({ q: 'airbag' }), run: run({ state: 'loading', from: [] }) }) },
    { id: 'list-error', label: 'The search could not be done', model: model({ criteria: criteria({ q: 'airbag' }), run: run({ state: 'error', from: [] }) }) },
    { id: 'list-capped', label: 'Capped: the 500 newest chats, more to read', model: model({ criteria: criteria({ q: 'airbag' }), run: run({ hits: HITS.slice(0, 2), capped: true, cursor: 'next' }) }) },
    {
      id: 'chat-files',
      label: 'One chat: Files (r26) — "Found · 1", the author as the title',
      model: model({ door: 'office', inChat: true, criteria: criteria({ kind: 'FILE' }), run: run({ hits: [HITS[2]!] }), focus: true }),
    },
    { id: 'chat-words', label: 'One chat: words, the author’s face as the picture', model: model({ door: 'office', inChat: true, criteria: criteria({ q: 'airbag' }), run: run({ hits: [HITS[0]!, HITS[5]!] }) }) },
    { id: 'floor', label: 'The floor door: no "@ You", bigger targets', model: model({ door: 'floor' }) },
  ],
})
