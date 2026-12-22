import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/errors'
import { CATALOGUE } from '../../i18n/messages'
import { officeDeleteRight, portalDeleteRight } from '../../record-thread/card/model'
import { render, textOf } from '../../record-thread/parts/testing'
import { DESIGN_CHAT_API } from '../design-api'
import { deleteRefusalKey, deleteScopeOf, doneKeyOf, excerptOf, groupRefusalKey, lineKeyOf } from './model'
import { GroupDeleteWindow } from './GroupDeleteWindow'
import { infoSchema } from '../schemas' // owr-s1-9
import { MessageDeleteWindow } from './MessageDeleteWindow'
import { WhatItSaidWindow } from './WhatItSaidWindow'
import { readFileSync } from 'node:fs'

// owr-s1-10b: the DS Modal opens only in a browser (null until hydrated, then a portal: packages/ui Modal.tsx:240-242), so a static
// render of any window is ''. Here the factory Modal draws in place — its name, its body and its foot (as S2's progress.vitest does) —
// so the windows' own words and buttons are read; closed, it draws nothing.
vi.mock('../../i18n/ds-parts', async (original) => {
  const actual = await original<typeof import('../../i18n/ds-parts')>()
  const { createElement: h } = await import('react')
  // owr-s1-10: the window's size is drawn too (`data-size`), so its width is read.
  const Modal = ({ open, title, subtitle, children, footer, size }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown; size?: string }) =>
    open ? h('section', { role: 'dialog', 'data-size': size ?? 'sm' }, h('h2', null, title as never), subtitle ? h('p', null, subtitle as never) : null, children as never, h('footer', null, footer as never)) : null
  return { ...actual, Modal }
})

/**
 * owr-s1-5 step 5.4 — the delete windows: the may-rule per door and right (office owner: any message, for me or for everyone; portal
 * buyer: for everyone its own, for me any; everybody else: their own, for everyone), the words per scope (en + it; office "tu", portal "voi"), the `mailed` words, the
 * owner's "What it said", the group window and its 409 / 403 words.
 */
const refused = (code: string, status = 409) => new ApiError('conflict', status, 'refused', 'refused', undefined, [{ path: `refusal/${code}`, message: code }])

describe('who gets which button', () => {
  it('office: the owner (threads.erased.read) any message, both buttons; everybody else their own, for everyone', () => {
    expect(deleteScopeOf(officeDeleteRight(['threads.erased.read']), false)).toEqual({ forAll: true, forMe: true })
    expect(deleteScopeOf(officeDeleteRight(['threads.read', 'threads.post']), true)).toEqual({ forAll: true, forMe: false })
    expect(deleteScopeOf(officeDeleteRight(['threads.read', 'threads.post']), false)).toEqual({ forAll: false, forMe: false })
  })
  it('portal: the buyer (portal.chatGroups.manage) — for everyone on its own messages, for me on any; everybody else their own, for everyone', () => {
    const buyer = portalDeleteRight(['portal.chatGroups.manage'])
    expect(deleteScopeOf(buyer, true)).toEqual({ forAll: true, forMe: true })
    expect(deleteScopeOf(buyer, false)).toEqual({ forAll: false, forMe: true })
    expect(deleteScopeOf(portalDeleteRight(['portal.comment']), true)).toEqual({ forAll: true, forMe: false })
    expect(deleteScopeOf(portalDeleteRight(['portal.comment']), false)).toEqual({ forAll: false, forMe: false })
  })
  it('the muted line, the done words, the excerpt', () => {
    expect(lineKeyOf({ forAll: true, forMe: true })).toBe('del.all')
    expect(lineKeyOf({ forAll: false, forMe: true })).toBe('del.me')
    expect(doneKeyOf('EVERYONE')).toBe('del.doneAll')
    expect(doneKeyOf('ME')).toBe('del.doneMe')
    expect(excerptOf({ body: 'Perfect.', files: [] })).toEqual({ text: 'Perfect.' })
    expect(excerptOf({ body: '', files: [{ contentType: 'audio/webm' }] })).toEqual({ key: 'del.voice' })
    expect(excerptOf({ body: '', files: [{ contentType: 'image/jpeg' }] })).toEqual({ key: 'del.photo' })
  })
  it('refusals in words', () => {
    expect(deleteRefusalKey(refused('DELETE_OWN_ONLY', 403))).toBe('del.refusal.DELETE_OWN_ONLY')
    expect(deleteRefusalKey(new Error('x'))).toBe('del.refusal.other')
    expect(groupRefusalKey(refused('GROUP_FACTORY_WROTE'))).toBe('group.refusal.GROUP_FACTORY_WROTE')
    expect(groupRefusalKey(refused('NOT_YOUR_GROUP', 403))).toBe('group.refusal.NOT_YOUR_GROUP')
    expect(groupRefusalKey(refused('STALE'))).toBe('group.refusal.other')
  })
})

describe('the windows (en + it)', () => {
  const card = { who: 'Bianca Brand', you: false, time: '13:30', words: { text: 'Perfect. I send the measurements.' } } as const
  it('"Delete this message?" — the card, the line, Cancel · Delete for me · Delete for everyone (only the buttons the reader may use)', () => {
    const both = render(createElement(MessageDeleteWindow, { open: true, door: 'office', card, scope: { forAll: true, forMe: true }, onCancel: () => undefined, onDelete: () => undefined }))
    const text = textOf(both)
    expect(text).toContain('Delete this message?')
    expect(text).toContain('Bianca Brand · 13:30')
    expect(text).toContain('“For everyone” leaves the line “This message was deleted” in the chat.')
    expect(text).toMatch(/Cancel.*Delete for me.*Delete for everyone/)
    const me = textOf(render(createElement(MessageDeleteWindow, { open: true, door: 'portal', card: { ...card, you: false }, scope: { forAll: false, forMe: true }, onCancel: () => undefined, onDelete: () => undefined })))
    expect(me).toContain('You can take it out of your own view. The others still see it.')
    expect(me).not.toContain('Delete for everyone')
    const it = textOf(render(createElement(MessageDeleteWindow, { open: true, door: 'portal', card, scope: { forAll: true, forMe: true }, onCancel: () => undefined, onDelete: () => undefined }), 'it'))
    expect(it).toContain('Eliminare questo messaggio?')
    expect(it).toContain('Eliminate per voi')
    expect(it).toContain('Eliminate per tutti')
    expect(render(createElement(MessageDeleteWindow, { open: false, door: 'office', card, scope: { forAll: true, forMe: true }, onCancel: () => undefined, onDelete: () => undefined }))).toBe('')
  })
  it('"What it said" — Deleted by {name} · {time}, the old text, Close', () => {
    const html = textOf(render(createElement(WhatItSaidWindow, { open: true, byName: 'Otto Owner', time: '10:41', text: 'The old words.', onClose: () => undefined })))
    expect(html).toContain('What it said')
    expect(html).toContain('Deleted by Otto Owner · 10:41')
    expect(html).toContain('The old words.')
    expect(html).toContain('Close')
  })
  it('"Delete this group?" — picture + name · "5 messages · 4 people" · the line · Cancel · Delete the group', () => {
    const html = textOf(render(createElement(GroupDeleteWindow, { open: true, door: 'office', api: DESIGN_CHAT_API, group: { id: 'g', version: 1, name: 'Leather samples for 2027', picture: null, messages: 5, people: 4 }, onClose: () => undefined, onDeleted: () => undefined })))
    expect(html).toContain('Delete this group?')
    expect(html).toContain('Leather samples for 2027')
    expect(html).toContain('5 messages · 4 people')
    expect(html).toContain('The group and its messages go away for everyone. The history keeps who deleted it and when.')
    expect(html).toMatch(/Cancel.*Delete the group/)
  })
  it('owr-s1-9: the info read keeps messageCount (the window\'s "{n} messages"); a bad value or none reads null / absent, never a made-up count', () => {
    const base = {
      kind: 'GROUP',
      title: { ref: null, customerSeq: null, subject: null, groupName: 'Leather samples for 2027', customerName: null, companyName: null },
      picture: { kind: 'GROUP', tone: 'orange', icon: 'layers', photoFileId: null },
      life: null,
      memberCount: 4,
      counts: { photos: 0, files: 0, voice: 0 },
      madeBy: null,
      problem: null,
      may: { rename: false, picture: false, delete: true, addPeople: false, openOrder: false },
    }
    expect(infoSchema.parse({ ...base, messageCount: 7 }).messageCount).toBe(7)
    expect(infoSchema.parse({ ...base, messageCount: null }).messageCount).toBeNull()
    expect(infoSchema.parse({ ...base, messageCount: 'seven' }).messageCount).toBeNull()
    expect(infoSchema.parse(base).messageCount ?? null).toBeNull()
  })
  it('owr-s1-7b: no read counts the messages (messages null) — the line says the people alone, never a made-up count', () => {
    const html = textOf(render(createElement(GroupDeleteWindow, { open: true, door: 'portal', api: DESIGN_CHAT_API, group: { id: 'g', version: 3, name: 'Leather samples for 2027', picture: null, messages: null, people: 4 }, onClose: () => undefined, onDeleted: () => undefined })))
    expect(html).toContain('Leather samples for 2027')
    expect(html).toContain('4 people')
    expect(html).not.toMatch(/\d+ messages?/)
    expect(html).not.toContain(' · 4 people')
  })
  it('every word in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['del.title', 'del.all', 'del.me', 'office.forMe', 'portal.forMe', 'office.forAll', 'portal.forAll', 'del.doneAll', 'del.doneMe', 'del.mailed', 'group.delTitle', 'group.delLine', 'office.deleteGroup', 'group.deleted', 'group.count']) {
        expect(CATALOGUE[locale]['chat-panel']![key], `${locale} ${key}`).toBeTruthy()
      }
    }
  })
})

describe('owr-s1-10 — the windows as the design (look r28, r32; prototype chat.js chatModal, ui.js modalShell, v2.css:172-175 .bcard)', () => {
  const card = { who: 'Bianca Brand', you: false, time: '13:30', words: { text: 'Perfect. I send the measurements.' }, tone: 'emerald' } as const
  it('both windows are the design\'s 560 px (the DS md), so "Delete for everyone" stands in ONE row with Cancel and Delete for me', () => {
    const message = render(createElement(MessageDeleteWindow, { open: true, door: 'portal', card, scope: { forAll: true, forMe: true }, onCancel: () => undefined, onDelete: () => undefined }))
    expect(message).toContain('data-size="md"')
    const group = render(createElement(GroupDeleteWindow, { open: true, door: 'portal', api: DESIGN_CHAT_API, group: { id: 'g', version: 1, name: 'Samples 2028', picture: null, messages: 0, people: 1 }, onClose: () => undefined, onDeleted: () => undefined }))
    expect(group).toContain('data-size="md"')
  })
  it('the message card: the face 36 in the writer\'s colour (the bubble\'s tone), "<name> · <time>", the words', () => {
    const html = render(createElement(MessageDeleteWindow, { open: true, door: 'office', card, scope: { forAll: true, forMe: true }, onCancel: () => undefined, onDelete: () => undefined }))
    expect(html).toMatch(/<span class="fw-rt-av is-px is-px-36 fw-rt-tone-emerald" aria-hidden="true">BB<\/span>/)
    expect(html).toContain('class="fw-cp-delcard"')
  })
  // owr-s1-17 (look r30, r31; prototype v2.css:603 `.bcard{border-radius:12px;box-shadow:var(--lift)}`): the card is lifted — radius 12
  // (moved from 10) and the design's faint lift, light and dark — in both windows (a message, a group)
  it('the card is the design\'s .bcard: white, a subtle line, the 4 px grey bar on its start side, radius 12, the lift, padding 12, gap 12', () => {
    const css = readFileSync(new URL('./delete.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const at = css.indexOf('.fw-cp-delcard {')
    const rule = css.slice(at, css.indexOf('}', at))
    for (const bit of ['background: var(--nds-surface);', 'border: 1px solid var(--nds-border-subtle);', 'border-inline-start: 4px solid var(--nds-border-strong);', 'border-radius: var(--nds-radius-2xl);', 'box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.05), 0 2px 8px rgb(var(--nds-shadow-rgb) / 0.04);', 'padding: 12px;', 'gap: 12px;', 'grid-template-columns: auto minmax(0, 1fr);']) expect(rule).toContain(bit)
    expect(rule).not.toContain('surface-raised')
    expect(rule).not.toContain('border-radius: 10px;')
    expect(css).toContain('.dark .fw-cp-delcard {\n  box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.25);')
    expect(css).toContain('.fw-cp-delcard + .fw-cp-delline {\n  margin-block-start: 14px;')
  })
  // owr-s1-17 (look r28, F1 "one person, one colour"): the reader's own message shows the reader's face in the shell's person tone (the
  // top bar's letters), never the bubble's hashed tone
  it('the reader\'s own message: the card\'s face is the own tone (the top bar\'s), whatever tone the host passed', () => {
    const own = render(createElement(MessageDeleteWindow, { open: true, door: 'portal', card: { ...card, you: true }, scope: { forAll: true, forMe: true }, onCancel: () => undefined, onDelete: () => undefined }))
    expect(own).toMatch(/<span class="fw-rt-av is-px is-px-36 fw-rt-tone-own" aria-hidden="true">BB<\/span>/)
    expect(own).not.toContain('fw-rt-tone-emerald')
  })
})

// ---- owr-s1-14 (look r29; prototype ui.js:304 `toast`: `setTimeout(… remove('show'), 2600)`) -------------------------------------------------
describe('owr-s1-14 — the done words leave by themselves after the design\'s toast time', () => {
  it('2600 ms, on the portal bar and the office notice — never a newer one', async () => {
    const { DONE_WORDS_MS } = await import('./model')
    expect(DONE_WORDS_MS).toBe(2600)
    const { readFileSync } = await import('node:fs')
    const portal = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(portal).toContain('doneTimer.current = setTimeout(() => setSaid((now) => (now === done ? null : now)), DONE_WORDS_MS)')
    const office = readFileSync(new URL('../../../areas/_shared/record-thread/use-message-delete.tsx', import.meta.url), 'utf8')
    expect(office).toContain('setTimeout(() => base.notify((now) => (now === done ? null : now)), DONE_WORDS_MS)')
  })
})
