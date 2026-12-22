import { createElement } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// The window is a pop-up: inline the DS Modal's portal and say "hydrated", so Node renders it (as payments-depth does).
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))

import { ApiError } from '../../api/errors'
import { CATALOGUE, createTranslator } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { everyCase, leftKeys, render, textOf } from '../../record-thread/parts/testing'
import { BRIDGE, designScreen, LENA, NORA, PORTAL_MESSAGES, ROOMS, TILDE } from './fixtures'
import {
  askerOf,
  bridgeNameOf,
  bridgeRefusalKey,
  bridgeSub,
  CHAT_BRIDGE_NS,
  floorOptionsOf,
  floorToAdd,
  insideChips,
  insideFloor,
  openBodyOf,
  openHeld,
  openRefusalKey,
  pickedFloorOf,
  questionTarget,
  roomPreview,
  roomsForTab,
  roomTitle,
  shownNameBad,
  type OpenState,
} from './model'
import { BridgeBand } from './view/BridgeBand'

/**
 * Session 5 of the Owner round 2026-12-17 (N23 N24) — the chat with the floor in the panel: what the window sends and why it waits, who is
 * in the chat on each door (THE WALL: the customer reads the shown name, never the real one), the rooms of the floor, the questions.
 */
const words = (locale: Locale) => createTranslator(locale, CATALOGUE[locale][CHAT_BRIDGE_NS] ?? {})
const t = words('en')
const it_ = words('it')

const READY: OpenState = { partyId: 'p1', name: 'Knee sliders 2027 — floor', people: ['u1'], floor: [pickedFloorOf(TILDE)], orderId: 'o1', busy: false }

describe('the new-chat window (picture office-bridge-new)', () => {
  it('names the chat after the order, else "All orders" (never the customer: the floor reads the name); a long one is cut to what a group may be called', () => {
    expect(bridgeNameOf('Knee sliders 2027', t)).toBe('Knee sliders 2027 — floor')
    expect(bridgeNameOf('Knee sliders 2027', it_)).toBe('Knee sliders 2027 — reparto')
    expect(bridgeNameOf(t('sub.allOrders'), t)).toBe('All orders — floor')
    expect(bridgeNameOf(it_('sub.allOrders'), it_)).toBe('Tutti gli ordini — reparto')
    const long = bridgeNameOf('x'.repeat(90), t)
    expect([...long]).toHaveLength(60)
    expect(long.endsWith('… — floor')).toBe(true)
  })
  it('waits with a reason: no customer, no name, nobody of the floor, a name for the customer missing', () => {
    expect(openHeld(READY)).toBeNull()
    expect(openHeld({ ...READY, partyId: null })).toBe('new.pickCustomer')
    expect(openHeld({ ...READY, name: '  ' })).toBe('new.nameNeeded')
    expect(openHeld({ ...READY, floor: [] })).toBe('new.floorNeeded')
    expect(openHeld({ ...READY, floor: [{ ...pickedFloorOf(TILDE), shownName: ' ' }] })).toBe('new.shownNeeded')
    expect(openHeld({ ...READY, busy: true })).toBe('new.busy')
    expect(shownNameBad('x'.repeat(41))).toBe(true)
  })
  it('sends the customer, the name, the people, the order and each floor person with the name shown', () => {
    expect(openBodyOf(READY)).toEqual({ partyId: 'p1', name: 'Knee sliders 2027 — floor', people: ['u1'], salesOrderId: 'o1', floorPeople: [{ workerId: TILDE.workerId, shownName: 'Team leader · Molding' }] })
  })
  it('offers only the floor people not in it yet, each with team and place', () => {
    expect(floorToAdd([TILDE, LENA], [{ workerId: TILDE.workerId }])).toEqual([LENA])
    expect(pickedFloorOf(TILDE).sub).toBe('Team Tilde · Demo plant A1')
  })
  it('the list: leaders first under their own heading, then the others; found by team or department; a person who leads no team is "Floor · …"', () => {
    const options = floorOptionsOf([TILDE, LENA, NORA], t)
    expect(options.map((one) => [one.label, one.group])).toEqual([['Tilde Demo', 'Team leaders'], ['Lena Demo', 'Team leaders'], ['Nora Demo', 'Other floor people']])
    expect(options[2]).toMatchObject({ value: NORA.workerId, note: 'Team Lena · Demo plant A1 · Sewing' })
    expect(options[2]!.searchText).toContain('Team Lena')
    expect(floorOptionsOf([NORA], t)[0]).not.toHaveProperty('group') // one kind of people: no headings
    expect(pickedFloorOf(NORA).shownName).toBe('Floor · Sewing')
  })
  it('says a refusal in words', () => {
    const refused = (code: string) => bridgeRefusalKey(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: ['refusal', code], message: 'x' }] as never))
    expect(refused('FLOOR_ROOM_CLOSED')).toBe('refused.roomClosed')
    expect(bridgeRefusalKey(new Error('x'))).toBe('refused.other')
    expect(openRefusalKey(new ApiError('conflict', 409, 'conflict', 'x', null, [] as never))).toBe('refused.used') // the window's key, used already
    expect(openRefusalKey(new Error('x'))).toBe('refused.other')
  })
})

describe('who is in the chat (pictures office-bridge, portal-bridge)', () => {
  const office = designScreen.cases.find((one) => one.id === 'office')?.model
  const portal = designScreen.cases.find((one) => one.id === 'portal')?.model
  const peopleOf = async (model: typeof office) => (model?.kind === 'office' || model?.kind === 'portal' ? (await model.api.people({ recordType: 'ChatGroup', recordId: BRIDGE.groupId })).people : [])
  it('the office reads the real name and the shown one; the customer the shown name with "Factory floor"', async () => {
    expect(insideChips(await peopleOf(office), 'office', BRIDGE, t).map((chip) => chip.words)).toEqual(['Bianca', 'Sam (you)', 'Tilde → “Team leader · Molding”'])
    const chips = insideChips(await peopleOf(portal), 'portal', null, t)
    expect(chips.map((chip) => chip.words)).toEqual(['Bianca (you)', expect.stringMatching(/^Sam · /), 'Team leader · Molding · Factory floor'])
    expect(chips.map((chip) => chip.floor)).toEqual([false, false, true])
  })
  it('an office reader without the right to the real names keeps the shown name', async () => {
    expect(insideChips(await peopleOf(office), 'office', null, t).at(-1)?.words).toBe('Team leader · Molding')
  })
  it('a person taken out is not in it any more', () => {
    expect(insideFloor({ floorPeople: [...BRIDGE.floorPeople, { ...BRIDGE.floorPeople[0]!, memberId: 'x', endedAt: '2027-01-12T10:00:00.000Z' }] })).toHaveLength(1)
  })
  it('the sub line and the banner of each door; a phone draws no "In it:"', () => {
    expect(bridgeSub({ door: 'office', customer: 'Brand Beta', orderRef: 'SO-1', phone: false }, t)).toBe('Brand Beta · SO-1')
    expect(bridgeSub({ door: 'office', customer: 'Brand Beta', orderRef: null, phone: false }, t)).toBe('Brand Beta · All orders')
    expect(bridgeSub({ door: 'portal', customer: '', orderRef: 'PO-77', phone: false }, t)).toBe('Opened by the factory · your order PO-77')
    expect(bridgeSub({ door: 'portal', customer: '', orderRef: 'PO-77', phone: true }, t)).toBe('Your order PO-77')
    const band = (door: 'office' | 'portal', phone: boolean) => textOf(render(createElement(BridgeBand, { door, phone, chips: [{ key: 'a', words: 'Bianca', floor: false }] })))
    expect(band('office', false)).toBe('In it: Bianca Floor people read this chat: no prices, no papers with prices.')
    expect(band('portal', true)).toBe('People of the factory floor read this chat. Prices go in your order chat.')
  })
})

describe('the rooms the floor reads and its questions (N24)', () => {
  it('Floor lists every one, everybody first; All the ones somebody wrote in; Unread the ones with something new', () => {
    expect(roomsForTab(ROOMS, 'FLOOR').map((room) => roomTitle(room, false, t))).toEqual(['Floor · everybody', 'Team Lena', 'Team Tilde'])
    expect(roomsForTab(ROOMS, 'UNREAD').map((room) => room.team?.name)).toEqual(['Team Tilde'])
    expect(roomsForTab(ROOMS, 'ALL').every((room) => room.lastAt !== null)).toBe(true)
    expect(roomsForTab(ROOMS, 'GROUPS')).toEqual([])
    expect(roomsForTab(ROOMS, 'ORDERS')).toEqual([])
    expect(roomTitle(ROOMS[0]!, true, t)).toBe('Floor · everybody · Demo plant A1')
  })
  it('the last line: who and the words, a question says so; a hidden worker is "Floor"', () => {
    expect(roomPreview(ROOMS[1]!.last, t)).toEqual({ who: 'Tilde', icon: null, text: 'Question: Which thread for the red panel?' })
    expect(roomPreview({ ...ROOMS[1]!.last!, authorName: null, authorHidden: true, floorKind: null, excerpt: '' }, t)).toEqual({ who: 'Floor', icon: 'paperclip', text: 'File' })
    expect(roomPreview(null, t)).toBeNull()
  })
  it('a question opens its chat: a basket by its code', () => {
    expect(questionTarget({ recordType: 'WorkOrder', recordId: 'w1', label: 'SEED-WO-1', basketCode: 'B-0405' }, t)).toEqual({ type: 'WorkOrder', id: 'w1', label: 'Basket B-0405' })
    expect(askerOf({ authorName: null }, t)).toBe('Floor')
  })
})

describe('SCR-006-bridge — every case, en + it', () => {
  // The DS Modal names document.body for its (inlined) portal: a bare document while these cases render.
  const still = () => undefined
  beforeAll(() => void vi.stubGlobal('document', { body: {}, activeElement: null, documentElement: {}, querySelectorAll: () => [], addEventListener: still, removeEventListener: still }))
  afterAll(() => void vi.unstubAllGlobals())
  it('no key left on screen; the customer never reads the real name of a floor person', () => {
    for (const [locale, id, html] of everyCase(designScreen)) {
      expect(leftKeys(html, ['new', 'refused', 'inside', 'sub', 'banner', 'room', 'info', 'question', 'row', 'chat', 'hint', 'show', 'org']), `${locale} ${id}`).toEqual([])
      if (id.startsWith('portal')) expect(textOf(html), `${locale} ${id}`).not.toMatch(/Tilde|Lena/)
    }
    expect(JSON.stringify(PORTAL_MESSAGES)).not.toContain('Tilde')
  })
  it('the window: the two "About" buttons, the people of each side, the floor person with the name shown', () => {
    const html = everyCase(designScreen).find(([locale, id]) => locale === 'en' && id === 'new-order')?.[2] ?? ''
    const text = textOf(html)
    expect(text).toContain('Chat with the floor')
    expect(text).toContain('All orders of Brand Beta')
    expect(text).toContain('Office (you are always in it)')
    expect(text).toContain('Floor people · the customer sees only the name on the right')
    expect(text).toContain('Tilde Demo Team Tilde · Demo plant A1')
    expect(html).toContain('value="Team leader · Molding"')
    expect(text).toContain('The customer never sees their real name.')
  })
})
