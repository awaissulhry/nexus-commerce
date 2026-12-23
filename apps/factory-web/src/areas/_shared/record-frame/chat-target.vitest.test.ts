import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { ChatPanelContext, type ChatPanel } from '../../../lib/record-frame/chat-panel'
import { FRAME_CHAT_TARGET } from '../../../lib/record-frame/model'
import { menuRows } from '../../../lib/record-thread/head/model'
import { demoHead } from '../../../lib/record-thread/head/fixtures'
import { render } from '../../../lib/record-thread/parts/testing'
import { RecordFrame, type RecordBand } from './RecordFrame'

/**
 * owr-s1-4 step 4.3 — the NEW TRUTH of the record frame's chat (the dock rule, C1–C4): with the office shell's chat panel the frame draws
 * no dock (`fw-rcf-dock`), its band's Chat names the panel (`aria-controls`), its thread is portaled into the panel (`createPortal(thread`)
 * — so every door of the dock rides along: office notes, approvals, Discuss, files, pins, drafts, done (one pin per door below: its
 * handler is still wired through the portaled element). Without a panel (a window page, a unit render) the dock as today.
 */
const frameSource = readFileSync(new URL('./RecordFrame.tsx', import.meta.url), 'utf8')
const docked = readFileSync(new URL('../record-thread/DockedOfficeThread.tsx', import.meta.url), 'utf8')
const column = readFileSync(new URL('../../../lib/record-thread/RecordThread.tsx', import.meta.url), 'utf8')
const head = readFileSync(new URL('../../../lib/record-thread/head/view/RecordThreadHead.tsx', import.meta.url), 'utf8')
const pick = readFileSync(new URL('../record-thread/ThreadPick.tsx', import.meta.url), 'utf8')

const ORDER = { type: 'SalesOrder', id: '0190f0e2-3333-7000-8000-000000000002' }
const band: RecordBand = { back: createElement('a', { href: '/w/demo/sales/orders' }, 'Orders'), title: 'SO-2026-0142', design: true, chatInBand: true }
const panel = (over: Partial<ChatPanel> = {}): ChatPanel => ({ open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-x', ...over })
const draw = (context: ChatPanel | null) => {
  let node: ReactNode = createElement(RecordFrame, { recordType: 'SalesOrder', personId: 'u1', band, thread: createElement('div', { className: 'stand-in-thread' }, 'messages'), threadLabel: 'SO-2026-0142', record: ORDER, children: createElement('p', null, 'body') })
  if (context) node = createElement(ChatPanelContext.Provider, { value: context }, node)
  return render(node)
}

describe('the record frame with the office chat panel (FRAME_CHAT_TARGET = panel)', () => {
  it('no dock; the band\'s Chat names the panel; the closed thread is not built until the panel shows the record', () => {
    expect(FRAME_CHAT_TARGET).toBe('panel')
    const html = draw(panel())
    expect(html).not.toContain('class="fw-rcf-dock"')
    expect(html).toContain('class="fw-rcf is-panel"')
    expect(html).toContain('aria-controls="fw-chat-panel-x"')
    expect(html).not.toContain('fw-rcf-held')
    expect(html).not.toContain('stand-in-thread')
    expect(frameSource).toContain('createPortal(thread, panel.recordHost)')
  })
  it('without a panel (no office shell): today\'s dock', () => {
    expect(draw(null)).toContain('class="fw-rcf-dock"')
  })
})

describe('every dock door rides along into the panel (the thread is the same element, portaled inside its own FrameContext)', () => {
  it('internal notes: the same Composer in the portaled column (Office note ↔ Reply, @ office people)', () => {
    expect(column).toContain('<Composer')
    expect(column).toContain('keyMode(event.key, composerModes(composer.context), inField)')
  })
  it('approvals: the head door `approve` in the panel head\'s ⋮; an arrival `panel=approvals` opens the panel at the record first', () => {
    expect(menuRows(demoHead({ width: null })).some((row) => row.kind === 'door' && row.door === 'approve')).toBe(true)
    expect(docked).toContain("else if (door === 'approve')")
    expect(frameSource).toContain('if (asked.door) setDoor({ door: asked.door, record: pageRecordRef.current })')
    expect(frameSource).toContain('if (toPanel) openPanel() // owr-b-3 (items 1, 3)')
  })
  it('Discuss: the frame opens the panel at the record, then the thread reads the ask (About: … on Office note)', () => {
    expect(frameSource).toMatch(/const discuss = useCallback\(\s*\(ask: DiscussAsk\) => \{\s*showThread\(\)\s*setDiscussAsk\(ask\)/)
    expect(frameSource).toContain('if (toPanel) openPanel() // owr-b-3 (item 3): with the panel, the panel AT the record')
    expect(docked).toContain('frame?.discussAsk')
  })
  // owr-s1-13 (look r8, moved): the design's chat head has no Files icon — Files is a row of the panel head's ⋮ at every width.
  it('files: the Files row in the panel head\'s ⋮ (no icon in the head); the frame\'s openFiles still reaches the thread', () => {
    expect(head).not.toContain('{!narrow && model.files && <FilesButton count={model.files.count} onFiles={actions?.onFiles} />}')
    expect(head).toContain("id: 'files', label: t('files.label', { count: model.files.count })")
    expect(frameSource).toContain('...(hasThread ? { openFiles, filesAsk, clearFiles } : {})')
  })
  it('pins: the pinned bar under the panel head, unchanged', () => {
    expect(column).toContain('<PinnedBar pins={model.pinned} onJump={actions.onJump} />')
  })
  it('drafts: the device + server draft and its line ride with the composer; "Draft kept on SO-…" under the head (the pick\'s note)', () => {
    expect(column).toContain('hint={<DraftLine draft={model.kept ?? null} saved={model.saved ?? null} onRetry={actions.onRetryDraft} /* B-TH-287 */ />}')
    expect(column).toContain('{model.leaving && <LeaveConfirm')
    expect(head).toContain('{pickRows.note ? <p className="fw-thread-pick-line is-note">{pickRows.note}</p> : null}')
    expect(docked).toContain('useEffect(() => onDraft?.(draftKept), [onDraft, draftKept])')
  })
  it('done / open again: a ⋮ row of the panel head', () => {
    expect(menuRows(demoHead({ width: null, done: null, doneHeld: null })).some((row) => row.kind === 'done')).toBe(true)
  })
  it('also carried: the pick as a "Chat of" group, search, follow / mute / remind / task / share / owner / print / close', () => {
    expect(pick).toContain("heading: t('dock.chatOf')")
    expect(head).toContain('const panelItems = withPickRows(pickRows, [...moved, ...items])')
    expect(head).toContain("aria-label={t('search.open')}")
  })
})
