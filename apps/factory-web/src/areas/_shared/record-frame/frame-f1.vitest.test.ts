import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { FRAME_CHAT_TARGET } from '../../../lib/record-frame/model'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../shell/office/band-slot'
import { ChatPanelContext, type ChatPanel } from '../../../lib/record-frame/chat-panel'
import { BandPeopleFaces } from './BandPeopleFaces'
import { bandChatOf, chatTargetOf, designDoorsOf, threadButtonWords } from './model'
import { RecordFrame, useRecordFrame, type RecordBand, type RecordFrameProps } from './RecordFrame'

/**
 * owr-b-3 (F1; plan § 1 group 2 "The ONE record band", § 3 D6 + D12; R2 F1, F4) — the record frame:
 *  - the frame's Chat says "Chat" / "Chat · n new" (n = the conversation's new messages; none: "Chat");
 *  - the design band draws a ⋯ ONLY when the page gives it lines, and the ⋯ holds exactly those (owr-b-21, the Owner 2026-11-30: no
 *    Print and no Keyboard line from the frame or the shell); a page that places those doors on its body (`doorsOnPage`: the order and
 *    Draft/Sent pages) or draws no ⋯ at all (`noMore`) gets none;
 *  - W12 (the Owner's walk): no Live word or dot anywhere in a band — only the shell's "updates paused" notice while updates are lost;
 *    Chat in the design band only where the design draws it (`chatInBand`: the order, Draft/Sent, customer pages);
 *  - the chat target `dock │ panel` (default `dock`, owr-s1-4 flips it once) and its `panel` branch, S1's six items (owr-s1-4.md § Needs
 *    from BASE): no dock, the record offered / released, the asks open the panel at the record first, the thread portaled into the panel
 *    or held hidden, ⌘J toggles the panel, no context = today's dock;
 *  - the People faces slot (S1 owr-s1-6) draws nothing yet.
 * Today's band (no `design`): its ⋯ only with the page's lines, no Print button (owr-b-21).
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
/** The shell's status while live updates are lost (W12: the only live state any band shows; while live the slot has none). */
const PAUSED = createElement('span', { className: 'fw-live fw-live-offline', role: 'status', title: 'The server does not answer: trying again every 30 s' }, createElement('span', { className: 'fw-live-dot', 'aria-hidden': 'true' }), createElement('span', { className: 'fw-live-word' }, 'Updates paused — reconnecting…'))
/** The office shell's slot (owr-b-21: only the "updates paused" notice — no Print button, no Print line). */
const SLOT: BandSlot = {
  element: null,
  status: PAUSED,
  claim: () => () => undefined,
}
const ORDER_PANEL = { type: ORDER.type, id: ORDER.id, label: 'The quote’s thread' }
const chatPanel = (over: Partial<ChatPanel> = {}): ChatPanel => ({ open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'office-chat-panel', ...over })
/** Reads the frame as the docked thread does (its width, its mode). */
function Probe() {
  const frame = useRecordFrame()
  return createElement('i', { className: 'probe', 'data-width': String(frame?.width ?? null), 'data-mode': frame?.mode ?? 'none' })
}

function frame(band: RecordBand, options: { slot?: BandSlot; chat?: ChatPanel; props?: Partial<RecordFrameProps>; thread?: boolean } = {}): string {
  let node: ReactNode = createElement(RecordFrame, {
    recordType: 'Quote',
    personId: 'u1',
    band,
    thread: options.thread === false ? null : createElement('div', { className: 'stand-in-thread' }, 'messages'),
    threadLabel: 'The quote’s thread',
    children: [createElement('p', { key: 'body' }, 'The body'), createElement(Probe, { key: 'probe' })],
    ...options.props,
  })
  if (options.slot) node = createElement(BandSlotContext.Provider, { value: options.slot }, node)
  if (options.chat) node = createElement(ChatPanelContext.Provider, { value: options.chat }, node)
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

describe('owr-b-3 F1 → owr-b-21: the design band\'s doors — a ⋯ only with the page\'s lines; no Print, no Keyboard line', () => {
  it('the rule (model.ts designDoorsOf; owr-b-21 pin moved: no `print` any more)', () => {
    expect(designDoorsOf({ doorsOnPage: false, noMore: false, more: 0 })).toEqual({ menu: false })
    expect(designDoorsOf({ doorsOnPage: false, noMore: false, more: 2 })).toEqual({ menu: true })
    expect(designDoorsOf({ doorsOnPage: true, noMore: false, more: 3 })).toEqual({ menu: false })
    expect(designDoorsOf({ doorsOnPage: false, noMore: true, more: 3 })).toEqual({ menu: false })
  })

  it('no action, no shell parts: no ⋯ (the Keyboard window stays the page\'s openKeys door)', () => {
    const html = frame(baseBand)
    expect(html).toContain('class="fw-rcf-dband"')
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(source).toContain('openKeys /* owb-of-lm20 */')
  })

  it('the page passes actions: ONE ⋯, after the main button (as the portal\'s band); it holds exactly the page\'s lines (owr-b-21)', () => {
    const html = frame({ ...baseBand, more: [{ id: 'revise', label: 'Make a revision…' }], moreLabel: 'More actions' })
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(html.indexOf('aria-haspopup="menu"')).toBeGreaterThan(html.indexOf('Send to the customer…'))
    expect(source).toContain('items={[...(band.more ?? [])]}')
    expect(source).not.toContain("id: 'keys'")
    expect(source).not.toContain('keysLine')
  })

  it('owr-b-21 (pin moved; the Owner, 2026-11-30): no Print at all — the shell\'s slot gives none, so a band without lines has no ⋯', () => {
    const html = frame(baseBand, { slot: SLOT })
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('fw-band-print')
    expect(html).not.toContain('Print')
    expect(source).not.toContain('printLine')
    expect(source).not.toContain('slot.print')
  })

  it('W12 (pin moved from the quiet Live dot): no Live in the band; the shell\'s "updates paused" notice after the chips, words and all', () => {
    expect(frame(baseBand, { slot: { ...SLOT, status: undefined } })).not.toContain('fw-rcf-dstatus') // live: nothing at all
    const html = frame(baseBand, { slot: SLOT })
    expect(html).toContain('class="fw-rcf-dstatus"')
    expect(html).not.toContain('fw-rcf-live')
    expect(html).toContain('Updates paused — reconnecting…')
    expect(html.indexOf('fw-rcf-dstatus')).toBeGreaterThan(html.indexOf('fw-rcf-dchips'))
    expect(html.indexOf('fw-rcf-dstatus')).toBeLessThan(html.indexOf('fw-rcf-dacts'))
    expect(css).not.toContain('fw-rcf-dlive')
    expect(css).not.toMatch(/\.fw-rcf-dstatus [^{]*\.fw-live-word \{\s*display: none/)
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('`doorsOnPage` (the order and Draft/Sent pages): no ⋯, no Print, no Live in the band, though the page passes actions', () => {
    const html = frame({ ...baseBand, doorsOnPage: true, more: [{ id: 'cancel', label: 'Cancel…' }] }, { slot: SLOT })
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('fw-band-print')
    expect(html).not.toContain('fw-rcf-dstatus')
    expect(html).not.toContain('fw-live')
  })

  it('today\'s band (no `design`): its status (only the paused notice); owr-b-21 (pin moved): no Print button, a ⋯ only with lines', () => {
    const html = frame({ back: baseBand.back, title: baseBand.title, status: baseBand.status }, { slot: SLOT })
    expect(html).toContain('nds-detailhdr')
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('fw-band-print')
    expect(html).toContain('class="fw-rcf-live"')
    const withLines = frame({ back: baseBand.back, title: baseBand.title, status: baseBand.status, more: [{ id: 'copy', label: 'Copy number' }] }, { slot: SLOT })
    expect(withLines.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(source).not.toContain('{slot.actions}')
  })
})

describe('owr-b-3 F1: the chat target (`dock │ panel`)', () => {
  const PANEL = { chatTarget: 'panel' as const, record: ORDER }
  const frameSource = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)))

  it('owr-s1-4 flipped FRAME_CHAT_TARGET once to the panel; the frame reads it as its default', () => {
    // owr-s1-4 (moved pin): the panel carries every dock door, so the default is the panel.
    expect(FRAME_CHAT_TARGET).toBe('panel')
    expect(source).toContain('chatTarget = FRAME_CHAT_TARGET /* owr-b-3 */')
    expect(source).toContain('readonly chatTarget?: FrameChatTarget')
    // With a panel in the shell and the default target: no dock — the conversation lives in the panel.
    expect(frame(baseBand, { props: { record: ORDER }, chat: chatPanel() })).not.toContain('<aside')
    expect(frame(baseBand, { props: { record: ORDER }, chat: chatPanel() })).toContain('class="fw-rcf is-panel"')
    // Without a panel (no office shell: a window page, a unit render): the default still draws today's dock.
    expect(frame(baseBand, { props: { record: ORDER } }).match(/<aside/g)).toHaveLength(1)
  })

  it('the panel only with a chat-panel context AND the page\'s record; else the dock', () => {
    expect(chatTargetOf('dock', { door: true, record: true })).toBe('dock')
    expect(chatTargetOf('panel', { door: true, record: true })).toBe('panel')
    expect(chatTargetOf('panel', { door: false, record: true })).toBe('dock')
    expect(chatTargetOf('panel', { door: true, record: false })).toBe('dock')
    expect(frame(baseBand, { props: { chatTarget: 'panel' }, chat: chatPanel() }).match(/<aside/g)).toHaveLength(1) // no record
  })

  it('item 6 — NO panel context (the slot\'s stub, a window page, a design case, a unit render): today\'s dock, node for node', () => {
    expect(frame(baseBand, { props: PANEL })).toBe(frame(baseBand, { props: { record: ORDER } }))
    expect(frame(baseBand, { props: PANEL })).toContain('class="fw-rcf has-thread is-hidden"')
    // owr-s1-4 (moved pin): S1's host provides no context without a signed-in session (a design case, a unit render).
    const host = readFileSync(new URL('../chat-panel/OfficeChatPanel.tsx', import.meta.url), 'utf8')
    expect(host).toContain('if (!session) return <>{children}</>')
    // Never a portal on the server render: the portal waits for `mounted` (set in an effect, which a server render never runs).
    expect(source).toContain('const [mounted, setMounted] = useState(false)')
    expect(source).toContain('useEffect(() => setMounted(true), [])')
    expect(source).toContain('mounted && panelShowsHere && panel?.recordHost')
  })

  it('item 1 — with the panel: no dock aside, no full-width view (no Back, no `thread=open`), the frame hands `width: null`', () => {
    const html = frame(baseBand, { props: PANEL, chat: chatPanel() })
    expect(html).not.toContain('<aside')
    expect(html).not.toContain('fw-rcf-dock')
    expect(html).not.toContain('fw-rcf-back')
    expect(html).not.toContain('has-thread')
    expect(html).toContain('class="fw-rcf is-panel"')
    expect(html).toContain('data-view="body"')
    expect(html).toContain('data-width="null"')
    expect(html).toContain('data-mode="docked"')
    expect(source).toContain("const viewOpen = !toPanel && viewOpenOf(params?.get(THREAD_PARAM) ?? null)")
    expect(source).toContain("const mode: FrameMode = toPanel ? 'docked' : frameMode(docked ? DOCK_FROM : DOCK_FROM - 1)")
    expect(source).toContain("width: mode === 'docked' && !toPanel ? width : null")
    // The arrival that asked for the conversation opens the panel at the record instead of writing `thread=open`.
    expect(source).toMatch(/if \(toPanel\) openPanel\(\)[^\n]*\n\s*else if \(!window\.matchMedia\(`\(min-width: \$\{DOCK_FROM\}px\)`\)\.matches\) next\.set\(THREAD_PARAM, 'open'\)/)
  })

  it('item 2 — the frame OFFERS its record (type, id, its words) on mount and releases it on unmount', () => {
    expect(source).toContain('{ type: ownType, id: ownId, label: threadLabel }')
    const offer = frameSource('useEffect(() => {\n    if (!panelRecord) return', '}, [panelRecord])')
    expect(offer).toContain('panelRef.current?.offer(panelRecord)')
    expect(offer).toContain('return () => panelRef.current?.release(panelRecord)')
  })

  it('item 3 — showThread, openDoor (and discuss, compose, showInThread through showThread) and the band\'s Chat open the panel AT the record first', () => {
    expect(source).toMatch(/const showThread = useCallback\(\(\) => \{\s*if \(mode === 'docked'\) sizes\.show\(\)\s*else if \(!viewOpen\) openView\(\)\s*if \(toPanel\) openPanel\(\)/)
    const door = frameSource('const openDoor = useCallback(', 'const openFiles')
    expect(door.indexOf('if (toPanel) openPanel()')).toBeGreaterThan(-1)
    expect(door.indexOf('if (toPanel) openPanel()')).toBeLessThan(door.indexOf('setDoor({ door: asked'))
    for (const ask of ['const discuss = useCallback', 'const showInThread = useCallback', 'const compose = useCallback']) {
      const body = frameSource(ask, '[showThread')
      expect(body.indexOf('showThread()'), ask).toBeGreaterThan(-1)
      expect(body.indexOf('showThread()'), ask).toBeLessThan(body.search(/set(Discuss|Show|Compose)Ask\(/))
    }
    expect(source).toContain('if (panelRecord) panelRef.current?.open(panelRecord)')
    // The band's Chat (a page that has Chat in its band: `chatInBand`, W12) toggles the panel at the record: "Chat" (n from the thread's
    // own count). owr-b-32 (32.11, pins moved): a PLAIN button whether or not the panel shows the record — no tonal tint, no pressed
    // state (the design's band Chat is the plain `.btn`, prototype js/chat.js:36; the top bar's Chat is the one that fills, v2.css:490);
    // it still names the panel it controls.
    const withChat = { ...baseBand, chatInBand: true }
    const chatTag = (html: string): string => {
      const at = html.indexOf('aria-controls="office-chat-panel"')
      return at < 0 ? '' : html.slice(html.lastIndexOf('<button', at), html.indexOf('>', at) + 1)
    }
    const closed = frame(withChat, { props: PANEL, chat: chatPanel() })
    expect(textOf(closed)).toContain('Chat')
    expect(closed).toContain('aria-controls="office-chat-panel"')
    const here = frame(withChat, { props: PANEL, chat: chatPanel({ isOpen: true, showing: ORDER_PANEL }) })
    const elsewhere = frame(withChat, { props: PANEL, chat: chatPanel({ isOpen: true, showing: { type: 'SalesOrder', id: 'another', label: 'Another' } }) })
    for (const html of [closed, here, elsewhere]) {
      const tag = chatTag(html)
      expect(tag).toMatch(/^<button /)
      expect(tag).toContain('class="nds-btn sm"')
      expect(tag).not.toContain('tonal')
      expect(tag).not.toContain('aria-pressed')
    }
    expect(source).not.toContain("variant={panelShowsHere ? 'tonal' : 'secondary'}")
    expect(source).not.toContain('aria-pressed={panelShowsHere}')
    expect(source).toContain('onClick={togglePanel}')
    expect(source).toContain('if (panelRecord) panelRef.current?.toggle(panelRecord)')
    // No conversation for this person here: no Chat door either.
    expect(frame(withChat, { props: PANEL, chat: chatPanel(), thread: false })).not.toContain('Meta+J Control+J')
  })

  it('item 4 — the thread is portaled into the panel inside the frame\'s own FrameContext while the panel shows the record; closed, it is not built', () => {
    // A server render is never a portal: open or closed, no thread in the page that arrives, so nothing of it is asked before it shows.
    for (const chat of [chatPanel({ isOpen: true, showing: ORDER_PANEL }), chatPanel()]) {
      const html = frame(baseBand, { props: PANEL, chat })
      expect(html).toContain('class="fw-rcf is-panel"')
      expect(html).not.toContain('stand-in-thread')
      expect(html).not.toContain('fw-rcf-held')
    }
    const provider = frameSource('<FrameContext.Provider value={state}>', '</FrameContext.Provider>')
    expect(provider).toContain('createPortal(thread, panel.recordHost)')
    expect(provider).toContain('<div className="fw-rcf-held" hidden inert aria-hidden="true">')
    // Hidden, it is held for one thing only: a file that the body opens, shown by the thread's viewer over the page.
    expect(provider).toContain(': heldForFile')
    expect(source).toContain('if (!panelShowsHere) startTransition(() => setHeldForFile(true))')
    // Closed, "Chat · n new" is the frame's own small question.
    expect(provider).toContain('<ClosedChatCount record={pageRecord} onCount={setFresh} />')
    // Open, the count, the followers and the draft stay the thread's own: the frame keeps reportNew / reportFollowers on the state.
    expect(source).toContain('reportNew: setFresh,')
    expect(source).toContain('...(hasThread ? { followers, reportFollowers } : {})')
  })

  it('item 5 — ⌘J toggles the panel at the record; Esc no longer restores a "full" dock width', () => {
    expect(source).toContain('latest.current = toPanel ? { toggle: togglePanel, width: null, choose } : { toggle, width, choose }')
    expect(source).toMatch(/if \(isThreadKey\(event\)\) \{\s*event\.preventDefault\(\)\s*latest\.current\.toggle\(\)/)
    expect(source).toContain("if (event.key !== 'Escape' || latest.current.width !== 'full' || event.defaultPrevented) return")
  })
})

describe('owr-b-3 W12: Chat and ⋯ in a design band only where the design draws them (the product page: S4 owr-s4-6)', () => {
  const PANEL = { chatTarget: 'panel' as const, record: ORDER }
  // S4's product band (prototype prod.js `prodBand`): ‹ Products · picture · CODE · name · chips · Product sheet (PDF) · ONE main.
  const product: RecordBand = {
    back: createElement('a', { href: '/w/demo/products/styles' }, 'Products'),
    title: 'ST-0005 · Rain over-jacket',
    status: createElement('span', null, 'Draft'),
    primary: createElement('span', null, createElement('button', { type: 'button' }, 'Product sheet (PDF)'), createElement('button', { type: 'button' }, 'Release revision 1')),
    more: [{ id: 'archive', label: 'Archive…' }],
    design: true,
    noMore: true,
  }

  it('the rule (model.ts bandChatOf): Chat with `chatInBand`; without it only while the conversation still lives in the dock', () => {
    expect(bandChatOf({ chatInBand: true, toPanel: true })).toBe(true)
    expect(bandChatOf({ chatInBand: true, toPanel: false })).toBe(true)
    expect(bandChatOf({ chatInBand: false, toPanel: false })).toBe(true) // the dock's only door
    expect(bandChatOf({ chatInBand: false, toPanel: true })).toBe(false) // the top bar's Chat opens the panel at this record
    expect(source).toContain('readonly chatInBand?: boolean')
    expect(source).toContain('readonly noMore?: boolean')
  })

  it('the product band (design, `noMore`, no `chatInBand`) with the chat panel: no Chat, no ⋯ — though the page has actions', () => {
    const html = frame(product, { props: PANEL, chat: chatPanel(), slot: { ...SLOT, status: undefined } })
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('Meta+J Control+J')
    expect(html).not.toContain('fw-band-print')
    expect(html).not.toContain('fw-live')
    const text = textOf(html)
    const at = ['Products', 'ST-0005 · Rain over-jacket', 'Draft', 'Product sheet (PDF)', 'Release revision 1'].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(text).not.toMatch(/\bChat\b/)
  })

  it('the same band while the conversation lives in the dock (target `dock`): the band keeps the dock\'s Chat, still no ⋯', () => {
    const html = frame(product, { props: { record: ORDER }, slot: { ...SLOT, status: undefined } })
    expect(html).toContain('aria-keyshortcuts="Meta+J Control+J"')
    expect(html).not.toContain('aria-haspopup="menu"')
  })

  it('the order page keeps Chat in its band with the panel; a design page without `chatInBand` has none', () => {
    expect(frame({ ...baseBand, chatInBand: true }, { props: PANEL, chat: chatPanel() })).toContain('aria-keyshortcuts="Meta+J Control+J"')
    expect(frame(baseBand, { props: PANEL, chat: chatPanel() })).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
    // The order page says so in the band it draws from the flow, whatever else that band has. It has ONE ⋯, in its band: no `doorsOnPage`.
    const order = readFileSync(new URL('../../sales/orders/record/view/OrderRecordView.tsx', import.meta.url), 'utf8')
    expect(order).toMatch(/\.\.\.\(model\.flow \? \{ design: true,[^}]*\bchatInBand: true\b/)
  })
})

describe('owr-b-3 F1: the band\'s People faces slot (S1 owr-s1-6)', () => {
  it('without the office chat panel the slot draws nothing; the frame draws it only where the page passes no People and names its record', () => {
    expect(render(createElement(BandPeopleFaces, { record: ORDER }))).toBe('')
    const html = frame(baseBand, { props: { record: ORDER } })
    expect(html).not.toContain('fw-rcf-people')
    expect(frame({ ...baseBand, people: createElement('button', { type: 'button' }, '3 people') }, { props: { record: ORDER } })).toContain('fw-rcf-people')
    expect(source).toContain(': pageRecord ? <BandPeopleFaces record={pageRecord} /> : null')
    // owr-s1-6 filled the slot (this pin moved to the new truth in that PR): S1's ONE people read; nothing without the panel or a people read.
    const slot = readFileSync(new URL('./BandPeopleFaces.tsx', import.meta.url), 'utf8')
    expect(slot).toContain('filled by S1 owr-s1-6')
    expect(slot).toContain('export function BandPeopleFaces({ record }: BandPeopleFacesProps): ReactElement | null')
    expect(slot).toContain('if (!panel || !api || !chat) return null')
  })
})
