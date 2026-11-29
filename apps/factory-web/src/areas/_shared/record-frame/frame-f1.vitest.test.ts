import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { FRAME_CHAT_TARGET } from '../../../lib/record-frame/model'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../shell/office/band-slot'
import { OfficeChatDoorContext, type OfficeChatDoor } from '../../../shell/office/chat/chat-door'
import { BandPeopleFaces } from './BandPeopleFaces'
import { chatTargetOf, designDoorsOf, threadButtonWords } from './model'
import { RecordFrame, type RecordBand, type RecordFrameProps } from './RecordFrame'

/**
 * owr-b-3 (F1; plan § 1 group 2 "The ONE record band", § 3 D6 + D12; R2 F1, F4) — the record frame:
 *  - the frame's Chat says "Chat" / "Chat · n new" (n = the conversation's new messages; none: "Chat");
 *  - the design band draws a ⋯ ONLY when it holds an action — the page's own items or the shell's Print (Print INSIDE the ⋯, never a
 *    button beside it); the shell's live state is a quiet dot after the chips, not a word chip; a page that places those doors on its body
 *    (`doorsOnPage`: the order and Draft/Sent pages) gets none of them;
 *  - the chat target `dock │ panel` (default `dock`, owr-s1-4 flips it once): `panel` opens the office's chat panel at the record, no dock;
 *  - the People faces slot (S1 owr-s1-6) draws nothing yet.
 * Today's band (no `design`) keeps its ⋯ always, its Print button and its Live chip (the ~50 pages move with owr-b-5 / owr-b-6).
 */

const ORDER = { type: 'SalesOrder', id: '0190f0e2-3333-7000-8000-000000000002' }
const baseBand: RecordBand = {
  back: createElement('a', { href: '/w/demo/sales/quotes' }, 'Quotes'),
  title: 'QT-2026-0101',
  ref: 'Brand Alpha S.r.l.',
  status: createElement('span', null, 'Sent'),
  primary: createElement('button', { type: 'button' }, 'Send to the customer…'),
  design: true,
}
const LIVE = createElement('span', { className: 'fw-live fw-live-live', role: 'status', 'aria-label': 'Live', title: 'Live' }, createElement('span', { className: 'fw-live-dot', 'aria-hidden': 'true' }), createElement('span', { className: 'fw-live-word' }, 'Live'))
const SLOT: BandSlot = {
  element: null,
  status: LIVE,
  actions: createElement('a', { className: 'fw-band-print', href: '/w/demo/sales/quotes/q1?print=1' }, 'Print'),
  print: { href: '/w/demo/sales/quotes/q1?print=1', label: 'Print', hint: 'Print view of the record (new tab)' },
  claim: () => () => undefined,
}
const door = (over: Partial<OfficeChatDoor> = {}): OfficeChatDoor => ({ open: false, at: null, openAt: () => undefined, toggle: () => undefined, close: () => undefined, ...over })

function frame(band: RecordBand, options: { slot?: BandSlot; chat?: OfficeChatDoor; props?: Partial<RecordFrameProps>; thread?: boolean } = {}): string {
  let node: ReactNode = createElement(RecordFrame, {
    recordType: 'Quote',
    personId: 'u1',
    band,
    thread: options.thread === false ? null : createElement('div', { className: 'stand-in-thread' }, 'messages'),
    threadLabel: 'The quote’s thread',
    children: createElement('p', null, 'The body'),
    ...options.props,
  })
  if (options.slot) node = createElement(BandSlotContext.Provider, { value: options.slot }, node)
  if (options.chat) node = createElement(OfficeChatDoorContext.Provider, { value: options.chat }, node)
  return render(node)
}
const source = readFileSync(new URL('./RecordFrame.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')

describe('owr-b-3 F1: the band\'s Chat says "Chat · n new"', () => {
  it('"Chat" with no new message, "Chat · 2 new", "Chat · 99+ new"; English and Italian', () => {
    expect(threadButtonWords(0)).toEqual({ key: 'thread.button', label: null })
    expect(threadButtonWords(2)).toMatchObject({ key: 'thread.buttonNew', count: 2 })
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['record-frame']!
      expect(words['thread.button'], locale).toBe('Chat')
      expect(words['thread.buttonNew_other'], locale).toMatch(/^Chat · \{count\} /)
      expect(words['thread.hintPanel'], locale).toContain('⌘J')
    }
    expect(textOf(frame(baseBand))).toContain('Chat')
  })
})

describe('owr-b-3 F1: the design band\'s doors — a ⋯ only with an action, Print inside it, Live a quiet dot', () => {
  it('the rule (model.ts designDoorsOf)', () => {
    expect(designDoorsOf({ doorsOnPage: false, more: 0, print: false, live: false })).toEqual({ menu: false, print: 'none', live: 'none' })
    expect(designDoorsOf({ doorsOnPage: false, more: 2, print: false, live: false })).toEqual({ menu: true, print: 'none', live: 'none' })
    expect(designDoorsOf({ doorsOnPage: false, more: 0, print: true, live: true })).toEqual({ menu: true, print: 'menu', live: 'dot' })
    expect(designDoorsOf({ doorsOnPage: true, more: 3, print: true, live: true })).toEqual({ menu: false, print: 'none', live: 'none' })
  })

  it('no action, no shell parts: no ⋯ (the Keyboard window stays the page\'s openKeys door)', () => {
    const html = frame(baseBand)
    expect(html).toContain('class="fw-rcf-dband"')
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(source).toContain('openKeys /* owb-of-lm20 */')
  })

  it('the page passes actions: ONE ⋯, after the main button (as the portal\'s band); its lines end with the ONE Keyboard line', () => {
    const html = frame({ ...baseBand, more: [{ id: 'revise', label: 'Make a revision…' }], moreLabel: 'More actions' })
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(html.indexOf('aria-haspopup="menu"')).toBeGreaterThan(html.indexOf('Send to the customer…'))
    expect(source).toContain("items={[...(band.more ?? []), ...(printLine ? [printLine] : []), { id: 'sep-keys', separator: true }, keysLine]}")
    expect(source.match(/id: 'keys', label: t\('keys\.line'\)/g)).toHaveLength(1)
  })

  it('the shell\'s Print moves INSIDE the ⋯ (a line to the print view in a new tab), never a button in the design band', () => {
    const html = frame(baseBand, { slot: SLOT })
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(html).not.toContain('fw-band-print')
    expect(source).toContain("{ id: 'print', label: slot.print.label, description: slot.print.hint, icon: <Printer size={15} aria-hidden />, href: slot.print.href, target: '_blank' }")
  })

  it('the shell\'s live state is a quiet dot after the chips, never the word chip; its words stay its name', () => {
    const html = frame(baseBand, { slot: SLOT })
    expect(html).toContain('class="fw-rcf-dlive"')
    expect(html).not.toContain('fw-rcf-live')
    expect(html.indexOf('fw-rcf-dlive')).toBeGreaterThan(html.indexOf('fw-rcf-dchips'))
    expect(html.indexOf('fw-rcf-dlive')).toBeLessThan(html.indexOf('fw-rcf-dacts'))
    expect(html).toContain('aria-label="Live"')
    expect(css).toContain('.fw-rcf-dlive .fw-live-word { display: none; }')
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('`doorsOnPage` (the order and Draft/Sent pages): no ⋯, no Print, no Live in the band, though the page passes actions', () => {
    const html = frame({ ...baseBand, doorsOnPage: true, more: [{ id: 'cancel', label: 'Cancel…' }] }, { slot: SLOT })
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('fw-band-print')
    expect(html).not.toContain('fw-rcf-dlive')
    expect(html).not.toContain('fw-live')
  })

  it('today\'s band (no `design`) is unchanged: the ⋯ always, the shell\'s Print button and its Live chip', () => {
    const html = frame({ back: baseBand.back, title: baseBand.title, status: baseBand.status }, { slot: SLOT })
    expect(html).toContain('nds-detailhdr')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('fw-band-print')
    expect(html).toContain('class="fw-rcf-live"')
  })
})

describe('owr-b-3 F1: the chat target (`dock │ panel`)', () => {
  it('the default is the dock; owr-s1-4 flips FRAME_CHAT_TARGET once; the frame reads it as its default', () => {
    expect(FRAME_CHAT_TARGET).toBe('dock')
    expect(source).toContain('chatTarget = FRAME_CHAT_TARGET /* owr-b-3 */')
    expect(source).toContain('readonly chatTarget?: FrameChatTarget')
    const html = frame(baseBand, { props: { record: ORDER }, chat: door() })
    expect(html.match(/<aside/g)).toHaveLength(1)
  })

  it('the panel only with the office\'s chat door AND the page\'s record; else the dock', () => {
    expect(chatTargetOf('dock', { door: true, record: true })).toBe('dock')
    expect(chatTargetOf('panel', { door: true, record: true })).toBe('panel')
    expect(chatTargetOf('panel', { door: false, record: true })).toBe('dock')
    expect(chatTargetOf('panel', { door: true, record: false })).toBe('dock')
    expect(frame(baseBand, { props: { chatTarget: 'panel', record: ORDER } }).match(/<aside/g)).toHaveLength(1) // no door: a window, the print view
    expect(frame(baseBand, { props: { chatTarget: 'panel' }, chat: door() }).match(/<aside/g)).toHaveLength(1) // no record
  })

  it('`panel`: no dock; the band\'s Chat opens the panel at this record ("Chat", pressed while the panel shows this record)', () => {
    const closed = frame(baseBand, { props: { chatTarget: 'panel', record: ORDER }, chat: door() })
    expect(closed).not.toContain('<aside')
    expect(closed).not.toContain('stand-in-thread')
    expect(textOf(closed)).toContain('Chat')
    expect(closed).toContain('aria-pressed="false"')
    expect(closed).toContain('aria-keyshortcuts="Meta+J Control+J"')
    expect(frame(baseBand, { props: { chatTarget: 'panel', record: ORDER }, chat: door({ open: true, at: ORDER }) })).toContain('aria-pressed="true"')
    expect(frame(baseBand, { props: { chatTarget: 'panel', record: ORDER }, chat: door({ open: true, at: { type: 'SalesOrder', id: 'another' } }) })).toContain('aria-pressed="false"')
    // No conversation for this person here: no Chat door either.
    expect(frame(baseBand, { props: { chatTarget: 'panel', record: ORDER }, chat: door(), thread: false })).not.toContain('Meta+J Control+J')
    expect(source).toContain('else chatDoor.openAt(pageRecord)')
    expect(source).toContain('showThread: toPanel ? openPanel : showThread')
  })

  it('the panel\'s count is S1\'s slot (`useChatCount`, the record\'s chat): not read yet = no number, never 0', () => {
    expect(source).toContain('const panelCount = useChatCount(toPanel ? pageRecord : null)')
    expect(textOf(frame(baseBand, { props: { chatTarget: 'panel', record: ORDER }, chat: door() }))).not.toMatch(/Chat · \d/)
  })
})

describe('owr-b-3 F1: the band\'s People faces slot (S1 owr-s1-6)', () => {
  it('the stub draws nothing; the frame draws it only where the page passes no People and names its record', () => {
    expect(render(createElement(BandPeopleFaces, { record: ORDER }))).toBe('')
    const html = frame(baseBand, { props: { record: ORDER } })
    expect(html).not.toContain('fw-rcf-people')
    expect(frame({ ...baseBand, people: createElement('button', { type: 'button' }, '3 people') }, { props: { record: ORDER } })).toContain('fw-rcf-people')
    expect(source).toContain(': pageRecord ? <BandPeopleFaces record={pageRecord} /> : null')
    const stub = readFileSync(new URL('./BandPeopleFaces.tsx', import.meta.url), 'utf8')
    expect(stub).toContain('Owner: S1 owr-s1-6')
    expect(stub).toContain('export function BandPeopleFaces(_props: BandPeopleFacesProps): ReactElement | null')
  })
})
