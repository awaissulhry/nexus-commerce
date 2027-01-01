import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { BandPeopleFaces } from '../../../areas/_shared/record-frame/BandPeopleFaces'
import { ChatPanelContext, type ChatPanel } from '../../record-frame/chat-panel'
import { faceKeyOf } from '../../record-thread/RecordThread'
import { chatReducer, CLOSED } from '../state'
import { render, renderView, textOf } from '../../record-thread/parts/testing'
import type { ChatPanelApi } from '../index'
import { PeopleFaces } from './containers'
import { DEMO_PEOPLE, designScreen, HIDDEN, type ProfileCase } from './fixtures'
import { bandChatOf, bandFaces, FACES_SHOWN, type PersonRow } from './model'
import { PeopleFacesView } from './view/PeopleFaces'
import { HEAD_WAITS } from '../../stand-still/page-waits'

/**
 * owr-s1-6 step 6.4 — the band's PEOPLE faces, both doors (prototype chat.js:38 `peopleBtn`, css v2.css:711; walk 23; look rows r22 r23):
 * four faces at most and "n people", or "Add people"; nothing while the read runs or when nobody may be added; a hidden face is "F" on
 * slate (C1: the portal never names a factory person not given to the brand); the press opens the panel at the chat's info; ONE read —
 * the chat's people read (never a second source: a floor person never reaches the band); BASE's slot draws nothing without the panel.
 */

const row = (face: (typeof DEMO_PEOPLE)[keyof typeof DEMO_PEOPLE] | typeof HIDDEN): PersonRow => ({ ...face, madeIt: false, mentionable: !face.hidden, mayTakeOut: false })
const view = (people: readonly PersonRow[], more: { mayAdd?: boolean; state?: 'loading' | 'error' | 'ready'; door?: 'office' | 'portal' } = {}, locale: 'en' | 'it' = 'en') =>
  render(createElement(PeopleFacesView, { model: { door: more.door ?? 'portal', state: more.state ?? 'ready', people, mayAdd: more.mayAdd ?? true } }), locale)
const caseHtml = (id: string) => renderView(designScreen.view as ComponentType<{ model: ProfileCase }>, designScreen.cases.find((item) => item.id === id)!.model, 'en')

describe('the band faces (pure)', () => {
  it('four faces at most; the count is everybody', () => {
    const six = [DEMO_PEOPLE.bianca, DEMO_PEOPLE.dario, DEMO_PEOPLE.sam, DEMO_PEOPLE.dina, DEMO_PEOPLE.fiona, DEMO_PEOPLE.sara].map(row)
    expect(FACES_SHOWN).toBe(4)
    expect(bandFaces(six).faces).toHaveLength(4)
    expect(bandFaces(six).count).toBe(6)
  })
  it('only an order and a request with no order yet have band faces', () => {
    expect(bandChatOf({ type: 'SalesOrder', id: 'o' })).toEqual({ recordType: 'SalesOrder', recordId: 'o' })
    expect(bandChatOf({ type: 'PortalOrderRequest', id: 'r' })).toEqual({ recordType: 'PortalOrderRequest', recordId: 'r' })
    expect(bandChatOf({ type: 'Invoice', id: 'i' })).toBeNull()
    expect(bandChatOf({ type: 'Party', id: 'p' })).toBeNull()
    expect(bandChatOf(null)).toBeNull()
  })
})

/** Nothing to see: only the mark that the head waits for them (lib/stand-still). */
const WAITS = `<style>${HEAD_WAITS}</style>`
/** While the people are read: the head waits, and the button has its place, unseen, with nobody's name or face in it. */
const waits = (html: string, before = '', after = ''): void => {
  expect(html.startsWith(`${WAITS}${before}<span class="fw-kept-place" aria-hidden="true" inert=""><button `)).toBe(true)
  expect(html.endsWith(`</button></span>${after}`)).toBe(true)
  expect(html).not.toContain('fw-cpp-face')
  expect(textOf(html.slice(WAITS.length))).toMatch(/^\s*(Add|Invite)[^\d]*$/)
}

describe('the band faces, drawn', () => {
  it('"4 people" with four faces 24, overlapping, the design’s title', () => {
    const html = view([DEMO_PEOPLE.bianca, DEMO_PEOPLE.dario, DEMO_PEOPLE.sam, DEMO_PEOPLE.dina].map(row))
    expect(textOf(html)).toContain('4 people')
    expect(html.match(/fw-cpp-face is-24/g)).toHaveLength(4)
    expect(html).toContain('fw-cpp-stack')
    expect(html).toContain('title="The people who work on this order"')
    expect(textOf(html)).toContain('BB')
  })
  it('six people: four faces, "6 people"', () => {
    const html = caseHtml('faces-many')
    expect(html.match(/fw-cpp-face is-24/g)).toHaveLength(4)
    expect(textOf(html)).toContain('6 people')
  })
  it('one person in the singular; Italian plural', () => {
    expect(textOf(view([row(DEMO_PEOPLE.bianca)]))).toContain('1 person')
    expect(textOf(view([row(DEMO_PEOPLE.bianca), row(DEMO_PEOPLE.sam)], {}, 'it'))).toContain('2 persone')
  })
  it('nobody yet: the people icon + "Add people" (portal IT voi, office IT tu)', () => {
    expect(textOf(view([]))).toBe('Add people')
    expect(textOf(view([], { door: 'portal' }, 'it'))).toBe('Aggiungete persone')
    expect(textOf(view([], { door: 'office' }, 'it'))).toBe('Aggiungi persone')
  })
  it('while the read runs only its place, nothing when it fails, or when nobody is in and the reader may add nobody', () => {
    waits(view([row(DEMO_PEOPLE.bianca)], { state: 'loading' }))
    expect(view([row(DEMO_PEOPLE.bianca)], { state: 'error' })).toBe('')
    expect(view([], { mayAdd: false })).toBe('')
  })
  it('a factory person not given to the brand: "F" on slate, never a name (C1)', () => {
    const html = caseHtml('faces-hidden')
    expect(html).toContain('fw-rt-tone-slate')
    expect(html).toMatch(/fw-cpp-face is-24 fw-rt-tone-slate"[^>]*>F</)
    expect(textOf(html)).not.toContain('Otto')
  })
  it('the faces are the people read’s, in its order — no second source (the band and the chat never disagree)', () => {
    const html = view([row(DEMO_PEOPLE.dina), row(DEMO_PEOPLE.bianca)])
    expect(html.indexOf('>DD<')).toBeLessThan(html.indexOf('>BB<'))
  })
  it('a wrapper only around drawn faces (the office band’s fw-rcf-people)', () => {
    expect(render(createElement(PeopleFacesView, { model: { door: 'office', state: 'ready', people: [row(DEMO_PEOPLE.bianca)], mayAdd: true }, className: 'fw-rcf-people' }))).toContain('<span class="fw-rcf-people">')
    waits(render(createElement(PeopleFacesView, { model: { door: 'office', state: 'loading', people: [], mayAdd: true }, className: 'fw-rcf-people' })), '<span class="fw-rcf-people">', '</span>')
  })
})

describe('the slots', () => {
  const api = {} as ChatPanelApi
  const panel: ChatPanel = { open: () => {}, offer: () => {}, release: () => {}, toggle: () => {}, showing: null, recordHost: null, isOpen: false, panelId: 'chat-panel' }

  it('PeopleFaces reads first (only its place), never on the floor, never without a chat', () => {
    waits(render(createElement(PeopleFaces, { door: 'portal', api, chat: { recordType: 'SalesOrder', recordId: 'o1' } })))
    expect(render(createElement(PeopleFaces, { door: 'floor', api, chat: { recordType: 'SalesOrder', recordId: 'o1' } }))).toBe('')
    expect(render(createElement(PeopleFaces, { door: 'portal', api }))).toBe('')
  })
  it('BASE’s band slot: nothing without the office chat panel (today’s band, node for node), nothing for a record with no people read', () => {
    expect(render(createElement(BandPeopleFaces, { record: { type: 'SalesOrder', id: 'o1' } }))).toBe('')
    expect(render(createElement(ChatPanelContext.Provider, { value: panel }, createElement(BandPeopleFaces, { record: { type: 'Invoice', id: 'i1' } })))).toBe('')
    // a panel context but no office chat port (a unit render without owr-s1-4's host): nothing, never a throw
    expect(render(createElement(ChatPanelContext.Provider, { value: panel }, createElement(BandPeopleFaces, { record: { type: 'SalesOrder', id: 'o1' } })))).toBe('')
    // the design draws People on the order's band only (prototype rec.js:81): never a customer's General, never a group
    const band = readFileSync(new URL('../../../areas/_shared/record-frame/BandPeopleFaces.tsx', import.meta.url), 'utf8')
    expect(band).toContain('const chat = bandChatOf(record)')
    expect(band).toContain('const api = useOfficeChatApi()')
  })
  it('the press opens the panel at the record, then asks it for that chat’s info (source pins)', () => {
    const band = readFileSync(new URL('../../../areas/_shared/record-frame/BandPeopleFaces.tsx', import.meta.url), 'utf8')
    expect(band).toMatch(/if \(frame\?\.showThread\) frame\.showThread\(\)[\s\S]{0,200}askChatInfo\(ask\.chat, \{ add: ask\.add, opened: true \}\)/)
    expect(band).toContain('controls={panel.panelId}')
    const containers = readFileSync(new URL('./containers.tsx', import.meta.url), 'utf8')
    expect(containers).toMatch(/if \(onOpen\) onOpen\(ask\)\s*else askChatInfo\(chat, \{ add: ask\.add \}\)/)
    // the band re-reads after the info's Add / Take out of the same chat
    expect(containers).toMatch(/onPeopleChanged\(\(changed\) => \{\s*if \(sameChat\(changed, chatRef\.current\)\) setTick/)
  })
})

describe('the panel side of the ask (owr-s1-6 wiring in web A’s core and containers)', () => {
  it('the core listens: a portal ask opens the chat first, an office ask (opened) only switches to the info', () => {
    const core = readFileSync(new URL('../use-chat-panel.ts', import.meta.url), 'utf8')
    expect(core).toMatch(/onChatInfoAsk\(\(\{ chat, opened \}\) => \{\s*if \(!opened\) \{[\s\S]{0,260}openAt\(shown && sameTarget\(shown, target\) \? shown : target\)[\s\S]{0,40}\}\s*dispatch\(\{ type: 'info' \}\)/)
    // the reducer: opened at the chat, then the info (the band's press ends on the chat's info)
    const at = { type: 'SalesOrder', id: 'o1', label: 'SO-1' }
    expect(chatReducer(chatReducer(CLOSED, { type: 'openAt', chat: at }), { type: 'info' })).toEqual({ kind: 'info', chat: at })
  })
  it('the chat info reads again with the panel (refreshSeq), never at mount', () => {
    expect(readFileSync(new URL('../use-chat-panel.ts', import.meta.url), 'utf8')).toContain('setRefreshSeq((n) => n + 1)')
    expect(readFileSync(new URL('../view/ChatPanel.tsx', import.meta.url), 'utf8')).toContain('<ChatInfo {...slot} refresh={refreshSeq} />')
    const containers = readFileSync(new URL('./containers.tsx', import.meta.url), 'utf8')
    expect(containers).toMatch(/if \(refresh === seen\.current\) return/)
  })
  it('both doors provide the people host around the panel and pass the re-read count', () => {
    const office = readFileSync(new URL('../../../areas/_shared/chat-panel/OfficeChatPanel.tsx', import.meta.url), 'utf8')
    // owr-s1-19 (look F42): the company of the address (the office layout's session has none in a tenant with several companies)
    expect(office).toContain("chatPeopleHostOf({ door: 'office', permissions: session.permissions, companyCode: pageCompany, client })")
    // owr-s1-7b: the chat's @ (MentionPicker) sits inside it, around the whole office (cp/search/mentions.vitest pins its props).
    // PR-23 (#3345): the SAME host for every person; with threads.read (`reads`) the people host, without it the one of no host.
    expect(office).toMatch(/<ChatPeopleHostProvider value=\{reads \? peopleHost : NO_PEOPLE_HOST\}>\s*<MentionPicker door="office"[^>]*>\s*\{children\}\s*<\/MentionPicker>\s*<\/ChatPeopleHostProvider>/)
    expect(readFileSync(new URL('../../../areas/_shared/chat-panel/OfficePanel.tsx', import.meta.url), 'utf8')).toContain('refreshSeq={core.refreshSeq}')
    const portal = readFileSync(new URL('../../../portal/shell/chat/PortalChatPanel.tsx', import.meta.url), 'utf8')
    expect(portal).toContain('<ChatPeopleHostProvider value={peopleHost ?? NO_PEOPLE_HOST}>')
    expect(portal).toContain('refreshSeq={core.refreshSeq}')
    const shell = readFileSync(new URL('../../../portal/shell/PortalShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain("chatPeopleHostOf({ door: 'portal', permissions: me.permissions, client: api })")
    expect(shell).toContain('peopleHost={peopleHost}>')
  })
})

describe('a bubble’s face → the person route’s key (faceKeyOf, aligned with the server’s face keys)', () => {
  it('only an office person’s USER:<id> is a person key (u:<id>)', () => {
    expect(faceKeyOf('USER:0190f0e2-0000-7000-8000-000000000001')).toBe('u:0190f0e2-0000-7000-8000-000000000001')
  })
  it('a PARTY:<id> is a party contact (a mail sender: no account, the server keys it c:<hash>): no profile door', () => {
    expect(faceKeyOf('PARTY:0190f0e2-0000-7000-8000-000000000002')).toBeNull()
  })
  it('a name-only sender, the system, a hidden writer: no key', () => {
    expect(faceKeyOf('PARTY~Anna')).toBeNull()
    expect(faceKeyOf(undefined)).toBeNull()
    expect(faceKeyOf(null)).toBeNull()
    expect(faceKeyOf('WORKER:w1')).toBeNull()
  })
})

// ---- owr-s1-14 (look r23; prototype chat.js:38 `peopleBtn` → app.js:119 `chatPeople`: the ORDER CHAT INFO in the panel, never a window) --
describe('owr-s1-14 — the office order band\'s People opens the chat info in the panel', () => {
  const page = readFileSync(new URL('../../../areas/sales/orders/record/view/OrderRecordView.tsx', import.meta.url), 'utf8')
  it('inside the office chat panel\'s host the page passes no People of its own: the frame draws BandPeopleFaces at the order', () => {
    expect(page).toContain('const chatPanel = useChatPanel()')
    expect(page).toContain('...(chatPanel\n            ? {}\n            : {\n                people: (')
    // The frame's slot: the page's own People only where the page passes one; else the faces at the page record.
    expect(readFileSync(new URL('../../../areas/_shared/record-frame/RecordFrame.tsx', import.meta.url), 'utf8')).toContain("const peoplePart = slots.includes('people') ? <span className=\"fw-rcf-people\">{band.people}</span> : pageRecord ? <BandPeopleFaces record={pageRecord} /> : null")
    // The press: the panel at the order, then its info (the design's chat info: people, + Add, the lock note, People by customer).
    const slot = readFileSync(new URL('../../../areas/_shared/record-frame/BandPeopleFaces.tsx', import.meta.url), 'utf8')
    expect(slot).toContain('askChatInfo(ask.chat, { add: ask.add, opened: true })')
  })
  it('the People card stays on Overview (its Add people and "Give the graphics to the designer")', () => {
    expect(readFileSync(new URL('../../../areas/sales/orders/record/view/OverviewTab.tsx', import.meta.url), 'utf8')).toContain('<PeopleCard order={order} model={model} actions={actions} />')
  })
})

// ---- owr-s1-21 (S2's ask 2026-12-01 08:55 "the portal order band's FACES still differ"; look M-40 r7 + look/S1 r35; prototype
// chat.js:38 `peopleBtn`, v2.css:711 `.avstack .av{border:2px solid var(--nds-surface)}`, v2.css:1394 `.avstack .av{margin-left:-4px}`) --
describe('owr-s1-21 — the band faces as the design draws them (both doors: one peopleBtn)', () => {
  const css = readFileSync(new URL('./profile.css', import.meta.url), 'utf8')
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1)
  }
  it('a face is 24 px in all: a 2 px ring in the button\'s surface INSIDE it (no tone line, no shadow ring outside), overlapping 4 px', () => {
    // moved from owr-s1-6's −7 px + `box-shadow: 0 0 0 2px` (a 28 px face with the tone's line inside the ring): the design's ring is the border.
    expect(rule('.fw-cpp-stack > .fw-cpp-face')).toBe('.fw-cpp-stack > .fw-cpp-face { margin-inline-start: -4px; border: 2px solid var(--nds-surface); }')
    expect(rule('.fw-cpp-stack > .fw-cpp-face:first-child')).toBe('.fw-cpp-stack > .fw-cpp-face:first-child { margin-inline-start: 0; }')
    expect(css).not.toMatch(/\.fw-cpp-stack[^{]*\{[^}]*box-shadow/)
    // The face keeps the box the tile's own rule gives it (border-box): the ring takes room from the disc, never adds to the 24.
    expect(rule('.fw-cpp-face')).toContain('box-sizing: border-box;')
    expect(rule('.fw-cpp-face.is-24')).toBe('.fw-cpp-face.is-24 { --fw-cpp-face: 24px; }')
    expect(rule('.fw-cpp-pbtn')).toBe('.fw-cpp-pbtn { gap: 8px; }')
  })
  it('the office band and the portal band draw the SAME part (BandPeopleFaces and the portal shell both mount PeopleFaces)', () => {
    expect(readFileSync(new URL('../../../areas/_shared/record-frame/BandPeopleFaces.tsx', import.meta.url), 'utf8')).toContain('<PeopleFaces\n      door="office"')
    expect(readFileSync(new URL('../../../portal/shell/PortalShell.tsx', import.meta.url), 'utf8')).toContain('<PeopleFaces door="portal" chat={bandChatKey} api={chats.api} />')
  })
})
