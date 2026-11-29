import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { FRAME_CHAT_TARGET } from '../../../lib/record-frame/model'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../shell/office/band-slot'
import { ChatPanelContext, type ChatPanel } from '../../../lib/record-frame/chat-panel'
import { BandPeopleFaces } from './BandPeopleFaces'
import { chatTargetOf, designDoorsOf, threadButtonWords } from './model'
import { RecordFrame, useRecordFrame, type RecordBand, type RecordFrameProps } from './RecordFrame'

/**
 * owr-b-3 (F1; plan § 1 group 2 "The ONE record band", § 3 D6 + D12; R2 F1, F4) — the record frame:
 *  - the frame's Chat says "Chat" / "Chat · n new" (n = the conversation's new messages; none: "Chat");
 *  - the design band draws a ⋯ ONLY when it holds an action — the page's own items or the shell's Print (Print INSIDE the ⋯, never a
 *    button beside it); the shell's live state is a quiet dot after the chips, not a word chip; a page that places those doors on its body
 *    (`doorsOnPage`: the order and Draft/Sent pages) gets none of them;
 *  - the chat target `dock │ panel` (default `dock`, owr-s1-4 flips it once) and its `panel` branch, S1's six items (owr-s1-4.md § Needs
 *    from BASE): no dock, the record offered / released, the asks open the panel at the record first, the thread portaled into the panel
 *    or held hidden, ⌘J toggles the panel, no context = today's dock;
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
  const PANEL = { chatTarget: 'panel' as const, record: ORDER }
  const frameSource = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)))

  it('the default is the dock; owr-s1-4 flips FRAME_CHAT_TARGET once; the frame reads it as its default', () => {
    expect(FRAME_CHAT_TARGET).toBe('dock')
    expect(source).toContain('chatTarget = FRAME_CHAT_TARGET /* owr-b-3 */')
    expect(source).toContain('readonly chatTarget?: FrameChatTarget')
    // With a panel in the shell but the default target: the dock, as today.
    expect(frame(baseBand, { props: { record: ORDER }, chat: chatPanel() }).match(/<aside/g)).toHaveLength(1)
  })

  it('the panel only with a chat-panel context AND the page\'s record; else the dock', () => {
    expect(chatTargetOf('dock', { door: true, record: true })).toBe('dock')
    expect(chatTargetOf('panel', { door: true, record: true })).toBe('panel')
    expect(chatTargetOf('panel', { door: false, record: true })).toBe('dock')
    expect(chatTargetOf('panel', { door: true, record: false })).toBe('dock')
    expect(frame(baseBand, { props: { chatTarget: 'panel' }, chat: chatPanel() }).match(/<aside/g)).toHaveLength(1) // no record
  })

  it('item 6 — NO panel context (the slot\'s stub, a window page, the print view, a design case, a unit render): today\'s dock, node for node', () => {
    expect(frame(baseBand, { props: PANEL })).toBe(frame(baseBand, { props: { record: ORDER } }))
    expect(frame(baseBand, { props: PANEL })).toContain('class="fw-rcf has-thread is-hidden"')
    const stub = readFileSync(new URL('../../../shell/office/chat/OfficeChatPanel.tsx', import.meta.url), 'utf8')
    expect(stub).toContain('return <>{children}</>') // the stub provides no context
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
    // The band's Chat toggles the panel at the record: "Chat" (n from the thread's own count), pressed while the panel shows it.
    const closed = frame(baseBand, { props: PANEL, chat: chatPanel() })
    expect(textOf(closed)).toContain('Chat')
    expect(closed).toContain('aria-pressed="false"')
    expect(closed).toContain('aria-controls="office-chat-panel"')
    expect(frame(baseBand, { props: PANEL, chat: chatPanel({ isOpen: true, showing: ORDER_PANEL }) })).toContain('aria-pressed="true"')
    expect(frame(baseBand, { props: PANEL, chat: chatPanel({ isOpen: true, showing: { type: 'SalesOrder', id: 'another', label: 'Another' } }) })).toContain('aria-pressed="false"')
    expect(source).toContain('onClick={togglePanel}')
    expect(source).toContain('if (panelRecord) panelRef.current?.toggle(panelRecord)')
    // No conversation for this person here: no Chat door either.
    expect(frame(baseBand, { props: PANEL, chat: chatPanel(), thread: false })).not.toContain('Meta+J Control+J')
  })

  it('item 4 — the thread is portaled into the panel inside the frame\'s own FrameContext while the panel shows the record; else held, hidden and inert', () => {
    const held = frame(baseBand, { props: PANEL, chat: chatPanel({ isOpen: true, showing: ORDER_PANEL }) }) // a server render: never a portal
    expect(held).toMatch(/<div class="fw-rcf-held" hidden="" inert="" aria-hidden="true"><div class="stand-in-thread">messages<\/div><\/div>/)
    expect(frame(baseBand, { props: PANEL, chat: chatPanel() })).toContain('class="fw-rcf-held"')
    const provider = frameSource('<FrameContext.Provider value={state}>', '</FrameContext.Provider>')
    expect(provider).toContain('createPortal(thread, panel.recordHost)')
    expect(provider).toContain('<div className="fw-rcf-held" hidden inert aria-hidden="true">')
    // The count, the followers and the draft stay the thread's own: the frame keeps reportNew / reportFollowers on the state.
    expect(source).toContain('reportNew: setFresh,')
    expect(source).toContain('...(hasThread ? { followers, reportFollowers } : {})')
  })

  it('item 5 — ⌘J toggles the panel at the record; Esc no longer restores a "full" dock width', () => {
    expect(source).toContain('latest.current = toPanel ? { toggle: togglePanel, width: null, choose } : { toggle, width, choose }')
    expect(source).toMatch(/if \(isThreadKey\(event\)\) \{\s*event\.preventDefault\(\)\s*latest\.current\.toggle\(\)/)
    expect(source).toContain("if (event.key !== 'Escape' || latest.current.width !== 'full' || event.defaultPrevented) return")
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
