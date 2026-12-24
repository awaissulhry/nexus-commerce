import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { createElement } from 'react'
import { designScreen as shellScreen } from '../fixtures'
import { followOf } from './model'
import { ChatPanelView } from './view/ChatPanelView'

/**
 * owr-s1-4 step 4.4 — the portal's ONE chat panel: a column of `.fw-pbody` after the page (no DS Drawer over it), General first, always
 * (even with no message: the server lists it first; the panel keeps it first), a PLAIN bell (the red count is Chat's), no phone search
 * icon ("/" still opens search), the band's Chat opens the panel at `band.chat`, and the open panel follows the page (C2).
 */
const shell = readFileSync(new URL('../PortalShell.tsx', import.meta.url), 'utf8')
const view = readFileSync(new URL('../view/PortalShellView.tsx', import.meta.url), 'utf8')
const draw = (id: string) => {
  const entry = shellScreen.cases.find((one) => one.id === id)!
  return render(createElement(shellScreen.view, { model: entry.model }), 'en')
}

describe('a column beside the page, not a Drawer', () => {
  it('the view draws the panel after the page inside .fw-pbody; the shell hands it (no Drawer, no ChatPanelView in the shell)', () => {
    expect(view.indexOf('{chatPanel')).toBeGreaterThan(view.indexOf('<footer className="fw-pfoot">'))
    expect(view.indexOf('{chatPanel')).toBeLessThan(view.indexOf('<BottomBar'))
    expect(shell).toContain('<PortalChatPanel core={chatCore} api={chats.api} panelId={chats.panelId}')
    expect(shell).not.toContain('<ChatPanelView')
    expect(shell).not.toMatch(/\bDrawer\b/)
  })
  it('the thin wrapper (S2\'s design case) draws the same panel: an aside, no Drawer', () => {
    const html = render(createElement(ChatPanelView, { model: { open: true, record: null, state: 'ready', rows: [] } }))
    expect(html).toMatch(/<aside[^>]*class="fw-cp is-portal is-beside"/)
    expect(html).not.toContain('nds-drawer')
    expect(textOf(html)).toContain('No chat here.')
    expect(render(createElement(ChatPanelView, { model: { open: false, record: null, state: 'ready', rows: [] } }))).toBe('')
  })
})

describe('the top bar', () => {
  it('the bell has its number as in the office (the Owner, 2026-12-23)', () => {
    expect(view).toContain('badge={bell && bell.unread > 0 ? bell.unread : undefined}')
    const html = draw('customer')
    const at = html.indexOf('fw-ptop-bell')
    expect(at).toBeGreaterThan(-1)
    expect(html.slice(at, html.indexOf('</button>', at))).toContain('nds-tbtn-badge')
  })
  it('no compact search icon on a phone ("/" still opens search)', () => {
    expect(view).not.toContain('fw-ptop-search-compact')
    expect(draw('customer')).not.toContain('fw-ptop-search-compact')
  })
  it('the top bar\'s Chat names the panel (aria-controls) and opens at the band\'s chat, else the list', () => {
    expect(view).toContain("...(model.chat.panelId ? { 'aria-controls': model.chat.panelId } : {})")
    expect(shell).toContain('setChat(chat.open ? { open: false } : chatOpensAt(band?.chat ?? (band?.ask ?')
  })
})

describe('the band\'s Chat and C2', () => {
  it('the band\'s Chat and an old ?tab=messages open the panel at band.chat (S2\'s pins stay true)', () => {
    expect(shell).toContain('setChat(chatOpensAt(chatHere))')
    expect(shell).toContain('<PortalThread key={`${chat.record.type}:${chat.record.id}`} type={chat.record.type} id={chat.record.id} />')
  })
  it('C2: the open panel follows the page — another order on screen shows ITS chat; a closed panel stays closed; the account is no order', () => {
    const a = { type: 'SalesOrder', id: 'a', label: 'Your order 14' }
    const b = { type: 'SalesOrder', id: 'b', label: 'Your order 15' }
    expect(followOf(true, b, 'SalesOrder:a')).toEqual(b)
    expect(followOf(true, a, 'SalesOrder:a')).toBeNull()
    expect(followOf(false, b, 'SalesOrder:a')).toBeNull()
    expect(followOf(true, { type: 'Party', id: 'p', label: null }, null)).toBeNull()
    expect(shell).toContain('const next = followOf(chatCore.isOpen, bandChat, followed.current)')
  })
  it('the band\'s People: web B\'s faces at an order\'s chat where the page sets no People (the stub draws nothing)', () => {
    expect(view).toContain('{!band.people && band.chat && chatPeople ? chatPeople')
    expect(shell).toContain("<PeopleFaces door=\"portal\" chat={bandChatKey} api={chats.api} />")
  })
})

describe('General first, always', () => {
  it('the rows read through the contract (pc/use-portal-chats → GET /portal/chat/conversations); General first in the panel', () => {
    const hook = readFileSync(new URL('./use-portal-chats.ts', import.meta.url), 'utf8')
    expect(hook).toContain("useChatPanelCore({ api, door: 'portal', personId, panelId, enabled })")
    const api = readFileSync(new URL('../../../lib/chat-panel/api.ts', import.meta.url), 'utf8')
    expect(api).toContain("const base = door === 'office' ? '/chat' : '/portal/chat'")
    const model = readFileSync(new URL('../../../lib/chat-panel/model.ts', import.meta.url), 'utf8')
    expect(model).toContain("return [...rows.filter((row) => row.kind === 'GENERAL'), ...rows.filter((row) => row.kind !== 'GENERAL')]")
  })
})
