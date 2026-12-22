import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { CATALOGUE, createTranslator } from '../../i18n/messages'
import { leftKeys, render, renderView, textOf } from '../../record-thread/parts/testing'
import { senderTone } from '../../record-thread/parts/tones'
import { scanText } from '../../testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../testing/two-brands'
import type { ChatInfoAnswer, ChatPanelApi } from '../index'
import { ChatNavContext, type ChatNav } from '../nav'
import { askChatInfo, groupVersionOf, onChatInfoAsk, onPeopleChanged, peopleChanged, rememberGroupVersion, takePendingAdd } from './bus'
import { ChatInfo, PersonProfile } from './containers'
import { DEMO_PEOPLE, designScreen, HIDDEN, officeFace, type ProfileCase } from './fixtures'
import {
  alsoReadsLine,
  candidatesOf,
  changeRefusalKey,
  doorKey,
  everybodyKey,
  faceLetters,
  faceName,
  faceSub,
  faceTone,
  fileTagOf,
  heroOf,
  infoTitleKey,
  lockedKey,
  mediaFileOf,
  peopleByCustomerHref,
  peopleHeadKey,
  personShows,
  pickOnlyKey,
  refusalOf,
  rowEnd,
  sideFlag,
  generalLetter,
} from './model'
import { HeroPicture } from './view/FaceTile'

/**
 * owr-s1-6 steps 6.2 + 6.3 — the CHAT INFO and a PERSON's profile (prototype chat.js:146-181; walks 18, 22, 23; look rows r16–r23): the
 * info per kind; every button only with its `may`; the side flags per door; × only with `mayTakeOut`; "made it"; the General note (C4);
 * the tabs and their counts; the empty states; a hidden face shows no name, no chats, no "All messages" (C1); "(you)"; the plural words;
 * every gallery case in en and it with no key on screen and nothing of the other brand. Walls (the server keeps them; the screen never
 * shows more): a factory person not given to the brand is "The factory"; a priced file is named by its lock words, never its name.
 */

const KEYS = ['info', 'person', 'faces', 'groups', 'general', 'order', 'group', 'row', 'life']
type Locale = (typeof LOCALES)[number]
const draw = (model: ProfileCase, locale: Locale = 'en') => renderView(designScreen.view as ComponentType<{ model: ProfileCase }>, model, locale)
const caseOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model
const html = (id: string, locale: Locale = 'en') => draw(caseOf(id), locale)
const text = (id: string, locale: Locale = 'en') => textOf(html(id, locale))
const words = (locale: Locale) => ({ t: createTranslator(locale, CATALOGUE[locale]['chat-panel'] ?? {}), life: createTranslator(locale, CATALOGUE[locale]['order-life'] ?? {}) })

describe('the face: one person, one colour (the bubble’s)', () => {
  it('a named face takes senderTone("USER:" + id) — the same as the bubble — never Face.tone', () => {
    expect(faceTone(DEMO_PEOPLE.sam)).toBe(senderTone(`USER:${DEMO_PEOPLE.sam.userId}`))
    expect(faceTone({ ...DEMO_PEOPLE.sam, tone: 'red' } as typeof DEMO_PEOPLE.sam)).toBe(faceTone(DEMO_PEOPLE.sam))
  })
  it('a hidden face ("The factory") is slate with the letter F; its name is the word, never an id', () => {
    expect(faceTone(HIDDEN)).toBe('slate')
    expect(faceLetters(HIDDEN)).toBe('F')
    expect(faceName(HIDDEN, 'The factory')).toBe('The factory')
    expect(faceName({ name: null, hidden: false }, 'The factory')).toBe('The factory')
    expect(faceLetters({ letters: 'bb', hidden: false })).toBe('BB')
  })
  it('owr-s1-11 (look r3 r5 cv-C4 b; chat.js:26): General’s picture is ONE letter — in the list, the head and the info', () => {
    expect(generalLetter('SA')).toBe('S')
    expect(generalLetter(' sr')).toBe('S')
    expect(generalLetter('')).toBe('')
    expect(render(createElement(HeroPicture, { picture: { kind: 'GENERAL', letters: 'SA' } }))).toMatch(/aria-hidden="true">S<\/span>$/)
  })
  it('the sub line: role · company; the office’s own people say "Factory office"; a hidden face its factory only', () => {
    expect(faceSub(DEMO_PEOPLE.bianca, 'portal', 'en', 'Factory office')).toBe(`Buyer · ${BRAND_BETA.tradeName}`)
    expect(faceSub(officeFace(DEMO_PEOPLE.sam), 'office', 'en', 'Factory office')).toBe('Sales · Factory office')
    expect(faceSub(DEMO_PEOPLE.sam, 'portal', 'it', 'x')).toContain('Vendite · ')
    expect(faceSub(HIDDEN, 'portal', 'en', 'x')).toBe(HIDDEN.company)
  })
  it('the side flag per door: "Your team" (portal) / "Customer" (office) emerald; "Factory" blue', () => {
    expect(sideFlag(DEMO_PEOPLE.bianca, 'portal')).toEqual({ key: 'info.side.team', tone: 'emerald' })
    expect(sideFlag(DEMO_PEOPLE.bianca, 'office')).toEqual({ key: 'info.side.customer', tone: 'emerald' })
    expect(sideFlag(DEMO_PEOPLE.sam, 'portal')).toEqual({ key: 'info.side.factory', tone: 'blue' })
    expect(sideFlag(DEMO_PEOPLE.sam, 'office')).toEqual({ key: 'info.side.factory', tone: 'blue' })
  })
  it('a row ends with "made it" (the maker), else × only with mayTakeOut, else nothing', () => {
    expect(rowEnd({ madeIt: true, mayTakeOut: true })).toBe('madeIt')
    expect(rowEnd({ madeIt: false, mayTakeOut: true })).toBe('takeOut')
    expect(rowEnd({ madeIt: false, mayTakeOut: false })).toBeNull()
  })
  it('the add box offers the pick list minus the members, never the reader, never a hidden face', () => {
    const offered = candidatesOf([DEMO_PEOPLE.dario, DEMO_PEOPLE.fiona, HIDDEN, { ...DEMO_PEOPLE.rico, you: true }], [DEMO_PEOPLE.dario])
    expect(offered.map((face) => face.name)).toEqual(['Fiona Finance'])
  })
})

describe('the info, pure', () => {
  it('the head word per kind; the people head per kind; the notes per door', () => {
    expect(infoTitleKey('ORDER')).toBe('info.order')
    expect(infoTitleKey('GROUP')).toBe('info.group')
    expect(infoTitleKey('GENERAL')).toBe('info.chat')
    expect(peopleHeadKey('ORDER')).toBe('info.peopleOrder')
    expect(peopleHeadKey('GROUP')).toBe('info.people')
    expect(everybodyKey('portal')).toBe('info.everyPortal')
    expect(everybodyKey('office')).toBe('info.everyOffice')
    expect(pickOnlyKey('portal')).toBe('info.pickOnlyPortal')
    expect(doorKey('portal', 'info', 'add')).toBe('info.portal.add')
    expect(doorKey('floor', 'info', 'add')).toBe('info.office.add')
  })
  it('"Also reads it": by what people do, never a name; the customer reads of the factory only that it reads', () => {
    const info = (caseOf('group-office-owner') as Extract<ProfileCase, { kind: 'info' }>).model.info as ChatInfoAnswer
    const alsoReads = { office: [{ en: 'Owner', it: 'Titolare' }, { en: 'Sales', it: 'Vendite' }], officeReads: true, customer: [{ en: 'Buyer', it: 'Acquisti' }] }
    const party = { id: 'p', name: BRAND_BETA.tradeName }
    const t = (locale: 'en' | 'it') => createTranslator(locale, CATALOGUE[locale]['chat-profile'] ?? {})
    expect(alsoReadsLine({ ...info, party, alsoReads }, 'office', 'en', t('en'))).toBe(`Also reads it: Owner, Sales. At ${BRAND_BETA.tradeName}: Buyer.`)
    expect(alsoReadsLine({ ...info, party, alsoReads }, 'office', 'it', t('it'))).toBe(`La legge anche: Titolare, Vendite. Di ${BRAND_BETA.tradeName}: Acquisti.`)
    expect(alsoReadsLine({ ...info, party: null, alsoReads: { ...alsoReads, office: [] } }, 'portal', 'en', t('en'))).toBe('The factory reads it too. Also in your team: Buyer.')
    expect(alsoReadsLine({ ...info, alsoReads: { office: [], officeReads: false, customer: [] } }, 'portal', 'en', t('en'))).toBeNull()
    expect(alsoReadsLine({ ...info, alsoReads: undefined }, 'office', 'en', t('en'))).toBeNull() // an older server
  })
  it('the hero says what the chat head says (web A’s titleOf / subOf)', () => {
    const portalOrder = caseOf('order-portal-add') as Extract<ProfileCase, { kind: 'info' }>
    const hero = heroOf(portalOrder.model.info as ChatInfoAnswer, 'portal', 4, words('en'))
    expect(hero.title).toBe('Race suits 2027')
    expect(hero.sub).toBe('Your order 14 · Confirmed')
    const officeOrder = caseOf('order-office-add') as Extract<ProfileCase, { kind: 'info' }>
    const office = heroOf(officeOrder.model.info as ChatInfoAnswer, 'office', 4, words('en'))
    expect(office.title).toBe('Race suits 2027')
    expect(office.sub).toBe(`${BRAND_BETA.numbers.order} · ${BRAND_BETA.tradeName} · Confirmed`)
    const group = caseOf('group-office-owner') as Extract<ProfileCase, { kind: 'info' }>
    expect(heroOf(group.model.info as ChatInfoAnswer, 'office', 4, words('en')).sub).toContain('4 people')
    expect(heroOf(group.model.info as ChatInfoAnswer, 'office', 4, words('en')).sub).toContain(BRAND_BETA.tradeName)
    const general = caseOf('general-portal') as Extract<ProfileCase, { kind: 'info' }>
    expect(heroOf(general.model.info as ChatInfoAnswer, 'portal', null, words('en')).sub).toBe('Anything that is not one order')
  })
  it('a file: its tag, a locked one named by its lock words only (the price grain)', () => {
    expect(fileTagOf({ originalName: 'Leather-samples-2027.pdf', locked: null })).toBe('PDF')
    expect(fileTagOf({ originalName: 'Sizes.xlsx', locked: null })).toBe('XLSX')
    expect(fileTagOf({ originalName: 'Price list.xlsx', locked: 'PRICED' })).toBe('')
    expect(lockedKey({ locked: 'PRICED' })).toBe('lockedPriced')
    expect(lockedKey({ locked: 'MEASUREMENTS' })).toBe('lockedSheet')
    expect(mediaFileOf({ id: 'f', originalName: 'a.pdf', contentType: 'application/pdf', locked: 'PRICED' })).toEqual({ id: 'f', originalName: 'a.pdf', contentType: 'application/pdf', locked: 'PRICED' })
    expect(mediaFileOf({ id: 'f' })).toEqual({ id: 'f', originalName: '', contentType: '', locked: null })
  })
  it('refusals: the code at refusal/<CODE>, a 404 = NOT_FOUND ("Chat not found."), a 409 = STALE; each has its words', () => {
    expect(refusalOf({ kind: 'conflict', status: 409, issues: [{ path: 'refusal/MAKER_STAYS', message: 'x' }] })).toBe('MAKER_STAYS')
    expect(refusalOf({ kind: 'invalid', status: 400, issues: [{ path: ['refusal', 'GROUP_NAME'] }] })).toBe('GROUP_NAME')
    expect(refusalOf({ kind: 'not_found', status: 404, issues: [] })).toBe('NOT_FOUND')
    expect(refusalOf({ kind: 'conflict', status: 409, issues: [] })).toBe('STALE')
    expect(refusalOf(new Error('x'))).toBeNull()
    for (const code of ['MAKER_STAYS', 'NOT_IN_PICK_LIST', 'GENERAL_HAS_EVERYBODY', 'GROUP_DELETED', 'NOT_YOUR_GROUP', 'GROUP_NAME', 'GROUP_PHOTO', 'STALE', 'NOT_FOUND', null]) {
      for (const locale of LOCALES) expect(CATALOGUE[locale]['chat-profile']![changeRefusalKey(code)], `${locale} ${code}`).toBeTruthy()
    }
    expect(CATALOGUE.en['chat-profile']!['info.notFound']).toBe('Chat not found.')
  })
  it('People by customer: only the office owner (roles.assign) gets the link', () => {
    expect(peopleByCustomerHref('DEMO', ['roles.assign'])).toBe('/w/DEMO/people/by-customer')
    expect(peopleByCustomerHref('DEMO', ['threads.groups.manageOwn'])).toBeNull()
    expect(peopleByCustomerHref(null, ['roles.assign'])).toBeNull()
  })
  it('a person: a hidden face shows no button, no chats, only the lock note', () => {
    expect(personShows({ face: HIDDEN, mayFindMessages: true })).toEqual({ findMessages: false, chats: false, lockNote: true })
    expect(personShows({ face: DEMO_PEOPLE.sam, mayFindMessages: true })).toEqual({ findMessages: true, chats: true, lockNote: false })
    expect(personShows({ face: DEMO_PEOPLE.sam, mayFindMessages: false }).findMessages).toBe(false)
  })
})

describe('the bus: the band asks the panel for a chat’s info; the people read again together', () => {
  const chat = { recordType: 'SalesOrder' as const, recordId: 'o1' }
  it('askChatInfo reaches the panel’s listener; the add ask is taken once by the info of that chat', () => {
    const asks: unknown[] = []
    const stop = onChatInfoAsk((ask) => asks.push(ask))
    askChatInfo(chat, { add: true })
    expect(asks).toEqual([{ chat, add: true, opened: false }])
    expect(takePendingAdd({ recordType: 'SalesOrder', recordId: 'other' })).toBe(false)
    expect(takePendingAdd(chat)).toBe(true)
    expect(takePendingAdd(chat)).toBe(false)
    // the office band opened the panel itself: the ask says so
    askChatInfo(chat, { opened: true })
    expect(asks[1]).toEqual({ chat, add: false, opened: true })
    stop()
    askChatInfo(chat)
    expect(asks).toHaveLength(2)
  })
  it('peopleChanged reaches every listener; a listener that throws stops no other', () => {
    const seen: string[] = []
    const a = onPeopleChanged(() => {
      throw new Error('mine')
    })
    const b = onPeopleChanged((changed) => seen.push(changed.recordId))
    peopleChanged(chat)
    expect(seen).toEqual(['o1'])
    a()
    b()
  })
  it('a group’s version this tab saw is kept for the next change (when the info read answers none)', () => {
    expect(groupVersionOf('g-none')).toBeNull()
    rememberGroupVersion('g1', 3)
    expect(groupVersionOf('g1')).toBe(3)
  })
})

describe('the info, drawn (SCR-006-profile)', () => {
  it('r16 — the buyer’s group: camera + pencil, no Delete; Your team / Factory; "made it" on the maker, × on the others; the tabs', () => {
    const page = html('group-portal')
    const words = text('group-portal')
    expect(words).toContain('Group info')
    expect(words).toContain('Leather samples for 2027')
    expect(page).toContain('aria-label="Change the picture"')
    expect(page).toContain('aria-label="Change the name"')
    expect(words).not.toContain('Delete the group')
    expect(words).toContain('4 people')
    expect(words).toContain('Add people')
    expect(words).toContain('Your team')
    expect(words).toContain('Factory')
    expect(words).toContain('Bianca Brand (you)')
    expect(words.match(/made it/g)).toHaveLength(1)
    expect(page.match(/aria-label="Take [^"]+ out"/g)).toHaveLength(3)
    expect(words).toContain('Photos, files and voice')
    expect(words).toMatch(/Photos\s*0\s*Files\s*1\s*Voice\s*1/)
    expect(words).toContain('Nothing here yet.')
  })
  it('r17 — the owner: Delete the group (danger) beside Search; Customer / Factory; "Factory office"', () => {
    const page = html('group-office-owner')
    const words = text('group-office-owner')
    expect(words).toContain('Delete the group')
    expect(page).toMatch(/nds-btn[^"]*danger/)
    expect(words.indexOf('Search')).toBeLessThan(words.indexOf('Delete the group'))
    expect(words).toContain('Customer')
    expect(words).not.toContain('Your team')
    expect(words).toContain('Sales · Factory office')
  })
  it('r18 — sales on its own group: pencil and camera, no bin; the photo tile', () => {
    const page = html('group-office-sales-own')
    expect(page).toContain('aria-label="Change the name"')
    expect(page).toContain('aria-label="Change the picture"')
    expect(textOf(page)).not.toContain('Delete the group')
    expect(page).toContain('class="fw-cpp-ph')
  })
  it('a reader with no right: no pencil, no camera, no bin, no Add people, no ×', () => {
    const page = html('group-reader-only')
    for (const word of ['Change the name', 'Change the picture', 'Delete the group', 'Add people']) expect(page, word).not.toContain(word)
    expect(page).not.toMatch(/aria-label="Take [^"]+ out"/)
  })
  it('the picture edit: 8 swatches and 8 icons, each a named button with aria-pressed; one pressed of each', () => {
    const page = html('group-picture-edit')
    expect(page.match(/class="fw-cpp-sw /g)).toHaveLength(8)
    expect(page.match(/class="fw-cpp-swi"/g)).toHaveLength(8)
    expect(page).toContain('aria-label="Colour orange"')
    expect(page).toContain('aria-label="Picture: Layers"')
    expect(page.match(/class="fw-cpp-sw [^"]*" aria-pressed="true"/g)).toHaveLength(1)
    expect(textOf(page)).toContain('Load a photo…')
    expect(textOf(page)).not.toContain('In the real app')
    expect(textOf(html('group-picture-edit', 'it'))).toContain('Caricate una foto…')
  })
  it('the rename field: the name label and ✓ "Save the name"', () => {
    const page = html('group-rename')
    expect(page).toContain('aria-label="The name of the group"')
    expect(page).toContain('aria-label="Save the name"')
    const view = readFileSync(new URL('./view/ChatInfo.tsx', import.meta.url), 'utf8')
    expect(view).toMatch(/event\.key === 'Enter'[\s\S]{0,120}onRenameSave/)
    expect(view).toMatch(/event\.key === 'Escape'[\s\S]{0,160}onRenameCancel/)
  })
  it('r22 — the buyer’s order: "4 people on this order" + Close; the dashed box with + Add; its lock note; Open the order', () => {
    const words = text('order-portal-add')
    expect(words).toContain('Order chat info')
    expect(words).toContain('Race suits 2027 Your order 14 · Confirmed')
    expect(words).toContain('4 people on this order')
    expect(words).toContain('Close')
    expect(words).toContain('Open the order')
    expect(html('order-portal-add').match(/class="fw-cpp-add"/g)).toHaveLength(1)
    expect(words).toContain('You pick only from your own people and the factory people the owner gave to your brand.')
    expect(words).not.toContain('People by customer')
    expect(text('order-portal-add', 'it')).toContain('Aggiungete')
  })
  it('r23 — the owner’s order: the note ends with the link People by customer; the problem line', () => {
    const page = html('order-office-add')
    expect(textOf(page)).toContain('You pick only from the customer’s own people and the factory people the owner gave to this customer.')
    expect(page).toContain('href="/w/DEMO/people/by-customer"')
    expect(textOf(page)).toContain('There is a problem on this order. Add the people who can solve it.')
    // the add box is open: its head button says Close, each candidate says Add (office IT: tu)
    expect(text('order-office-add', 'it')).toContain('Chiudi')
    expect(text('order-office-add', 'it')).toContain('Aggiungi')
  })
  it('a person just added says "added" in green; nobody yet; everybody is here already', () => {
    expect(html('order-just-added')).toContain('fw-cpp-p is-new')
    expect(text('order-just-added')).toContain('added')
    expect(text('order-nobody')).toContain('Nobody yet. Add the people who work on it.')
    expect(text('order-all-here')).toContain('Everybody you can pick is here already.')
  })
  it('the Files tab: rows newest first; a priced file named by its lock words, never by its name; Show more', () => {
    const words = text('order-files')
    expect(words).toContain('Leather-samples-2027.pdf')
    expect(words).toContain('Priced document — you cannot open it')
    expect(words).not.toContain('Price list.xlsx')
    expect(words).toContain('Show more')
    expect(html('order-files')).toContain('aria-selected="true"')
  })
  it('the Voice tab: "Voice message"', () => {
    expect(text('order-voice')).toContain('Voice message')
  })
  it('General: everybody, no Add people, the note per door (C4); "The factory" for a person not given to the brand (C1)', () => {
    const portal = text('general-portal')
    expect(portal).toContain('Everybody of your brand is in the general chat.')
    expect(portal).not.toContain('Add people')
    expect(portal).toContain('The factory')
    expect(text('general-office')).toContain('Everybody of this customer is in the general chat.')
    expect(text('general-portal', 'it')).toContain('Tutte le persone del vostro marchio sono nella chat generale.')
    expect(text('general-office', 'it')).toContain('Tutte le persone di questo cliente sono nella chat generale.')
  })
  it('states: reading (status), "Chat not found." (no Try again), a refusal under the acts', () => {
    expect(html('info-loading')).toContain('role="status"')
    expect(text('info-not-found')).toContain('Chat not found.')
    expect(text('info-not-found')).not.toContain('Try again')
    expect(text('info-refused')).toContain('The person who made a group stays in it.')
  })
})

describe('a person’s profile, drawn', () => {
  it('r19 — Sam from the portal: face 88, "Sales · <factory>", All messages of Sam, "5 chats with this person"', () => {
    const page = html('person-portal-sam')
    const words = textOf(page)
    expect(page).toContain('fw-cpp-face is-88')
    expect(words).toContain('Profile')
    expect(words).toContain('All messages of Sam')
    expect(words).toContain('5 chats with this person')
    expect(words).toContain('Race suits 2027')
    expect(words).toContain('Your order 14')
  })
  it('r20 — "The factory": F on slate, the lock note, no chats, no All messages, no id', () => {
    const page = html('person-portal-hidden')
    const words = textOf(page)
    expect(words).toContain('The factory')
    expect(page).toContain('fw-rt-tone-slate')
    expect(words).toContain('The factory writes with one name. The people the owner gave to your brand show their own name.')
    expect(words).not.toContain('All messages')
    expect(words).not.toContain('with this person')
    expect(text('person-portal-hidden', 'it')).toContain('La fabbrica scrive con un solo nome.')
  })
  it('r21 — Bianca from the office: the customer in each sub line', () => {
    const words = text('person-office-bianca')
    expect(words).toContain('All messages of Bianca')
    expect(words).toContain(`${BRAND_BETA.tradeName} · Confirmed`)
  })
  it('"(you)"; one chat in the singular; no chat together; reading', () => {
    expect(text('person-you')).toContain('Bianca Brand (you)')
    expect(text('person-you')).toContain('1 chat with this person')
    expect(text('person-you', 'it')).toContain('(voi)')
    expect(text('person-none')).toContain('No group and no order together yet.')
    expect(html('person-loading')).toContain('role="status"')
  })
})

describe('the containers (server render: the first state; the doors through the panel’s nav)', () => {
  const nav: ChatNav = { view: { kind: 'info', chat: { type: 'ChatGroup', id: 'g1', label: 'x' } }, door: 'portal', openChat: () => {}, openInfo: () => {}, openPerson: () => {}, openFind: () => {}, openList: () => {}, back: () => {}, close: () => {}, refresh: () => {}, newGroup: false, setNewGroup: () => {} }
  const api = {} as ChatPanelApi
  const inPanel = (node: ReturnType<typeof createElement>) => render(createElement(ChatNavContext.Provider, { value: nav }, node))
  it('the info reads first ("Reading the chat info…"); with no chat it draws nothing', () => {
    expect(textOf(inPanel(createElement(ChatInfo, { door: 'portal', api, chat: { recordType: 'ChatGroup', recordId: 'g1' } })))).toContain('Reading the chat info…')
    expect(inPanel(createElement(ChatInfo, { door: 'portal', api }))).toBe('')
  })
  it('owr-s1-11 (look r16): reading and failed are the panel’s state lines (16 × 14, grey), Try again a button — never bare 12 px text', () => {
    expect(inPanel(createElement(ChatInfo, { door: 'portal', api, chat: { recordType: 'ChatGroup', recordId: 'g1' } }))).toContain('<p class="fw-cpp-state" role="status">Reading the chat info…</p>')
    const failed = html('info-not-found')
    expect(failed).toContain('<div class="fw-cpp-state" role="alert"><span>')
    for (const view of ['./view/ChatInfo.tsx', './view/PersonProfile.tsx']) {
      const source = readFileSync(new URL(view, import.meta.url), 'utf8')
      expect(source, view).not.toContain('fw-cpp-quiet fw-cpp-sec')
      expect(source, view).toContain('<Button size="sm" onClick={() => actions.onReload?.()}>')
    }
    expect(readFileSync(new URL('./profile.css', import.meta.url), 'utf8')).toContain('.fw-cpp-state { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0; padding: 16px 14px; color: var(--nds-text-2); }')
  })
  it('the profile reads first ("Reading the profile…")', () => {
    expect(textOf(inPanel(createElement(PersonProfile, { door: 'portal', api, personKey: 'u:1' })))).toContain('Reading the profile…')
  })
  it('every write goes through the door’s port and the panel’s nav (source pins)', () => {
    const source = readFileSync(new URL('./containers.tsx', import.meta.url), 'utf8')
    expect(source).toContain('.addPerson(chat, userId)')
    expect(source).toContain('.removePerson(chat, userId)')
    expect(source).toContain('.updateGroup(groupId, { ...change, version: version ?? 0 })')
    expect(source).toContain('peopleChanged(chat)')
    // the info read's group version and (office) party: PATCH / DELETE and the office pick list
    expect(source).toContain('answer?.version ?? null')
    expect(source).toContain('answer?.party?.id ?? null')
    expect(source).toContain('.pickList(partyId, control.signal)')
    expect(source).toContain('nav?.openPerson(faceKey)')
    expect(source).toContain('nav?.openFind()')
    expect(source).toMatch(/search: SEARCH_BUILT && !!nav/)
    // owr-s1-7b (mount line 4b): owr-s1-5's GroupDeleteWindow, only with the info's `may.delete`; deleted → the list reads again and shows.
    expect(source).toContain("import { GroupDeleteWindow } from '../delete'")
    expect(source).toContain('open={deleting && answer?.may.delete === true}')
    // owr-s1-9: the window says "{n} messages · {people}" from the info's messageCount (null: the people alone).
    expect(source).toMatch(/\{ id: groupId, version: version \?\? 0, name: answer\.title\.groupName \?\? '', picture: <HeroPicture picture=\{answer\.picture\} photoUrl=\{photoUrl\} px=\{40\} \/>, messages: answer\.messageCount \?\? null, people: people0 \}/)
    expect(source).toMatch(/onDeleted=\{\(\) => \{\s*setDeleting\(false\)\s*toast\(panelT\('group\.deleted'\), 'success'\)\s*nav\?\.refresh\(\)[\s\S]{0,120}nav\?\.openList\(\)/)
    expect(source).not.toContain('renderDeleteGroup')
    // never a role name in the web: every door follows the answer's `may` or the host's rights
    expect(source).not.toMatch(/'(owner|sales|buyer|designer)'/i)
  })
})

for (const locale of LOCALES) {
  describe(`SCR-006-profile gallery · ${locale}`, () => {
    for (const item of designScreen.cases) {
      it(`${item.id}: no key on screen, nothing of Brand Alpha`, () => {
        const page = draw(item.model, locale)
        expect(leftKeys(page, KEYS)).toEqual([])
        expect(scanText(textOf(page), BRAND_ALPHA)).toEqual([])
      })
    }
  })
}

// ---- owr-s1-14 ---------------------------------------------------------------------------------------------------------------------
describe('owr-s1-14 — the face tile\'s ring and the office role in the sub line', () => {
  it('FaceTile wears the design\'s 1 px tone ring (v2.css:67 `.av{border:1px solid var(--t-rule)}`), as the bubble avatars', () => {
    const css = readFileSync(new URL('./profile.css', import.meta.url), 'utf8')
    const rule = css.slice(css.indexOf('.fw-cpp-face {'), css.indexOf('}', css.indexOf('.fw-cpp-face {')))
    expect(rule).toContain('border: 1px solid var(--fw-rt-tone-rule, var(--nds-border));')
    expect(rule).toContain('box-sizing: border-box;')
  })
  it('look r18: an office person reads "Sales · Factory office" — the server sends the office role in words (S2\'s ROLE_WORDS), never "The factory"', () => {
    const faces = readFileSync(new URL('../../../../../factory-api/src/platform/threads/chat/faces.ts', import.meta.url), 'utf8')
    expect(faces).toContain("import { ROLE_WORDS } from '../../../modules/sales/portal-orders/factory-people'")
    expect(faces).toContain('officeRole ? (ROLE_WORDS[officeRole.key] ?? { en: officeRole.name, it: officeRole.name }) : null')
    expect(faceSub({ role: { en: 'Sales', it: 'Vendite' }, company: null, side: 'FACTORY', hidden: false }, 'office', 'en', 'Factory office')).toBe('Sales · Factory office')
  })
})
