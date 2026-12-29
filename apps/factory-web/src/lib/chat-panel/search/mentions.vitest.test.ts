import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { portalRefusal } from '../../../areas/_shared/record-thread/state'
import { mentionRefusalKey } from '../../../portal/shell/thread-model'
import { ApiError } from '../../api/errors'
import { CATALOGUE } from '../../i18n/messages'
import { insertMention, MAX_MENTIONS, withoutMention, type MentionPerson } from '../../record-thread/helpers/model'
import { chatMentionsFor, chatMentionsIn, MentionInput } from '../../record-thread/helpers/view/MentionInput'
import { ComposerTopContext } from '../../record-thread/composer/view/ComposerRow'
import { render, textOf } from '../../record-thread/parts/testing'
import { scanText } from '../../testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../testing/two-brands'
import type { ChatPanelApi, ChatPeople } from '../index'
import type { ChatKey, Face } from '../model'
import { DEMO_PEOPLE, HIDDEN } from '../profile/fixtures'
import { chatMentionsOf, MentionBadge, MentionPicker } from './containers'
import { mentionChipsOf, mentionFacesOf, mentionPeopleOf, type MentionFace } from './mentions'
import { MentionAtButton, MentionChips, MentionNote } from './view/MentionPicker'

/**
 * owr-s1-7b step 7.2 — @ MENTIONS in a message the customer reads (S1-contract § 4 "Mentions"; prototype chat.js:132-138; walk 29): only the
 * chat's `mentionable` people (never the writer, never a hidden face); the lock note's link only with `may.addPeople`; ids dropped when
 * their @name leaves the text; at most 20; the refusal's words in both doors; the row's badge; the box's list (rt/ MentionInput's third
 * mode) drawn with the panel's parts; the send bodies and the hosts (source pins). Written, not run (Owner rule).
 */

const ORDER: ChatKey = { recordType: 'SalesOrder', recordId: '0190f0e2-6060-7000-8000-000000000200' }
const row = (face: Face, more: Partial<MentionFace> = {}): MentionFace => ({ ...face, madeIt: false, mentionable: !face.hidden, mayTakeOut: false, ...more })
const peopleRead = (people: readonly MentionFace[], addPeople = true): ChatPeople => ({ kind: 'ORDER', people: [...people], everybody: false, may: { addPeople } })
const SAM = row(DEMO_PEOPLE.sam)
const BIANCA = row(DEMO_PEOPLE.bianca)
const DARIO = row(DEMO_PEOPLE.dario)
const ME = row({ ...DEMO_PEOPLE.otto, you: true }, { mentionable: false })
const READ = peopleRead([SAM, BIANCA, DARIO, ME, row(HIDDEN), row(DEMO_PEOPLE.fiona, { mentionable: false })])
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('who the @ offers (THE people read of the chat)', () => {
  it('only `mentionable` faces — never the writer, never a hidden face ("The factory"), never a face without an id or a name', () => {
    expect(mentionFacesOf(READ.people).map((face) => face.name)).toEqual(['Sam Sales', 'Bianca Brand', 'Dario Designer'])
    expect(mentionFacesOf([row(HIDDEN, { mentionable: true })])).toEqual([])
    expect(mentionFacesOf([row({ ...DEMO_PEOPLE.sam, you: true }, { mentionable: true })])).toEqual([])
    expect(mentionFacesOf([row({ ...DEMO_PEOPLE.sam, userId: null }, { mentionable: true })])).toEqual([])
    expect(mentionFacesOf([row({ ...DEMO_PEOPLE.sam, name: '  ' }, { mentionable: true })])).toEqual([])
  })
  // owr-s1-31 (the full list's row 3; prototype app.js:108): the @ writes the first name ("@Bianca") when nobody else in the chat has it.
  it('the box knows each by the user id the server checks, the whole name, and the first name written after "@" (unique in the chat)', () => {
    expect(mentionPeopleOf(mentionFacesOf(READ.people))).toEqual([
      { id: DEMO_PEOPLE.sam.userId, name: 'Sam Sales', word: 'Sam' },
      { id: DEMO_PEOPLE.bianca.userId, name: 'Bianca Brand', word: 'Bianca' },
      { id: DEMO_PEOPLE.dario.userId, name: 'Dario Designer', word: 'Dario' },
    ])
  })
  it('the ChatMentions of a read: its chat, its people, "Add the person first." only with may.addPeople', () => {
    const value = chatMentionsOf({ door: 'portal', chat: ORDER, answer: READ, locale: 'en' })
    expect(value.chat).toEqual(ORDER)
    expect(value.people.map((person) => person.name)).toEqual(['Sam Sales', 'Bianca Brand', 'Dario Designer'])
    expect(value.listLabel).toBe('Mention a person of this chat')
    expect(textOf(render(value.foot))).toContain('Add the person first.')
    const held = chatMentionsOf({ door: 'portal', chat: ORDER, answer: peopleRead([SAM], false), locale: 'en' })
    expect(textOf(render(held.foot))).toContain('Not in the list? A person who manages the chat adds them first.')
    expect(render(held.foot)).not.toContain('<button')
    expect(chatMentionsOf({ door: 'portal', chat: ORDER, answer: READ, locale: 'it' }).listLabel).toBe('Menzionate una persona di questa chat')
    expect(chatMentionsOf({ door: 'office', chat: ORDER, answer: READ, locale: 'it' }).listLabel).toBe('Menziona una persona di questa chat')
  })
  it('a box uses the chat’s @ only for THAT chat (a record page’s other pick keeps today’s box)', () => {
    const value = chatMentionsOf({ door: 'office', chat: ORDER, answer: READ, locale: 'en' })
    expect(chatMentionsFor(value, { type: 'SalesOrder', id: ORDER.recordId })).toBe(value)
    expect(chatMentionsFor(value, { type: 'Party', id: ORDER.recordId })).toBeNull()
    expect(chatMentionsFor(value, { type: 'SalesOrder', id: 'another' })).toBeNull()
    expect(chatMentionsFor(value, { type: 'SalesOrder', id: undefined })).toBeNull()
    expect(chatMentionsFor(null, { type: 'SalesOrder', id: ORDER.recordId })).toBeNull()
  })
})

describe('what a send carries: the ids still written in the text, at most 20', () => {
  const value = chatMentionsOf({ door: 'portal', chat: ORDER, answer: READ, locale: 'en' })
  it('whole names after "@", in the order written; an @name taken out of the text drops its id', () => {
    const text = 'Hi @Bianca Brand, please ask @Sam Sales about the sizes.'
    expect(chatMentionsIn(text, value).map((person) => person.name)).toEqual(['Bianca Brand', 'Sam Sales'])
    const fewer = withoutMention(text, 'Bianca Brand')
    expect(fewer).toBe('Hi , please ask @Sam Sales about the sizes.')
    expect(chatMentionsIn(fewer, value).map((person) => person.id)).toEqual([DEMO_PEOPLE.sam.userId])
    expect(chatMentionsIn('mail sam@example.com', value)).toEqual([])
    expect(chatMentionsIn('@Fiona Finance, @Otto Owner', value)).toEqual([]) // not mentionable, the writer
  })
  it('at most 20 people (the server’s MAX_MENTIONS)', () => {
    const many = peopleRead(Array.from({ length: 22 }, (_, n) => row({ ...DEMO_PEOPLE.sam, key: `u:p${n}`, userId: `p${n}`, name: `Person N${String.fromCharCode(65 + n)}` })))
    const crowd = chatMentionsOf({ door: 'office', chat: ORDER, answer: many, locale: 'en' })
    const text = crowd.people.map((person) => `@${person.name}`).join(' ')
    expect(chatMentionsIn(text, crowd)).toHaveLength(MAX_MENTIONS)
  })
})

describe('the box (rt/ MentionInput, mode `chat`): the same list for "@" typed and the @ button', () => {
  const value = chatMentionsOf({ door: 'portal', chat: ORDER, answer: READ, locale: 'en' })
  const box = (text: string, chat = value, mode: 'chat' | 'reply' = 'chat', locale: 'en' | 'it' = 'en') =>
    render(createElement(MentionInput, { value: text, onChange: () => undefined, people: [], mode, chat, label: 'Your message' }), locale)
  it('"@" opens the list over the box: the chat’s people (face, name, what they do), then the lock note', () => {
    const html = box('Hi @')
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('class="fw-rtm-list is-chat"')
    expect(html).toContain('role="listbox" aria-label="Mention a person of this chat"')
    const words = textOf(html)
    for (const name of ['Sam Sales', 'Bianca Brand', 'Dario Designer']) expect(words).toContain(name)
    expect(words).toContain(`Buyer · ${BRAND_BETA.tradeName}`)
    expect(words).not.toContain('Fiona Finance')
    expect(words).not.toContain('Otto Owner')
    expect(words).not.toContain('The factory')
    expect(words).toContain('You mention the people of this chat. Not in the list? Add the person first.')
    expect(html).toContain('fw-cpp-face is-26')
  })
  it('the typed word narrows the list; a name already written is not offered again', () => {
    const words = textOf(box('@Bianca Brand and @Da'))
    expect(words).toContain('Dario Designer')
    expect(words).not.toContain('Sam Sales')
  })
  it('a chat with nobody else: "Nobody else is in this chat yet." and the note', () => {
    const alone = chatMentionsOf({ door: 'portal', chat: ORDER, answer: peopleRead([ME]), locale: 'en' })
    const words = textOf(box('@', alone))
    expect(words).toContain('Nobody else is in this chat yet.')
    expect(words).toContain('Not in the list? Add the person first.')
  })
  it('no "@" at the caret, or a mail (mode reply): no list', () => {
    expect(box('Hello')).not.toContain('fw-rtm-list')
    expect(box('Hi @', value, 'reply')).not.toContain('fw-rtm-list')
  })
  it('Italian: the portal’s "voi"', () => {
    const words = textOf(box('@', value, 'chat', 'it'))
    expect(words).toContain('Menzionate le persone di questa chat.')
    expect(words).toContain('Non è nella lista? Aggiungete prima la persona.')
  })
  it('the keys stay the box’s: ↑ ↓ move, Enter / Tab pick, Esc closes the list only; the button opens or closes it (source pins)', () => {
    const input = source('../../record-thread/helpers/view/MentionInput.tsx')
    expect(input).toContain("if (suggestions.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp'))")
    // owr-s1-11 (look r27): Esc also closes the list the @ button opened (it types no "@").
    expect(input).toContain("if (event.key === 'Escape' && (at || byButton))")
    expect(input).toContain('closeMention: () => {')
    expect(input).toContain('mentionSuggestions(at.query, candidates, chosen, inChat ? Number.POSITIVE_INFINITY : SUGGESTIONS_MAX)')
    expect(input).toContain('(!inChat || chosen.length < MAX_MENTIONS)')
  })
})

// owr-s1-11 (look r27; prototype app.js:107-108 `chatAt` / `chatAtPick`, chat.js:133-139 `.cd-at` in `.cd-comp`): the @ button opens the
// list and types nothing (the box keeps "Write a message", the mic stays); a pick writes "@Whole Name " at the caret; the list is a card
// in the composer's own place above its bar and row, the composer's whole width.
describe('the @ button and the list’s place (owr-s1-11)', () => {
  it('a pick writes "@Whole Name " where the button opened the list, a space before it when the word before has none', () => {
    expect(insertMention('', 0, { name: 'Sam Sales' })).toEqual({ text: '@Sam Sales ', caret: 11 })
    expect(insertMention('Hello', 5, { name: 'Sam Sales' })).toEqual({ text: 'Hello @Sam Sales ', caret: 17 })
    expect(insertMention('Hello  there', 6, { name: 'Sam Sales' })).toEqual({ text: 'Hello @Sam Sales there', caret: 17 })
  })
  it('the chat’s startMention opens the list at the caret and types no "@"; typing closes it; Esc closes it (source pins)', () => {
    const input = source('../../record-thread/helpers/view/MentionInput.tsx')
    const start = input.slice(input.indexOf('startMention: () => {'), input.indexOf('closeMention: () => {'))
    expect(start).toContain('if (inChat) {')
    expect(start.slice(start.indexOf('if (inChat) {'), start.indexOf('return\n'))).not.toContain('onChange(')
    expect(input).toContain('useEffect(() => setOpened(null), [value])')
    expect(input).toContain("mentionSuggestions('', candidates, chosen, Number.POSITIVE_INFINITY)")
    expect(input).toContain('return slot ? createPortal(list, slot) : list')
  })
  it('drawn in the composer’s slot: the same list (no slot element in a static render: over the box, as before)', () => {
    const value = chatMentionsOf({ door: 'portal', chat: ORDER, answer: READ, locale: 'en' })
    const html = render(createElement(ComposerTopContext.Provider, { value: null }, createElement(MentionInput, { value: '@', onChange: () => undefined, people: [], mode: 'chat', chat: value, label: 'Your message' })))
    expect(html).toContain('class="fw-rtm-list is-chat"')
    const row = source('../../record-thread/composer/view/ComposerRow.tsx')
    expect(row.indexOf('<div ref={setAtSlot} className="fw-rt-cx-atslot" />')).toBeLessThan(row.indexOf('{bar}'))
    const css = source('../../record-thread/helpers/helpers.css')
    expect(css).toContain('.fw-rt-cx-atslot > .fw-rtm-list.is-chat { position: static; display: grid; gap: 2px; max-height: 220px; padding: 6px; border-radius: 12px;')
    expect(css).toContain('.fw-rtm-option.is-chat:hover, .fw-rtm-option.is-chat.is-active { background: var(--nds-surface-hover); outline: none; }')
    expect(source('../../record-thread/composer/composer.css')).toMatch(/\.fw-rt-cx-atslot:empty \{\s*display: none;\s*\}/)
  })
  it('one line per person: the name, then what the person does (search.css)', () => {
    const css = source('./search.css')
    expect(css).toContain('.fw-cps-atwho { display: flex; align-items: baseline; gap: 9px;')
    expect(css).toContain('.fw-cps-atname { flex: 0 1 auto; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--nds-font-weight-semibold);')
    // On a phone there is no hover: what finds no room goes on below.
    expect(css).toMatch(/@media \(max-width: 719px\) \{\s*\.fw-cps-atwho \{ flex-wrap: wrap;/)
  })
})

describe('the parts: the round @, the lock note, the chips', () => {
  it('the @ button: round 40, bold "@", its name per door, pressed while the list is open or a person is named', () => {
    const off = render(createElement(MentionAtButton, { door: 'office', pressed: false, onPress: () => undefined }))
    expect(off).toContain('fw-rt-roundbtn fw-cps-atbtn')
    expect(off).toContain('aria-pressed="false"')
    expect(off).toContain('aria-label="Mention a person of this chat"')
    expect(render(createElement(MentionAtButton, { door: 'portal', pressed: true, onPress: () => undefined }), 'it')).toContain('aria-pressed="true"')
    expect(render(createElement(MentionAtButton, { door: 'portal', pressed: true, onPress: () => undefined }), 'it')).toContain('aria-label="Menzionate una persona di questa chat"')
  })
  it('the lock note: the link only for a reader who may add people', () => {
    const link = render(createElement(MentionNote, { door: 'office', onAddFirst: () => undefined }))
    expect(link).toContain('lucide-lock')
    expect(link).toMatch(/<button type="button" class="fw-cps-atlink">Add the person first\.<\/button>/)
    const none = render(createElement(MentionNote, { door: 'office', onAddFirst: null }))
    expect(none).not.toContain('<button')
    expect(textOf(none)).toContain('Not in the list? A person who manages the chat adds them first.')
    expect(textOf(render(createElement(MentionNote, { door: 'office', onAddFirst: () => undefined }), 'it'))).toContain('Menzioni le persone di questa chat. Non è nella lista? Aggiungi prima la persona.')
  })
  it('"You mention:" — face 18 · "@First" · × "Do not mention <First>"; a person no longer in the read is left out', () => {
    const named: MentionPerson[] = [
      { id: DEMO_PEOPLE.bianca.userId ?? '', name: 'Bianca Brand' },
      { id: 'gone', name: 'Gone Person' },
    ]
    const chips = mentionChipsOf(named, mentionFacesOf(READ.people))
    expect(chips.map((chip) => chip.person.name)).toEqual(['Bianca Brand'])
    const html = render(createElement(MentionChips, { door: 'portal', people: chips, onDrop: () => undefined }))
    expect(textOf(html)).toMatch(/^You mention: BB @Bianca$/)
    expect(html).toContain('fw-cpp-face is-18')
    expect(html).toContain('aria-label="Do not mention Bianca"')
    expect(render(createElement(MentionChips, { door: 'portal', people: chips, onDrop: () => undefined }), 'it')).toContain('aria-label="Non menzionate Bianca"')
    expect(render(createElement(MentionChips, { door: 'office', people: chips, onDrop: () => undefined }), 'it')).toContain('aria-label="Non menzionare Bianca"')
    expect(render(createElement(MentionChips, { door: 'office', people: [], onDrop: () => undefined }))).toBe('')
  })
  it('nothing of the other brand on any part', () => {
    const value = chatMentionsOf({ door: 'portal', chat: ORDER, answer: READ, locale: 'en' })
    const all = render(createElement(MentionInput, { value: '@', onChange: () => undefined, people: [], mode: 'chat', chat: value, label: 'Your message' }))
    expect(scanText(textOf(all), BRAND_ALPHA)).toEqual([])
  })
})

describe('the refusal (400 MENTION_NOT_IN_CHAT: nothing written) and the badge', () => {
  const refused = new ApiError('invalid', 400, 'refused', 'refused', undefined, [{ path: 'refusal/MENTION_NOT_IN_CHAT', message: 'x' }, { path: 'body/mentions/0', message: 'x' }])
  it('the office: the text back in the box, the words of record-thread notice.portal.MENTION_NOT_IN_CHAT', () => {
    expect(portalRefusal(refused)).toBe('notice.portal.MENTION_NOT_IN_CHAT')
    expect(CATALOGUE.en['record-thread']!['notice.portal.MENTION_NOT_IN_CHAT']).toContain('Not in the list? Add the person first.')
    expect(CATALOGUE.it['record-thread']!['notice.portal.MENTION_NOT_IN_CHAT']).toContain('Non è nella lista? Aggiungi prima la persona.')
  })
  it('the portal: the text stays, the words of portal thread.mention.notInChat (dotted or slashed paths)', () => {
    expect(mentionRefusalKey(['refusal/MENTION_NOT_IN_CHAT'])).toBe('thread.mention.notInChat')
    expect(mentionRefusalKey(['refusal.MENTION_NOT_IN_CHAT'])).toBe('thread.mention.notInChat')
    expect(mentionRefusalKey(['body'])).toBeNull()
    expect(CATALOGUE.en.portal!['thread.mention.notInChat']).toContain('Not in the list? Add the person first.')
    expect(CATALOGUE.it.portal!['thread.mention.notInChat']).toContain('Non è nella lista? Aggiungete prima la persona.')
    const thread = source('../../../portal/shell/thread/PortalThread.tsx')
    const block = thread.slice(thread.indexOf('const notInChat = mentionRefusalKey(paths)'), thread.indexOf('// ---- pt-w2 W2.3 (S.6)'))
    expect(block).toContain('setFailed(t(notInChat))')
    expect(block).not.toMatch(/setDraft|setReplyTo/)
  })
  it('the row’s amber @ when an unread message names the reader (the office’s words too)', () => {
    const api = {} as ChatPanelApi
    const base = { key: ORDER, threadId: null, kind: 'ORDER' as const, title: { ref: 'SO-2026-0142', customerSeq: null, subject: null, groupName: null, customerName: null, companyName: null }, picture: { kind: 'ORDER' as const, recordType: 'SalesOrder' as const, recordId: ORDER.recordId, fileId: null }, life: null, memberCount: null, last: null, unread: 1 }
    expect(render(createElement(MentionBadge, { door: 'office', api, row: { ...base, mentioned: true } }))).toContain('title="You are mentioned"')
    expect(render(createElement(MentionBadge, { door: 'office', api, row: { ...base, mentioned: true } }), 'it')).toContain('Sei menzionato')
    expect(render(createElement(MentionBadge, { door: 'office', api, row: { ...base, mentioned: false } }))).toBe('')
  })
  it('every @ word in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['chat-search']!
      for (const key of ['at.nobody', 'at.notListed', 'at.askManager', ...['office', 'portal'].flatMap((door) => ['badge', 'button', 'note', 'addFirst', 'youMention', 'drop'].map((one) => `at.${door}.${one}`))]) {
        expect(words[key], `${locale} ${key}`).toBeTruthy()
      }
    }
  })
})

describe('the send bodies and the hosts (source pins)', () => {
  it('the office: a message the customer reads carries the chat’s ids (POST …/replies `mentions`), only while the panel shows THIS chat', () => {
    const office = source('../../../areas/_shared/record-thread/use-record-thread.ts')
    expect(office).toContain('const chatMentions = chatMentionsFor(useChatMentions(), key)')
    expect(office).toContain('const named = chatMentions ? chatMentionsIn(now.draft.body, chatMentions) : []')
    expect(office).toContain('mentions: named.map((person) => person.id)')
    expect(office).toContain('recordId: host.record.id')
    const api = source('../../../areas/_shared/record-thread/api.ts')
    expect(api).toContain('...(input.mentions && input.mentions.length > 0 ? { mentions: [...input.mentions] } : {}),')
    // an office note keeps its own mentions (office readers), unchanged
    expect(office).toContain('mentions: mentionsIn(now.draft.body, context.people)')
  })
  it('the portal: POST …/messages `mentions` from the text, only for THIS chat', () => {
    const thread = source('../../../portal/shell/thread/PortalThread.tsx')
    expect(thread).toContain('const chatMentions = chatMentionsFor(useChatMentions(), { type, id })')
    expect(thread).toContain('const mentions = chatMentions ? chatMentionsIn(body, chatMentions).map((person) => person.id) : []')
    expect(thread).toContain('{ askFactoryDesigner: asking, replyToMessageId: replyTo, mentions, attachments }')
    expect(source('../../../portal/shell/api.ts')).toContain('...(options.mentions && options.mentions.length > 0 ? { mentions: [...options.mentions] } : {})')
  })
  it('the composers use the chat’s @ only inside the panel; the office only for a message the customer reads', () => {
    const composer = source('../../record-thread/composer/view/Composer.tsx')
    expect(composer).toContain("const chat = inPanel && draft.mode === 'portal' ? chatMentionsFor(hostChat, { type: context.recordType, id: context.recordId }) : null")
    expect(composer).toContain("const mentionMode = draft.mode === 'note' ? 'note' : chat ? 'chat' : 'reply'")
    const partner = source('../../record-thread/partner/view/PartnerComposer.tsx')
    expect(partner).toContain('const chat = inPanel ? hostChat : null')
    expect(partner).toContain('mode="chat"')
  })
  it('the hosts put MentionPicker around the panel with the shown chat and the re-read count; it reads THE people read', () => {
    const office = source('../../../areas/_shared/chat-panel/OfficeChatPanel.tsx')
    // PR-23 (#3345): the host is drawn for every person; only one with threads.read (`reads`) gets the shown chat's @.
    expect(office).toContain('const mentionChat = reads && core.isOpen && core.shown ? chatKeyOf(core.shown) : null')
    expect(office).toContain('<MentionPicker door="office" api={api} {...(mentionChat ? { chat: mentionChat } : {})} refresh={core.refreshSeq}>')
    const portal = source('../../../portal/shell/chat/PortalChatPanel.tsx')
    expect(portal).toContain('<MentionPicker door="portal" api={api} {...(mentionChat ? { chat: mentionChat } : {})} refresh={core.refreshSeq}>')
    const containers = source('./containers.tsx')
    expect(containers).toContain('.people(now, control.signal)')
    expect(containers).toContain('onPeopleChanged((changed) => (sameChat(changed, chatRef.current)')
    expect(containers).toContain('askChatInfo(chat, { add: true, opened: true })')
  })
  it('no chat (the list, a closed panel): the children only', () => {
    const html = render(createElement(MentionPicker, { door: 'portal', api: {} as never, children: createElement('p', null, 'the thread') }))
    expect(html).toBe('<p>the thread</p>')
  })
})
