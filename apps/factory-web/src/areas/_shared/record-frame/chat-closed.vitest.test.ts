import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { FRAME_CHAT_TARGET } from '../../../lib/record-frame/model'
import { namesMessage, threadButtonWords } from './model'

/**
 * owb-of-lm16 (LOOK MATCH office shell; prototype: the chat is closed until the band's Chat opens it, "Chat · 2 new") → owr-s1-4 (moved to
 * the new truth, never loosened): every record page's conversation lives in the ONE chat panel, CLOSED on arrival; an address that asks
 * for it (`?thread=`, `?tab=activity`), ⌘J and the band's Chat open the PANEL at the record (never the dock, never a full-width view);
 * the frame's button still says "Chat" / "Chat · n new". Without the office shell (no panel) the dock stays, closed on arrival.
 */

const frame = readFileSync(new URL('./RecordFrame.tsx', import.meta.url), 'utf8')
const office = readFileSync(new URL('../chat-panel/OfficeChatPanel.tsx', import.meta.url), 'utf8')
const core = readFileSync(new URL('../../../lib/chat-panel/use-chat-panel.ts', import.meta.url), 'utf8')

describe('owr-s1-4: the chat closed on arrival, opened in the panel at the record; the button says Chat', () => {
  it("the conversation's place is the panel; the panel starts closed", () => {
    expect(FRAME_CHAT_TARGET).toBe('panel')
    expect(core).toContain('useReducer(chatReducer, CLOSED)')
  })
  it("?thread= / ?tab=activity / ⌘J / the band's Chat open the PANEL at the record", () => {
    // An address that asks for the conversation: the panel at the record (BASE's frame, item 3), never `thread=open`.
    expect(frame).toContain('if (!asked.openThread && toPanel && showsOnArrival(window.location.search)) openPanel()')
    expect(frame).toContain("if (toPanel) openPanel() // owr-b-3 (items 1, 3)")
    // One message (a notice, a copied link): the panel at it.
    expect(frame).toContain('else if (!asked.openThread && toPanel && namesMessage(window.location.search)) openPanel()')
    expect([namesMessage('?message=m-1'), namesMessage('?tab=lines'), namesMessage(''), namesMessage(null)]).toEqual([true, false, false, false])
    // ⌘J toggles the panel at the record; the band's Chat too (aria-controls names the panel).
    expect(frame).toContain('latest.current = toPanel ? { toggle: togglePanel, width: null, choose } : { toggle, width, choose }')
    expect(frame).toContain('aria-controls={panel?.panelId}')
    expect(frame).toContain('aria-keyshortcuts="Meta+J Control+J"')
    // The panel's side: open (the frame's ask), toggle (the band's Chat and ⌘J; the top bar's with null).
    expect(office).toContain('open: (record) => coreRef.current.openAt(targetOf(record))')
    expect(office).toContain('if (now.isOpen && now.shown && sameTarget(now.shown, record)) now.close()')
  })
  it('without the office shell the dock stays, closed on arrival', () => {
    expect(frame).toContain('closed = true /* B-TH-269 · owb-of-lm16')
    expect(frame).toContain('startHidden: closed')
  })
  it('"Chat", "Chat · 2 new", "Chat · 99+ new" in English and Italian; no keys hint drawn on the button', () => {
    expect(threadButtonWords(0).key).toBe('thread.button')
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['record-frame']!
      expect(words['thread.button'], locale).toBe('Chat')
      expect(words['thread.buttonMany'], locale).toContain('Chat · 99+')
    }
    expect(frame).not.toContain('className="fw-rcf-keys"')
  })
})
