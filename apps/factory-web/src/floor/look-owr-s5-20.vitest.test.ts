import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, catalogueFor, createTranslator, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { dayOf } from '../lib/record-thread/parts/time'
import { basketDesignSchema, type BasketDesign } from './basket/design/api'
import { cmWordsOf, designProblemOf, designSheetOf, pointNameOf } from './basket/design/model'
import { DesignBody, type DesignWindowModel } from './basket/design/view/DesignWindowView'
import { ToldLine } from './basket/help/view/ToldLine'
import { PhotoSavedLine } from './basket/photo/PhotoTile'
import { floorChainSchema } from './chains/api'
import { lotNameOf } from './chains/model'
import { lotNameOf as officeLotNameOf } from '../areas/production/chains/model'
import { profileSchema } from './me/api'
import { myRecordOf } from './me/record'
import { keptSentOf, sentEntryOf, type SentEntry } from './me/sent-log'
import { onlineFirst } from './queue/online-first'
import { leaderShownOf } from './me/model'
import { BASKET_ID, chatRow, NOW } from './chat/fixtures'
import { chatTitleOf, departmentWordsOf, floorFaceWordsOf, listRowsOf, NO_FIND, rowModelOf, type ChatWords } from './chat/model'
import { message as chatMessage } from './chat/fixtures'
import { initialsOf } from '../lib/record-thread/parts/Avatar'
import { lettersOf } from '../lib/people-picture/model'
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
    // owr-s5-23 step 3: the hit row's name of a basket's chat also wears the mono face (`fw-fchat-bname`); still the row's title
    expect(src('./chat/view/FloorChatView.tsx')).toContain("<b className={hit.row?.kind === 'BASKET' ? 'fw-cp-ell fw-fchat-bname' : 'fw-cp-ell'}>{hit.row?.title ?? t('head.chat')}</b>")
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
  const model = (extra: Partial<ComposerModel> = {}): ComposerModel => ({ text: '', mention: null, floorKind: null, replyTo: null, roles: false, online: true, busy: false, said: null, ...extra })
  const drawComposer = (extra: Partial<ComposerModel>) => draw(createElement(Composer, { model: model(extra), t: chatWords().t, onAction: () => undefined }), ['floor-chat', 'record-thread-composer', 'chat-panel'])

  it('the @ says it is pressed while the choice is open (and while one is picked); plain otherwise', () => {
    expect(drawComposer({ roles: true })).toMatch(/fw-fchat-atb"[^>]*aria-pressed="true"/)
    expect(drawComposer({ mention: 'DESIGNER' })).toMatch(/fw-fchat-atb"[^>]*aria-pressed="true"/)
    expect(drawComposer({})).toMatch(/fw-fchat-atb"[^>]*aria-pressed="false"/)
  })

  // Pin moved (owr-s5-24 steps 10 + 10b, to the new truth): the pressed look written straight from P v2.css:802-803 on DS tokens; the DS
  // chip's `--nds-fchip-on-*` are re-pointed by the portal and the office kit only (BASE's pin portal/shell/pressed-chip.vitest).
  it('the pressed look is the prototype\'s (primary soft ground, primary line and colour, a 3 px ring), one class above S1\'s plain round button', () => {
    expect(css).toContain(".fw-fchat .fw-fchat-kinds > .nds-btn.fw-fchat-atb[aria-pressed='true'] {\n  border-color: var(--nds-primary);\n  background: var(--nds-primary-soft);\n  color: var(--nds-primary);\n  box-shadow: 0 0 0 3px var(--nds-primary-soft);\n}")
    expect(css).not.toContain('--nds-fchip-on-')
    expect(css).not.toContain(".fw-fchat .fw-fchat-atb[aria-pressed='true'] {")
  })

  it('"Write a message" never wraps (one line, cut with …); the phone\'s chat page keeps 8 px round it so the box is not narrowed', () => {
    expect(css).toContain('.fw-fchat .fw-fchat-in::placeholder {\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;')
    expect(css).toContain('  .fw-floor-phone > .nds-floor-frame-main:has(.fw-fchat) {\n    padding: 8px;')
    expect(drawComposer({})).toContain('placeholder="Write…"') // session 5 N24 (picture floor-bridge): the short words
    expect(drawComposer({})).toContain('aria-label="Write a message"')
  })
})

describe('step 5 — after a Problem, the short floating line "The team leader and the office are told." (W-83 (3), S5-15 (4))', () => {
  const drawLine = (at: number | null, leader = false) => draw(createElement(ToldLine, { at, leader }), ['floor', 'floor-help2'])

  it('the floor\'s one floating line says it while it stands (P/app.js:196); a team leader reads "The office is told." (P/fplus.js:252)', () => {
    const html = drawLine(Date.now())
    expect(html).toContain('class="fw-float" role="status"')
    expect(html).toContain('Sent. Here you see who comes.')
    expect(drawLine(Date.now(), true)).toContain('Sent to the office.')
    expect(drawLine(Date.now(), true)).not.toContain('team leader')
    expect(drawLine(null)).toBe('')
    expect(drawLine(Date.now() - 10_000)).toBe('')
  })

  it('the words in en, it and Urdu (P/app.js:196 ur, P/fplus.js:47 tOfficeTold)', () => {
    expect(CATALOGUE.en['floor-help2']!['problem.told']).toBe('Sent. Here you see who comes.')
    expect(CATALOGUE.en['floor-help2']!['problem.toldOffice']).toBe('Sent to the office.')
    expect(CATALOGUE.it['floor-help2']!['problem.told']).toBe('Inviato. Qui vedi chi arriva.')
    expect(CATALOGUE.it['floor-help2']!['problem.toldOffice']).toBe('Inviato all’ufficio.')
    expect(URDU['floor-help2']!['problem.told']).toBe('بھیج دیا۔ یہاں نظر آئے گا کون آ رہا ہے۔')
    expect(URDU['floor-help2']!['problem.toldOffice']).toBe('دفتر کو بھیج دیا۔')
  })

  it('the Problem window says it when its problem went (and closes, as before); an ask keeps its own line', () => {
    const window = src('./basket/help/HelpWindow.tsx')
    expect(window).toContain("if (group === 'PROBLEM' || (group === 'ALL' && isProblemCode(code))) setToldAt(Date.now())")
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

  it('a tablet or a PC (P q-floor.css:28 V3-29): the head one height, the name its room; S5 N27: Change all and Give the order… are two equal buttons under it', () => {
    expect(leader).toContain('@container nds-floor-frame (min-width: 720px) {\n  .fw-ld-group-head {\n    min-height: 56px;\n  }\n  .fw-ld-group-name {\n    flex: 1 1 250px;\n  }\n}')
    // S5 N27 (pin moved; the Owner's picture floor-baskets `.gacts`): the two buttons take the whole row under the head on every width
    expect(leader).toContain('.fw-ld-group-acts {\n  display: grid;\n  flex: 1 0 100%;\n  grid-template-columns: repeat(2, minmax(0, 1fr));')
    expect(src('./leader/view/LeaderHomeView.tsx').match(/<FloorButton size="md" variant="secondary" className="fw-ld-group-all"/g)).toHaveLength(2)
  })
})

describe('step 7 — the design window shows the DESIGN SHEET: Front · Back, Measurements (cm), Details (W-82 (3) c)', () => {
  const DESIGN: BasketDesign = {
    bundleId: '00000000-0000-4000-8000-0000000000b1',
    code: CODE,
    product: 'Race suit (made up)',
    label: 'Race suit (made up)',
    design: null,
    toMeasure: null,
    front: { fileId: '00000000-0000-4000-8000-0000000000f1', src: 'https://example.com/design/front.png', expiresAt: null },
    back: null,
    measurements: [
      { code: 'CHEST', name: 'Chest', nameI18n: { it: 'Petto' }, cm: '104' },
      { code: 'SLEEVE', name: 'Sleeve', nameI18n: {}, cm: '64.5' },
    ],
    details: { product: 'Race suit (made up)', material: null, size: '52', pieces: 1 },
  }
  const drawBody = (model: Partial<DesignWindowModel>) => draw(createElement(DesignBody, { model: { title: 'Design page · Race suit (made up)', locale: 'en', load: { state: 'ready', design: DESIGN }, ...model }, onAction: () => undefined }), ['floor', 'floor-basket'])

  it('the view model: points in the floor\'s language, cm as the floor writes a number, the four details (not decided: null)', () => {
    const sheet = designSheetOf(DESIGN, 'it')
    expect(sheet.measurements).toEqual([
      { key: 'CHEST', name: 'Petto', value: '104' },
      { key: 'SLEEVE', name: 'Sleeve', value: '64,5' },
    ])
    expect(sheet.details).toEqual([
      { key: 'product', value: 'Race suit (made up)' },
      { key: 'material', value: null },
      { key: 'size', value: '52' },
      { key: 'pieces', value: '1' },
    ])
    expect(designSheetOf(DESIGN, 'en').measurements[0]!.name).toBe('Chest')
    // owr-s5-f2 (FLOOR finish audit row 7, the lead's A; P ui.js:300 `[['Size', it.size]]`): no table for this size → its size there
    expect(designSheetOf(DESIGN, 'en').sizeOnly).toBeNull()
    expect(designSheetOf({ ...DESIGN, measurements: [] }, 'en').sizeOnly).toBe('52')
    expect(designSheetOf({ ...DESIGN, measurements: [], details: { ...DESIGN.details, size: null } }, 'en').sizeOnly).toBeNull()
    const sized = drawBody({ load: { state: 'ready', design: { ...DESIGN, measurements: [] } } })
    expect(sized).toMatch(/<td>Size<\/td><td><bdi>52<\/bdi><\/td>/)
    expect(sized).not.toContain('No measurements for this size yet.')
    expect(drawBody({ load: { state: 'ready', design: { ...DESIGN, measurements: [], details: { ...DESIGN.details, size: null } } } })).toContain('No measurements for this size yet.')
    // step 16: Pieces is the order line's quantity; a basket with no order line: not decided yet (null)
    expect(designSheetOf({ ...DESIGN, details: { ...DESIGN.details, pieces: 40 } }, 'en').details.find((row) => row.key === 'pieces')!.value).toBe('40')
    expect(designSheetOf({ ...DESIGN, details: { ...DESIGN.details, pieces: null } }, 'en').details.find((row) => row.key === 'pieces')!.value).toBeNull()
    expect(pointNameOf({ name: 'Chest', nameI18n: { ur: ' ' } }, 'ur')).toBe('Chest')
    expect(cmWordsOf('52.5', 'en')).toBe('52.5')
    expect(cmWordsOf('52.5', 'it')).toBe('52,5')
  })

  it('the sheet: Front (its picture) · Back (the shirt mark: no back picture), Measurements (cm), Details with "Not decided yet"', () => {
    const html = drawBody({})
    // The size comes first of all, in big letters; it is a row of Details too.
    expect(html.indexOf('<strong><bdi>52</bdi></strong>')).toBeGreaterThan(-1)
    const at = ['Front', 'Back', 'Measurements (cm)', 'Chest', '104', 'Details', 'Product', 'Material', '<td>Size', 'Pieces'].map((words) => html.indexOf(words))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).toContain('src="https://example.com/design/front.png"')
    expect(html).toContain('lucide-shirt')
    expect(html).toContain('Not decided yet')
    expect(html).not.toMatch(/€|price|cost/i)
  })

  it('no approved measurements: one line that says so; reading, no network and failed say so in the window (Try again)', () => {
    // owr-s5-f2 (pin moved; FLOOR finish audit row 7, the lead's A): no table but a size → "Size · 52" (P ui.js:300); no size → the line.
    expect(drawBody({ load: { state: 'ready', design: { ...DESIGN, measurements: [], details: { ...DESIGN.details, size: null } } } })).toContain('No measurements for this size yet.')
    expect(drawBody({ load: { state: 'reading' } })).toContain('Reading the design…')
    expect(drawBody({ load: { state: 'offline' } })).toContain('No network: the design shows when it is back.')
    const failed = drawBody({ load: { state: 'failed', words: null } })
    expect(failed).toContain('The design could not be read. Try again.')
    expect(failed).toContain('Try again')
    // Pin moved (owr-s5-24 step 9 (b), to the new truth): "not for you" in the floor's own words, never the office's English.
    const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
    expect(designProblemOf({ kind: 'offline' }, tb)).toEqual({ state: 'offline' })
    expect(designProblemOf({ kind: 'forbidden', path: null, message: 'This order is need to know: ask your team leader for its design.' }, tb)).toEqual({ state: 'failed', words: 'This is not open to you. Ask your team leader.' })
    expect(designProblemOf({ kind: 'notFound' }, tb)).toEqual({ state: 'failed', words: null })
  })

  it('the read takes the server\'s answer (owr-s5-20 design.ts) and drops anything else; the words in en, it and Urdu', () => {
    const parsed = basketDesignSchema.parse({ ...DESIGN, price: 10, customerCode: 'C-1' })
    expect(Object.keys(parsed).sort()).toEqual(['back', 'bundleId', 'code', 'design', 'details', 'front', 'label', 'measurements', 'product', 'toMeasure'])
    for (const key of ['front', 'back', 'measures', 'details', 'product', 'material', 'size', 'pieces', 'noMeasures', 'reading', 'offline', 'failed']) {
      expect(CATALOGUE.en['floor-basket']![`design.${key}`], key).toBeTruthy()
      expect(CATALOGUE.it['floor-basket']![`design.${key}`], key).toBeTruthy()
      expect(URDU['floor-basket']![`design.${key}`], key).toBeTruthy()
    }
    expect(CATALOGUE.it['floor-basket']!['design.measures']).toBe('Misure (cm)')
    expect(URDU['floor-basket']!['design.front']).toBe('سامنے')
  })

  it('the basket page opens the design window (its container reads GET /production/baskets/:code/design), one plain Close', () => {
    expect(src('./basket/page/view/BasketPageView.tsx')).toContain("<DesignWindow code={model.design.code} title={designTitle} onClose={() => onAction({ type: 'closeDesign' })} />")
    expect(src('./basket/design/api.ts')).toContain('`/production/baskets/${seg(code)}/design`')
    const view = src('./basket/design/view/DesignWindowView.tsx')
    expect(view).toContain('size="md" sheet className="fw-floor-dialog fw-fd-window"')
    // Pin moved (owr-s5-24 step 5, W-82 (3d), to the new truth): ONE plain "Close" with no icon, the floor's small height, in the foot.
    expect(view).toContain('<FloorButton size="sm" variant="secondary" className="fw-fd-close" onClick={() => onAction({ type: \'close\' })}>')
    expect(view).toContain('footer={close}>')
  })
})

describe('step 8 — Me: the leader chip by identity (the profile\'s `self`), never by role and name (F7, owr-s5-19 step 5 (c))', () => {
  const profile = (leader: { name: string | null; self?: boolean } | null) => ({ profile: { leader: leader === null ? null : { self: false, ...leader } } })

  it('the reader herself: no "Team leader: <herself>"; a namesake leader still shows; no leader or no name: none', () => {
    expect(leaderShownOf(profile({ name: 'Tilde Lead', self: true }))).toBeNull()
    expect(leaderShownOf(profile({ name: 'Tilde Lead', self: false }))).toBe('Tilde Lead')
    expect(leaderShownOf(profile({ name: null, self: false }))).toBeNull()
    expect(leaderShownOf(profile(null))).toBeNull()
    expect(leaderShownOf({ profile: null })).toBeNull()
  })

  it('the read takes `self` (a server before it: false, the chip shows as before step 8\'s server)', () => {
    const base = { team: { id: 't-1', name: 'Team Tilde' }, departments: [], floorLocales: ['en'] }
    expect(profileSchema.parse({ ...base, leader: { name: 'Tilde Lead', self: true } }).leader).toEqual({ name: 'Tilde Lead', self: true })
    expect(profileSchema.parse({ ...base, leader: { name: 'Tilde Lead' } }).leader).toEqual({ name: 'Tilde Lead', self: false })
    expect(src('./me/model.ts')).not.toContain("me.role === 'LEADER' && name.trim() === me.name.trim()")
  })
})

describe('step 9 — a worker\'s bubble: the floor\'s letters for that person and the department after the name (S5-4 (1))', () => {
  const PATCH = { number: 3, name: 'Patch & print', shortName: 'Patch', nameI18n: { it: 'Toppe e stampa' } }
  const worker = chatMessage(1, { face: 'WORKER', name: 'Seed Worker A1-1', department: PATCH, text: 'Made up' })

  it('the face says what the floor shows that person by ("S1", the picture part\'s letters), never the bubble\'s own "SA"', () => {
    const row = rowModelOf(worker, false, chatWords())
    expect(row.face).toBe(floorFaceWordsOf('Seed Worker A1-1'))
    expect(initialsOf(row.face)).toBe(lettersOf('Seed Worker A1-1'))
    expect(initialsOf(row.face)).toBe('S1')
    // The picture part's letters (first and last word): "Petra Printer" → "PP", as the floor's Undo bar and Give rows show her
    // (owr-s5-19 step 3); the face follows the floor, not the prototype's own data initials.
    expect(initialsOf(floorFaceWordsOf('Petra Printer'))).toBe(lettersOf('Petra Printer'))
    expect(initialsOf(floorFaceWordsOf('Petra Printer'))).toBe('PP')
  })

  it('the department after the name (the shared row\'s org), in the floor\'s language; none for You, Office, the nameless floor', () => {
    expect(rowModelOf(worker, false, chatWords()).org).toBe('Patch & print')
    expect(rowModelOf(worker, false, chatWords('it')).org).toBe('Toppe e stampa')
    expect(rowModelOf({ ...worker, department: null }, false, chatWords()).org).toBeNull()
    expect(rowModelOf(worker, true, chatWords())).toMatchObject({ org: null, face: 'You' })
    expect(rowModelOf(chatMessage(2), false, chatWords())).toMatchObject({ org: null, face: 'Office' })
    expect(rowModelOf(chatMessage(3, { face: 'FLOOR' }), false, chatWords())).toMatchObject({ org: null, face: null })
    expect(departmentWordsOf(null, 'en')).toBeNull()
  })
})

describe('step 11 — the floor\'s chain lots: +12 over ↺ −12 on a PC, the model\'s name and picture, no Slowest chip (W-8 (2a), (2b), (4))', () => {
  const view = src('./chains/view/ChainView.tsx')
  const css = src('./chains/chain-pictures.css')

  it('(2a) on a tablet or a PC the pair stands one over the other, one class above board.css\'s side-by-side pair (any load order)', () => {
    expect(css).toContain('  .fw-fc-lot > .fw-fc-acts,\n  .fw-fc-lot[data-picture] > .fw-fc-acts {\n    grid-column: auto;\n    grid-template-columns: minmax(0, 1fr);')
    expect(css).toContain('  .fw-fc-lot > .fw-fc-acts > .nds-floor-btn {\n    min-width: 5.75rem;')
  })

  it('(2b) a lot is named by its model ("Hoodie"); a server before it: the item label; every lot wears its picture or the shirt mark', () => {
    expect(lotNameOf({ model: 'SEED-JKT-02 BLK', modelName: 'Hoodie (made up)' })).toBe('Hoodie (made up)')
    expect(lotNameOf({ model: 'SEED-JKT-02 BLK', modelName: null })).toBe('SEED-JKT-02 BLK')
    expect(lotNameOf({ model: 'SEED-JKT-02 BLK' })).toBe('SEED-JKT-02 BLK')
    expect(view).toContain('<span className="fw-fc-model">{lotNameOf(lot)}</span>')
    expect(view).toContain('<BasketPic id={lot.workOrderSizeId} code={lotNameOf(lot)} picture={lot.picture ?? null} size="board" now={model.now} />')
    expect(src('./chains/api.ts')).toContain('modelName: z.string().nullable().optional(),')
    expect(floorChainSchema.shape.lots.element.shape.modelName.parse(undefined)).toBeUndefined()
  })

  it('(4) the floor says no "Slowest step" (the office does): no chip, no words left for it', () => {
    expect(view).not.toContain("t('chain.slowest'")
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['floor-board']!['chain.slowest_one'], locale).toBeUndefined()
    expect(URDU['floor-board']!['chain.slowest_one']).toBeUndefined()
  })
})

describe('step 13 — after Use photo the Photo window closes and the floating line says "Photo saved. The office sees it." (F4 (1))', () => {
  it('the floor\'s one floating line says it while it stands; nothing before a photo', () => {
    const html = draw(createElement(PhotoSavedLine, { at: Date.now() }), ['floor', 'floor-help2'])
    expect(html).toContain('class="fw-float" role="status"')
    expect(html).toContain('Photo saved. The office sees it.')
    expect(draw(createElement(PhotoSavedLine, { at: null }), ['floor', 'floor-help2'])).toBe('')
  })

  it('the window closes on the send (no "saved" text and Close left inside it); the offline window keeps its Close', () => {
    const tile = src('./basket/photo/PhotoTile.tsx')
    expect(tile).toContain('setSavedAt(Date.now())\n    onClose()')
    expect(tile).not.toContain("{t('photo.saved')}\n            </TaskLine>")
    expect(tile).toContain("{t('photo.offline')}")
    expect(tile).toContain('const line = <PhotoSavedLine at={savedAt} />')
  })
})

describe('step 14 — My record: the last 12 actions of this person on this device, sent ones too, "✓✓ At the office" (F6)', () => {
  const sentAt = (minutes: number) => new Date(Date.parse('2026-11-30T10:00:00.000Z') - minutes * 60_000)
  const entry = (id: string, minutes: number, workerId = 'w-1', kind = 'production.scan.report'): SentEntry => sentEntryOf(kind, { code: CODE, good: 1 }, id, workerId, sentAt(minutes))

  it('an action that went at once keeps only its words (kind, the basket\'s code, an answer\'s step, when, whose)', () => {
    expect(sentEntryOf('andon.call.answer', { code: CODE, step: 'SOLVED', note: 'made up', workerId: 'x' }, 'e-1', 'w-1', sentAt(0))).toEqual({ id: 'e-1', kind: 'andon.call.answer', code: CODE, step: 'SOLVED', occurredAt: sentAt(0).toISOString(), workerId: 'w-1' })
  })

  it('the device keeps each person\'s newest 12, once each', () => {
    const many = Array.from({ length: 15 }, (_, n) => entry(`e-${n}`, n))
    const kept = keptSentOf([...many, entry('e-0', 0), entry('o-1', 1, 'w-2')])
    expect(kept.filter((one) => one.workerId === 'w-1').map((one) => one.id)).toEqual(Array.from({ length: 12 }, (_, n) => `e-${n}`))
    expect(kept.filter((one) => one.workerId === 'w-2')).toHaveLength(1)
  })

  it('My record: the sent ones "At the office" beside what waits on the phone, newest first, never another person\'s, never twice', () => {
    const waiting = { clientEventId: 'q-1', kind: 'production.scan.pause' as const, payload: { code: CODE }, occurredAt: sentAt(5).toISOString(), workerId: 'w-1', state: 'waiting' as const, refusal: null }
    const rows = myRecordOf([waiting], 'w-1', [entry('s-1', 1), entry('s-2', 10), entry('q-1', 5), entry('o-1', 0, 'w-2')])
    expect(rows.map((row) => [row.id, row.ticks])).toEqual([['s-1', 'office'], ['q-1', 'phone'], ['s-2', 'office']])
    expect(rows[0]).toMatchObject({ what: 'basket', to: 'done', code: CODE, refusal: null })
    expect(myRecordOf([], 'w-1', Array.from({ length: 20 }, (_, n) => entry(`e-${n}`, n)))).toHaveLength(12)
    expect(myRecordOf([], null, [entry('s-1', 1)])).toEqual([])
  })

  it('the online-first path keeps an action the office took at once (remember), never one it refused or one kept in the queue', async () => {
    const remembered: string[] = []
    const queue = { enqueue: async () => { throw new Error('not queued') }, remember: (kind: string) => void remembered.push(kind) }
    await onlineFirst(queue as never, { online: true, kind: 'production.scan.report', payload: { code: CODE }, attempt: async () => ({ ok: true as const }) })
    await onlineFirst(queue as never, { online: true, kind: 'production.scan.start', payload: { code: CODE }, attempt: async () => ({ ok: false as const, problem: { kind: 'refused' } }) })
    expect(remembered).toEqual(['production.scan.report'])
    // owr-s5-39 step 8: the same rows, each kept department named in the floor's language of now
    expect(src('./me/Me.tsx')).toContain('record: recordNamedNow(myRecordOf(queueSnapshot.items, me.worker.id, sent), factory),')
  })
})

describe('step 11b — the office chain names each lot by its model, with its picture or the shirt mark (W-8 (2b), office half)', () => {
  const view = src('../areas/production/chains/view/ChainsView.tsx')

  it('the lot row, the cell\'s words and the count bar say the model\'s name; every lot draws the picture part', () => {
    expect(view).toContain('<span className="fw-ch-model">{lotNameOf(lot)}</span>')
    expect(view).toContain('<OrderPic id={lot.workOrderSizeId} number={lotNameOf(lot)} picture={lot.picture ?? null} size="line" />')
    // owr-s5-f2 (pin moved; FLOOR finish audit row 5): the step's name in the reader's language (its own translation, else the routing's).
    expect(view).toContain("t('sel.name', { model: lotNameOf(selected.lot), size: selected.lot.size, step: stepName(selected.step) })")
    expect(src('../areas/production/chains/api.ts')).toContain('modelName: z.string().nullable().optional(),')
    expect(officeLotNameOf({ model: 'SEED-JKT-02 BLK', modelName: 'Hoodie (made up)' })).toBe('Hoodie (made up)')
    expect(officeLotNameOf({ model: 'SEED-JKT-02 BLK', modelName: ' ' })).toBe('SEED-JKT-02 BLK')
  })
})
