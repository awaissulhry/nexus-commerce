import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, catalogueFor, createTranslator, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { dayOf } from '../lib/record-thread/parts/time'
import { ToldLine } from './basket/help/view/ToldLine'
import { BASKET_ID, chatRow, NOW } from './chat/fixtures'
import { chatTitleOf, listRowsOf, NO_FIND, type ChatWords } from './chat/model'
import { chatsNamed, listHitsOf } from './chat/search'
import { Composer, type ComposerModel } from './chat/view/Composer'
import { FindBar } from './chat/view/FindBar'
import { ChatFace } from './chat/view/parts'

/**
 * owr-s5-20 — the floor chat, the tablet, the design sheet (look/S5.md rows named per block). Written, run at the end (Owner rule
 * "checks only at the end"). Made-up codes and names only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const CODE = 'BN-NZ-0001J2-2'
const draw = (element: ReactElement, namespaces: readonly string[] = ['floor', 'floor-basket', 'floor-chat']) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [...namespaces]) }, element))
const chatWords = (locale: 'en' | 'it' = 'en'): ChatWords => ({ t: createTranslator(locale, catalogueFor(locale, 'floor-chat', 'office')), locale, today: dayOf(NOW) })

describe('step 1 — a basket\'s chat is named by the basket\'s NAME, never its card code (S5-2 (1), S5-3 (1), S5-3b (1))', () => {
  const rows = listRowsOf([chatRow('EVERYBODY'), chatRow('BASKET', { title: CODE })], {}, {}, chatWords())
  const basket = rows.find((row) => row.kind === 'BASKET')!

  it('the list row says "B-0001J2"; "Open the basket" keeps the card code; Floor · everybody keeps its words', () => {
    expect(basket.title).toBe('B-0001J2')
    expect(basket.basket).toMatchObject({ id: BASKET_ID, code: CODE })
    expect(rows.find((row) => row.kind === 'EVERYBODY')!.title).toBe('Floor · everybody')
    expect(chatTitleOf({ kind: 'BASKET', title: CODE }, chatWords().t)).toBe('B-0001J2')
    expect(chatTitleOf({ kind: 'BASKET', title: 'B-0405' }, chatWords().t)).toBe('B-0405')
    expect(chatTitleOf({ kind: 'EVERYBODY', title: null }, chatWords('it').t)).toBe('Reparto · tutti')
  })

  it('the search finds the chat by its name (prototype info.plain), not by the card code; a hit carries the row (its name)', () => {
    expect(chatsNamed(rows, 'B-0001J2').map((row) => row.key)).toEqual([BASKET_ID])
    expect(chatsNamed(rows, 'BN-NZ')).toEqual([])
    const hits = listHitsOf([{ key: BASKET_ID, messageId: 'm-1', text: 'late', face: 'OFFICE', name: null, kind: 'TEXT', at: NOW, file: null, seconds: null }], { q: 'late', kind: 'ALL', from: null }, rows, new Set(), chatWords())
    expect(hits[0]!.row!.title).toBe('B-0001J2')
  })

  it('the chat head, the list row and the hit row all draw the row\'s title (one name)', () => {
    expect(src('./chat/view/Conversation.tsx')).toContain("const title = row?.title ?? (model.key === EVERYBODY ? t('everybody.title') : t('head.chat'))")
    expect(src('./chat/view/FloorChatView.tsx')).toContain("<b className=\"fw-cp-ell\">{hit.row?.title ?? t('head.chat')}</b>")
    expect(src('./chat/model.ts')).toContain('title: chatTitleOf(row, words.t),')
  })
})

describe('step 2 — a basket\'s chat wears the basket\'s picture, 48 px, round; the shirt mark when none (S5-2 (2), S5-3 (2))', () => {
  const basketRow = (picture: { fileId: string; src: string; expiresAt: string | null } | null) => listRowsOf([chatRow('BASKET', { title: CODE, picture })], {}, {}, chatWords())[0]!

  it('no picture: the picture part\'s shirt mark at 48 px (never a package mark), hidden from a screen reader (the row says its name)', () => {
    const html = draw(createElement(ChatFace, { row: basketRow(null) }))
    expect(html).toContain('class="fw-fchat-bpic" aria-hidden="true"')
    expect(html).toContain('fw-rpic fw-rpic-phone fw-rpic-none')
    expect(html).toContain('lucide-shirt')
    expect(html).not.toContain('lucide-package')
  })

  it('a picture: the basket\'s own picture from its short link, in the same part', () => {
    const src = 'https://example.com/floor-chat/b-0001j2.png'
    const html = draw(createElement(ChatFace, { row: basketRow({ fileId: '00000000-0000-4000-8000-0000000000f1', src, expiresAt: null }) }))
    expect(html).toContain('fw-rpic fw-rpic-phone')
    expect(html).toContain(`src="${src}"`)
  })

  it('Floor · everybody keeps S1\'s factory tile; the round 48 px rule is the floor chat\'s own (DS tokens only)', () => {
    expect(draw(createElement(ChatFace, { row: { title: 'Floor · everybody', basket: null } }))).not.toContain('fw-fchat-bpic')
    expect(src('./chat/chat.css')).toMatch(/\.fw-fchat-bpic > \.fw-rpic \{\n {2}border-radius: 50%;/)
    expect(src('./chat/view/parts.tsx')).toContain('<BasketPic id={row.basket.id} code={row.basket.code} picture={row.basket.picture} size="phone" now={Date.now()} />')
  })
})

describe('step 3 — the chat list: the search box a filled grey pill; on the phone the list fills the page down to the bar (S5-2 (3), (4))', () => {
  const css = src('./chat/chat.css')

  it('the box is the DS field itself as a pill: the search mark inside it (leading glyph), no shaded adornment, no outline at rest', () => {
    const html = draw(createElement(FindBar, { query: NO_FIND, writers: [], t: chatWords().t, onFind: () => undefined }))
    expect(html).toMatch(/<span class="nds-field fw-fchat-q"><span class="lead">/)
    expect(html).not.toContain('class="ad pre"')
    expect(src('./chat/view/FindBar.tsx')).toContain('fieldClassName="fw-fchat-q"')
    expect(css).toMatch(/\.fw-fchat \.nds-field\.fw-fchat-q \{\n {2}min-block-size: 48px;\n {2}display: flex;\n {2}border-color: transparent;\n {2}border-radius: var\(--nds-radius-pill\);\n {2}background: var\(--nds-surface-sunken\);/)
    expect(css).toMatch(/\.fw-fchat \.nds-field\.fw-fchat-q:focus-within \{\n {2}border-color: var\(--nds-primary\);\n {2}background: var\(--nds-surface\);/)
  })

  it('while searching the × stands in the pill with no shaded ground (48 to tap)', () => {
    const html = draw(createElement(FindBar, { query: { ...NO_FIND, q: 'late' }, writers: [], t: chatWords().t, onFind: () => undefined }))
    expect(html).toContain('class="ad suf"')
    expect(html).toContain('fw-fchat-x')
    expect(css).toMatch(/\.fw-fchat \.nds-field\.fw-fchat-q \.ad\.suf \{\n {2}padding: 0;\n {2}border-inline-start: 0;\n {2}background: transparent;/)
  })

  it('a phone-wide frame: the chat page\'s card fills the screen less the head, the page padding (8 + 8, step 4) and the bottom bar', () => {
    expect(css).toContain('  .fw-floor-phone .fw-cp.is-floor.fw-fchat {\n    block-size: calc(100dvh - 60px - 16px - 73px - env(safe-area-inset-bottom, 0px));\n    min-block-size: 440px;')
  })
})

describe('step 4 — the composer: "Write a message" on ONE line at 390; the @ drawn pressed while its choice is open (S5-3 (3), S5-5 (1))', () => {
  const css = src('./chat/chat.css')
  const model = (extra: Partial<ComposerModel> = {}): ComposerModel => ({ text: '', mention: null, roles: false, online: true, busy: false, said: null, ...extra })
  const drawComposer = (extra: Partial<ComposerModel>) => draw(createElement(Composer, { model: model(extra), t: chatWords().t, onAction: () => undefined }), ['floor-chat', 'record-thread-composer', 'chat-panel'])

  it('the @ says it is pressed while the choice is open (and while one is picked); plain otherwise', () => {
    expect(drawComposer({ roles: true })).toMatch(/fw-fchat-atb"[^>]*aria-pressed="true"/)
    expect(drawComposer({ mention: 'DESIGNER' })).toMatch(/fw-fchat-atb"[^>]*aria-pressed="true"/)
    expect(drawComposer({})).toMatch(/fw-fchat-atb"[^>]*aria-pressed="false"/)
  })

  it('the pressed look is the DS\'s pressed look with the prototype\'s ring, one class above S1\'s plain round button', () => {
    expect(css).toContain(".fw-fchat .fw-rt-composer .fw-rt-cx-row > .fw-rt-clip .nds-btn.fw-fchat-atb[aria-pressed='true'] {\n  border-color: var(--nds-fchip-on-border);\n  background: var(--nds-fchip-on-bg);\n  color: var(--nds-fchip-on-fg);\n  box-shadow: 0 0 0 3px var(--nds-primary-soft);")
    expect(css).not.toContain(".fw-fchat .fw-fchat-atb[aria-pressed='true'] {")
  })

  it('"Write a message" never wraps (one line, cut with …); the phone\'s chat page keeps 8 px round it so the box is not narrowed', () => {
    expect(css).toContain('.fw-fchat .fw-fchat-in::placeholder {\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;')
    expect(css).toContain('  .fw-floor-phone > .nds-floor-frame-main:has(.fw-fchat) {\n    padding: 8px;')
    expect(drawComposer({})).toContain('placeholder="Write a message"')
  })
})

describe('step 5 — after a Problem, the short floating line "The team leader and the office are told." (W-83 (3), S5-15 (4))', () => {
  const drawLine = (at: number | null, leader = false) => draw(createElement(ToldLine, { at, leader }), ['floor', 'floor-help2'])

  it('the floor\'s one floating line says it while it stands (P/app.js:196); a team leader reads "The office is told." (P/fplus.js:252)', () => {
    const html = drawLine(Date.now())
    expect(html).toContain('class="fw-float" role="status"')
    expect(html).toContain('The team leader and the office are told.')
    expect(drawLine(Date.now(), true)).toContain('The office is told.')
    expect(drawLine(Date.now(), true)).not.toContain('team leader')
    expect(drawLine(null)).toBe('')
    expect(drawLine(Date.now() - 10_000)).toBe('')
  })

  it('the words in en, it and Urdu (P/app.js:196 ur, P/fplus.js:47 tOfficeTold)', () => {
    expect(CATALOGUE.en['floor-help2']!['problem.told']).toBe('The team leader and the office are told.')
    expect(CATALOGUE.en['floor-help2']!['problem.toldOffice']).toBe('The office is told.')
    expect(CATALOGUE.it['floor-help2']!['problem.told']).toBe("Il caposquadra e l'ufficio sono avvisati.")
    expect(CATALOGUE.it['floor-help2']!['problem.toldOffice']).toBe("L'ufficio è avvisato.")
    expect(URDU['floor-help2']!['problem.told']).toBe('ٹیم لیڈر اور دفتر کو بتا دیا گیا ہے۔')
    expect(URDU['floor-help2']!['problem.toldOffice']).toBe('دفتر کو بتا دیا گیا۔')
  })

  it('the Problem window says it when its problem went (and closes, as before); an ask keeps its own line', () => {
    const window = src('./basket/help/HelpWindow.tsx')
    expect(window).toContain("if (group === 'PROBLEM') setToldAt(Date.now())")
    expect(window).toContain("{group === 'PROBLEM' ? <ToldLine at={toldAt} leader={leader} /> : null}")
    expect(window).toContain("const leader = me?.permissions.includes('floor.lead') ?? false")
    expect(window).toContain("{group === 'ASK' ? <AskedLine at={askedAt} /> : null}")
  })
})

describe('step 6 — the tablet (834): the tab row stays ONE row; "Change all" a full-width button (S5-10 (1), (2), S5-11 (1))', () => {
  const phone = src('./frame/phone.css')
  const leader = src('./leader/leader.css')

  it('the six pages on one row (P q-floor.css:33 V3-21): no wrap, each tab its own width, its words on one line; a row too wide scrolls', () => {
    expect(phone).toContain('.fw-ftabs {\n  display: flex;\n  flex-wrap: nowrap;\n  overflow-x: auto;')
    expect(phone).not.toMatch(/\.fw-ftabs \{[^}]*flex-wrap: wrap;/)
    expect(phone).toMatch(/\.fw-ftabs \.fw-ftab \{\n {2}flex: none;\n {2}min-height: 56px;[^}]*white-space: nowrap;/)
    expect(phone).toContain('.fw-ftabs .fw-ftab .nds-floor-btn-label {\n  overflow-wrap: normal;\n  white-space: nowrap;')
  })

  it('under 900 px the tabs draw closer (P q-floor.css:34: gap 6, padding 0 12) — still 56 high, nothing under 48', () => {
    expect(phone).toContain('@container nds-floor-frame (max-width: 899.98px) {\n  .fw-ftabs {\n    gap: var(--nds-space-6);\n  }\n  .fw-ftabs .fw-ftab {\n    gap: var(--nds-space-8);\n    padding: 0 var(--nds-space-12);')
  })

  it('a tablet or a PC (P q-floor.css:28 V3-29): the head one height, the name its room, "Change all" grows to the full width under it', () => {
    expect(leader).toContain('@container nds-floor-frame (min-width: 720px) {\n  .fw-ld-group-head {\n    min-height: 56px;\n  }\n  .fw-ld-group-name {\n    flex: 1 1 250px;\n  }\n  .fw-ld-group-all.nds-floor-btn {\n    flex: 1 1 auto;\n  }\n}')
    // the phone keeps its own full-width rule
    expect(leader).toContain('@container nds-floor-frame (max-width: 719.98px) {\n  .fw-ld-group-all.nds-floor-btn {\n    flex: 1 0 100%;')
    expect(src('./leader/view/LeaderHomeView.tsx')).toContain('<FloorButton size="md" variant="secondary" className="fw-ld-group-all" icon={<Route />}')
  })
})
