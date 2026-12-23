import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { Pill, Tag } from '@nexus/ui/primitives'
import { ChatPanelContext, type ChatPanel } from '../../../lib/record-frame/chat-panel'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { chipClassOf } from './band-chip'
import { bandOf, beforeOwnBody, brokenRulesOf, chipClassesOf, chipsOf, linesOf, mainOf } from './band-testing' // the ONE band test kit
import { ALL_OF_KEYS, FRAME_KEYS, frameKeysFor, OWN_BODY_LEFT_OUT } from './model'
import { RecordFrame, useRecordFrame, type RecordBand, type RecordFrameProps } from './RecordFrame'

/**
 * owr-b-24 (24.1; D12 row 40; owr-b-19 19.3's two reasons) — the record frame's opt-in `ownBody`: a page that lays out its own body
 * around its own thread (the project) gets the SAME design band as every record, while the frame holds no thread:
 *  - its children are drawn as they are (no `fw-rcf` body column, no dock) and OUTSIDE the frame's context (`useRecordFrame()` reads
 *    null: a thread in them sees no width and is never compact — reason 1);
 *  - it never offers its record to the office's chat panel (no panel branch, no held thread, no Chat door naming the panel — reason 2);
 *  - its Keyboard window leaves out the keys that act on a thread it does not hold (⌘J, ⌘↵, R; no All of <Customer>'s rows);
 *  - the band draws as every band (back · title · ref · ONE pill · flags · ONE main · ⋯ with the page's own lines only);
 *  - absent: every page exactly as today, byte for byte.
 */

// The DS Menu draws its lines only when opened in the browser; here a ⋯ draws them in place after its trigger (as every band test does).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement(
        'ul',
        null,
        items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})

const RECORD = { type: 'Project', id: 'd7d7d7d7-0000-4000-8000-000000000701' }
/** Reads the frame as a docked thread does (its width, its mode); `none` outside any frame. */
function Probe({ name }: { name: string }) {
  const frame = useRecordFrame()
  return createElement('i', { className: `probe-${name}`, 'data-width': String(frame?.width ?? null), 'data-mode': frame?.mode ?? 'none', 'data-phone': String(frame?.phone ?? false) })
}
const probeOf = (html: string, name: string): string => {
  const at = html.indexOf(`class="probe-${name}"`)
  return at < 0 ? '' : html.slice(at, html.indexOf('>', at))
}
const band: RecordBand = {
  back: createElement('a', { href: '/w/demo/products/projects' }, 'Projects'),
  title: 'FW27 airbag line',
  ref: 'Brand Alpha · PRJ-26-012',
  status: createElement(Pill, { tone: 'info', className: chipClassOf('info'), children: 'Active' }),
  meta: createElement(Tag, { tone: 'danger', className: chipClassOf('danger'), children: 'Overdue 7 d' }),
  primary: createElement('button', { type: 'button' }, 'Reopen'),
  more: [
    { id: 'edit', label: 'Edit details…' },
    { id: 'copy', label: 'Copy link' },
  ],
  moreLabel: 'More project actions',
  design: true,
}
const BODY = (): ReactNode => [createElement('div', { key: 'own', className: 'own-body' }, 'The page’s own body', createElement(Probe, { name: 'body' }))]
const panel = (over: Partial<ChatPanel> = {}): ChatPanel => ({ open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'office-chat-panel', ...over })

function frame(props: Partial<RecordFrameProps> = {}, options: { chat?: ChatPanel } = {}): string {
  let node: ReactNode = createElement(RecordFrame, {
    recordType: 'Project',
    personId: 'u1',
    band,
    thread: null,
    threadLabel: 'Thread of PRJ-26-012 · FW27 airbag line',
    children: BODY(),
    ...props,
  })
  if (options.chat) node = createElement(ChatPanelContext.Provider, { value: options.chat }, node)
  return render(node)
}
const THREAD = createElement('div', { className: 'stand-in-thread' }, 'messages')
const source = readFileSync(new URL('./RecordFrame.tsx', import.meta.url), 'utf8')

describe('owr-b-24 — absent, the frame is today’s, byte for byte', () => {
  // Every kind of page today: a docked thread, no thread, the panel as the chat target, the old band, a page's custom fields.
  const PAGES: readonly [string, Partial<RecordFrameProps>, { chat?: ChatPanel }][] = [
    ['design band + docked thread', { thread: THREAD }, {}],
    ['design band, no thread', {}, {}],
    ['the panel as the chat target', { thread: THREAD, record: RECORD, chatTarget: 'panel' }, { chat: panel() }],
    ['today’s band (no design)', { thread: THREAD, band: { ...band, design: undefined } }, {}],
    ['custom fields', { thread: THREAD, fields: createElement('section', { className: 'stand-in-fields' }, 'Custom fields') }, {}],
  ]

  it('no `ownBody`, `ownBody={false}` and `ownBody={undefined}` draw the same page', () => {
    for (const [name, props, options] of PAGES) {
      const today = frame(props, options)
      expect(frame({ ...props, ownBody: false }, options), name).toBe(today)
      expect(frame({ ...props, ownBody: undefined }, options), name).toBe(today)
    }
  })

  it('today’s parts stay: the body column, the dock, the frame’s context in the children', () => {
    const html = frame({ thread: THREAD })
    expect(html).toContain('class="fw-rcf has-thread is-hidden"')
    expect(html).toContain('class="fw-rcf-body"')
    expect(html.indexOf('class="fw-rcf-body"')).toBeLessThan(html.indexOf('class="own-body"'))
    expect(html).toContain('class="fw-rcf-dock"')
    expect(html).toContain('aria-keyshortcuts="Meta+J Control+J"')
    expect(probeOf(html, 'body')).toContain('data-mode="docked"')
    expect(probeOf(html, 'body')).toContain('data-width="forty"')
    const held = frame({ thread: THREAD, record: RECORD, chatTarget: 'panel' }, { chat: panel() })
    expect(held).toContain('class="fw-rcf is-panel"')
    expect(held).not.toContain('fw-rcf-held') // closed: not built
  })

  it('every read of `ownBody` in the frame folds to today’s expression when it is false (the default)', () => {
    const code = source.split('\n').filter((line) => /\bownBody\b/.test(line) && !/^\s*(\/\/|\*|\/\*\*)/.test(line))
    const KNOWN = [
      'readonly ownBody?: boolean',
      'ownBody = false /* owr-b-24 */ }: RecordFrameProps) {',
      "const toPanel = !ownBody && chatTargetOf(chatTarget, { door: panel !== null, record: Boolean(record?.type && record?.id) }) === 'panel'",
      'const hasThread = thread !== null && !ownBody //',
      'const viewOpen = !toPanel && viewOpenOf(params?.get(THREAD_PARAM) ?? null) && !ownBody //',
      '{ownBody ? (',
      "{frameKeysFor(pageRecord /* F-OP-206: All of <Customer>'s rows where the dock holds it */, { ownBody }",
    ]
    for (const line of code) expect(KNOWN.some((known) => line.includes(known)), line.trim()).toBe(true)
    for (const known of KNOWN) expect(code.filter((line) => line.includes(known)).length, known).toBe(1)
    // The other branch of `{ownBody ? (` is today's body column, unchanged.
    expect(source).toMatch(/\{ownBody \? \([\s\S]*?<OutsideFrame>[\s\S]*?<\/OutsideFrame>\s*\) : \(\s*<div\s+ref=\{root\}/)
    // frameKeysFor without the opt-in is today's list (the same array).
    for (const record of [{ type: 'WorkOrder' }, null, undefined]) expect(frameKeysFor(record, { ownBody: false })).toBe(frameKeysFor(record))
    expect(frameKeysFor({ type: 'SalesOrder' }, { ownBody: false })).toEqual(frameKeysFor({ type: 'SalesOrder' }))
  })
})

describe('owr-b-24 — with `ownBody`: the page’s children outside the frame’s context, as they are', () => {
  it('no body column, no dock: the children are drawn as they are, right after the band', () => {
    const html = frame({ ownBody: true })
    expect(html).not.toContain('fw-rcf-body')
    expect(html).not.toMatch(/class="fw-rcf[ "]/)
    expect(html).not.toContain('<aside')
    expect(html).toContain('<div class="own-body">The page’s own body')
    expect(html.indexOf('class="fw-rcf-dband')).toBeLessThan(html.indexOf('class="own-body"'))
  })

  it('a thread in the children reads NO frame: no width, never compact (the project’s thread today)', () => {
    const probe = probeOf(frame({ ownBody: true }), 'body')
    expect(probe).toContain('data-mode="none"')
    expect(probe).toContain('data-width="null"')
    expect(probe).toContain('data-phone="false"')
    // Not even inside another frame: its children's context is null whatever stands around.
    const outer = render(
      createElement(RecordFrame, { recordType: 'Quote', personId: 'u1', band: { back: createElement('a', { href: '/w/demo' }, 'Home'), title: 'Outer' }, thread: THREAD, threadLabel: 'Outer thread', children: createElement(RecordFrame, { recordType: 'Project', personId: 'u1', band, thread: null, threadLabel: 'Inner', ownBody: true, children: BODY() }) }),
    )
    expect(probeOf(outer, 'body')).toContain('data-mode="none"')
  })

  it('the band keeps the frame (a band part may still open the Keyboard window)', () => {
    const html = frame({ ownBody: true, band: { ...band, primary: createElement(Probe, { name: 'band' }) } })
    expect(probeOf(html, 'band')).not.toContain('data-mode="none"')
    expect(source).toContain('const openKeys = useCallback(() => setKeys(true), [])')
  })

  it('a thread passed anyway is not the frame’s: no dock, no Chat door, nothing of it drawn', () => {
    const html = frame({ ownBody: true, thread: THREAD })
    expect(html).not.toContain('stand-in-thread')
    expect(html).not.toContain('<aside')
    expect(html).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
    expect(textOf(bandOf(beforeOwnBody(html, 'own-body')))).not.toContain('Chat')
  })
})

describe('owr-b-24 — with `ownBody`: never an offer to the office chat panel', () => {
  it('a named record, the panel as the target and a chat panel around: no panel branch, no held thread, no Chat naming the panel', () => {
    for (const chat of [panel(), panel({ isOpen: true, showing: { type: RECORD.type, id: RECORD.id, label: 'Thread of PRJ-26-012' } })]) {
      const html = frame({ ownBody: true, thread: THREAD, record: RECORD, chatTarget: 'panel' }, { chat })
      expect(html).not.toContain('is-panel')
      expect(html).not.toContain('fw-rcf-held')
      expect(html).not.toContain('aria-controls="office-chat-panel"')
      expect(html).not.toContain('stand-in-thread')
    }
    // The offer and the portal hang on `toPanel` (panelRecord), which `ownBody` turns off before anything else.
    expect(source).toContain('const toPanel = !ownBody && chatTargetOf(')
    expect(source).toContain('const panelRecord = useMemo<ChatPanelRecord | null>(() => (toPanel && ownType && ownId ?')
    expect(source).toContain('if (!panelRecord) return\n    panelRef.current?.offer(panelRecord)')
  })
})

describe('owr-b-24 — with `ownBody`: the Keyboard window leaves out the keys of a thread the frame does not hold', () => {
  it('⌘J, ⌘↵ and R go; J / K, N, Esc stay; no All of <Customer>’s rows even for an order or a customer', () => {
    expect(OWN_BODY_LEFT_OUT).toEqual(['keys.thread', 'keys.step', 'keys.reply'])
    const words = (record: { type: string } | null) => frameKeysFor(record, { ownBody: true }).map((entry) => entry.words)
    for (const record of [null, RECORD, { type: 'SalesOrder' }, { type: 'Party' }]) expect(words(record)).toEqual(['keys.walk', 'keys.note', 'keys.esc'])
    for (const entry of ALL_OF_KEYS) expect(words({ type: 'SalesOrder' })).not.toContain(entry.words)
    expect(FRAME_KEYS.map((entry) => entry.words)).toEqual(['keys.thread', 'keys.step', 'keys.walk', 'keys.reply', 'keys.note', 'keys.esc'])
    // The window reads them with the opt-in, after the page's own keys.
    expect(source.indexOf('(band.keys ?? []).map((entry) =>')).toBeLessThan(source.indexOf('{frameKeysFor(pageRecord'))
    expect(source).toContain(', { ownBody } /* owr-b-24')
  })
})

describe('owr-b-24 — with `ownBody`: the band draws as every band', () => {
  it('the design band rule holds: ONE pill, the flag, ONE main, ONE ⋯ with the page’s own lines only', () => {
    const html = frame({ ownBody: true })
    const own = beforeOwnBody(html, 'own-body')
    expect(brokenRulesOf(own)).toEqual([])
    const read = bandOf(own)
    expect(textOf(read)).toContain('FW27 airbag line')
    expect(textOf(read)).toContain('Brand Alpha · PRJ-26-012')
    expect(chipClassesOf(chipsOf(read))).toEqual(['nds-pill info fw-band-chip is-blue', 'nds-tag danger fw-band-chip is-red'])
    expect(mainOf(read)).toBe('Reopen')
    expect(linesOf(read)).toEqual(['edit', 'copy'])
  })

  it('the band is the one the same page draws without the opt-in (no thread there either): only the body differs', () => {
    const own = bandOf(beforeOwnBody(frame({ ownBody: true }), 'own-body'))
    expect(own).toBe(bandOf(frame()))
    expect(own).toContain('class="fw-rcf-dband"')
  })
})
