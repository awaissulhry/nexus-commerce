import { describe, expect, it } from 'vitest'
import { everyCase, leftKeys, renderView, textOf } from '../../record-thread/parts/testing'
import { designScreen } from '../fixtures'
import { PanelCase } from './PanelCase'

/**
 * owr-s1-4 step 4.1 — the ONE chat panel, every design case in English and Italian (renderToString): an `<aside aria-label="Chat">`, the
 * edge a vertical `separator` in the Tab order with its values, "Show" tabs with `aria-selected`, rows that are buttons, the states
 * (status / alert / empty), "No message yet", the floor door (no New group, no tabs, no close). The panel draws New group only for a reader
 * the host's extras say may make one (owr-s1-6; no door to nothing).
 */
const cases = Object.fromEntries(designScreen.cases.map((entry) => [entry.id, entry.model]))
const draw = (id: string, locale: 'en' | 'it' = 'en') => renderView(PanelCase, cases[id]!, locale)

describe('SCR-006-panel — every case, en + it', () => {
  it('no key left on screen, an aside named Chat', () => {
    for (const [locale, id, html] of everyCase(designScreen)) {
      expect(leftKeys(html, ['list', 'row', 'office', 'portal', 'general', 'group', 'order', 'head', 'keys', 'panel']), `${locale} ${id}`).toEqual([])
      expect(html, `${locale} ${id}`).toMatch(/<aside[^>]*aria-label="Chat"/)
    }
  })
})

describe('the list', () => {
  it('head "Chats" · close; one row of filters All · Unread n · Orders · Groups as tabs (aria-selected); rows are buttons', () => {
    const html = draw('office-list')
    expect(textOf(html)).toContain('Chats')
    expect(html).toContain('aria-label="Close the chat"')
    expect(html).toContain('role="tablist"')
    expect(html.match(/role="tab"/g)).toHaveLength(4)
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>All</)
    expect(textOf(html)).toMatch(/All Unread 2 Orders Groups/)
    expect(html.match(/<button type="button" class="fw-cp-row/g)!.length).toBeGreaterThanOrEqual(5)
    expect(textOf(html)).toContain('No message yet')
    expect(textOf(html)).toContain('2 new messages') // said in words; the green pill is decorative
    // owr-s1-6: New group shows only with the host's right (ChatPeopleHostProvider `mayMakeGroups`); a design case has no host: no door
    expect(html).not.toContain('New group')
  })
  it('Italian: Chat · Tutte · Da leggere · Ordini · Gruppi; the portal says "voi"', () => {
    expect(textOf(draw('office-list', 'it'))).toMatch(/Tutte Da leggere 2 Ordini Gruppi/)
    expect(draw('portal-list', 'it')).toContain('aria-label="Chiudete la chat"')
    expect(draw('office-list', 'it')).toContain('aria-label="Chiudi la chat"')
  })
  it('the portal: General first; "The factory" for an author not given to the brand (C1)', () => {
    const text = textOf(draw('portal-list'))
    expect(text.indexOf('Seed Factory A · General')).toBeLessThan(text.indexOf('Your order 14'))
    expect(text).toContain('The factory:')
  })
  it('the states: reading (status), failed + Try again (alert), empty', () => {
    expect(draw('reading')).toMatch(/role="status"[^>]*>Reading your chats…/)
    expect(draw('failed')).toMatch(/role="alert"/)
    expect(textOf(draw('failed'))).toContain('The chats could not be read. Try again')
    expect(textOf(draw('empty'))).toContain('No chat here.')
  })
})

describe('the edge and the width', () => {
  it('a vertical separator in the Tab order, 320–760, now = the width', () => {
    const html = draw('office-list')
    expect(html).toMatch(/role="separator"[^>]*aria-orientation="vertical"/)
    expect(html).toContain('aria-valuemin="320"')
    expect(html).toContain('aria-valuemax="760"')
    expect(html).toContain('aria-valuenow="400"')
    expect(html).toMatch(/class="fw-cp-edge"[^>]*tabindex="0"/i)
    expect(html).toContain('aria-label="Drag to make the chat wider or narrower"')
    expect(html).toContain('title="Drag to change the width · double click: the usual width"')
    expect(draw('narrow')).toContain('aria-valuenow="320"')
    expect(draw('wide')).toContain('--fw-cp-w:760px')
  })
})

describe('one chat: the head ONE row', () => {
  it('back · picture + title + sub · close; Open the order for an order', () => {
    const html = draw('office-chat')
    expect(html).toContain('aria-label="Back to the chats"')
    expect(textOf(html)).toContain('Race suits 2027')
    expect(textOf(html)).toContain('SEED-SO-0107 · Seed Racing · Confirmed')
    expect(html).toContain('aria-label="Close the chat"')
    expect(html).toContain('aria-label="Open the order"')
    expect(html).toContain('href="/w/demo/sales/orders/so-0107"')
    expect(html).not.toContain('role="tablist"')
    // owr-s1-6 built the chat info (PROFILE_BUILT): the title block is ONE button that opens it (this pin moved to the new truth)
    expect(html).toMatch(/<button type="button" class="fw-cp-headb" aria-label="Open the chat info: Race suits 2027"/)
    expect(html).not.toContain('fw-cp-headb is-plain')
  })
})

describe('the floor door', () => {
  it('bigger targets (is-floor), no New group, no tabs, no close, no edge', () => {
    const html = draw('floor-list')
    expect(html).toContain('class="fw-cp is-floor is-beside"')
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('Close the chat')
    expect(html).not.toContain('role="separator"')
  })
})

// ---- owr-s1-14 (look r5; prototype app.js:76: a chat on screen, the focus nowhere → the field `.cd-in` takes it; never on the floor) -------
// owr-s1-17 (look r5, r7, r29): moved to the new truth — no phone exception (the design has none), the field is waited for up to
// FIELD_WAIT_MS (not 40 frames), and a focus that falls to nowhere while the chat is on screen comes back to the field (cp/focus.ts).
describe('owr-s1-14 + owr-s1-17 — a chat on screen puts the writing field in focus', () => {
  it('each chat shown (not only the panel\'s open); never on the floor; on a phone too; never while the focus is elsewhere', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(new URL('./ChatPanel.tsx', import.meta.url), 'utf8')
    expect(source).toContain("const chatOnScreen = view.kind === 'chat' ? `${view.chat.type}:${view.chat.id}` : null")
    expect(source).toContain('if (!chatOnScreen || floor || !element) return')
    expect(source).toContain('}, [chatOnScreen, floor])')
    expect(source).not.toContain("layout === 'phone') return")
    expect(source).not.toContain("layout !== 'phone') return box.focus()")
    // the field is watched while the thread reads (a change in the panel looks again), at most FIELD_WAIT_MS
    expect(source).toContain('const changes = new MutationObserver(soon)')
    expect(source).toContain('changes.observe(element, { childList: true, subtree: true })')
    expect(source).toContain('}, FIELD_WAIT_MS)')
    // the open's own focus: the box when it is there, on a PC and a phone
    expect(source).toMatch(/if \(box\) \{\s*box\.focus\(\)[^}]*?if \(document\.activeElement === box\) return\s*\}/)
  })
})

describe('owr-s1-17 — cp/focus.ts: when the writing field takes the focus (prototype app.js:76)', () => {
  const at = { opening: false, nowhere: false, inPanelFree: false, windowOpen: false, userLeft: false }
  it('a chat that comes on screen: the field takes the focus from nowhere or from a plain part of the panel, never from elsewhere', async () => {
    const { fieldTakesFocus } = await import('../focus')
    expect(fieldTakesFocus({ ...at, opening: true, nowhere: true })).toBe(true)
    expect(fieldTakesFocus({ ...at, opening: true, inPanelFree: true })).toBe(true)
    // a field, a menu, a window or a part outside the panel holds the focus on purpose
    expect(fieldTakesFocus({ ...at, opening: true })).toBe(false)
    // a press outside a window does not stop the opening (the row that opened the chat was pressed)
    expect(fieldTakesFocus({ ...at, opening: true, nowhere: true, userLeft: true })).toBe(true)
  })
  it('later: a focus that fell to nowhere comes back (look r29: the bin of a message deleted for everyone went away)', async () => {
    const { fieldTakesFocus } = await import('../focus')
    expect(fieldTakesFocus({ ...at, nowhere: true })).toBe(true)
    // never from a plain part of the panel once the chat is open (the person moved there), never after a press outside a window
    expect(fieldTakesFocus({ ...at, inPanelFree: true })).toBe(false)
    expect(fieldTakesFocus({ ...at, nowhere: true, userLeft: true })).toBe(false)
  })
  it('never while a window is open', async () => {
    const { fieldTakesFocus, BUSY_FOCUS, FIELD_WAIT_MS } = await import('../focus')
    expect(fieldTakesFocus({ ...at, opening: true, nowhere: true, windowOpen: true })).toBe(false)
    expect(fieldTakesFocus({ ...at, nowhere: true, windowOpen: true })).toBe(false)
    expect(BUSY_FOCUS).toBe('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')
    expect(FIELD_WAIT_MS).toBe(10_000)
  })
})

// ---- gh-lead-th8-focus (the browser flow's th8-dock, 2 runs of 3 on main): All of <customer> has no writing field, so the open's focus
// waited its 40 frames and then took the focus to the head's Back — away from the line the person had walked to with J / K.
describe('gh-lead-th8-focus — the open never takes the focus back from a part of the panel', () => {
  const line = { id: 'line' } as unknown as Element
  const opener = { id: 'opener' } as unknown as Element
  const panel: Element = { contains: (node: Node | null) => node === line || node === panel } as unknown as Element
  it('a line of the panel holds the focus: held; nowhere, the opener outside the panel or the panel itself: not held', async () => {
    const { focusHeldInPanel } = await import('../focus')
    expect(focusHeldInPanel(panel, line)).toBe(true)
    expect(focusHeldInPanel(panel, null)).toBe(false)
    expect(focusHeldInPanel(panel, opener)).toBe(false)
    expect(focusHeldInPanel(panel, panel)).toBe(false)
  })
  it('the open asks it after the field and before the first row or button (the field still comes first)', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(new URL('./ChatPanel.tsx', import.meta.url), 'utf8')
    const box = source.indexOf('if (document.activeElement === box) return')
    const held = source.indexOf('if (focusHeldInPanel(element, document.activeElement)) return')
    const fallback = source.indexOf("if ((view.kind === 'list' && row) || tries > 40) return (row ?? element.querySelector<HTMLElement>('button') ?? element).focus()")
    expect(box).toBeGreaterThan(0)
    expect(held).toBeGreaterThan(box)
    expect(fallback).toBeGreaterThan(held)
  })
})

describe('big: the list, the chat and its facts side by side', () => {
  it('three columns; the row of the open chat is marked; the chat needs no way back, no close and no way to the info', () => {
    const html = draw('big')
    expect(html).toMatch(/fw-cp-col is-list[\s\S]*fw-cp-col is-talk[\s\S]*fw-cp-col is-facts/)
    expect(html.match(/aria-current="true"/g)).toHaveLength(1)
    expect(html).toMatch(/class="fw-cp-row is-on"[^>]*data-chat="SalesOrder:so-0107"/)
    expect(html).not.toContain('aria-label="Back to the chats"')
    expect(html).not.toContain('role="separator"')
    // One close, the list's own; one search in the chat, one way to the order.
    expect(html.match(/aria-label="Close the chat"/g)).toHaveLength(1)
    const talk = html.slice(html.indexOf('is-talk'), html.indexOf('is-facts'))
    expect(talk).toContain('fw-rt-feed')
    expect(talk).not.toContain('Open the chat info')
    expect(html).toMatch(/<section[^>]*aria-label="The order"/)
  })
  it('one press makes it small again; small offers big only where the door has it', () => {
    expect(draw('big')).toMatch(/aria-label="Small: beside the page"[^>]*aria-pressed="true"/)
    expect(draw('office-list')).toMatch(/aria-label="Big: the list, the chat and the order side by side"[^>]*aria-pressed="false"/)
    expect(draw('portal-list')).not.toContain('fw-cp-size')
    expect(draw('big', 'it')).toContain('aria-label="Piccola: accanto alla pagina"')
  })
  it('no chat yet: the list, and one line that says what to do', () => {
    const html = draw('big-empty')
    expect(textOf(html)).toContain('Pick a chat')
    expect(html).not.toContain('is-facts')
    expect(html).not.toContain('aria-current="true"')
  })
})
