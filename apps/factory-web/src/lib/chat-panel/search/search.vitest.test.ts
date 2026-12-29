import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { CATALOGUE } from '../../i18n/messages'
import { leftKeys, render, renderView, textOf } from '../../record-thread/parts/testing'
import { scanText } from '../../testing/brand-scan'
import { BRAND_ALPHA } from '../../testing/two-brands'
import type { ChatPanelApi } from '../index'
import { ChatNavContext, type ChatNav } from '../nav'
import { DEMO_PEOPLE, HIDDEN } from '../profile/fixtures'
import { ChatSearch, MentionBadge } from './containers'
import { designScreen } from './fixtures'
import { askJump, takeJump } from './jump-ask'
import { fromOptions, hitFileOf, kindsFor, markOf, MARK_LEAD, NO_SEARCH, peopleNamed, queryOf, searchable, searchOpen, tagOf, thumbOf, type SearchHit } from './model'
import { clearListSearch, listSearchNow, searchFrom, setListSearch } from './use-chat-search'
import { ChatSearchView, type ChatSearchModel } from './view/ChatSearch'

/**
 * owr-s1-7 step 7.1 — SEARCH (prototype chat.js:77-103; walk 22; look rows r24 r25 r26): never an empty search (no call under 2 letters with
 * All and no person — the server's SEARCH_EMPTY never reached); the typing pause and the abort (source pins); the mark and the cut; every
 * hit kind's row; a locked file without a name (the price grain); list vs chat words; the floor door has no "@ You"; the list store the
 * person profile starts; the jump ask; every gallery case in en and it with no key on screen and nothing of the other brand.
 */

const KEYS = ['search', 'at', 'general', 'order', 'group', 'row', 'life']
type Locale = (typeof LOCALES)[number]
const draw = (id: string, locale: Locale = 'en') => renderView(designScreen.view as ComponentType<{ model: ChatSearchModel }>, designScreen.cases.find((item) => item.id === id)!.model, locale)
const text = (id: string, locale: Locale = 'en') => textOf(draw(id, locale))
const hitOf = (kind: SearchHit['message']['kind'], file: SearchHit['message']['file'] = null): SearchHit => ({
  key: { recordType: 'SalesOrder', recordId: 'o1' },
  title: { ref: null, customerSeq: 1, subject: 'x', groupName: null, customerName: null, companyName: null },
  picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: 'o1', fileId: null },
  message: { id: 'm1', at: '2026-11-30T07:00:00.000Z', author: DEMO_PEOPLE.sam, kind, excerpt: 'x', file },
})

describe('when a search runs (never an empty one: SEARCH_EMPTY)', () => {
  it('words from 2 letters, a kind other than All, or a person', () => {
    expect(searchable(NO_SEARCH)).toBe(false)
    expect(searchable({ ...NO_SEARCH, q: 'a' })).toBe(false)
    expect(searchable({ ...NO_SEARCH, q: '  a  ' })).toBe(false)
    expect(searchable({ ...NO_SEARCH, q: 'ai' })).toBe(true)
    expect(searchable({ ...NO_SEARCH, kind: 'FILE' })).toBe(true)
    expect(searchable({ ...NO_SEARCH, from: { key: 'u:1', name: 'Sam' } })).toBe(true)
  })
  it('the list search is "open" (tabs and rows give way) as soon as anything is typed or picked', () => {
    expect(searchOpen(NO_SEARCH)).toBe(false)
    expect(searchOpen({ ...NO_SEARCH, q: 'a' })).toBe(true)
  })
  it('the query: the words only from 2 letters, the kind, the person, one chat, the page', () => {
    expect(queryOf({ ...NO_SEARCH, q: ' airbag ' }, null, null)).toEqual({ q: 'airbag', kind: 'ALL', limit: 30 })
    expect(queryOf({ q: 'a', kind: 'PHOTO', from: { key: 'u:1', name: 'Sam' } }, { recordType: 'ChatGroup', recordId: 'g1' }, 'c2')).toEqual({ kind: 'PHOTO', from: 'u:1', chat: 'ChatGroup:g1', cursor: 'c2', limit: 30 })
  })
  it('the run waits 250 ms after typing, aborts the older call, and never calls while not searchable (source pins)', () => {
    const hook = readFileSync(new URL('./use-chat-search.ts', import.meta.url), 'utf8')
    expect(hook).toMatch(/if \(!can\) \{\s*setRun\(IDLE\)/)
    expect(hook).toContain('setTimeout(go, TYPE_PAUSE_MS)')
    expect(hook).toContain('control.abort()')
    expect(hook).toMatch(/if \(!isAbort\(error\)\)/)
  })
})

describe('the mark and the hit kinds', () => {
  it('marks the words (any case), 22 characters before them, "…" when cut', () => {
    expect(markOf('The airbag suit', 'AIRBAG')).toEqual({ cut: false, before: 'The ', match: 'airbag', after: ' suit' })
    const long = `${'x'.repeat(40)}airbag end`
    const marked = markOf(long, 'airbag')
    expect(marked.cut).toBe(true)
    expect(marked.before).toHaveLength(MARK_LEAD)
    expect(markOf('no words here', 'airbag')).toEqual({ cut: false, before: 'no words here', match: '', after: '' })
    expect(markOf('a b', 'a').match).toBe('') // one letter marks nothing
  })
  it('each kind draws its own thumb; a locked file has no name; the tag of a file', () => {
    expect(thumbOf(hitOf('PHOTO'), false)).toBe('photo')
    expect(thumbOf(hitOf('FILE'), false)).toBe('file')
    expect(thumbOf(hitOf('VOICE'), true)).toBe('voice')
    expect(thumbOf(hitOf('TEXT'), false)).toBe('chat')
    expect(thumbOf(hitOf('TEXT'), true)).toBe('author')
    expect(hitFileOf(hitOf('FILE', { id: 'f', originalName: 'Price list.xlsx', locked: 'PRICED' }))).toEqual({ id: 'f', name: null, locked: true })
    expect(hitFileOf(hitOf('FILE', { id: 'f', originalName: 'Sizes.pdf' }))).toEqual({ id: 'f', name: 'Sizes.pdf', locked: false })
    expect(tagOf('Leather-samples-2027.pdf')).toBe('PDF')
    expect(tagOf(null)).toBe('')
  })
  it('"From": the people who wrote in scope ("The factory" for a hidden face), and the person picked even when the answer lacks them', () => {
    expect(fromOptions([DEMO_PEOPLE.sam, HIDDEN], null, 'The factory')).toEqual([{ key: DEMO_PEOPLE.sam.key, name: 'Sam Sales' }, { key: HIDDEN.key, name: 'The factory' }])
    expect(fromOptions([], { key: 'u:x', name: 'Dario Designer' }, 'The factory')).toEqual([{ key: 'u:x', name: 'Dario Designer' }])
  })
  it('the floor door has no "@ You"', () => {
    expect(kindsFor('floor')).not.toContain('MENTIONS')
    expect(kindsFor('portal')).toContain('MENTIONS')
  })
})

describe('the list store and the jump ask', () => {
  it('the person profile’s "All messages of <name>" sets the list search with that person; × clears it', () => {
    searchFrom({ key: 'u:sam', name: 'Sam Sales' })
    expect(listSearchNow()).toEqual({ q: '', kind: 'ALL', from: { key: 'u:sam', name: 'Sam Sales' } })
    setListSearch({ ...listSearchNow(), q: 'airbag' })
    expect(listSearchNow().q).toBe('airbag')
    clearListSearch()
    expect(listSearchNow()).toEqual(NO_SEARCH)
    const profile = readFileSync(new URL('../profile/containers.tsx', import.meta.url), 'utf8')
    expect(profile).toMatch(/searchFrom\(\{ key: faceKey, name: face\.name \?\? faceKey \}\)\s*nav\.openList\(\)/)
  })
  it('a hit’s jump is taken once, by the thread of that chat only', () => {
    askJump({ type: 'SalesOrder', id: 'o1', messageId: 'm9' })
    expect(takeJump({ type: 'SalesOrder', id: 'o2' })).toBeNull()
    expect(takeJump({ type: 'SalesOrder', id: 'o1' })).toBe('m9')
    expect(takeJump({ type: 'SalesOrder', id: 'o1' })).toBeNull()
  })
  it('both doors’ threads take the ask with the jump they already have (source pins); a hit opens the chat first', () => {
    const office = readFileSync(new URL('../../../areas/_shared/record-thread/DockedOfficeThread.tsx', import.meta.url), 'utf8')
    expect(office).toContain('useJumpAsk(key, feedReady, (messageId) => {') // and the box starts with that message’s reader
    const portal = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(portal).toContain("useJumpAsk({ type, id }, state === 'ready', jumpTo)")
    const containers = readFileSync(new URL('./containers.tsx', import.meta.url), 'utf8')
    // owr-s1-10b: read inside openHit itself (its two comment lines put the jump past the old 400-character window): the chat opens
    // first (or the reader goes back to it), then the jump to the hit's message is asked.
    const openHit = containers.slice(containers.indexOf('const openHit = (hit: SearchHit) => {'), containers.indexOf('const openChat = (row: ConversationRow)'))
    expect(openHit).toContain('else nav?.openChat({ type: hit.key.recordType, id: hit.key.recordId,')
    expect(openHit).toContain('const ask = { type: hit.key.recordType, id: hit.key.recordId, messageId: hit.message.id }')
    expect(openHit.indexOf('nav?.openChat(')).toBeLessThan(openHit.indexOf('askJump(ask)'))
  })
})

describe('the search, drawn (SCR-006-search)', () => {
  it('the list bar: ONE search that says what it finds, the kinds (All pressed), "From anybody"; no clear button before anything is typed', () => {
    const page = draw('list-bar')
    // The field is narrow: a hint that fits stands in it, the whole sentence is its name and its hover words.
    expect(page).toContain('placeholder="Search the chats" aria-label="Search a chat, a word, a file, a person"')
    // At rest the list has one row of filters, its own: the kinds and the person stand there once somebody looks for something.
    expect(textOf(page)).not.toContain('@ You')
    const looking = draw('list-words')
    expect(looking).toMatch(/aria-pressed="true"[^>]*>[\s\S]{0,800}All/)
    expect(textOf(looking)).toContain('@ You')
    expect(looking).toContain('aria-label="From which person"')
    expect(textOf(looking)).toContain('From anybody')
    expect(page).not.toContain('aria-label="Clear the search"')
    expect(draw('list-bar', 'it')).toContain('placeholder="Cercate nelle chat"')
  })
  it('r24 — "airbag": Chats · 1, then Messages · 6; the words marked; every hit kind; a locked file by its words; "The factory"', () => {
    const page = draw('list-words')
    const words = textOf(page)
    expect(words).toContain('Chats · 1')
    expect(words).toContain('Messages · 6')
    expect(page).toContain('<mark>airbag</mark>')
    expect(page).toContain('aria-label="Clear the search"')
    expect(words).toContain('Voice message')
    expect(words).toContain('A locked file')
    expect(words).not.toContain('Price list.xlsx')
    expect(words).toContain('The factory:')
    expect(words).toContain('You:')
    expect(page).toContain('fw-cps-tag is-pdf')
    expect(words).toContain('Race suits 2027')
  })
  it('a name typed finds the person first; a press shows everything they wrote; never while a person is picked already', () => {
    const people = [{ key: 'u:1', name: 'Bianca Brand' }, { key: 'u:2', name: 'Bruno Brand' }, { key: 'factory:1', name: 'The factory' }]
    expect(peopleNamed(people, 'bi')).toEqual([people[0]])
    expect(peopleNamed(people, 'brand')).toEqual([people[0], people[1]])
    expect(peopleNamed(people, 'b')).toEqual([])
    const listed = designScreen.cases.find((item) => item.id === 'list-words')!.model as ChatSearchModel
    const typed = { ...listed, criteria: { q: 'bianca', kind: 'ALL' as const, from: null }, fromOptions: people }
    const html = render(createElement(ChatSearchView, { model: typed }))
    expect(textOf(html)).toMatch(/People · 1 Bianca Brand Everything this person wrote/)
    expect(textOf(render(createElement(ChatSearchView, { model: { ...typed, criteria: { ...typed.criteria, from: people[0]! } } })))).not.toContain('Everything this person wrote')
    expect(textOf(render(createElement(ChatSearchView, { model: { ...typed, inChat: true } })))).not.toContain('Everything this person wrote')
  })
  it('r25 — "@ You" pressed', () => {
    expect(draw('list-mentions')).toMatch(/aria-pressed="true"[^>]*>[\s\S]{0,800}@ You/)
    // owr-s1-11 (look r3 r24 r25; chat.js:13 KIND_F 'user'): the person icon before "@ You" — never a second @ ("@ @ You").
    expect(draw('list-mentions')).toMatch(/lucide-user[^>]*>[\s\S]{0,300}<span>@ You<\/span>/)
    expect(draw('list-mentions')).not.toContain('lucide-at-sign')
  })
  it('one chat — the chat’s placeholder, "Found · n", the author as the title', () => {
    const page = draw('chat-files')
    expect(page).toContain('placeholder="Search in this chat"')
    expect(textOf(page)).toContain('Found · 1')
    expect(textOf(page)).not.toContain('Chats ·')
    expect(textOf(page)).toContain('Sam Sales')
    expect(draw('chat-words')).toContain('fw-cpp-face is-40')
  })
  it('nothing found; one letter (no search: the hint); reading; the error with Try again; the cap line and Show more', () => {
    expect(text('list-none')).toContain('Nothing found. Try another word, person or kind.')
    expect(text('list-none', 'it')).toContain('Nessun risultato. Provate un\'altra parola, persona o tipo.')
    expect(text('list-short')).toContain('Type two letters or more, or pick a kind or a person.')
    expect(draw('list-reading')).toContain('role="status"')
    expect(text('list-error')).toContain('The search could not be done. Try again')
    expect(text('list-capped')).toContain('Searched your 500 newest chats.')
    expect(text('list-capped')).toContain('Show more')
    expect(text('list-capped', 'it')).toContain('Cercato nelle vostre 500 chat più recenti.')
  })
  it('the floor door: no "@ You", bigger targets', () => {
    const page = draw('floor')
    expect(textOf(page)).not.toContain('@ You')
    expect(page).toContain('class="fw-cps is-floor"')
  })
})

describe('the slots (server render)', () => {
  const nav: ChatNav = { view: { kind: 'list' }, door: 'portal', openChat: () => {}, openInfo: () => {}, openPerson: () => {}, openFind: () => {}, openList: () => {}, back: () => {}, close: () => {}, refresh: () => {}, newGroup: false, setNewGroup: () => {} }
  const api = {} as ChatPanelApi
  it('the list search draws its bar; one chat’s search without a chat draws nothing', () => {
    const html = render(createElement(ChatNavContext.Provider, { value: nav }, createElement(ChatSearch, { door: 'portal', api, inChat: false })))
    expect(html).toContain('aria-label="Search a chat, a word, a file, a person"')
    expect(render(createElement(ChatSearch, { door: 'portal', api, inChat: true }))).toBe('')
  })
  it('the row’s "@": amber, titled, only when mentioned', () => {
    const row = { key: { recordType: 'SalesOrder' as const, recordId: 'o1' }, threadId: null, kind: 'ORDER' as const, title: hitOf('TEXT').title, picture: hitOf('TEXT').picture, life: null, memberCount: null, last: null, unread: 1 }
    const html = render(createElement(MentionBadge, { door: 'portal', api, row: { ...row, mentioned: true } }))
    expect(html).toContain('class="fw-cps-atb"')
    expect(html).toContain('title="You are mentioned"')
    expect(render(createElement(MentionBadge, { door: 'portal', api, row: { ...row, mentioned: false } }))).toBe('')
    expect(render(createElement(MentionBadge, { door: 'portal', api, row: { ...row, mentioned: true } }), 'it')).toContain('Siete menzionati')
  })
  it('every word in en and it', () => {
    const en = Object.keys(CATALOGUE.en['chat-search'] ?? {}).sort()
    expect(en.length).toBeGreaterThan(30)
    expect(Object.keys(CATALOGUE.it['chat-search'] ?? {}).sort()).toEqual(en)
  })
})

for (const locale of LOCALES) {
  describe(`SCR-006-search gallery · ${locale}`, () => {
    for (const item of designScreen.cases) {
      it(`${item.id}: no key on screen, nothing of Brand Alpha`, () => {
        const page = draw(item.id, locale)
        expect(leftKeys(page, KEYS)).toEqual([])
        expect(scanText(textOf(page), BRAND_ALPHA)).toEqual([])
      })
    }
  })
}

// ---- owr-s1-14 (look r3 r4 r14 r24 r25 cv-C5; prototype chat.js:92 `<select class="sel fkfrom">`, v2.css:693 `.fkfrom`) ----------------
describe('owr-s1-14 — "From anybody" is the design\'s SELECT, not a chip', () => {
  it('a native select (the DS Select) with the select\'s room, regular words and the solid arrow in the text colour', () => {
    expect(readFileSync(new URL('./view/ChatSearch.tsx', import.meta.url), 'utf8')).toContain("<Select size=\"xs\" aria-label={t('search.fromLabel')}")
    const css = readFileSync(new URL('./search.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-cps .fw-cps-from .nds-select select { block-size: 28px; min-block-size: 28px; border-radius: 14px; font-size: 12px; font-weight: var(--nds-font-weight-normal); color: var(--nds-text); padding-block: 0; padding-inline: 15px 40px; }')
    expect(css).toContain('.fw-cps .fw-cps-from .nds-select .chev { right: 6px; inline-size: 18px; block-size: 18px; stroke-width: 3; color: var(--nds-text); }')
    expect(css).toContain('.fw-cps-from { flex: none; max-inline-size: 150px; }')
  })
})
